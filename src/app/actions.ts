"use server";
import { revalidatePath } from "next/cache";
import { reviewStore } from "@/lib/review/server";
import { attachCollect, describe, logRun } from "@/lib/runs";
import { PRESETS, WIDGET_KEYS } from "@/lib/dashboard-widgets";
import { LIMITS } from "@/lib/settings";
import { AI_PROVIDERS, type AiProvider } from "@/lib/gemini";
import { ALERT_EVENTS, applicationName, linkAndTest, notify, roleName } from "@/lib/telegram";
import { getSupabase } from "@/lib/supabase";
import { productionDeps } from "@/lib/discovery/cron";
import { addHiringCafeFind, importHiringCafeCsv, runDiscover, runRank } from "@/lib/discovery/pipeline";
import { submitTailoringNow, tailoringDeps } from "@/lib/tailoring/cron";
import {
  type CollectSummary,
  resetStuckRoles,
  runTailorCollect,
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

export async function skipAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    await store().skip(field(fd, "roleId"));
    await statusAlert("skipped", field(fd, "roleId"), (n) => `Skipped: ${n}.`, true);
    revalidatePath("/review");
    return "Skipped. Showing the next role.";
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

/** Settings: which AI runs scoring and tailoring from the next run. Batches already sent are collected as before. */
export async function saveProviderAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const db = getSupabase();
    if (!db) throw new Error("Database is not configured");
    const p = fd.get("ai_provider") as AiProvider;
    if (!AI_PROVIDERS.includes(p)) throw new Error("unknown AI provider");
    const { error } = await db
      .from("app_settings")
      .update({ ai_provider: p })
      .eq("id", true);
    if (error) throw new Error(error.message);
    revalidatePath("/settings");
    return saved("AI provider");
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
 * Clears today's review queue: every queued or carried-over role you have not approved is dropped,
 * its failed tailoring tries are removed (pending ones stay so their spend is still recorded), and its draft resumes become Skipped.
 * Approved roles, applications, interviews, scores and run history are not touched. Needs the word CLEAR typed.
 */
export async function clearQueueAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    if (String(fd.get("confirm") ?? "").trim().toUpperCase() !== "CLEAR") throw new Error("Type CLEAR to confirm. Nothing was changed.");
    const db = getSupabase();
    if (!db) throw new Error("Database is not configured");
    const { data: roles, error } = await db.from("roles").select("id").in("status", ["queued", "carried_over"]);
    if (error) throw new Error(`read queue: ${error.message}`);
    const { data: apps, error: e2 } = await db.from("applications").select("role_id").in("role_id", (roles ?? []).map((r) => r.id));
    if (e2) throw new Error(`read applications: ${e2.message}`);
    const approved = new Set((apps ?? []).map((a) => a.role_id));
    const ids = (roles ?? []).map((r) => r.id).filter((id) => !approved.has(id));
    if (!ids.length) return "The queue is already empty.";
    const steps = [
      // Pending tries stay: their batch is already paid for, and collecting it records the real spend. Their resumes land on dropped roles, so Review never shows them.
      ["remove finished-but-failed tailoring tries", () => db.from("tailoring_jobs").delete().in("role_id", ids).not("status", "in", "(done,pending)")],
      ["skip draft resumes", () => db.from("tailored_resumes").update({ status: "rejected" }).in("role_id", ids).eq("status", "draft")],
      ["drop queued roles", () => db.from("roles").update({ status: "dropped", queue_rank: null }).in("id", ids)],
    ] as const;
    for (const [what, run] of steps) {
      const { error: e } = await run();
      if (e) throw new Error(`${what}: ${e.message}`);
    }
    revalidatePath("/review");
    revalidatePath("/");
    return `Cleared ${ids.length} ${ids.length === 1 ? "role" : "roles"} from the queue. The next queue is built at 6:00 AM Pacific.`;
  });
}

/** A role you found on HiringCafe: read from the employer's own board, tagged HiringCafe, scored and queued first. */
export async function addHiringCafeAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const deps = productionDeps();
    if (!deps) throw new Error("Database is not configured");
    const r = await addHiringCafeFind(deps, field(fd, "url"));
    revalidatePath("/settings");
    const name = `${r.title} at ${r.company}`;
    if (r.result === "exists") return `${name} is already in the app.`;
    if (r.filtered) return `${name} added, but held back by your rules (${r.filtered.replace(/_/g, " ")}). Its company's board is now read every day.`;
    return `${name} ${r.result === "added" ? "added" : "moved up"}: scored in the next 2 AM run and shown first in the queue. Its company's board is now read every day.`;
  });
}

/** A CSV of roles you exported from HiringCafe yourself: each row is added like a pasted find. One line per row in the result. */
export async function importHiringCafeCsvAction(fd: FormData): Promise<ActionResult> {
  return attempt(async () => {
    const deps = productionDeps();
    if (!deps) throw new Error("Database is not configured");
    const file = fd.get("csv");
    if (!(file instanceof File) || !file.size) throw new Error("Choose a CSV file");
    if (file.size > 900_000) throw new Error("CSV is over 900 KB (the upload limit is 1 MB): split it");
    const rows = await importHiringCafeCsv(deps, await file.text());
    revalidatePath("/settings");
    const count = (k: string) => rows.filter((r) => ("error" in r ? "error" : r.filtered ? "held" : r.result) === k).length;
    const lines = rows.map((r, i) => {
      const name = r.title ? `${r.title}${r.company ? ` at ${r.company}` : ""}` : r.url;
      if ("error" in r) return `Row ${i + 2}: skipped, ${r.error}`;
      if (r.result === "exists") return `Row ${i + 2}: ${name} already in the app`;
      if (r.filtered) return `Row ${i + 2}: ${name} held back (${r.filtered.replace(/_/g, " ")})`;
      return `Row ${i + 2}: ${name} ${r.result === "added" ? "added" : "moved up"}`;
    });
    const head = `${rows.length} rows: ${count("added")} added, ${count("promoted")} moved up, ${count("exists")} already in, ${count("held")} held back by your rules, ${count("error")} skipped. New ones are scored in the next 2 AM run and shown first.`;
    return [head, ...lines].join("\n");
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
