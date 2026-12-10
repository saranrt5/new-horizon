import { guardCron, productionDeps } from "@/lib/discovery/cron";
import { runRank } from "@/lib/discovery/pipeline";
import { monthSpendUsd } from "@/lib/spend";
import { loadTodayRuns, logRun } from "@/lib/runs";
import { getSupabase } from "@/lib/supabase";
import { submitTailoringNow } from "@/lib/tailoring/cron";
import { cronFailed, notify, overdueAlerts, rankAlerts, silentFailureAlerts, spendAlert } from "@/lib/telegram";
import { trackingReport } from "@/lib/tracking/supabase";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 6 AM Pacific: collect fit scores, then build today's review queue (weekdays). Also sends the morning alerts. */
export async function GET(req: Request) {
  const stop = await guardCron(req);
  if (stop) return stop;
  const deps = productionDeps();
  if (!deps) return Response.json({ error: "Supabase is not configured" }, { status: 503 });
  const db = getSupabase()!;
  const now = new Date();
  try {
    const report = await logRun(db, "rank", () => runRank(deps));
    // Start tailoring now instead of waiting for the 7 AM run; 7 and 10 AM collect it. A failure here is logged and retried at 7.
    if (report.queued > 0) await submitTailoringNow().catch((e) => console.error("tailoring after rank failed", e));
    const [spend, cap, tracking, runs] = await Promise.all([
      monthSpendUsd(db, now),
      db.from("app_settings").select("monthly_spend_cap_usd").single().then((r) => Number(r.data?.monthly_spend_cap_usd ?? 90)),
      trackingReport(db, 0),
      loadTodayRuns(db, now),
    ]);
    const spent = spendAlert(spend, cap, now);
    await notify(db, [...rankAlerts(report), ...overdueAlerts(tracking.overdue), ...silentFailureAlerts(runs), ...(spent ? [spent] : [])], now);
    return Response.json(report);
  } catch (e) {
    await notify(db, [cronFailed("rank", e, now)], now);
    throw e;
  }
}
