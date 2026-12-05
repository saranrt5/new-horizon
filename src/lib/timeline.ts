import type { SupabaseClient } from "@supabase/supabase-js";

export type StepTone = "done" | "failed" | "warn" | "next";

export interface Step {
  at: string | null;
  title: string;
  detail: string;
  tone: StepTone;
  error?: string;
}

export interface RoleHistory {
  role: { discovered_at: string; source: string; status: string; first_queue_date: string | null; filter_reason: string | null };
  scores: { score: number; model: string; stage: string; created_at: string; breakdown?: Record<string, number>; top_misses?: string[] }[];
  jobs: { attempt: number; model: string; status: string; errors: string[]; created_at: string; finished_at: string | null }[];
  events: { actor: string; to_status: string; note: string | null; created_at: string }[];
}

const MODEL = (m: string) => (m.startsWith("claude-") ? `Claude ${m.split("-")[1][0].toUpperCase()}${m.split("-")[1].slice(1)}` : m.startsWith("gemini") ? "Gemini" : m);
const WHO: Record<string, string> = { user: "you", muse: "Muse", app: "the app" };
const STATUS: Record<string, string> = {
  ready_for_user: "Resume approved",
  submitted: "Submitted",
  confirmed: "Receipt matched",
  interview: "Interview",
  offer: "Offer",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

/** A role's whole story in order, ending with what happens next. */
export function roleTimeline(h: RoleHistory): Step[] {
  const steps: Step[] = [{ at: h.role.discovered_at, title: "Found", detail: `From ${h.role.source}`, tone: "done" }];
  if (h.role.filter_reason) steps.push({ at: null, title: "Filtered out", detail: h.role.filter_reason, tone: "warn" });
  for (const s of h.scores) {
    steps.push({ at: s.created_at, title: `${s.stage === "post_tailor" ? "Rescored" : "Scored"} ${s.score}`, detail: `By ${MODEL(s.model)}`, tone: "done" });
  }
  const d = h.role.first_queue_date;
  if (d) {
    // The rank run queues right after it collects scores; sort is stable, so an equal time keeps Scored first.
    const scored = h.scores.filter((s) => s.created_at.startsWith(d)).at(-1)?.created_at;
    const at = scored && scored > `${d}T14:00:00Z` ? scored : `${d}T14:00:00Z`;
    steps.push({ at, title: "Queued for review", detail: "At the 6 AM rank run", tone: "done" });
  }
  for (const j of [...h.jobs].sort((a, b) => a.attempt - b.attempt)) {
    steps.push({ at: j.created_at, title: "Tailoring sent", detail: `Try ${j.attempt} · ${MODEL(j.model)}`, tone: "done" });
    if (j.status === "done") steps.push({ at: j.finished_at, title: "Resume ready", detail: "Every line checked against the masters", tone: "done" });
    else if (j.status !== "pending")
      steps.push({
        at: j.finished_at,
        title: j.status === "invalid" ? "Tailoring failed the checks" : "Tailoring failed",
        detail: j.status === "retired" ? `Try ${j.attempt} · set aside by Tailor now` : `Try ${j.attempt}`,
        tone: "failed",
        error: j.errors.join(" · ") || undefined,
      });
  }
  for (const e of h.events) {
    steps.push({ at: e.created_at, title: STATUS[e.to_status] ?? e.to_status, detail: `By ${WHO[e.actor] ?? e.actor}${e.note ? ` · ${e.note}` : ""}`, tone: e.to_status === "rejected" ? "warn" : "done" });
  }
  steps.sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
  const next = nextStep(h);
  if (next) steps.push({ at: null, title: next, detail: "", tone: "next" });
  return steps;
}

function nextStep(h: RoleHistory): string | null {
  const last = h.events.at(-1)?.to_status;
  if (last === "ready_for_user") return "Next: submit it in your sitting, or hand it to Muse";
  if (last === "submitted") return "Next: the receipt email, matched within 48 hours";
  if (last && last !== "preparing") return null;
  if (h.role.status !== "queued" && h.role.status !== "carried_over") return null;
  const pending = h.jobs.find((j) => j.status === "pending");
  if (pending) return "Next: the resume is collected at the next tailoring run";
  if (h.jobs.some((j) => j.status === "done")) return "Next: your review";
  if (h.jobs.filter((j) => j.status !== "retired").length >= 2) return "No tries left: tailoring failed twice. Press Tailor now for two more";
  return "Next: tailoring at 7 or 10 AM Pacific";
}

export async function loadRoleHistory(db: SupabaseClient, roleId: string): Promise<RoleHistory | null> {
  const [role, scores, jobs, app] = await Promise.all([
    db.from("roles").select("discovered_at, source, status, first_queue_date, filter_reason").eq("id", roleId).maybeSingle(),
    db.from("scores").select("score, model, stage, created_at, breakdown, top_misses").eq("role_id", roleId).order("created_at"),
    db.from("tailoring_jobs").select("attempt, model, status, errors, created_at, finished_at").eq("role_id", roleId),
    db.from("applications").select("id").eq("role_id", roleId).maybeSingle(),
  ]);
  if (!role.data) return null;
  const events = app.data
    ? (await db.from("application_events").select("actor, to_status, note, created_at").eq("application_id", app.data.id).order("created_at")).data ?? []
    : [];
  return { role: role.data, scores: scores.data ?? [], jobs: jobs.data ?? [], events } as RoleHistory;
}
