import { guardCron, productionDeps } from "@/lib/discovery/cron";
import { runDiscover } from "@/lib/discovery/pipeline";
import { logRun } from "@/lib/runs";
import { getSupabase } from "@/lib/supabase";
import { cronFailed, notify } from "@/lib/telegram";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 2 AM Pacific: read job feeds, store target roles, send new ones for fit scoring. */
export async function GET(req: Request) {
  const stop = await guardCron(req);
  if (stop) return stop;
  const deps = productionDeps();
  if (!deps) return Response.json({ error: "Supabase is not configured" }, { status: 503 });
  const now = new Date();
  try {
    return Response.json(await logRun(getSupabase()!, "discover", () => runDiscover(deps)));
  } catch (e) {
    // Quiet hours: this waits and goes out with the 6 AM alerts.
    await notify(getSupabase(), [cronFailed("find new roles", e, now)], now);
    throw e;
  }
}
