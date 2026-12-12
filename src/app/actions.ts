"use server";
import { KEY_WORDS, keyTarget, PROVIDER_NAME, PROVIDERS as KEY_PROVIDERS, testKey, type Provider } from "@/lib/ai/keys";
import { keyLooksValid, saveEnvToVercel } from "@/lib/ai/vercel-env";
import { revalidatePath } from "next/cache";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { draft } from "@/lib/ai/draft";
import { SupabaseStore } from "@/lib/discovery/store-supabase";
import { STAGES } from "@/lib/tracking/loop-db";
import { extractSourceText, MAX_SOURCE_BYTES } from "@/lib/tailoring/extract";
import { parseMaster, parseRoles, parseTemplate } from "@/lib/tailoring/sources";
import { compilePrompt, excludedSections, DEFAULT_PROMPT, MAX_PROMPT_CHARS } from "@/lib/tailoring/prompt-graph";
import { TAILOR_PROMPT_VERSION } from "@/lib/tailoring/prompt";
import { isTailorModel } from "@/lib/domain";
import { checkWhyDraft, context, FOLLOW_UP_SYSTEM, PREP_SYSTEM, THANK_YOU_SYSTEM, WHY_SYSTEM } from "@/lib/tracking/prompts";
import { reviewStore } from "@/lib/review/server";
import { QUEUE_PARTS, queueParts, type QueuePart } from "@/lib/review/queue";
import { attachCollect, describe, liveTailoringProgress, logRun } from "@/lib/runs";
import { PRESETS, WIDGET_KEYS } from "@/lib/dashboard-widgets";
import { approvalMax, LIMITS } from "@/lib/settings";
import { bulkApprove, bulkMessage, parsePicks } from "@/lib/review/approval";
import { AI_PROVIDERS, type AiProvider } from "@/lib/gemini";
import { ALERT_EVENTS, applicationName, linkAndTest, notify, roleName } from "@/lib/telegram";
import { getSupabase } from "@/lib/supabase";
import { productionDeps } from "@/lib/discovery/cron";
import { addHiringCafeFind, runDiscover, runRank } from "@/lib/discovery/pipeline";
import { importExtract } from "@/lib/intake/run";
import { submitTailoringNow, tailoringDeps } from "@/lib/tailoring/cron";
import {
  type CollectSummary,
  resetStuckRoles,
  runTailorCollect,
  stopTailoring,
  runTailorSubmit,
} from "@/lib/tailoring/pipeline";

// The user's own actions. Only the password-protected screens call these; Muse and the extension never do.
function store() {
  const s = reviewStore();
  if (!s) throw new Error("Database is not configured");
  return s;
}
/** What a button press tells the user, shown as a toast by ActionForm. */
export type ActionResult = {
  ok: boolean;
  message: string;
  tailorRun?: { id: string; pending: number };
  /** A skip that can be taken back: the toast offers Undo (or U) for a few seconds. */
  undo?: { roleId: string };
};
// Errors come back as a result, not a throw: Next hides thrown messages in production and shows its error page instead.
async function attempt(fn: () => Promise<string>): Promise<ActionResult> {
  try {
    return { ok: true, message: await fn() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
const field = (fd: FormData, k: string) => {
  const v = fd.get(k);
  if (typeof v !== "string" || !v) throw new Error(`missing ${k}`);
  return v;
};
/** An optional text field: "" when missing or a file. */
const optional = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};

/** One Telegram message for a status change you made. The minute in the key lets a later change of the same kind send again. */
async function statusAlert(kind: string, id: string, text: (name: string) => string, byRole = false) {
  const db = getSupabase();
  if (!db) return;
  const name = await (byRole ? roleName(db, id) : applicationName(db, id));
  await notify(db, [{ event: "progress", key: `status:${kind}:${id}:${new Date().toISOString().slice(0, 16)}`, text: text(name), path: kind === "skipped" ? "/review" : "/apply" }]);
}

export async function approveAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    await store().approve(
      field(fd, "roleId"),
      field(fd, "resumeId"),
      field(fd, "pdfSha256"),
    );
    await statusAlert("approved", field(fd, "roleId"), (n) => `Approved: ${n}. It's in your Submit sitting.`, true);
    revalidatePath("/review");
    revalidatePath("/apply");
    return "Approved. It's in your Submit sitting.";
  });
}

/** Review table: approve the ticked resumes. The server re-reads the queue and the threshold; over-threshold resumes are left for their own Approve. */
export async function bulkApproveAction(fd: FormData): Promise<ActionResult> {
  try {
    const db = getSupabase();
    // Sample mode has made-up ids (role_1, res_1); the database only has uuids.
    const picks = parsePicks(fd.getAll("pick"), db ? UUID : /^[\w-]{1,64}$/);
    const r = await bulkApprove(store(), picks, await approvalMax(db));
    if (r.approved.length) {
      await notify(db, [{ event: "progress", key: `status:approved-bulk:${new Date().toISOString().slice(0, 16)}`, text: `Approved ${r.approved.length}: ${r.approved.map((i) => i.company).join(", ")}. In your Submit sitting.`, path: "/apply" }]);
      revalidatePath("/review");
      revalidatePath("/apply");
    }
    return { ok: r.approved.length > 0 && !r.failed.length, message: bulkMessage(r) };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function skipAction(fd: FormData): Promise<ActionResult> {
  const roleId = optional(fd, "roleId");
  const r = await attempt(async () => {
    await store().skip(field(fd, "roleId"));
    await statusAlert("skipped", roleId, (n) => `Skipped: ${n}.`, true);
    revalidatePath("/review");
    return "Skipped. Showing the next role.";
  });
  return r.ok ? { ...r, undo: { roleId } } : r;
}

/** Undo on the skip toast: the role goes back to the queue where it was (within an hour of the skip). */
export async function unskipAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    await store().unskip(field(fd, "roleId"));
    revalidatePath("/review");
    return "Skip undone. The role is back in the queue.";
  });
}

