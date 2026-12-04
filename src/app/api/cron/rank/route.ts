import { guardCron, productionDeps } from "@/lib/discovery/cron";
import { runRank } from "@/lib/discovery/pipeline";
import { monthSpendUsd } from "@/lib/spend";
import { logRun } from "@/lib/runs";
import { getSupabase } from "@/lib/supabase";
import { cronFailed, notify, overdueAlerts, rankAlerts, spendAlert } from "@/lib/telegram";
import { trackingReport } from "@/lib/tracking/supabase";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 6 AM Pacific: collect fit scores, then build today's review queue (weekdays). Also sends the morning alerts. */
export async function GET(req: Request) {
  const stop = guardCron(req);
  if (stop) return stop;
  const deps = productionDeps();
  if (!deps) return Response.json({ error: "Supabase is not configured" }, { status: 503 });
  const db = getSupabase()!;
  const now = new Date();
  try {
    const report = await logRun(db, "rank", () => runRank(deps));
    const [spend, cap, tracking] = await Promise.all([
      monthSpendUsd(db, now),
      db.from("app_settings").select("monthly_spend_cap_usd").single().then((r) => Number(r.data?.monthly_spend_cap_usd ?? 90)),
      trackingReport(db, 0),
    ]);
    const spent = spendAlert(spend, cap, now);
    await notify(db, [...rankAlerts(report), ...overdueAlerts(tracking.overdue), ...(spent ? [spent] : [])], now);
    return Response.json(report);
  } catch (e) {
    await notify(db, [cronFailed("rank", e, now)], now);
    throw e;
  }
}
