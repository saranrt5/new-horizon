import type { SupabaseClient } from "@supabase/supabase-js";
import { followUpDue, type OpenApp, type Suggestion } from "./loop";

export const STAGES = [
  ["recruiter", "Recruiter screen"],
  ["hiring_manager", "Hiring manager"],
  ["technical", "Technical / product sense"],
  ["case", "Case or take-home"],
  ["panel", "Panel"],
  ["onsite", "Onsite loop"],
  ["final", "Final"],
  ["other", "Other"],
] as const;

export interface Round {
  id: string;
  application_id: string;
  stage: string;
  scheduled_at: string | null;
  interviewer: string | null;
  status: string;
  star_refs: string[];
  debrief: string | null;
  prep_brief: string | null;
  thank_you: string | null;
}
export interface OfferRow {
  application_id: string;
  currency: string;
  base: number;
  bonus_pct: number;
  equity_total: number;
  vest_years: number;
  sign_on: number;
  deadline: string | null;
  notes: string | null;
}
export interface TrackApp {
  id: string;
  status: string;
  submittedAt: string | null;
  company: string;
  title: string;
  geography: string | null;
  roleId: string;
  followUps: { id: number; draft: string; sent_at: string | null; created_at: string }[];
  followUpDue: boolean;
  rounds: Round[];
  offer: OfferRow | null;
  suggestions: { id: number; kind: string; subject: string; snippet: string; received_at: string }[];
}

const check = <T>(r: { data: T | null; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
};

/** Every application after Submit in the last 120 days, with its rounds, offer, follow-ups and open mail suggestions. */
export async function loadTrack(db: SupabaseClient, now = new Date()): Promise<TrackApp[]> {
  const apps = check(
    await db
      .from("applications")
      .select("id, status, submitted_at, role_id, roles(company, title, geography)")
      .in("status", ["submitted", "confirmed", "interview", "offer", "rejected", "withdrawn"])
      .gte("submitted_at", new Date(now.getTime() - 120 * 864e5).toISOString())
      .order("submitted_at", { ascending: false })
      .limit(300),
    "read applications",
  ) as unknown as { id: string; status: string; submitted_at: string | null; role_id: string; roles: { company: string; title: string; geography: string | null } | null }[];
  if (!apps.length) return [];
  const ids = apps.map((a) => a.id);
  const [rounds, offers, follow, sugg] = await Promise.all([
    db.from("interview_rounds").select("*").in("application_id", ids).order("scheduled_at", { ascending: true, nullsFirst: false }),
    db.from("offers").select("*").in("application_id", ids),
    db.from("follow_ups").select("id, application_id, draft, sent_at, created_at").in("application_id", ids).order("created_at", { ascending: false }),
    db.from("email_suggestions").select("id, application_id, kind, subject, snippet, received_at").in("application_id", ids).eq("status", "open").order("received_at"),
  ]);
  const by = <T extends { application_id: string }>(rows: T[] | null) => {
    const m = new Map<string, T[]>();
    for (const r of rows ?? []) m.set(r.application_id, [...(m.get(r.application_id) ?? []), r]);
    return m;
  };
  const R = by(check(rounds, "read rounds") as Round[]);
  const O = by(check(offers, "read offers") as OfferRow[]);
  const F = by(check(follow, "read follow-ups") as (TrackApp["followUps"][number] & { application_id: string })[]);
  const S = by(check(sugg, "read suggestions") as (TrackApp["suggestions"][number] & { application_id: string })[]);
  return apps.map((a) => {
    const fu = F.get(a.id) ?? [];
    const lastSent = fu.find((f) => f.sent_at)?.sent_at ?? null;
    return {
      id: a.id,
      status: a.status,
      submittedAt: a.submitted_at,
      company: a.roles?.company ?? "Unknown",
      title: a.roles?.title ?? "",
      geography: a.roles?.geography ?? null,
      roleId: a.role_id,
      followUps: fu,
      followUpDue: followUpDue({ status: a.status, submittedAt: a.submitted_at, lastFollowUpAt: lastSent }, now),
      rounds: R.get(a.id) ?? [],
      offer: (O.get(a.id) ?? [])[0] ?? null,
      suggestions: S.get(a.id) ?? [],
    };
  });
}

/** Open applications an email could be about (after Submit, not closed). */
export async function openApps(db: SupabaseClient): Promise<OpenApp[]> {
  const rows = check(
    await db
      .from("applications")
      .select("id, status, submitted_at, roles(company, title)")
      .in("status", ["submitted", "confirmed", "interview", "offer"])
      .not("submitted_at", "is", null),
    "read open applications",
  ) as unknown as { id: string; status: string; submitted_at: string; roles: { company: string; title: string } }[];
  return rows.map((r) => ({ applicationId: r.id, company: r.roles.company, title: r.roles.title, status: r.status, submittedAt: r.submitted_at }));
}

/** Stores new suggestions once per email; returns those that were new. */
export async function recordSuggestions(db: SupabaseClient, s: Suggestion[]): Promise<Suggestion[]> {
  if (!s.length) return [];
  const { data, error } = await db
    .from("email_suggestions")
    .upsert(
      s.map((x) => ({ application_id: x.applicationId, mail_id: x.mailId, kind: x.kind, subject: x.subject.slice(0, 300), snippet: x.snippet.slice(0, 500), received_at: x.at })),
      { onConflict: "mail_id", ignoreDuplicates: true },
    )
    .select("mail_id");
  if (error) throw new Error(`record suggestions: ${error.message}`);
  const fresh = new Set((data ?? []).map((r) => r.mail_id as string));
  return s.filter((x) => fresh.has(x.mailId));
}

/** For Today: open mail suggestions, follow-ups due, and rounds in the next 7 days. */
export async function trackSummary(db: SupabaseClient, now = new Date()) {
  const apps = await loadTrack(db, now);
  const week = now.getTime() + 7 * 864e5;
  const rounds = apps
    .flatMap((a) => a.rounds.filter((r) => r.status === "scheduled" && r.scheduled_at && Date.parse(r.scheduled_at) >= now.getTime() && Date.parse(r.scheduled_at) <= week).map((r) => ({ company: a.company, at: r.scheduled_at! })))
    .sort((a, b) => a.at.localeCompare(b.at));
  return { suggestions: apps.reduce((t, a) => t + a.suggestions.length, 0), followUps: apps.filter((a) => a.followUpDue).length, rounds };
}
