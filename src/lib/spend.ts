import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Month-to-date AI spend for the $90 cap, every provider (Claude, OpenAI, paid Gemini; the free Gemini tier records $0), shared by scoring, tailoring and drafts: recorded usage plus
 * the estimate of every batch sent but not yet collected (its usage is recorded only at collection).
 */
export async function monthSpendUsd(db: SupabaseClient, now: Date): Promise<number> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const [used, jobs, runs] = await Promise.all([
    db.from("ai_usage").select("cost_usd").gte("created_at", start),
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

export const PROVIDER_OF = (model: string) => (model.startsWith("claude-") ? "claude" : model.startsWith("gemini-") ? "gemini" : model.startsWith("gpt-") || /^o\d/.test(model) ? "openai" : "other");

/** Month-to-date recorded spend per provider, for the credit pools in Settings. */
export async function spendByProvider(db: SupabaseClient, now: Date): Promise<Record<string, number>> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const { data, error } = await db.from("ai_usage").select("model, cost_usd").gte("created_at", start);
  if (error) throw new Error(`read spend: ${error.message}`);
  const out: Record<string, number> = { claude: 0, gemini: 0, openai: 0 };
  for (const r of data as { model: string; cost_usd: number | string }[]) {
    const p = PROVIDER_OF(r.model);
    out[p] = (out[p] ?? 0) + Number(r.cost_usd);
  }
  return out;
}
