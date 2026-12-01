import { reviewStore } from "@/lib/review/server";

export const dynamic = "force-dynamic";

/**
 * Read-only fill data for the autofill extension (behind the app password):
 * every approved, not yet submitted application with its form link, resume
 * file links, form answers and "Why <company>" draft. There is no write or
 * submit endpoint for the extension; the user marks submitted on /apply.
 */
export async function GET() {
  const store = reviewStore();
  if (!store) return Response.json({ error: "Database is not configured" }, { status: 503 });
  return Response.json({ applications: await store.readyToApply() });
}
