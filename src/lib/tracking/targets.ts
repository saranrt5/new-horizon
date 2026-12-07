import type { SupabaseClient } from "@supabase/supabase-js";

/** PRD v3 targets (Saran, 2026-12-06). Interviews per week is shown by its own tile. */
export const TARGETS = { firstTryPass: 0.6, approvedFirstDraft: 0.5, applyToInterview: 0.1 } as const;

export interface Rate {
  hits: number;
  total: number;
}

export interface TargetRates {
  /** First tailoring tries that passed the fact check, of first tries the fact check judged. */
  firstTryPass: Rate;
  /** Approved resumes approved as first drafted (no rejected draft for the role). The app has no edit step, so edits made outside it are not seen. */
  approvedFirstDraft: Rate;
  /** Sent applications that reached an interview (or an offer). */
  applyToInterview: Rate;
}

export interface TargetInput {
  firstTries: { status: string; errors: string[] | null }[];
  resumes: { role_id: string; status: string }[];
  sentIds: string[];
  interviewedIds: string[];
}

export function targetRates(i: TargetInput): TargetRates {
  // An API failure ('failed', or retired with an "api: " error) or a try retired without errors was never judged by the fact check.
  const judged = i.firstTries.filter((t) => t.status === "done" || t.status === "invalid" || (t.status === "retired" && (t.errors?.length ?? 0) > 0 && !t.errors![0].startsWith("api: ")));
  const rejected = new Set(i.resumes.filter((r) => r.status === "rejected").map((r) => r.role_id));
  const approved = i.resumes.filter((r) => r.status === "approved");
  const sent = new Set(i.sentIds);
  return {
    firstTryPass: { hits: judged.filter((t) => t.status === "done").length, total: judged.length },
    approvedFirstDraft: { hits: approved.filter((r) => !rejected.has(r.role_id)).length, total: approved.length },
    applyToInterview: { hits: new Set(i.interviewedIds.filter((id) => sent.has(id))).size, total: sent.size },
  };
}

export async function loadTargetRates(db: SupabaseClient): Promise<TargetRates> {
  const [jobs, resumes, apps, events] = await Promise.all([
    db.from("tailoring_jobs").select("status, errors").eq("attempt", 1),
    db.from("tailored_resumes").select("role_id, status"),
    db.from("applications").select("id").not("submitted_at", "is", null),
    db.from("application_events").select("application_id").in("to_status", ["interview", "offer"]),
  ]);
  for (const r of [jobs, resumes, apps, events]) if (r.error) throw new Error(`read targets: ${r.error.message}`);
  return targetRates({
    firstTries: jobs.data ?? [],
    resumes: resumes.data ?? [],
    sentIds: (apps.data ?? []).map((a) => a.id),
    interviewedIds: (events.data ?? []).map((e) => e.application_id),
  });
}
