import { getSupabase } from "@/lib/supabase";
import { linkAndTest } from "@/lib/telegram";

export const dynamic = "force-dynamic";

/** Behind the app password. Settings has buttons for this; the URL still works. ?relink=1 picks the chat again. */
export async function GET(req: Request) {
  const db = getSupabase();
  if (!db) return Response.json({ error: "Database is not configured" }, { status: 503 });
  try {
    const linked = await linkAndTest(db, new URL(req.url).searchParams.get("relink") === "1");
    return Response.json({ ok: true, linked: linked ?? "already linked", sent: true });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 409 });
  }
}
