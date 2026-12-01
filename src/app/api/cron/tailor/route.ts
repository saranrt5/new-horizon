import { guardCron } from "@/lib/discovery/cron";
import { tailoringDeps } from "@/lib/tailoring/cron";
import { runTailorCollect, runTailorSubmit } from "@/lib/tailoring/pipeline";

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
  const collected = await runTailorCollect(deps);
  const submitted = await runTailorSubmit(deps);
  return Response.json({ collected, submitted });
}
