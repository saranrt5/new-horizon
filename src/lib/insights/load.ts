import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppFact } from "./stats";

/** Every application ever submitted, with what it was (source, form, region, model, fit) and whether it got a reply. */
export async function loadFacts(db: SupabaseClient): Promise<AppFact[]> {
  const apps: { id: string; role_id: string; status: string; submitted_by: string | null; roles: { source: string | null; ats: string | null; geography: string | null } | null; tailored_resumes: { model: string | null } | null; application_events: { to_status: string }[] | null }[] = [];
  // Paged: a silent 1000-row cap would skew every rate.
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("applications")
      .select("id, role_id, status, submitted_by, roles(source, ats, geography), tailored_resumes(model), application_events(to_status)")
      .not("submitted_at", "is", null)
      .order("submitted_at")
      .range(from, from + 999);
    if (error) throw new Error(`read applications: ${error.message}`);
    apps.push(...((data ?? []) as unknown as typeof apps));
    if (!data || data.length < 1000) break;
  }
  const fit = new Map<string, number>();
  const ids = apps.map((a) => a.role_id);
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await db.from("scores").select("role_id, score, created_at").eq("stage", "pre_tailor").in("role_id", ids.slice(i, i + 300)).order("created_at");
    if (error) throw new Error(`read scores: ${error.message}`);
    for (const s of data ?? []) fit.set(s.role_id as string, s.score as number); // newest wins
  }
  return apps.map((a) => ({
    fit: fit.get(a.role_id) ?? null,
    source: a.roles?.source ?? null,
    ats: a.roles?.ats ?? null,
    region: a.roles?.geography ?? null,
    model: a.tailored_resumes?.model ?? null,
    submittedBy: a.submitted_by,
    responded: ["interview", "offer"].includes(a.status) || (a.application_events ?? []).some((e) => e.to_status === "interview" || e.to_status === "offer"),
  }));
}