/** Review: throw out this draft and send the role to the chosen provider now. Refused once the resume is approved. */
export async function retailorAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const roleId = field(fd, "roleId");
    const provider = field(fd, "provider") as AiProvider;
    if (!AI_PROVIDERS.includes(provider)) throw new Error("unknown AI provider");
    const deps = tailoringDeps(provider);
    const db = getSupabase();
    if (!deps || !db) throw new Error("Database is not configured");
    await store().retailor(roleId);
    const r = await logRun(db, "tailor", async () => ({ submitted: await runTailorSubmit(deps, [roleId]), provider }));
    revalidatePath("/review");
    const sub = (r as { submitted?: { status?: string; reason?: string } }).submitted;
    if (sub?.status === "skipped") return `Draft thrown out, but tailoring did not start: ${sub.reason}. It is retried with the next run.`;
    return `Draft thrown out and sent to ${provider === "auto" ? "the usual provider order" : provider}. The new resume appears here when it is collected.`;
  });
}

export async function submittedAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    await store().markSubmitted(field(fd, "applicationId"));
    await statusAlert("submitted", field(fd, "applicationId"), (n) => `Submitted: ${n}.`);
    revalidatePath("/apply");
    return "Marked submitted. Watching your mailbox for the receipt for 48 hours.";
  });
}

export async function handOffAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    await store().handOffToMuse(field(fd, "applicationId"));
    await statusAlert("muse", field(fd, "applicationId"), (n) => `Handed to Muse: ${n}.`);
    revalidatePath("/apply");
    return "Handed to Muse. Ask Muse to submit it.";
  });
}

export async function takeBackAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    await store().takeBackFromMuse(field(fd, "applicationId"));
    await statusAlert("taken-back", field(fd, "applicationId"), (n) => `Taken back from Muse: ${n}.`);
    revalidatePath("/apply");
    return "Taken back. It's yours to submit again.";
  });
}

/** Submit sitting: hand every application still yours to Muse in one go. */
export async function handAllToMuseAction(): Promise<ActionResult> {
  return attempt(async () => {
    const s = store();
    let n = 0;
    for (const i of await s.readyToApply())
      if (!i.handedToMuse && i.applicationId) {
        await s.handOffToMuse(i.applicationId);
        n++;
      }
    revalidatePath("/apply");
    const db = getSupabase();
    if (n && db) await notify(db, [{ event: "progress", key: `status:muse-all:${new Date().toISOString().slice(0, 16)}`, text: `Handed ${n} applications to Muse.`, path: "/apply" }]);
    return `Handed ${n} to Muse. Ask Muse to submit them.`;
  });
}

/** Runs > Run now: the same job the cron runs, now. Rank also starts tailoring, as the 6 AM run does. */
export async function runNowAction(fd: FormData): Promise<ActionResult> {
  const job = fd.get("job");
  if (job === "tailor") return tailorNowAction();
  return attempt(async () => {
    const db = getSupabase();
    const deps = productionDeps();
    if (!db || !deps) throw new Error("Database is not configured");
    let msg: string;
    if (job === "discover") {
      const r = await logRun(db, "discover", () => runDiscover(deps));
      msg = `Find new roles: ${describe("discover", r as unknown as Record<string, unknown>).detail}`;
    } else if (job === "rank") {
      const r = await logRun(db, "rank", () => runRank(deps));
      msg = `Rank and queue: ${describe("rank", r as unknown as Record<string, unknown>).detail}`;
      if (r.queued > 0) {
        await submitTailoringNow();
        msg += ", tailoring started";
      }
    } else throw new Error(`unknown job ${job}`);
    revalidatePath("/runs");
    revalidatePath("/settings");
    revalidatePath("/");
    return msg;
  });
}

/**
 * Tailor now (Runs and Today's Retry now): collects finished resumes and sends roles that still need one, as one run_log line.
 * The button then calls this again with that line's runId until the batches it waits on are collected; those checks
 * add to the same line instead of logging new ones. A press also gives roles that used both tries a fresh start.
 */
export async function tailorNowAction(fd?: FormData): Promise<ActionResult> {
  let tailorRun: { id: string; pending: number } | undefined;
  const res = await attempt(async () => {
    const deps = tailoringDeps();
    const db = getSupabase();
    if (!deps || !db) throw new Error("Database is not configured");
    const runId = fd?.get("runId");
    let id = typeof runId === "string" ? runId : "";
    // Collect first, so roles whose try just failed can be sent again; each batch's results then go on the line that sent it.
    // A new press records its line before collecting, so a collect that fails or runs out of time still shows on Run health.
    let collected: CollectSummary | undefined;
    let summary: Record<string, unknown> = {};
    try {
      if (id) collected = await runTailorCollect(deps);
      else
        summary = await logRun(
          db,
          "tailor",
          async () => {
            collected = await runTailorCollect(deps);
            return { retried: await resetStuckRoles(deps), submitted: await runTailorSubmit(deps) };
          },
          (x) => (id = x),
        );
    } finally {
      // Even if sending failed after the collect, the collected resumes still go on their runs.
      if (collected) await attachCollect(db, collected, id || undefined);
    }
    summary = { ...summary, collected };
    revalidatePath("/");
    revalidatePath("/runs");
    revalidatePath("/settings");
    revalidatePath("/review");
    // Wait while any job is still pending: batches still running, the one this press sent, and results that failed to save.
    const pending = (await deps.store.pendingBatchIds()).length;
    if (id && pending > 0) tailorRun = { id, pending };
    return `Tailor resumes: ${describe("tailor", summary).detail}`;
  });
  return res.ok && tailorRun ? { ...res, tailorRun } : res;
}

const saved = (what: string) => `${what} saved. Used from the next run.`;

