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
] as const;

