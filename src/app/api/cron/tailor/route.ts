import { guardCron } from "@/lib/discovery/cron";
import { monthSpendUsd } from "@/lib/spend";
import { logRun } from "@/lib/runs";
import { getSupabase } from "@/lib/supabase";
import { tailoringDeps } from "@/lib/tailoring/cron";
import { runTailorCollect, runTailorSubmit } from "@/lib/tailoring/pipeline";
import { cronFailed, notify, spendAlert, tailorAlerts } from "@/lib/telegram";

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
    const { collected, submitted } = await logRun(db, "tailor", async () => ({
      collected: await runTailorCollect(deps),
      submitted: await runTailorSubmit(deps),
    }));
    const [spend, cap] = await Promise.all([
      monthSpendUsd(db, now),
      db.from("app_settings").select("monthly_spend_cap_usd").single().then((r) => Number(r.data?.monthly_spend_cap_usd ?? 90)),
    ]);
    const spent = spendAlert(spend, cap, now);
    await notify(db, [...tailorAlerts(collected, now.toISOString().slice(0, 13)), ...(spent ? [spent] : [])], now);
    return Response.json({ collected, submitted });
  } catch (e) {
    await notify(db, [cronFailed("tailoring", e, now)], now);
    throw e;
  }
}