/** Settings: the daily limits and spend cap. */
export async function saveLimitsAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = getSupabase();
    if (!db) throw new Error("Database is not configured");
    const row: Record<string, number> = {};
    for (const [k, label, min, max] of LIMITS) {
      if (k === "weekly_interview_target" && !fd.has(k)) continue;
      const n = Number(fd.get(k));
      if (!Number.isInteger(n) || n < min || n > max)
        throw new Error(
          `${label} must be a whole number from ${min} to ${max}`,
        );
      row[k] = n;
    }
    // The tailoring throttle must stay at or under the cap (database check).
    const { data } = await db
      .from("app_settings")
      .select("tailoring_throttle_usd")
      .single();
    row.tailoring_throttle_usd = Math.min(
      Number(data?.tailoring_throttle_usd ?? 75),
      row.monthly_spend_cap_usd,
    );
    const { error } = await db.from("app_settings").update(row).eq("id", true);
    if (error) throw new Error(error.message);
    revalidatePath("/settings");
    revalidatePath("/report");
    return saved("Limits");
  });
}

/** Settings: which Telegram alerts are on. Unticked boxes go into alerts_off. */
export async function saveAlertsAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = getSupabase();
    if (!db) throw new Error("Database is not configured");
    const off = ALERT_EVENTS.filter((e) => fd.get(e) !== "on");
    const { error } = await db
      .from("app_settings")
      .update({ alerts_off: off })
      .eq("id", true);
    if (error) throw new Error(error.message);
    revalidatePath("/settings");
    return "Alerts saved.";
  });
}

/** Settings: Today's widget order (position boxes) and which are shown, or a one-tap preset. */
export async function saveDashboardAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = getSupabase();
    if (!db) throw new Error("Database is not configured");
    const preset = fd.get("preset") as keyof typeof PRESETS | null;
    let row: { dashboard_hidden: string[]; dashboard_order?: string[] };
    if (preset) {
      if (!(preset in PRESETS)) throw new Error("unknown layout");
      const shown = new Set<string>(PRESETS[preset][1]);
      row = { dashboard_hidden: WIDGET_KEYS.filter((k) => !shown.has(k)) };
    } else {
      const pos = (k: string) => Number(fd.get(`pos_${k}`)) || 99;
      row = {
        dashboard_order: [...WIDGET_KEYS].sort((a, b) => pos(a) - pos(b)),
        dashboard_hidden: WIDGET_KEYS.filter(
          (k) => fd.get(`show_${k}`) !== "on",
        ),
      };
    }
    const { error } = await db.from("app_settings").update(row).eq("id", true);
    if (error) throw new Error(error.message);
    revalidatePath("/settings");
    revalidatePath("/");
    return preset
      ? `${PRESETS[preset][0]} layout saved.`
      : saved("Dashboard layout");
  });
}

/** Settings > AI models: the default and per-job provider, and the credit pools. Batches already sent are collected as before. */
export async function saveProviderAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = getSupabase();
    if (!db) throw new Error("Database is not configured");
    const route = (k: string, allowEmpty: boolean) => {
      const v = optional(fd, k);
      if (allowEmpty && v === "") return null;
      if (!AI_PROVIDERS.includes(v as AiProvider)) throw new Error(`unknown AI provider for ${k}`);
      return v;
    };
    const credit = (p: string) => {
      const v = optional(fd, `credit_${p}_usd`).trim();
      if (!v) return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 10_000) throw new Error(`Credit for ${p} must be between 0 and 10,000`);
      return Math.round(n * 100) / 100;
    };
    const { error } = await db
      .from("app_settings")
      .update({
        ai_provider: route("ai_provider", false),
        score_provider: route("score_provider", true),
        tailor_provider: route("tailor_provider", true),
        draft_provider: route("draft_provider", true),
        credit_claude_usd: credit("claude"),
        credit_openai_usd: credit("openai"),
        credit_gemini_usd: credit("gemini"),
      })
      .eq("id", true);
    if (error) throw new Error(error.message);
    revalidatePath("/settings");
    return saved("AI models");
  });
}

/** Settings > AI models: asks the provider's free model list whether the key in Vercel works. The key never leaves the server. */
export async function testKeyAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const p = field(fd, "provider") as Provider;
    if (!KEY_PROVIDERS.includes(p)) throw new Error("unknown provider");
    const r = await testKey(p);
    if (r !== "works") throw new Error(`${PROVIDER_NAME[p]}: ${KEY_WORDS[r]}.`);
    return `${PROVIDER_NAME[p]}: ${KEY_WORDS[r]}.`;
  });
}

/**
 * Settings > AI models > Change a key. The key is shape-checked, then tried against the provider's free model list,
 * and only a working key is written to Vercel (sensitive, encrypted) before production rebuilds. Never stored in the
 * database, logged, or sent back to the browser; the reply shows only its last 4 characters.
 */
export async function saveApiKeyAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const p = field(fd, "provider") as Provider;
    if (!KEY_PROVIDERS.includes(p)) throw new Error("unknown provider");
    const key = String(fd.get("key") ?? "").trim();
    if (!keyLooksValid(p, key))
      throw new Error(`That doesn't look like a ${PROVIDER_NAME[p]} key (${p === "claude" ? "sk-ant-…" : p === "openai" ? "sk-…" : "AIza…"}). Nothing was saved.`);
    const check = await testKey(p, fetch, key);
    if (check === "invalid" || check === "unreachable") throw new Error(`${PROVIDER_NAME[p]}: ${KEY_WORDS[check]}. Nothing was saved.`);
    const { redeployed } = await saveEnvToVercel(keyTarget(p), key);
    const tail = key.slice(-4);
    const note = check === "quota" ? " It works but is out of quota or credits right now." : "";
    return redeployed
      ? `${PROVIDER_NAME[p]} key …${tail} saved in Vercel. The app is redeploying and uses it in about a minute.${note}`
      : `${PROVIDER_NAME[p]} key …${tail} saved in Vercel. Redeploy the app in Vercel to start using it.${note}`;
  });
}

const ROLE_ID = /^[0-9a-f-]{36}$/i;
const todayPacific = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

