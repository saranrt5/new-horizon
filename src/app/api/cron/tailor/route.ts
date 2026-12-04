import { guardCron } from "@/lib/discovery/cron";
import { monthSpendUsd } from "@/lib/spend";
import { loadTodayRuns, logRun } from "@/lib/runs";
import { getSupabase } from "@/lib/supabase";
import { tailoringDeps } from "@/lib/tailoring/cron";
import { runTailorCollect, runTailorSubmit } from "@/lib/tailoring/pipeline";
import { cronFailed, notify, silentFailureAlerts, spendAlert } from "@/lib/telegram";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 7 AM and 10 AM Pacific, after the rank run: collect finished tailoring
 * batches (check every line against the masters, render the 2-page PDF),
 * then send queued roles without a resume as a new batch.
 */
export async function GET(req: Request) {
  const stop = guardCron(req);
  if (stop) return stop;
  const deps = tailoringDeps();
  if (!deps) return Response.json({ error: "Supabase is not configured" }, { status: 503 });
  const db = getSupabase()!;
  const now = new Date();
  try {
    // logRun messages Telegram as the run starts and finishes (resumes ready, failures).
    const { collected, submitted } = await logRun(db, "tailor", async () => ({
      collected: await runTailorCollect(deps),
      submitted: await runTailorSubmit(deps),
    }));
    // shortcut: the 10 AM tailor run is the last check of the day, so if it never fires nothing reports it; add a later cron if that happens.
    const [spend, cap, runs] = await Promise.all([
      monthSpendUsd(db, now),
      db.from("app_settings").select("monthly_spend_cap_usd").single().then((r) => Number(r.data?.monthly_spend_cap_usd ?? 90)),
      loadTodayRuns(db, now),
    ]);
    const spent = spendAlert(spend, cap, now);
    await notify(db, [...silentFailureAlerts(runs), ...(spent ? [spent] : [])], now);
    return Response.json({ collected, submitted });
  } catch (e) {
    await notify(db, [cronFailed("tailoring", e, now)], now);
    throw e;
  }
}
