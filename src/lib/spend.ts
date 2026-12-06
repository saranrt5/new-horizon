import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Month-to-date Claude spend for the $90 cap (Gemini runs on its own credits, so its usage is left out), shared by scoring and tailoring: recorded usage plus
 * the estimate of every batch sent but not yet collected (its usage is recorded only at collection).
 */
export async function monthSpendUsd(db: SupabaseClient, now: Date): Promise<number> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const [used, jobs, runs] = await Promise.all([
    db.from("ai_usage").select("cost_usd").like("model", "claude-%").gte("created_at", start),
    db.from("tailoring_jobs").select("cost_usd:estimated_cost_usd").eq("status", "pending"),
    db.from("discovery_runs").select("cost_usd:estimated_cost_usd").in("status", ["scoring", "running", "failed"]).neq("scoring_role_ids", "{}"),
  ]);
  let total = 0;
  for (const res of [used, jobs, runs]) {
    if (res.error) throw new Error(`read spend: ${res.error.message}`);
    for (const r of res.data as { cost_usd: number | string }[]) total += Number(r.cost_usd);
  }
  return total;
}
