import { TAILOR_MODELS } from "./domain";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CollectSummary } from "./tailoring/pipeline";
import { notify, tailorAlerts, type Alert } from "./telegram";

export type Job = "discover" | "rank" | "tailor";

export interface RunRow {
  job: Job;
  started_at: string;
  finished_at: string | null;
  ok: boolean | null;
  summary: Record<string, unknown> | null;
  error: string | null;
}

/** Today's (Pacific) run cards from run_log, for checks that run inside a cron. Empty until the run_log migration exists. */
export async function loadTodayRuns(db: SupabaseClient, now: Date): Promise<RunCard[]> {
  const [rows, first] = await Promise.all([
    db.from("run_log").select("job, started_at, finished_at, ok, summary, error").gte("started_at", new Date(pacificDay(now)).toISOString()),
    db.from("run_log").select("started_at").order("started_at").limit(1),
  ]);
  if (rows.error || first.error) return [];
  return todayRuns(rows.data as RunRow[], now, first.data[0] ? new Date(first.data[0].started_at) : null);
}

/**
 * Telegram progress for one run: "Started" when finish is null, else "Finished" with what it did.
 * A tailor finish that made resumes counts as resumes_ready and opens Review; its failures follow as run_failed.
 * Failed runs alert through cronFailed (crons) or the button's toast (Run now), not here.
 */
export function runAlerts(job: Job, runKey: string, finish: S | null, phase: "done" | "update" = "done"): Alert[] {
  if (!finish) return [{ event: "progress", key: `run:${runKey}:start`, text: `Started: ${NAME[job]}.`, path: "/runs" }];
  const c = (job === "tailor" ? (finish.collected ?? null) : null) as CollectSummary | null;
  const saved = num(c?.saved);
  const head = phase === "done" ? `Finished: ${NAME[job]}` : "Tailoring update";
  return [
    { event: saved ? "resumes_ready" : "progress", key: `run:${runKey}:${phase}`, text: `${head}. ${describe(job, finish).detail}.`, path: saved ? "/review" : "/runs" },
    ...(c ? tailorAlerts({ ...c, errors: c.errors ?? [] }, runKey) : []),
  ];
}

/** Runs fn and records it in run_log, with a Telegram message as it starts and finishes. Logging never fails the run; fn's own error is rethrown. */
export async function logRun<T>(db: SupabaseClient, job: Job, fn: () => Promise<T>, onStart?: (id: string) => void): Promise<T> {
  const { data } = await db.from("run_log").insert({ job }).select("id").maybeSingle().then(
    (r) => r,
    () => ({ data: null }),
  );
  if (data) onStart?.(String(data.id));
  const runKey = data ? String(data.id) : new Date().toISOString();
  // Capped so a slow Telegram can't delay the run; an unsent start message goes out with the finish one.
  await Promise.race([notify(db, runAlerts(job, runKey, null)), new Promise((r) => setTimeout(r, 3_000))]);
  const done = (patch: Record<string, unknown>) =>
    data ? db.from("run_log").update({ ...patch, finished_at: new Date().toISOString() }).eq("id", data.id).then(() => undefined, () => undefined) : undefined;
  try {
    const out = await fn();
    await done({ ok: true, summary: out });
    await notify(db, runAlerts(job, runKey, out as S));
    return out;
  } catch (e) {
    await done({ ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 1000) });
    throw e;
  }
}

/** The daily schedule in supabase/schedule.sql, in UTC hours. */
export const SCHEDULE: { utcHour: number; job: Job; label: string }[] = [
  { utcHour: 10, job: "discover", label: "Find new roles" },
  { utcHour: 14, job: "rank", label: "Rank and queue" },
  { utcHour: 15, job: "tailor", label: "Tailor resumes" },
  { utcHour: 18, job: "tailor", label: "Tailor the rest" },
];

export type RunStatus = "done" | "warn" | "failed" | "running" | "upcoming" | "missed" | "unrecorded";

