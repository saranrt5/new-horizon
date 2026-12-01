import {
  type Actor,
  type ApplicationStatus,
  type Geography,
  MODELS,
  US_GEOGRAPHIES,
} from "./domain";

export function isUS(geo: Geography): boolean {
  return US_GEOGRAPHIES.includes(geo);
}

/** Sonnet for US roles, Haiku for every other geography (approved architecture). */
export function modelForGeography(geo: Geography): string {
  return isUS(geo) ? MODELS.us : MODELS.otherGeos;
}

/** Non-US roles enter the queue only above the fit line (default 65). US roles always qualify. */
export function passesFitLine(geo: Geography, preTailorScore: number, minNonUs = 65): boolean {
  return isUS(geo) || preTailorScore > minNonUs;
}

/**
 * Who may move an application into a status. Only the user submits.
 * The app and Muse may prepare and fill; tracking statuses after submit
 * (confirmed, interview, ...) can be recorded by the app from email receipts.
 */
export function canSetApplicationStatus(actor: Actor, to: ApplicationStatus): boolean {
  if (to === "submitted") return actor === "user";
  if (to === "withdrawn") return actor === "user";
  if (actor === "muse") return to === "preparing" || to === "ready_for_user";
  return true;
}

/** Tailored resumes are approved by the user only. */
export function canApproveResume(actor: Actor): boolean {
  return actor === "user";
}

export interface QueueCandidate {
  id: string;
  geography: Geography;
  score: number;
}

/**
 * Daily review queue: at most `limit` roles (max 40), US first, then by score.
 */
export function buildReviewQueue<T extends QueueCandidate>(candidates: T[], limit = 40): T[] {
  const cap = Math.min(Math.max(limit, 0), 40);
  return [...candidates]
    .sort((a, b) => Number(isUS(b.geography)) - Number(isUS(a.geography)) || b.score - a.score)
    .slice(0, cap);
}
