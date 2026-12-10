// Fixed scope from the approved plan. Keep in sync with supabase/migrations.

export const GEOGRAPHIES = [
  "bay_area",
  "silicon_valley",
  "usa",
  "canada",
  "bengaluru",
  "chennai",
  "hyderabad",
  "singapore",
  "dubai",
  "abu_dhabi",
] as const;
export type Geography = (typeof GEOGRAPHIES)[number];

export const US_GEOGRAPHIES: readonly Geography[] = ["bay_area", "silicon_valley", "usa"];

export const ROLE_FAMILIES = [
  "senior_pm",
  "staff_pm",
  "lead_pm",
  "principal_pm",
  "senior_program_manager",
  "technical_program_manager",
  "lead_program_manager",
] as const;
export type RoleFamily = (typeof ROLE_FAMILIES)[number];

export type Actor = "user" | "app" | "muse";

export const APPLICATION_STATUSES = [
  "preparing",
  "ready_for_user",
  "submitted",
  "confirmed",
  "interview",
  "offer",
  "rejected",
  "withdrawn",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export type ResumeSourceKind = "template" | "master";
export const MAX_MASTER_SLOTS = 3;
export const TEMPLATE_SLOTS = 1;

export const MODELS = {
  us: "claude-sonnet-5-5",
  otherGeos: "claude-haiku-5-5",
} as const;

/** Claude models Saran can pick for tailoring in Settings (defaults above when unset). */
export const TAILOR_MODELS = [
  ["claude-haiku-5-5", "Haiku 5.5", "Cheapest; plain phrasing"],
  ["claude-sonnet-5-5", "Sonnet 5.5", "Good writing at a moderate price"],
  ["claude-opus-5-5", "Opus 5.5", "Best judgment for PM resumes"],
  ["claude-fable-5-2", "Fable 5.2", "Most capable; slower and twice Opus's price"],
] as const;
export type TailorModel = (typeof TAILOR_MODELS)[number][0];
export const isTailorModel = (v: unknown): v is TailorModel => TAILOR_MODELS.some(([m]) => m === v);