export interface RunCard {
  at: Date;
  /** Missing on cards that are not runs (the user's submit sitting). */
  job?: Job;
  /** A tailor run whose only problem was roles failing the fact check (Needs you lists those roles instead). */
  onlyRoleFailures?: boolean;
  label: string;
  status: RunStatus;
  detail: string;
  error?: string;
  /** When the run really started (a scheduled card's `at` is its slot hour). */
  startedAt?: Date;
  /** Tailor runs: roles whose resume could not be saved (their jobs stay pending until a later collect saves or fails them). */
  unsavedRoles?: string[];
  /** Tailor runs: sending was skipped (spend cap, pause), a problem that no later collect clears. */
  skipped?: boolean;
}

const HOUR = 3_600_000;

/** Midnight UTC of today's Pacific date. The crons' UTC hours are added to it. */
export function pacificDay(now: Date): number {
  const [m, d, y] = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "numeric", day: "numeric" }).format(now).split("/").map(Number);
  return Date.UTC(y, m - 1, d);
}
const num = (v: unknown) => (typeof v === "number" ? v : 0);
type S = Record<string, unknown>;

/** One line of what a run did, from its summary. Also says whether part of it went wrong. */
export function describe(job: Job, s: S | null): { detail: string; warn: boolean; onlyRoleFailures?: boolean; unsavedRoles?: string[]; skipped?: boolean } {
  if (!s) return { detail: "", warn: false };
  if (job === "discover") {
    const scoring = (s.scoring ?? {}) as S;
    const errs = Array.isArray(s.sourceErrors) ? s.sourceErrors.length : 0;
    const parts = [`${num(s.inserted)} new roles`, `${num(scoring.roles)} sent for scoring`];
    if (errs) parts.push(`${errs} ${errs === 1 ? "board" : "boards"} not reached`);
    return { detail: parts.join(", "), warn: errs > 0 };
  }
  if (job === "rank") {
    const batches = Array.isArray(s.batches) ? (s.batches as S[]) : [];
    const scored = batches.reduce((t, b) => t + num(b.scored), 0);
    const pending = batches.some((b) => b.status === "pending");
    return { detail: `${scored} scored, ${num(s.queued)} queued${pending ? ", a batch still scoring" : ""}`, warn: pending };
  }
  const c = (s.collected ?? {}) as S;
  const sub = (s.submitted ?? {}) as S;
  const bad = num(c.failed) + num(c.invalid);
  // Resumes that could not be rendered or saved; their jobs stay pending for the next run.
  // Errors read "<role id>: <message>" and a long collect repeats them, so count roles, not lines.
  const unsavedRoles = [...new Set((Array.isArray(c.errors) ? (c.errors as unknown[]) : []).map((e) => String(e).split(":")[0].trim()))];
  const unsaved = unsavedRoles.length;
  const parts: string[] = [];
  if (num(c.saved)) parts.push(`${num(c.saved)} resumes ready`);
  if (num(c.pending)) parts.push(`${num(c.pending)} ${num(c.pending) === 1 ? "batch" : "batches"} still tailoring`);
  const names = Array.isArray(c.failedRoles) ? (c.failedRoles as string[]) : [];
  if (bad) parts.push(`${bad} failed${names.length ? ` (${names.join("; ")})` : ""}`);
  if (unsaved) parts.push(`${unsaved} could not be saved`);
  if (sub.status === "submitted") parts.push(`${num(sub.roles)} sent to tailor`);
  if (sub.status === "skipped" && sub.reason) parts.push(String(sub.reason));
  if (num(s.retried)) parts.push(`${num(s.retried)} stuck ${num(s.retried) === 1 ? "role" : "roles"} retried`);
  if (!parts.length) parts.push("Nothing to do");
  const skipped = sub.status === "skipped";
  const other = unsaved > 0 || skipped;
  return {
    detail: parts.join(", "),
    warn: bad > 0 || other,
    ...(bad > 0 && !other ? { onlyRoleFailures: true } : {}),
    ...(unsaved ? { unsavedRoles } : {}),
    ...(skipped ? { skipped } : {}),
  };
}

