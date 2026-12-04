import { guardCron } from "@/lib/discovery/cron";
import { extendTailorRun } from "@/lib/runs";
import { getSupabase } from "@/lib/supabase";
import { tailoringDeps } from "@/lib/tailoring/cron";
import { runTailorCollect } from "@/lib/tailoring/pipeline";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Collects finished tailoring batches as soon as they are done. Claude batches have no "done" webhook,
 * so Supabase pg_cron calls this every 5 minutes, and only while a tailoring job is pending (see supabase/collect-schedule.sql).
 * Quiet when nothing finished: no run_log line, no Telegram. Sends nothing new.
 */
export async function GET(req: Request) {
  const stop = guardCron(req);
  if (stop) return stop;
  const deps = tailoringDeps();
  if (!deps) return Response.json({ error: "Supabase is not configured" }, { status: 503 });
  const db = getSupabase()!;
  const c = await runTailorCollect(deps);
  if (c.saved + c.failed + c.invalid + c.errors.length === 0) return Response.json(c);
  // Add it to the latest tailor run's line, the one that sent the batch; extendTailorRun messages Telegram.
  const { data } = await db.from("run_log").select("id").eq("job", "tailor").order("started_at", { ascending: false }).limit(1).maybeSingle();
  if (data) await extendTailorRun(db, String(data.id), async () => ({ ...c }));
  return Response.json(c);
}
