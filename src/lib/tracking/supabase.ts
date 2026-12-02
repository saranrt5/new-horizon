import type { SupabaseClient } from "@supabase/supabase-js";
import type { Match, Pending } from "./match";

function check<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

/** Submitted in the last 30 days with no receipt matched yet. */
export async function pendingConfirmations(db: SupabaseClient): Promise<Pending[]> {
  const rows = check(
    await db
      .from("applications")
      .select("id, submitted_at, roles(company, title)")
      .eq("status", "submitted")
      .gte("submitted_at", new Date(Date.now() - 30 * 864e5).toISOString()),
    "read submitted applications",
  ) as unknown as { id: string; submitted_at: string; roles: { company: string; title: string } }[];
  return rows.map((r) => ({ applicationId: r.id, company: r.roles.company, title: r.roles.title, submittedAt: r.submitted_at }));
}

/** Gmail message ids already recorded as some application's receipt. */
export async function usedReceipts(db: SupabaseClient, mailIds: string[]): Promise<Set<string>> {
  if (!mailIds.length) return new Set();
  const rows = check(
    await db.from("applications").select("confirmation_ref").in("confirmation_ref", mailIds.map((id) => `gmail:${id}`)),
    "read recorded receipts",
  ) as { confirmation_ref: string }[];
  return new Set(rows.map((r) => r.confirmation_ref.slice("gmail:".length)));
}

export async function recordConfirmation(db: SupabaseClient, m: Match): Promise<void> {
  check(
    await db.rpc("app_record_confirmation", { p_application: m.applicationId, p_ref: `gmail:${m.mailId}`, p_at: m.at, p_note: `receipt email: ${m.subject}`.slice(0, 500) }),
    "record confirmation",
  );
}

export interface Report {
  weeks: Record<string, string | number>[];
  overdue: { application_id: string; company: string; title: string; submitted_at: string }[];
}

/** Weekly funnel (newest first) and submissions with no receipt after 48 hours. */
export async function trackingReport(db: SupabaseClient, weeks = 8): Promise<Report> {
  const [w, o] = await Promise.all([
    db.from("weekly_funnel").select("*").limit(weeks),
    db.from("overdue_confirmations").select("*").order("submitted_at"),
  ]);
  return { weeks: check(w, "read weekly funnel") ?? [], overdue: check(o, "read overdue confirmations") ?? [] };
}

export interface Recent {
  company: string;
  title: string;
  status: string;
  submittedBy: string | null;
  submittedAt: string;
  confirmedAt: string | null;
}

/** Submitted in the last few days, newest first, for the Submit screen. */
export async function recentSubmissions(db: SupabaseClient, days = 3): Promise<Recent[]> {
  const rows = check(
    await db
      .from("applications")
      .select("status, submitted_by, submitted_at, confirmed_at, roles(company, title)")
      .gte("submitted_at", new Date(Date.now() - days * 864e5).toISOString())
      .order("submitted_at", { ascending: false }),
    "read recent submissions",
  ) as unknown as { status: string; submitted_by: string | null; submitted_at: string; confirmed_at: string | null; roles: { company: string; title: string } }[];
  return rows.map((r) => ({
    company: r.roles.company,
    title: r.roles.title,
    status: r.status,
    submittedBy: r.submitted_by,
    submittedAt: r.submitted_at,
    confirmedAt: r.confirmed_at,
  }));
}

export interface Activity {
  at: string;
  actor: string;
  toStatus: string;
  company: string;
  title: string;
}

/** The latest application events (who submitted, receipts, interviews), newest first. */
export async function recentActivity(db: SupabaseClient, limit = 6): Promise<Activity[]> {
  const rows = check(
    await db
      .from("application_events")
      .select("created_at, actor, to_status, applications(roles(company, title))")
      .order("created_at", { ascending: false })
      .limit(limit),
    "read recent activity",
  ) as unknown as { created_at: string; actor: string; to_status: string; applications: { roles: { company: string; title: string } } }[];
  return rows.map((r) => ({ at: r.created_at, actor: r.actor, toStatus: r.to_status, company: r.applications.roles.company, title: r.applications.roles.title }));
}
