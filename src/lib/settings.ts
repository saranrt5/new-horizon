import type { SupabaseClient } from "@supabase/supabase-js";

/** Editable limits on Settings: column, label, min, max. Bounds match the database checks. */
export const LIMITS = [
  ["weekly_interview_target", "Weekly interview target", 1, 50],
  ["us_daily_roles", "US roles per weekday", 1, 40],
  ["non_us_daily_roles_per_geo", "Roles per other region", 0, 40],
  ["non_us_min_fit_score", "Fit line outside the US", 0, 100],
  ["daily_scoring_limit", "Roles scored per day", 0, 200],
  ["daily_review_limit", "Review queue size", 1, 40],
  ["daily_tailoring_limit", "Resumes tailored per day", 0, 100],
  ["monthly_spend_cap_usd", "Monthly AI cap (USD)", 1, 90],
  ["fact_check_min_support", "Fact check: words backed (%)", 40, 90],
  ["approval_added_lines_max", "Approval needed above N added lines", 0, 100],
] as const;

/** Resumes with more added lines than this skip bulk approve on Review (Settings > Limits). */
export const DEFAULT_APPROVAL_MAX = 8;

/** The saved threshold; the default without a database (sample mode) or before the migration. */
export async function approvalMax(db: SupabaseClient | null): Promise<number> {
  if (!db) return DEFAULT_APPROVAL_MAX;
  const { data } = await db.from("app_settings").select("approval_added_lines_max").single();
  const n = Number(data?.approval_added_lines_max);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_APPROVAL_MAX;
}

