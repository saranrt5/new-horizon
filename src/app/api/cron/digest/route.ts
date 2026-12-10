import { guardCron } from "@/lib/discovery/cron";
import { digestLines, loadDigest } from "@/lib/digest";
import { getSupabase } from "@/lib/supabase";
import { notify } from "@/lib/telegram";

export const dynamic = "force-dynamic";

/** Morning digest to Telegram, once a day (the key carries the date, so a second run sends nothing). */
export async function GET(req: Request) {
  const stop = await guardCron(req);
  if (stop) return stop;
  const db = getSupabase();
  if (!db) return Response.json({ error: "Database unavailable" }, { status: 503 });
  const now = new Date();
  const lines = digestLines(await loadDigest(db, now));
  const day = now.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  await notify(db, [{ event: "progress", key: `digest:${day}`, text: `Good morning. ${lines.join("\n")}`, path: "/" }], now);
  return Response.json({ sent: true, lines: lines.length });
}