/** Crons stop at 60 seconds, so a run still unfinished after 5 minutes was cut off and never wrote its result. */
export const isCutOff = (r: RunRow, now: Date) => r.ok === null && now.getTime() - Date.parse(r.started_at) > 5 * 60_000;

/** A recorded run as a card. */
function cardFor(row: RunRow, now: Date, at: Date, label: string): RunCard {
  const base = { at, job: row.job, label, startedAt: new Date(row.started_at) };
  if (isCutOff(row, now)) return { ...base, status: "failed", detail: "The run was cut off", error: "It stopped before it could record a result (likely the 60-second time limit)" };
  if (row.ok === null) return { ...base, status: "running", detail: "Running now" };
  if (!row.ok) return { ...base, status: "failed", detail: "The run stopped with an error", error: row.error ?? undefined };
  const d = describe(row.job, row.summary);
  return {
    ...base,
    status: d.warn ? "warn" : "done",
    detail: d.detail,
    ...(d.onlyRoleFailures ? { onlyRoleFailures: true } : {}),
    ...(d.unsavedRoles ? { unsavedRoles: d.unsavedRoles } : {}),
    ...(d.skipped ? { skipped: true } : {}),
  };
}

const NAME: Record<Job, string> = { discover: "Find new roles", rank: "Rank and queue", tailor: "Tailor resumes" };

/**
 * Today's scheduled runs (the Pacific day: every cron falls on it, 2 to 10 AM) matched to what run_log recorded,
 * plus every Run now press, in time order.
 * Vercel Hobby fires a cron within its hour, so the latest run that started in that hour fills its slot.
 * loggingSince is the first run_log row ever; slots before it show as unrecorded, not missed.
 */
export function todayRuns(rows: RunRow[], now: Date, loggingSince: Date | null = null): RunCard[] {
  const day = pacificDay(now);
  const used = new Set<RunRow>();
  const slots = SCHEDULE.map(({ utcHour, job, label }): RunCard => {
    const at = new Date(day + utcHour * HOUR);
    const end = at.getTime() + HOUR;
    const inSlot = rows.filter((r) => r.job === job && Date.parse(r.started_at) >= at.getTime() && Date.parse(r.started_at) < end);
    const row = inSlot.sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))[0];
    if (!row) {
      // Before the run log existed (or before its migration ran), a missing row proves nothing.
      if (now.getTime() >= end && (!loggingSince || loggingSince > at)) return { at, job, label, status: "unrecorded", detail: "Ran before the run log started" };
      if (now.getTime() >= end) return { at, job, label, status: "missed", detail: "Did not run" };
      return { at, job, label, status: "upcoming", detail: now < at ? "Scheduled" : "Starting this hour" };
    }
    inSlot.forEach((r) => used.add(r));
    return cardFor(row, now, at, label);
  });
  const presses = rows
    // Callers fetch from midnight UTC of the Pacific date, which includes the previous Pacific evening.
    .filter((r) => !used.has(r) && pacificDay(new Date(r.started_at)) === day)
    .map((r) => cardFor(r, now, new Date(r.started_at), `${NAME[r.job]} (Run now)`));
  return [...slots, ...presses].sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Resumes sent for tailoring and not collected yet, plus how many of their batches came back. Null when none are pending. */
export async function pendingTailoring(
  db: SupabaseClient,
): Promise<{ count: number; since: Date; total: number; ready: number; failed: number; batches?: string[]; models?: [string, number][]; roles?: string[] } | null> {
  const { data, error } = await db.from("tailoring_jobs").select("created_at, batch_id, model, role_id").eq("status", "pending").order("created_at");
  if (error || !data?.length) return null;
  const batches = [...new Set(data.map((j) => j.batch_id as string))];
  const { data: all } = await db.from("tailoring_jobs").select("status").in("batch_id", batches);
  const n = (st: string[]) => (all ?? []).filter((j) => st.includes(j.status)).length;
  // Which models are writing right now, most used first (a batch can mix them: one per region).
  const models = new Map<string, number>();
  for (const j of data) models.set(j.model ?? "unknown", (models.get(j.model ?? "unknown") ?? 0) + 1);
  return {
    count: data.length, since: new Date(data[0].created_at), total: all?.length || data.length, ready: n(["done"]), failed: n(["invalid", "failed"]),
    batches, models: [...models].sort((a, b) => b[1] - a[1]), roles: data.map((j) => j.role_id as string),
  };
}

