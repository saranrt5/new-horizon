import { guardCron } from "@/lib/discovery/cron";
import { loadTodayRuns } from "@/lib/runs";
import { getSupabase } from "@/lib/supabase";
import { notify, silentFailureAlerts, type Alert } from "@/lib/telegram";

export async function GET(req: Request) {
  const stop = await guardCron(req);
  if (stop) return stop;
  const db = getSupabase();
  if (!db) return Response.json({error: "Database unavailable"}, {status: 503});
  const now = new Date();
  const [runs, stale] = await Promise.all([
    loadTodayRuns(db, now),
    db.from("applications").select("id,muse_handoff_at,roles(company,title)").eq("status","ready_for_user")
      .lte("muse_handoff_at", new Date(+now - 4 * 3600_000).toISOString()),
  ]);
  if (stale.error) throw new Error(stale.error.message);
  const alerts: Alert[] = (stale.data ?? []).map(row => {
    const role = row.roles as unknown as {company: string; title: string};
    return {event: "submission", key: `handoff:${row.id}:${row.muse_handoff_at}`, path: "/apply",
      text: `${role.company}, ${role.title} has been with Muse for at least four hours. Check the filing or take it back.`};
  });
  await notify(db, [...silentFailureAlerts(runs), ...alerts], now);
  return Response.json({checked: true});
}
