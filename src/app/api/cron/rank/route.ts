import { guardCron, productionDeps } from "@/lib/discovery/cron";
import { runRank } from "@/lib/discovery/pipeline";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 6 AM Pacific: collect fit scores, then build today's review queue (weekdays). */
export async function GET(req: Request) {
  const stop = guardCron(req);
  if (stop) return stop;
  const deps = productionDeps();
  if (!deps) return Response.json({ error: "Supabase is not configured" }, { status: 503 });
  return Response.json(await runRank(deps));
}