/** Inbox: send uploaded roles (filtered or skipped ones too) to today's review queue, recorded as yours. */
export async function queueRolesAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const ids = fd.getAll("roleId").filter((v): v is string => typeof v === "string" && ROLE_ID.test(v)).slice(0, 500);
    if (!ids.length) throw new Error("No role to send");
    const date = todayPacific();
    let done = 0;
    const errors: string[] = [];
    for (const id of ids) {
      const { error } = await db.rpc("user_queue_role", { p_role: id, p_date: date });
      if (error) errors.push(error.message);
      else done++;
    }
    revalidatePath("/inbox");
    revalidatePath("/review");
    if (!done) throw new Error(errors[0] ?? "Nothing sent");
    return `${done === 1 ? "Role" : `${done} roles`} sent to Review.${errors.length ? ` ${errors.length} were already there.` : ""} Tailor ${done === 1 ? "it" : "them"} from Review.`;
  });
}

/** Inbox: skip a new uploaded role. It stays in the upload's list, marked Skipped, and can still be sent to Review. */
export async function dismissRoleAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const id = field(fd, "roleId");
    if (!ROLE_ID.test(id)) throw new Error("unknown role");
    const { error } = await db.rpc("user_dismiss_role", { p_role: id });
    if (error) throw new Error(error.message);
    revalidatePath("/inbox");
    return "Skipped.";
  });
}

/** Review: tailor one role now (the same job as Tailor now, for this role only). */
export async function tailorRoleAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const id = field(fd, "roleId");
    if (!ROLE_ID.test(id)) throw new Error("unknown role");
    const deps = tailoringDeps();
    const db = getSupabase();
    if (!deps || !db) throw new Error("Database is not configured");
    const r = await logRun(db, "tailor", async () => ({ submitted: await runTailorSubmit(deps, [id]) }));
    revalidatePath("/review");
    const s = (r as { submitted?: { status?: string; reason?: string } }).submitted;
    if (s?.status === "skipped") throw new Error(`Not sent: ${s.reason}`);
    if (s?.status === "nothing_to_do") throw new Error("Not sent: it already has a resume, is being tailored, or used all its tries");
    return "Sent for tailoring. The progress bar fills as resumes come back.";
  });
}

/** Review: stop everything that is tailoring now. Finished resumes still land; the rest are set aside without using a try. */
export async function stopTailoringAction(): Promise<ActionResult> {
  return attempt(async () => {
    const deps = tailoringDeps();
    const db = getSupabase();
    if (!deps || !db) throw new Error("Database is not configured");
    const n = await stopTailoring(deps);
    const c = await runTailorCollect(deps).catch(() => null);
    if (c && c.saved + c.failed + c.invalid > 0) await attachCollect(db, c).catch(() => undefined);
    revalidatePath("/review");
    revalidatePath("/");
    return n ? `Stopped ${n === 1 ? "1 batch" : `${n} batches`}. Resumes already written will still show up.` : "Nothing was tailoring.";
  });
}

/**
 * Review, while resumes are out: fetch whatever has finished and save it (safe beside the 5-minute job: each result
 * is claimed before it is saved). Sends nothing new. Returns live counts for the progress bar.
 */
export async function collectTailoringAction(): Promise<{ saved: number; pending: boolean; done: number; failed: number; total: number } | null> {
  const deps = tailoringDeps();
  const db = getSupabase();
  if (!deps || !db) return null;
  const c = await runTailorCollect(deps).catch(() => null);
  if (c && c.saved + c.failed + c.invalid > 0) {
    await attachCollect(db, c).catch(() => undefined);
    revalidatePath("/review");
  }
  const live = await liveTailoringProgress(deps, db);
  return { saved: c?.saved ?? 0, pending: !!live, done: live?.done ?? 0, failed: live?.failed ?? 0, total: live?.total ?? 0 };
}

const ANSWER_STATUSES = ["open", "confirmed", "confirmed_no_numbers", "partial"] as const;
const ANSWER_USE = ["resume", "form", "both"] as const;

/** Library > Sources > Answer bank: edit one standing answer. Forms and tailoring read it from the next run. */
export async function updateAnswerAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const id = field(fd, "id");
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("unknown answer");
    const status = field(fd, "status");
    const use_in = field(fd, "use_in");
    if (!(ANSWER_STATUSES as readonly string[]).includes(status) || !(ANSWER_USE as readonly string[]).includes(use_in))
      throw new Error("unknown status");
    const answer = optional(fd, "answer").trim().slice(0, 4000) || null;
    const detail = optional(fd, "detail").trim().slice(0, 2000) || null;
    if (status !== "open" && !answer) throw new Error("Write an answer, or set the status to Open");
    const { data, error } = await db
      .from("answer_bank")
      .update({ answer, detail, status, use_in, confirmed_at: status === "open" ? null : new Date().toISOString() })
      .eq("id", id)
      .select("question_key");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error("That answer no longer exists");
    revalidatePath("/resumes");
    return "Answer saved. Used from the next form fill and tailoring run.";
  });
}

/** Agreed per-slot rules: master 2 wins conflicts; master 1's sole facts get flagged; master 3 never carries numbers. */
const SLOT_RULES: Record<number, { precedence: number; flag_sole_facts: boolean; no_numbers: boolean }> = {
  1: { precedence: 2, flag_sole_facts: true, no_numbers: false },
  2: { precedence: 1, flag_sole_facts: false, no_numbers: false },
  3: { precedence: 3, flag_sole_facts: false, no_numbers: true },
};

/**
 * Library > Sources: upload the template or a master (PDF, .txt or .md). The text is extracted and checked here,
 * the file kept in the private resume-sources bucket, and the slot's text replaced. Tailoring reads it from the next run.
 */
