import type { SupabaseClient } from "@supabase/supabase-js";
import type { RankReport } from "./discovery/pipeline";
import type { CollectSummary } from "./tailoring/pipeline";
import type { RunCard } from "./runs";

export const ALERT_EVENTS = ["queue_ready", "resumes_ready", "code_needed", "submission", "tracking", "run_failed", "spend", "progress"] as const;
export type AlertEvent = (typeof ALERT_EVENTS)[number];

/** One Telegram message. key makes it go out once (re-runs and retries reuse the key). path opens in the app. */
export interface Alert {
  event: AlertEvent;
  key: string;
  text: string;
  path?: string;
}

type Fetch = typeof fetch;
const API = "https://api.telegram.org/bot";
const DAY_MS = 86_400_000;

/** 10 PM to 6 AM Pacific is quiet: alerts wait for the first run after 6. A form waiting for a code can't wait. */
export function isQuiet(now: Date, event: string): boolean {
  if (event === "code_needed") return false;
  const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" }).format(now));
  return h >= 22 || h < 6;
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function rankAlerts(r: RankReport): Alert[] {
  const out: Alert[] = [];
  if (r.queued > 0) {
    const last = r.carriedOver ? `, ${r.carriedOver} on their last day` : "";
    out.push({ event: "queue_ready", key: `queue:${r.date}`, text: `Queue ready: ${plural(r.queued, "role")} to review${last}. About ${r.queued * 5} min.`, path: "/review" });
  }
  for (const b of r.batches.filter((b) => b.status === "pending")) {
    out.push({ event: "run_failed", key: `stuck:${b.batchId}`, text: "A scoring batch was still running at rank time. Its roles join the queue at tomorrow's rank run.", path: "/" });
  }
  return out;
}

/** Failures in one tailor collect. runKey is unique per collect, so every run and Run now check reports its own. */
export function tailorAlerts(c: CollectSummary, runKey: string): Alert[] {
  // Ready resumes are announced by the run's own finish message (runAlerts in runs.ts).
  const out: Alert[] = [];
  const bad = c.failed + c.invalid;
  if (bad > 0) {
    out.push({
      event: "run_failed",
      key: `tailor-failed:${runKey}`,
      text: `Tailoring failed for ${plural(bad, "role")} (${c.failed} errored, ${c.invalid} failed the checks). Each role gets 2 tries in total.`,
      path: "/",
    });
  }
  if (c.errors.length) out.push({ event: "run_failed", key: `tailor-errors:${runKey}`, text: `${plural(c.errors.length, "resume")} could not be saved. They retry at the next tailoring run.`, path: "/" });
  return out;
}

/** The highest of 50/80/100% crossed this month, once per month and level. */
export function spendAlert(spendUsd: number, capUsd: number, now: Date): Alert | null {
  const pct = (spendUsd / capUsd) * 100;
  const level = [100, 80, 50].find((t) => pct >= t);
  if (!level) return null;
  const stop = level === 100 ? " Scoring and tailoring stop until next month." : "";
  return { event: "spend", key: `spend:${now.toISOString().slice(0, 7)}:${level}`, text: `AI spend is at ${level}% of the $${capUsd} cap: $${spendUsd.toFixed(2)} this month.${stop}`, path: "/#spend" };
}

export function overdueAlerts(overdue: { application_id: string; company: string; title: string }[]): Alert[] {
  return overdue.map((o) => ({ event: "submission", key: `overdue:${o.application_id}`, text: `No receipt 48 hours after submitting: ${o.company}, ${o.title}.`, path: "/report#receipts" }));
}

/**
 * Scheduled runs that never fired, or were cut off by the 60-second limit before they could report.
 * A run that threw already alerted through cronFailed; these two fail silently, which is what breaks unattended days.
 */
export function silentFailureAlerts(cards: RunCard[]): Alert[] {
  return cards
    .filter((c) => c.status === "missed" || (c.status === "failed" && c.detail === "The run was cut off"))
    .map((c) => {
      const pt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric" }).format(c.at);
      const what = c.status === "missed" ? "never started" : "was cut off before it finished";
      return { event: "run_failed", key: `silent:${c.at.toISOString().slice(0, 13)}`, text: `The ${pt} "${c.label}" run ${what}. Use Run now on Today, or it retries tomorrow.`, path: "/" };
    });
}

export function cronFailed(name: string, e: unknown, now: Date): Alert {
  const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
  return { event: "run_failed", key: `cron:${name}:${now.toISOString().slice(0, 13)}`, text: `The ${name} run failed: ${msg}`, path: "/" };
}

/** "Stripe, Staff PM" for an application id, for alert text. Never throws: a lookup must not fail the request. */
export async function applicationName(db: SupabaseClient, applicationId: string): Promise<string> {
  try {
    const { data } = await db.from("applications").select("roles(company, title)").eq("id", applicationId).maybeSingle();
    const r = (data as { roles?: { company: string; title: string } } | null)?.roles;
    if (r) return `${r.company}, ${r.title}`;
  } catch {
    // fall through to the generic name
  }
  return "an application";
}

/** "Stripe, Staff PM" for a role id, like applicationName. */
export async function roleName(db: SupabaseClient, roleId: string): Promise<string> {
  try {
    const { data } = await db.from("roles").select("company, title").eq("id", roleId).maybeSingle();
    if (data) return `${data.company}, ${data.title}`;
  } catch {
    // fall through to the generic name
  }
  return "a role";
}

function appUrl(path: string | null | undefined) {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return host && path ? `https://${host}${path}` : undefined;
}

export async function sendTelegram(token: string, chatId: number | string, text: string, path?: string | null, fetchFn: Fetch = fetch) {
  const url = appUrl(path);
  const res = await fetchFn(`${API}${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // A hung Telegram API must not use up a cron's 60 seconds.
    signal: AbortSignal.timeout(5_000),
    body: JSON.stringify({
      chat_id: chatId,
      text,
      link_preview_options: { is_disabled: true },
      ...(url ? { reply_markup: { inline_keyboard: [[{ text: "Open in New Horizon", url }]] } } : {}),
    }),
  });
  if (!res.ok) throw new Error(`telegram ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

/**
 * Logs the alerts (switched-off events are dropped), then sends every unsent alert
 * from the last day that isn't held by quiet hours. Never throws: an alert must not fail a run.
 */
export async function notify(db: SupabaseClient | null, alerts: Alert[], now = new Date(), fetchFn: Fetch = fetch): Promise<void> {
  if (!db) return;
  try {
    const { data: s, error } = await db.from("app_settings").select("telegram_chat_id, alerts_off").single();
    if (error) throw new Error(error.message);
    const off = new Set<string>(s.alerts_off ?? []);
    const rows = alerts.filter((a) => !off.has(a.event)).map((a) => ({ key: a.key, event: a.event, text: a.text, path: a.path ?? null }));
    if (rows.length) {
      const r = await db.from("notifications").upsert(rows, { onConflict: "key", ignoreDuplicates: true });
      if (r.error) throw new Error(r.error.message);
    }
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token || !s.telegram_chat_id) return;
    const since = new Date(now.getTime() - DAY_MS).toISOString();
    // Filter before the limit, so held or switched-off alerts can't crowd out a code that must go now.
    let q = db.from("notifications").select("key, event, text, path").is("sent_at", null).gte("created_at", since);
    if (isQuiet(now, "")) q = q.eq("event", "code_needed");
    if (off.size) q = q.not("event", "in", `(${[...off].join(",")})`);
    const { data: waiting } = await q.order("created_at").limit(20);
    for (const n of waiting ?? []) {
      // Claim first, so two runs at once don't both send it.
      const { data: claimed } = await db.from("notifications").update({ sent_at: now.toISOString() }).eq("key", n.key).is("sent_at", null).select("key");
      if (!claimed?.length) continue;
      try {
        await sendTelegram(token, s.telegram_chat_id, n.text, n.path, fetchFn);
      } catch (e) {
        await db.from("notifications").update({ sent_at: null }).eq("key", n.key);
        throw e;
      }
    }
  } catch (e) {
    console.error("telegram alert failed", e);
  }
}

/** The private chat that last messaged the bot (the user sends it one message first). */
export async function findChat(token: string, fetchFn: Fetch = fetch): Promise<{ id: number; name: string } | null> {
  const res = await fetchFn(`${API}${token}/getUpdates`);
  if (!res.ok) throw new Error(`telegram ${res.status}`);
  const body = (await res.json()) as { result?: { message?: { chat?: { id: number; type: string; first_name?: string; username?: string } } }[] };
  const chat = [...(body.result ?? [])].reverse().map((u) => u.message?.chat).find((c) => c?.type === "private");
  return chat ? { id: chat.id, name: chat.username ? `@${chat.username}` : (chat.first_name ?? String(chat.id)) } : null;
}

/**
 * Saves your chat (the private chat that last messaged the bot) when none is saved or relink is set, then sends a test.
 * Returns the chat name when it linked one, or null when the saved chat was used. Throws a message the user can act on.
 */
export async function linkAndTest(db: SupabaseClient, relink: boolean): Promise<string | null> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("Add TELEGRAM_BOT_TOKEN in Vercel, then redeploy");
  const { data: s, error } = await db.from("app_settings").select("telegram_chat_id").single();
  if (error) throw new Error(error.message);
  let chatId: number | null = s.telegram_chat_id;
  let linked: string | null = null;
  if (!chatId || relink) {
    const chat = await findChat(token);
    if (!chat) throw new Error("Send the bot any message in Telegram first, then try again");
    const up = await db.from("app_settings").update({ telegram_chat_id: chat.id }).eq("id", true);
    if (up.error) throw new Error(up.error.message);
    chatId = chat.id;
    linked = chat.name;
  }
  await sendTelegram(token, chatId, "New Horizon alerts are on. You'll get run progress, queue, resume, status, code, submission, failure and spend alerts here.", "/");
  return linked;
}
