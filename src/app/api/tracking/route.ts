import { matchConfirmations, type Mail } from "@/lib/tracking/match";
import { pendingConfirmations, recordConfirmation, trackingReport, usedReceipts } from "@/lib/tracking/supabase";
import { getSupabase } from "@/lib/supabase";
import { suggestOutcomes } from "@/lib/tracking/loop";
import { openApps, recordSuggestions } from "@/lib/tracking/loop-db";
import { applicationName, notify } from "@/lib/telegram";

export const dynamic = "force-dynamic";

/**
 * For the autofill extension (behind the app password). GET: submitted
 * applications waiting for a receipt. POST { mails }: headers of emails the
 * extension read (read-only) from the user's mailbox; matched receipts mark
 * those applications confirmed, and interview, offer or rejection mails become suggestions to confirm on Track.
 */
export async function GET() {
  const db = getSupabase();
  if (!db) return Response.json({ error: "Database is not configured" }, { status: 503 });
  return Response.json({ pending: await pendingConfirmations(db) });
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export async function POST(req: Request) {
  const db = getSupabase();
  if (!db) return Response.json({ error: "Database is not configured" }, { status: 503 });
  const body = (await req.json().catch(() => null)) as { mails?: unknown } | null;
  if (!Array.isArray(body?.mails) || body.mails.length > 500) return Response.json({ error: "mails must be a list of at most 500" }, { status: 400 });
  const mails: Mail[] = body.mails.map((m: Record<string, unknown>) => ({
    id: str(m?.id, 100),
    from: str(m?.from, 300),
    subject: str(m?.subject, 300),
    snippet: str(m?.snippet, 500),
    date: Number(m?.date) || 0,
  }));
  // A receipt that already confirmed an application (in an earlier check) can't confirm another.
  const used = await usedReceipts(db, mails.map((m) => m.id).filter(Boolean));
  const matches = matchConfirmations(await pendingConfirmations(db), mails.filter((m) => m.id && m.date && !used.has(m.id)));
  for (const m of matches) await recordConfirmation(db, m);
  if (matches.length) {
    const names = await Promise.all(matches.map((m) => applicationName(db, m.applicationId)));
    await notify(db, matches.map((m, i) => ({ event: "submission" as const, key: `receipt:${m.applicationId}`, text: `Receipt matched: ${names[i]}.`, path: "/report" })));
  }
  // Interview, offer and rejection mails become suggestions on Track; Saran confirms each one, nothing moves on its own.
  const suggested = await recordSuggestions(db, suggestOutcomes(await openApps(db), mails.filter((m) => m.id && m.date)));
  if (suggested.length) {
    const names = await Promise.all(suggested.map((x) => applicationName(db, x.applicationId)));
    await notify(db, suggested.map((x, i) => ({ event: "tracking" as const, key: `suggest:${x.mailId}`, text: `Looks like ${x.kind === "rejection" ? "a rejection" : `an ${x.kind}`}: ${names[i]}. Confirm on Track.`, path: "/track" })));
  }
  return Response.json({ confirmed: matches, suggested: suggested.length, overdue: (await trackingReport(db, 0)).overdue });
}