export async function uploadSourceAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const kind = field(fd, "kind");
    const slot = Number(field(fd, "slot"));
    if (!(kind === "template" && slot === 1) && !(kind === "master" && [1, 2, 3].includes(slot))) throw new Error("unknown slot");
    const file = fd.get("file");
    if (!(file instanceof File) || file.size === 0) throw new Error("Choose a file first");
    if (file.size > MAX_SOURCE_BYTES) throw new Error("Keep the file under 5 MB");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const text = (await extractSourceText(file.name, bytes)).trim();
    const lines = text.split("\n").length;
    if (lines < 10) throw new Error(`Only ${lines} lines of text came out of ${file.name}. If it is a scanned PDF, export it from the original document instead.`);
    let found = "";
    if (kind === "template") {
      const t = parseTemplate(text);
      found = `name ${t.name}`;
    } else {
      const roles = parseRoles(parseMaster({ slot: slot as 1 | 2 | 3, text, precedence: SLOT_RULES[slot].precedence })).length;
      if (slot === 2 && roles === 0)
        throw new Error('Master 2 leads every resume, so it needs job headers like "Senior PM | Company  Sep 2021 - Present". None were found; nothing was saved.');
      found = `${roles} job header${roles === 1 ? "" : "s"}`;
    }
    const sha = createHash("sha256").update(text).digest("hex");
    const ext = file.name.toLowerCase().slice(file.name.lastIndexOf("."));
    const path = `${kind}-${slot}/${sha.slice(0, 16)}${ext}`;
    const up = await db.storage.from("resume-sources").upload(path, bytes, { contentType: file.type || "application/octet-stream", upsert: true });
    if (up.error) throw new Error(up.error.message);
    const label = optional(fd, "label").trim().slice(0, 80) || null;
    const { data: existing } = await db.from("resume_sources").select("id").eq("kind", kind).eq("slot", slot).maybeSingle();
    const row = { content_text: text, content_sha256: sha, storage_path: path, ...(label ? { label } : {}), notes: `Uploaded ${file.name}` };
    const { error } = existing
      ? await db.from("resume_sources").update(row).eq("id", existing.id)
      : await db.from("resume_sources").insert({ kind, slot, label: label ?? (kind === "template" ? "Resume template" : `Master ${slot}`), ...(kind === "master" ? SLOT_RULES[slot] : {}), ...row });
    if (error) throw new Error(error.message);
    revalidatePath("/resumes");
    return `${kind === "template" ? "Template" : `Master ${slot}`} saved: ${lines} lines, ${found}. Used from the next tailoring run.`;
  });
}

/** Settings: a new version of the standing tailoring instructions (empty clears them). Used from the next tailoring batch. */
export async function saveInstructionsAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = getSupabase();
    if (!db) throw new Error("Database is not configured");
    const body = optional(fd, "body").trim();
    if (body.length > 4000) throw new Error("Keep instructions under 4,000 characters");
    const { error } = await db.from("tailor_instructions").insert({ body });
    if (error) throw new Error(error.message);
    revalidatePath("/settings");
    return body ? "Instructions saved as a new version. Used from the next tailoring batch." : "Instructions cleared.";
  });
}

/** Settings: send a Telegram test, or (relink) pick the chat that last messaged the bot first. */
export async function telegramTestAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = getSupabase();
    if (!db) throw new Error("Database is not configured");
    const linked = await linkAndTest(db, fd.get("relink") === "1");
    revalidatePath("/settings");
    return linked
      ? `Linked ${linked} and sent a test. Check Telegram.`
      : "Test sent. Check Telegram.";
  });
}

/**
 * Clears the queue, in the parts Saran ticks: waiting roles (no resume yet), roles ready to review (a draft
 * resume), and roles whose tailoring batch is still running. Each is dropped, never deleted; its failed tries are
 * removed and its draft resumes become Skipped. Running batches can't be cancelled at the provider, so their jobs
 * stay pending: collecting them still records the real spend, and the resumes land on dropped roles Review never shows.
 * Approved roles, applications, interviews, scores and run history are not touched. Needs the word CLEAR typed.
 */
export async function clearQueueAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    if (String(fd.get("confirm") ?? "").trim().toUpperCase() !== "CLEAR") throw new Error("Type CLEAR to confirm. Nothing was changed.");
    // The Settings form sends parts=1 plus a box per part; Review's one-click form means the whole queue.
    const want = new Set(fd.has("parts") ? QUEUE_PARTS.filter((k) => fd.get(k) === "on") : QUEUE_PARTS);
    if (!want.size) throw new Error("Tick at least one part of the queue to clear. Nothing was changed.");
    const db = getSupabase();
    if (!db) throw new Error("Database is not configured");
    const parts = await queueParts(db);
    const drop = QUEUE_PARTS.filter((k) => want.has(k)).flatMap((k) => parts[k]);
    if (!drop.length) return "Nothing in those parts of the queue.";
    const steps = [
      ["remove finished-but-failed tailoring tries", () => db.from("tailoring_jobs").delete().in("role_id", drop).not("status", "in", "(done,pending)")],
      ["skip draft resumes", () => db.from("tailored_resumes").update({ status: "rejected" }).in("role_id", drop).eq("status", "draft")],
      ["drop queued roles", () => db.from("roles").update({ status: "dropped", queue_rank: null }).in("id", drop)],
    ] as const;
    for (const [what, run] of steps) {
      const { error: e } = await run();
      if (e) throw new Error(`${what}: ${e.message}`);
    }
    revalidatePath("/", "layout");
    const count = (k: QueuePart, word: string) => (want.has(k) ? `${parts[k].length} ${word}` : "");
    const said = [count("waiting", "waiting"), count("ready", "ready to review"), count("batches", "with a running batch")].filter(Boolean).join(", ");
    return `Dropped ${drop.length} ${drop.length === 1 ? "role" : "roles"} (${said}). The next queue is built at 6:00 AM Pacific.`;
  });
}

/** A role you found on HiringCafe: read from the employer's own board, tagged HiringCafe, scored and queued first. */
export async function addHiringCafeAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const deps = productionDeps();
    if (!deps) throw new Error("Database is not configured");
    const r = await addHiringCafeFind(deps, field(fd, "url"));
    revalidatePath("/inbox");
    const name = `${r.title} at ${r.company}`;
    if (r.result === "exists") return `${name} is already in the app.`;
    if (r.filtered) return `${name} added, but held back by your rules (${r.filtered.replace(/_/g, " ")}). Its company's board is now read every day.`;
    return `${name} ${r.result === "added" ? "added" : "moved up"}: scored in the next 2 AM run and shown first in the queue. Its company's board is now read every day.`;
  });
}

