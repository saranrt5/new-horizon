"use server";
import { revalidatePath } from "next/cache";
import { reviewStore } from "@/lib/review/server";
import { logRun } from "@/lib/runs";
import { LIMITS } from "@/lib/settings";
import { AI_PROVIDERS, type AiProvider } from "@/lib/gemini";
import { ALERT_EVENTS } from "@/lib/telegram";
import { getSupabase } from "@/lib/supabase";
import { productionDeps } from "@/lib/discovery/cron";
import { runDiscover, runRank } from "@/lib/discovery/pipeline";
import { submitTailoringNow, tailoringDeps } from "@/lib/tailoring/cron";
import { runTailorCollect, runTailorSubmit } from "@/lib/tailoring/pipeline";

// The user's own actions. Only the password-protected screens call these; Muse and the extension never do.
function store() {
  const s = reviewStore();
  if (!s) throw new Error("Database is not configured");
  return s;
}
const field = (fd: FormData, k: string) => {
  const v = fd.get(k);
  if (typeof v !== "string" || !v) throw new Error(`missing ${k}`);
  return v;
};

export async function approveAction(fd: FormData) {
  await store().approve(field(fd, "roleId"), field(fd, "resumeId"), field(fd, "pdfSha256"));
  revalidatePath("/review");
  revalidatePath("/apply");
}

export async function skipAction(fd: FormData) {
  await store().skip(field(fd, "roleId"));
  revalidatePath("/review");
}

export async function submittedAction(fd: FormData) {
  await store().markSubmitted(field(fd, "applicationId"));
  revalidatePath("/apply");
}

export async function handOffAction(fd: FormData) {
  await store().handOffToMuse(field(fd, "applicationId"));
  revalidatePath("/apply");
}

export async function takeBackAction(fd: FormData) {
  await store().takeBackFromMuse(field(fd, "applicationId"));
  revalidatePath("/apply");
}

/** Submit sitting: hand every application still yours to Muse in one go. */
export async function handAllToMuseAction() {
  const s = store();
  for (const i of await s.readyToApply()) if (!i.handedToMuse && i.applicationId) await s.handOffToMuse(i.applicationId);
  revalidatePath("/apply");
}

/** Runs > Run now: the same job the cron runs, now. Rank also starts tailoring, as the 6 AM run does. */
export async function runNowAction(fd: FormData) {
  const job = field(fd, "job");
  const db = getSupabase();
  if (!db) throw new Error("Database is not configured");
  if (job === "tailor") return retryTailoringAction();
  const deps = productionDeps();
  if (!deps) throw new Error("Database is not configured");
  if (job === "discover") await logRun(db, "discover", () => runDiscover(deps));
  else if (job === "rank") {
    const r = await logRun(db, "rank", () => runRank(deps));
    if (r.queued > 0) await submitTailoringNow();
  } else throw new Error(`unknown job ${job}`);
  revalidatePath("/runs");
  revalidatePath("/");
}

/** The Retry now button on Today: the tailoring run, now instead of at the next slot. Roles keep their 2-try limit. */
export async function retryTailoringAction() {
  const deps = tailoringDeps();
  const db = getSupabase();
  if (!deps || !db) throw new Error("Database is not configured");
  await logRun(db, "tailor", async () => ({ collected: await runTailorCollect(deps), submitted: await runTailorSubmit(deps) }));
  revalidatePath("/");
  revalidatePath("/runs");
}

/** Settings: the daily limits and spend cap. */
export async function saveLimitsAction(fd: FormData) {
  const db = getSupabase();
  if (!db) throw new Error("Database is not configured");
  const row: Record<string, number> = {};
  for (const [k, , min, max] of LIMITS) {
    const n = Number(fd.get(k));
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${k} must be a whole number from ${min} to ${max}`);
    row[k] = n;
  }
  // The tailoring throttle must stay at or under the cap (database check).
  const { data } = await db.from("app_settings").select("tailoring_throttle_usd").single();
  row.tailoring_throttle_usd = Math.min(Number(data?.tailoring_throttle_usd ?? 75), row.monthly_spend_cap_usd);
  const { error } = await db.from("app_settings").update(row).eq("id", true);
  if (error) throw new Error(error.message);
  revalidatePath("/settings");
}

/** Settings: which Telegram alerts are on. Unticked boxes go into alerts_off. */
export async function saveAlertsAction(fd: FormData) {
  const db = getSupabase();
  if (!db) throw new Error("Database is not configured");
  const off = ALERT_EVENTS.filter((e) => fd.get(e) !== "on");
  const { error } = await db.from("app_settings").update({ alerts_off: off }).eq("id", true);
  if (error) throw new Error(error.message);
  revalidatePath("/settings");
}

/** Settings: which AI runs scoring and tailoring from the next run. Batches already sent are collected as before. */
export async function saveProviderAction(fd: FormData) {
  const db = getSupabase();
  if (!db) throw new Error("Database is not configured");
  const p = fd.get("ai_provider") as AiProvider;
  if (!AI_PROVIDERS.includes(p)) throw new Error("unknown AI provider");
  const { error } = await db.from("app_settings").update({ ai_provider: p }).eq("id", true);
  if (error) throw new Error(error.message);
  revalidatePath("/settings");
}