/** pg_cron calls the collector every 5 minutes while a job is pending (supabase/collect-schedule.sql). */
export const collectTimes = (now: Date) => {
  const step = 5 * 60_000;
  const last = new Date(Math.floor(now.getTime() / step) * step);
  return { last, next: new Date(last.getTime() + step) };
};

export type TailorState = { status: string; attempt: number; at: Date; error?: string; model?: string };
/** Each role's latest tailoring try, for the Review waiting table. */
export async function tailoringState(db: SupabaseClient, roleIds: string[]): Promise<Map<string, TailorState>> {
  const out = new Map<string, TailorState>();
  if (!roleIds.length) return out;
  const { data } = await db
    .from("tailoring_jobs")
    .select("role_id, status, attempt, created_at, finished_at, errors, model")
    .in("role_id", roleIds)
    .order("attempt", { ascending: false });
  for (const j of data ?? []) {
    // Retry retires old failures but keeps counting attempt numbers; show the try within the current round.
    const live = (data ?? []).filter((x) => x.role_id === j.role_id && x.status !== "retired").length;
    if (out.has(j.role_id)) continue;
    const errs = Array.isArray(j.errors) ? (j.errors as string[]) : [];
    out.set(j.role_id, { status: j.status, attempt: live, at: new Date(j.finished_at ?? j.created_at), error: errs[0], model: j.model ?? undefined });
  }
  return out;
}

/** Adds a later collect to a tailor run's summary, so Run now's follow-up checks stay on its one run_log line. */
export function addCollect(summary: S | null, c: S): S {
  const prev = (summary?.collected ?? {}) as S;
  const sum = (k: string) => num(prev[k]) + num(c[k]);
  const list = (k: string) => [...(Array.isArray(prev[k]) ? prev[k] : []), ...(Array.isArray(c[k]) ? c[k] : [])];
  return {
    ...summary,
    collected: {
      batches: sum("batches"),
      saved: sum("saved"),
      invalid: sum("invalid"),
      failed: sum("failed"),
      costUsd: sum("costUsd"),
      pending: num(c.pending),
      errors: list("errors"),
      failedRoles: list("failedRoles"),
    },
  };
}

/**
 * Adds a collect's results to the tailor run_log lines that sent each batch. Whatever has no sender line
 * (results that could not be saved, batches from runs older than 14 days) goes to `fallbackId`, else the newest tailor line.
 */
export async function attachCollect(db: SupabaseClient, c: CollectSummary, fallbackId?: string): Promise<void> {
  const { data } = await db
    .from("run_log")
    .select("id, summary, started_at")
    .eq("job", "tailor")
    .gte("started_at", new Date(Date.now() - 14 * 86_400_000).toISOString())
    .order("started_at", { ascending: false })
    .limit(200);
  const lines = (data ?? []) as { id: string | number; summary: S | null }[];
  const sender = (batchId: string) => lines.find((l) => ((l.summary?.submitted ?? {}) as S).batchId === batchId)?.id;
  const target = fallbackId ?? (lines[0] ? String(lines[0].id) : undefined);
  const groups = new Map<string, S>();
  const add = (id: string | undefined, part: S) => {
    if (!id) return;
    const prev = groups.get(id);
    groups.set(id, prev ? (addCollect({ collected: prev }, part).collected as S) : part);
  };
  for (const b of c.byBatch) add(String(sender(b.batchId) ?? target), { batches: 1, saved: b.saved, invalid: b.invalid, failed: b.failed, costUsd: b.costUsd, failedRoles: b.failedRoles });
  if (c.errors.length || c.pending) add(target, { errors: c.errors, pending: c.pending });
  for (const [id, part] of groups) {
    const has = num(part.saved) + num(part.failed) + num(part.invalid) + (Array.isArray(part.errors) ? part.errors.length : 0);
    // A line that only learned "still pending" is updated quietly by the pending count alone.
    if (has || id === fallbackId) await extendTailorRun(db, id, async () => part);
  }
}