/** A HiringCafe extract (CSV or markdown), uploaded as a file or pasted, from the Inbox. Recorded as a batch you can look back at. */
export async function importExtractAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const deps = productionDeps();
    const db = getSupabase();
    if (!deps || !db) throw new Error("Database is not configured");
    const file = fd.get("file");
    const pasted = optional(fd, "text");
    let text = pasted;
    let name: string | null = null;
    if (file instanceof File && file.size) {
      if (file.size > 900_000) throw new Error("File is over 900 KB: split it");
      text = await file.text();
      name = file.name;
    }
    if (!text.trim()) throw new Error("Choose a file or paste the extract");
    const r = await importExtract(deps, db, text, "user", name);
    revalidatePath("/inbox");
    revalidatePath("/");
    const next = r.scoring?.batchId ? " Scoring started; scored roles join today's queue and get tailored." : r.counts.added ? ` ${r.scoring?.note ?? "Scored in the next run."}` : "";
    return r.summary + next;
  });
}

export async function firstDraftAction(): Promise<ActionResult> {
  return attempt(async () => {
    const db = getSupabase();
    if (!db) throw Error("Database unavailable");
    const {error} = await db.rpc("queue_first_v2_role");
    if (error) throw Error(error.message);
    const run = await submitTailoringNow();
    revalidatePath("/review");
    return run?.submitted.status === "submitted" ? "First v2 draft requested. Review will show the checked PDF." : run?.submitted.reason ?? "Check the queued role and run history.";
  });
}

/** Manual Gmail fallback for the same matcher used by the read-only Chrome integration. */
export async function matchReceiptAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const {matchConfirmations} = await import("@/lib/tracking/match");
    const {pendingConfirmations, recordConfirmation, usedReceipts} = await import("@/lib/tracking/supabase");
    const db = getSupabase();
    if (!db) throw Error("Database unavailable");
    const url = new URL(field(fd,"link"));
    const id = url.hash.match(/^#(?:all|inbox)\/([a-f0-9]{12,32})$/i)?.[1];
    if (url.origin !== "https://mail.google.com" || !id) throw Error("Enter the Gmail message link with its hexadecimal message ID.");
    if ((await usedReceipts(db,[id])).size) return "This receipt is already recorded.";
    const date = Date.parse(field(fd,"received"));
    if (!Number.isFinite(date) || date > Date.now()) throw Error("Check the receipt date and time zone.");
    const mail = {id, date, subject: field(fd,"subject").slice(0,300), snippet: field(fd,"excerpt").slice(0,500), from:""};
    const pending = await pendingConfirmations(db);
    const [match] = matchConfirmations(pending,[mail]);
    if (!match) throw Error("No unique submitted application matches this receipt.");
    await recordConfirmation(db,match);
    revalidatePath("/report");
    const role = pending.find(p => p.applicationId === match.applicationId)!;
    return `Receipt confirmed for ${role.company} · ${role.title}.`;
  });
}

// ---------------------------------------------------------------------------
// Track: status after Submit, mail suggestions, follow-ups, interview rounds, offers.
// ---------------------------------------------------------------------------
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (fd: FormData, k: string) => {
  const v = field(fd, k);
  if (!UUID.test(v)) throw new Error(`${k} is not a valid id`);
  return v;
};
const TRACK_STATUSES = ["confirmed", "interview", "offer", "rejected", "withdrawn"];

async function db_(): Promise<SupabaseClient> {
  const db = getSupabase();
  if (!db) throw new Error("Database is not configured");
  return db;
}

/** Track: move an application after Submit (recorded as yours). */
export async function trackStatusAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const status = field(fd, "status");
    if (!TRACK_STATUSES.includes(status)) throw new Error("unknown status");
    const note = optional(fd, "note").trim().slice(0, 500) || null;
    const { error } = await db.rpc("user_update_tracking", { p_application: uuid(fd, "applicationId"), p_status: status, p_note: note });
    if (error) throw new Error(error.message);
    revalidatePath("/track");
    return `Marked ${status}.`;
  });
}

/** Track: a mail suggestion confirmed (moves the application) or dismissed (nothing changes). */
export async function suggestionAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const id = Number(field(fd, "id"));
    const accept = field(fd, "decision") === "accept";
    const { data: s, error } = await db.from("email_suggestions").select("application_id, kind, subject, status").eq("id", id).single();
    if (error || !s || s.status !== "open") throw new Error("That suggestion is already handled");
    if (accept) {
      const status = s.kind === "rejection" ? "rejected" : s.kind;
      const r = await db.rpc("user_update_tracking", { p_application: s.application_id, p_status: status, p_note: `from email: ${s.subject}`.slice(0, 300) });
      if (r.error) throw new Error(r.error.message);
    }
    await db.from("email_suggestions").update({ status: accept ? "accepted" : "dismissed" }).eq("id", id);
    revalidatePath("/track");
    revalidatePath("/");
    return accept ? "Confirmed and updated." : "Dismissed. Nothing changed.";
  });
}

async function roleContext(db: SupabaseClient, applicationId: string) {
  const { data, error } = await db.from("applications").select("role_id, roles(company, title, jd_text)").eq("id", applicationId).single();
  if (error || !data) throw new Error("Application not found");
  const role = data.roles as unknown as { company: string; title: string; jd_text: string | null };
  const masters = await new SupabaseStore(db).getMastersText();
  if (!masters.trim()) throw new Error("Fill at least one master resume first: drafts use only your masters.");
  return { roleId: data.role_id as string, company: role.company, title: role.title, jdText: role.jd_text ?? "", masters };
}

/**
 * Review and Apply: draft the "Why <company>" answer the tailoring check left out, with the Drafts model, from the job
 * post and masters only. Saved on the resume (the extension and Muse read it there) only if it passes checkWhyDraft.
 */
