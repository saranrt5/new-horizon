import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { MasterInput } from "../lib/tailoring/sources";

/**
 * The local Supabase from `supabase start` (npm run test:stores). Tests that need it are
 * skipped unless LOCAL_SUPABASE_URL is set, and refuse any host but this machine: they
 * delete every row, so they must never reach the real project.
 */
const url = process.env.LOCAL_SUPABASE_URL;
// The CLI's published local service-role key (the same on every machine; not a secret).
const KEY =
  process.env.LOCAL_SUPABASE_SERVICE_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

export const hasLocalSupabase = !!url;

export function localDb(): SupabaseClient {
  const host = new URL(url!).hostname;
  if (!["127.0.0.1", "localhost"].includes(host)) throw new Error(`LOCAL_SUPABASE_URL must point at this machine, not ${host}`);
  return createClient(url!, KEY, { auth: { persistSession: false } });
}

function check(res: { error: { message: string } | null }, what: string) {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
}

/** Empty every table the stores use and put the settings back to the migration defaults. */
export async function resetDb(db: SupabaseClient) {
  // Roles first: their resumes, lines, scores, jobs and applications go with them.
  check(await db.from("roles").delete().not("id", "is", null), "clear roles");
  check(await db.from("resume_sources").delete().not("id", "is", null), "clear resume sources");
  check(await db.from("discovery_runs").delete().not("id", "is", null), "clear runs");
  check(await db.from("ai_usage").delete().not("id", "is", null), "clear usage");
  check(await db.from("answer_bank").delete().not("id", "is", null), "clear answer bank");
  check(
    await db
      .from("app_settings")
      .update({ daily_review_limit: 40, us_daily_roles: 20, non_us_daily_roles_per_geo: 15, non_us_min_fit_score: 65, monthly_spend_cap_usd: 90, tailoring_throttle_usd: 75, daily_scoring_limit: 60, daily_tailoring_limit: 60 })
      .eq("id", true),
    "reset settings",
  );
}

/** The tailoring fixtures' template and three masters, as resume_sources rows. */
export async function seedSources(db: SupabaseClient, template: string, masters: MasterInput[]) {
  check(
    await db.from("resume_sources").insert([
      { kind: "template", slot: 1, label: null, content_text: template, precedence: null, flag_sole_facts: false, no_numbers: false },
      ...masters.map((m) => ({
        kind: "master", slot: m.slot, label: m.label ?? null, content_text: m.text, precedence: m.precedence,
        flag_sole_facts: !!m.flagSoleFacts, no_numbers: !!m.noNumbers,
      })),
    ]),
    "seed resume sources",
  );
}

/** A role already in today's review queue; returns its id. */
export async function seedQueuedRole(db: SupabaseClient, n: number, geography: string, jdText: string, queueDate = "2026-12-02"): Promise<string> {
  const { data, error } = await db
    .from("roles")
    .insert({
      source: "greenhouse", company: `Acme Pay ${n}`, title: "Senior Product Manager, Fraud", geography, role_family: "senior_pm",
      jd_url: `https://example.com/jobs/${n}`, jd_text: jdText, status: "queued", queue_date: queueDate, queue_rank: n,
    })
    .select("id")
    .single();
  if (error) throw new Error(`seed role: ${error.message}`);
  return data.id;
}
