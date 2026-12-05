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

export interface InterviewRow {
  applicationId: string;
  roleId: string;
  company: string;
  title: string;
  jdUrl: string;
  at: string;
  resumePdf: string | null;
  /** Gmail message id of the matched receipt, when one was matched. */
  receiptMailId: string | null;
  /** Everything recorded for the application, oldest first: status changes with their notes (receipt subject, interview notes). */
  events: { at: string; actor: string; to: string; note: string | null }[];
}

/** Applications that moved to interview since `since`, with the role, the resume sent, and the application's event trail. */
export async function interviewsSince(db: SupabaseClient, since: string): Promise<InterviewRow[]> {
  const hits = check(
    await db.from("application_events").select("application_id, created_at").eq("to_status", "interview").gte("created_at", since).order("created_at", { ascending: false }),
    "read interview events",
  ) as { application_id: string; created_at: string }[];
  const ids = [...new Set(hits.map((h) => h.application_id))];
  if (!ids.length) return [];
  const [apps, events] = await Promise.all([
    db.from("applications").select("id, role_id, confirmation_ref, roles(company, title, jd_url), tailored_resumes(pdf_path)").in("id", ids),
    db.from("application_events").select("application_id, created_at, actor, to_status, note").in("application_id", ids).order("created_at"),
  ]);
  const rows = check(apps, "read interview applications") as unknown as {
    id: string;
    role_id: string;
    confirmation_ref: string | null;
    roles: { company: string; title: string; jd_url: string } | null;
    tailored_resumes: { pdf_path: string | null } | null;
  }[];
  const evs = check(events, "read application events") as { application_id: string; created_at: string; actor: string; to_status: string; note: string | null }[];
  const paths = rows.map((r) => r.tailored_resumes?.pdf_path).filter((p): p is string => !!p);
  const signed = paths.length ? (await db.storage.from("tailored").createSignedUrls(paths, 3600)).data ?? [] : [];
  const link = new Map(signed.filter((s) => s.path && s.signedUrl).map((s) => [s.path!, s.signedUrl]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    const pdf = r.tailored_resumes?.pdf_path;
    return [
      {
        applicationId: id,
        roleId: r.role_id,
        company: r.roles?.company ?? "",
        title: r.roles?.title ?? "",
        jdUrl: r.roles?.jd_url ?? "",
        at: hits.find((h) => h.application_id === id)!.created_at,
        resumePdf: pdf ? (link.get(pdf) ?? null) : null,
        receiptMailId: r.confirmation_ref?.startsWith("gmail:") ? r.confirmation_ref.slice(6) : null,
        events: evs.filter((e) => e.application_id === id).map((e) => ({ at: e.created_at, actor: e.actor, to: e.to_status, note: e.note })),
      },
    ];
  });
}