export async function whyDraftAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const roleId = uuid(fd, "roleId");
    const resumeId = uuid(fd, "resumeId");
    const { data: role, error } = await db.from("roles").select("company, title, jd_text").eq("id", roleId).single();
    if (error || !role) throw new Error("Role not found");
    const masters = await new SupabaseStore(db).getMastersText();
    if (!masters.trim()) throw new Error("Fill at least one master resume first: drafts use only your masters.");
    const c = { roleId, company: role.company as string, title: role.title as string, jdText: (role.jd_text as string | null) ?? "", masters };
    if (!c.jdText.trim()) throw new Error("This role has no job post text, so there is nothing to ground an answer in.");
    const d = await draft(db, { purpose: "other", system: WHY_SYSTEM, user: context(c), roleId, maxTokens: 600 });
    const checked = checkWhyDraft(d.text, `${c.jdText}\n${masters}`);
    if (!checked.ok) throw new Error(checked.reason);
    const { error: e2 } = await db.from("tailored_resumes").update({ why_company: checked.text }).eq("id", resumeId).eq("role_id", roleId);
    if (e2) throw new Error(e2.message);
    revalidatePath("/apply");
    revalidatePath("/review");
    revalidatePath(`/role/${roleId}`);
    return `Why ${c.company} drafted (${d.model}, $${d.costUsd.toFixed(4)}). Rewrite the motivation in your own words on the form.`;
  });
}

/** Track: draft a follow-up with the Drafts model. You send it yourself, then mark it sent. */
export async function followUpDraftAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const appId = uuid(fd, "applicationId");
    const c = await roleContext(db, appId);
    const d = await draft(db, { purpose: "email", system: FOLLOW_UP_SYSTEM, user: context(c), roleId: c.roleId, maxTokens: 600 });
    const { error } = await db.from("follow_ups").insert({ application_id: appId, draft: d.text.slice(0, 4000) });
    if (error) throw new Error(error.message);
    revalidatePath("/track");
    return `Follow-up drafted (${d.model}, $${d.costUsd.toFixed(4)}). Copy it, send it, then mark it sent.`;
  });
}

export async function followUpSentAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const { error } = await db.from("follow_ups").update({ sent_at: new Date().toISOString() }).eq("id", Number(field(fd, "id"))).is("sent_at", null);
    if (error) throw new Error(error.message);
    revalidatePath("/track");
    return "Marked sent. The next follow-up is due in 7 days if there is still no reply.";
  });
}

/** Track: add an interview round. */
export async function addRoundAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const stage = field(fd, "stage");
    if (!STAGES.some(([k]) => k === stage)) throw new Error("unknown stage");
    const when = optional(fd, "scheduledAt");
    const at = when ? new Date(when) : null;
    if (at && Number.isNaN(at.getTime())) throw new Error("That date and time could not be read");
    const { error } = await db.from("interview_rounds").insert({
      application_id: uuid(fd, "applicationId"),
      stage,
      scheduled_at: at?.toISOString() ?? null,
      interviewer: optional(fd, "interviewer").trim().slice(0, 200) || null,
    });
    if (error) throw new Error(error.message);
    revalidatePath("/track");
    return "Round added.";
  });
}

/** Track: a round's status, debrief notes and chosen STAR lines. */
export async function saveRoundAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const status = field(fd, "status");
    if (!["scheduled", "done", "cancelled"].includes(status)) throw new Error("unknown round status");
    const refs = fd.getAll("star").filter((v): v is string => typeof v === "string" && /^M\d:\d{1,5}$/.test(v)).slice(0, 12);
    const { error } = await db
      .from("interview_rounds")
      .update({ status, debrief: optional(fd, "debrief").slice(0, 4000) || null, star_refs: refs })
      .eq("id", uuid(fd, "roundId"));
    if (error) throw new Error(error.message);
    revalidatePath("/track");
    return "Round saved.";
  });
}

/** Track: prep brief or thank-you note for a round, written by the Drafts model from your masters and the job post only. */
export async function roundDraftAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const kind = field(fd, "kind");
    if (kind !== "prep" && kind !== "thanks") throw new Error("unknown draft");
    const { data: round, error } = await db.from("interview_rounds").select("application_id, stage, interviewer, star_refs, debrief").eq("id", uuid(fd, "roundId")).single();
    if (error || !round) throw new Error("Round not found");
    if (kind === "thanks" && !round.debrief?.trim()) throw new Error("Write a few debrief notes first: the note uses only what you write there.");
    const c = await roleContext(db, round.application_id);
    const lines = round.star_refs?.length ? `Master lines chosen for this round: ${round.star_refs.join(", ")}` : "";
    const extra = kind === "prep" ? `Round: ${round.stage}${round.interviewer ? ` with ${round.interviewer}` : ""}\n${lines}` : `Round: ${round.stage}\nDebrief notes:\n${round.debrief}`;
    const d = await draft(db, { purpose: kind === "prep" ? "research" : "email", system: kind === "prep" ? PREP_SYSTEM : THANK_YOU_SYSTEM, user: context({ ...c, extra }), roleId: c.roleId, maxTokens: kind === "prep" ? 2500 : 600 });
    const col = kind === "prep" ? { prep_brief: d.text.slice(0, 12000) } : { thank_you: d.text.slice(0, 4000) };
    const r = await db.from("interview_rounds").update(col).eq("id", uuid(fd, "roundId"));
    if (r.error) throw new Error(r.error.message);
    revalidatePath("/track");
    return `${kind === "prep" ? "Prep brief" : "Thank-you note"} written (${d.model}, $${d.costUsd.toFixed(4)}).`;
  });
}

