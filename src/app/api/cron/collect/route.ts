import { guardCron, productionDeps } from "@/lib/discovery/cron";
import { collectUploadScores, queueFinds } from "@/lib/discovery/pipeline";
import { attachCollect } from "@/lib/runs";
import { getSupabase } from "@/lib/supabase";
import { submitTailoringNow, tailoringDeps } from "@/lib/tailoring/cron";
import { runTailorCollect } from "@/lib/tailoring/pipeline";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Collects finished tailoring batches as soon as they are done. Claude batches have no "done" webhook,
 * so Supabase pg_cron calls this every 5 minutes, and only while a tailoring job is pending (see supabase/collect-schedule.sql).
 * Also collects upload scores and queues them (queueFinds). Quiet when nothing finished: no run_log line, no Telegram.
 */
export async function GET(req: Request) {
  // Collecting fetches work already sent (and paid for), so it runs while paused; queueing and sending new work do not.
  const stop = await guardCron(req, { allowPaused: true });
  if (stop) return stop;
  const deps = tailoringDeps();
  if (!deps) return Response.json({ error: "Supabase is not configured" }, { status: 503 });
  const db = getSupabase()!;
  const paused = !!(await db.from("app_settings").select("paused").maybeSingle()).data?.paused;
  // Uploads: scores that came back join today's queue, and tailoring starts for them.
  const finds = productionDeps();
  if (finds && paused) await collectUploadScores(finds).catch((e) => console.error("collect upload scores failed", e));
  const up = finds && !paused ? await queueFinds(finds).catch((e) => (console.error("queue uploads failed", e), null)) : null;
  if (up?.queued) await submitTailoringNow().catch((e) => console.error("tailoring uploads failed", e));
  const c = await runTailorCollect(deps);
  if (c.saved + c.failed + c.invalid + c.errors.length === 0) return Response.json(c);
  // Each batch's results go on the run line that sent it; that also messages Telegram.
  await attachCollect(db, c);
  return Response.json(c);
}