/** Collects finished tailoring into an existing run_log line. Returns the merged summary. */
export async function extendTailorRun(db: SupabaseClient, id: string, collect: () => Promise<S>): Promise<S> {
  const { data, error } = await db.from("run_log").select("summary").eq("id", id).single();
  if (error) throw new Error(error.message);
  const c = await collect();
  const summary = addCollect(data.summary as S | null, c);
  await db.from("run_log").update({ summary, finished_at: new Date().toISOString() }).eq("id", id);
  // Only checks that collected something message you; Run now polls every 30 seconds.
  if (num(c.saved) + num(c.failed) + num(c.invalid) + (Array.isArray(c.errors) ? c.errors.length : 0) > 0)
    await notify(db, runAlerts("tailor", `${id}:${Date.now()}`, { collected: c }, "update"));
  return summary;
}

const pt = (d: Date) => d.toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });
/** "claude-opus-5-5" -> "Opus 5.5"; other providers' ids stay as they are. */
export const modelName = (m: string) => TAILOR_MODELS.find(([id]) => id === m)?.[1] ?? m;
/** " on Opus 5.5" or " on Opus 5.5 (21) and Haiku 5.5 (2)". */
export function modelWords(models?: [string, number][]): string {
  if (!models?.length) return "";
  if (models.length === 1) return ` on ${modelName(models[0][0])}`;
  const parts = models.map(([m, n]) => `${modelName(m)} (${n})`);
  return ` on ${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
/** One line for a batch in flight, e.g. "Tailoring 4 resumes · sent 6:04 PM · 0 of 4 ready · checking every 5 min, last 6:10 PM, next ~6:15 PM". */
export function busyLine(b: NonNullable<Awaited<ReturnType<typeof pendingTailoring>>>, now = new Date()): string {
  const { last, next } = collectTimes(now);
  const checked = last > b.since ? `last ${pt(last)}, ` : "";
  return `Tailoring ${b.count === 1 ? "1 resume" : `${b.count} resumes`}${modelWords(b.models)} · sent ${pt(b.since)} · ${b.ready} of ${b.total} ready${
    b.failed ? `, ${b.failed} failed` : ""
  } · checking every 5 min, ${checked}next ~${pt(next)}`;
}

/**
 * Live progress of the resumes out right now: finished requests as the AI provider counts them (Claude reports this
 * while a batch runs), falling back to what is already saved here. Null when nothing is out.
 */
export async function liveTailoringProgress(
  deps: { tailorer: { progress?(batchId: string): Promise<{ done: number; failed: number; total: number; ended: boolean } | null> } | null },
  db: SupabaseClient,
): Promise<{ done: number; failed: number; total: number; saved: number; live: boolean; ended: boolean } | null> {
  const busy = await pendingTailoring(db).catch(() => null);
  if (!busy) return null;
  let done = 0, failed = 0, total = 0, live = !!deps.tailorer?.progress, ended = true;
  for (const id of busy.batches ?? []) {
    const p = await deps.tailorer?.progress?.(id).catch(() => null);
    if (!p) {
      live = false;
      break;
    }
    done += p.done;
    failed += p.failed;
    total += p.total;
    ended &&= p.ended;
  }
  if (!live) return { done: busy.ready, failed: busy.failed, total: busy.total, saved: busy.ready, live: false, ended: false };
  return { done, failed, total: Math.max(total, busy.total), saved: busy.ready, live: true, ended };
}
