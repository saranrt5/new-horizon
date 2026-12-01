import { guardCron, productionDeps } from "@/lib/discovery/cron";
import { runDiscover } from "@/lib/discovery/pipeline";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 2 AM Pacific: read job feeds, store target roles, send new ones for fit scoring. */
export async function GET(req: Request) {
  const stop = guardCron(req);
  if (stop) return stop;
  const deps = productionDeps();
  if (!deps) return Response.json({ error: "Supabase is not configured" }, { status: 503 });
  return Response.json(await runDiscover(deps));
}
