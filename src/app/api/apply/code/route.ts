import { reviewStore } from "@/lib/review/server";
import { getSupabase } from "@/lib/supabase";
import { applicationName, notify } from "@/lib/telegram";

export const dynamic = "force-dynamic";

/**
 * For the autofill extension (behind the app password): POST { applicationId }
 * when the form shows a code field. Muse sees codeRequested, reads the code from
 * the mail and posts it; the extension picks it up from GET /api/apply.
 */
export async function POST(req: Request) {
  const store = reviewStore();
  if (!store) return Response.json({ error: "Database is not configured" }, { status: 503 });
  const body = (await req.json().catch(() => null)) as { applicationId?: unknown } | null;
  if (typeof body?.applicationId !== "string" || !body.applicationId) return Response.json({ error: "applicationId is required" }, { status: 400 });
  try {
    await store.requestCode(body.applicationId);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 409 });
  }
  const db = getSupabase();
  const now = new Date();
  if (db) {
    const name = await applicationName(db, body.applicationId);
    await notify(db, [{ event: "code_needed", key: `code:${body.applicationId}:${now.toISOString().slice(0, 16)}`, text: `Code needed: the ${name} form is waiting for an email code.`, path: "/apply" }], now);
  }
  return Response.json({ ok: true });
}