/** Track: record or update an offer; the page works out steady and year-one total comp. */
export async function saveOfferAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const num = (k: string, min: number, max: number, req = false) => {
      const v = optional(fd, k).replace(/[,\s]/g, "");
      if (!v) {
        if (req) throw new Error(`${k} is required`);
        return 0;
      }
      const n = Number(v);
      if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${k} must be between ${min} and ${max}`);
      return n;
    };
    const currency = field(fd, "currency");
    if (!["USD", "CAD", "INR", "SGD", "AED"].includes(currency)) throw new Error("unknown currency");
    const deadline = optional(fd, "deadline");
    if (deadline && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) throw new Error("Deadline must be a date");
    const { error } = await db.from("offers").upsert({
      application_id: uuid(fd, "applicationId"),
      currency,
      base: num("base", 0, 1e9, true),
      bonus_pct: num("bonusPct", 0, 200),
      equity_total: num("equityTotal", 0, 1e10),
      vest_years: num("vestYears", 0.25, 10) || 4,
      sign_on: num("signOn", 0, 1e9),
      deadline: deadline || null,
      notes: optional(fd, "notes").slice(0, 2000) || null,
      updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(error.message);
    revalidatePath("/track");
    return "Offer saved.";
  });
}

/** Insights: apply the suggested fit floor outside the US. Only on Saran's click. */
export async function applyFloorAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const floor = Number(field(fd, "floor"));
    if (!Number.isInteger(floor) || floor < 0 || floor > 100) throw new Error("The floor must be a whole number from 0 to 100");
    const { error } = await db.from("app_settings").update({ non_us_min_fit_score: floor }).eq("id", true);
    if (error) throw new Error(error.message);
    revalidatePath("/insights");
    revalidatePath("/settings");
    return `Fit floor outside the US set to ${floor}. Tomorrow's queue uses it.`;
  });
}

/** Settings > Schedule: pause or resume every scheduled run (uploads still run on their own). */
export async function pauseAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const paused = field(fd, "paused") === "1";
    const { error } = await db.from("app_settings").update({ paused }).eq("id", true);
    if (error) throw new Error(error.message);
    revalidatePath("/", "layout"); // the sidebar's Pause button sits on every page
    return paused ? "Paused. Scheduled runs do nothing until you resume." : "Resumed. The next scheduled run goes ahead.";
  });
}

/** Settings > Tailoring prompt: save an edit. Compiled (outline, compact text, version) here, once; tailoring reads the result. */
export async function savePromptAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const body = field(fd, "body").replace(/\r\n?/g, "\n");
    if (body.length < 200 || body.length > MAX_PROMPT_CHARS) throw new Error(`The prompt must be 200 to ${MAX_PROMPT_CHARS.toLocaleString()} characters`);
    // Checkboxes list the sections to send; every other section of this body is switched off.
    const strings = (k: string) => new Set(fd.getAll(k).filter((v): v is string => typeof v === "string"));
    const titles = compilePrompt(body).sections.map((s) => s.title);
    const excluded = fd.get("outline") === "1" ? excludedSections(titles, strings("shown"), strings("send")) : [];
    return storePrompt(db, body, excluded);
  });
}

/** Settings > Tailoring prompt: back to the built-in prompt, or to an earlier saved version. */
export async function restorePromptAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const id = optional(fd, "id");
    if (!id) return storePrompt(db, DEFAULT_PROMPT, []);
    const { data, error } = await db.from("tailor_prompts").select("body, excluded").eq("id", Number(id)).single();
    if (error || !data) throw new Error("That version is gone");
    return storePrompt(db, data.body as string, data.excluded as string[]);
  });
}

async function storePrompt(db: SupabaseClient, body: string, excluded: string[]): Promise<string> {
  const c = compilePrompt(body, excluded);
  if (c.text.length < 100) throw new Error("Nothing would be sent: every section is switched off. Tick at least one under Sections to send");
  const { data: last } = await db.from("tailor_prompts").select("version").order("id", { ascending: false }).limit(1);
  const current = (last?.[0]?.version as string | undefined) ?? TAILOR_PROMPT_VERSION;
  if (current === c.version) return "No change: that is the prompt in use.";
  const { error } = await db.from("tailor_prompts").insert({ body, excluded, compiled: c.text, outline: c.sections, version: c.version, raw_tokens: c.rawTokens, tokens: c.tokens });
  if (error) throw new Error(error.message);
  revalidatePath("/settings");
  return `Saved ${c.version}: about ${c.tokens.toLocaleString()} tokens per resume. The next tailoring run uses it.`;
}

/** Settings > AI models: which Claude model tailors US roles and every other region. */
export async function saveTailorModelsAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const pick = (k: string) => {
      const v = optional(fd, k);
      if (v === "") return null;
      if (!isTailorModel(v)) throw new Error(`unknown model for ${k}`);
      return v;
    };
    const { error } = await db.from("app_settings").update({ tailor_model_us: pick("tailor_model_us"), tailor_model_other: pick("tailor_model_other") }).eq("id", true);
    if (error) throw new Error(error.message);
    revalidatePath("/settings");
    return "Saved. The next tailoring run uses these models.";
  });
}

/** Settings > Queue and cache: reload every screen from the database, and start the next tailoring run on a fresh prompt cache. */
export async function clearCacheAction(): Promise<ActionResult> {
  return attempt(async () => {
    const db = await db_();
    const { data: last } = await db.from("tailor_prompts").select("body, excluded").order("id", { ascending: false }).limit(1);
    const row = last?.[0] as { body: string; excluded: string[] } | undefined;
    const c = compilePrompt(row?.body ?? DEFAULT_PROMPT, row?.excluded ?? []);
    // Providers cache by exact bytes, so a stamped line gives the next run a new prefix (one full-price read, then cached again).
    const text = `${c.text}\n\nPrompt cache restarted ${new Date().toISOString().slice(0, 16)}Z.`;
    const version = `tailor-v5.1-custom-${createHash("sha256").update(text).digest("hex").slice(0, 10)}`;
    const { error } = await db.from("tailor_prompts").insert({
      body: row?.body ?? DEFAULT_PROMPT, excluded: row?.excluded ?? [], compiled: text, outline: c.sections, version, raw_tokens: c.rawTokens, tokens: c.tokens,
    });
    if (error) throw new Error(error.message);
    revalidatePath("/", "layout");
    return `Every screen reloads fresh, and the next tailoring run starts a new prompt cache (${version}).`;
  });
}
