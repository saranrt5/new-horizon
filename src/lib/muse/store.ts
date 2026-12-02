import type { Geography, RoleFamily } from "../domain";

export interface NewRole {
  company: string;
  title: string;
  jdUrl: string;
  applyUrl?: string;
  locationText?: string;
  geography?: Geography;
  roleFamily?: RoleFamily;
  jdText: string;
}

export const TRACKING_STATUSES = ["confirmed", "interview", "offer", "rejected"] as const;
export type TrackingStatus = (typeof TRACKING_STATUSES)[number];

/** What Muse can read and write. Approve and submit act only on pending work and are recorded as Muse's. */
export interface MuseStore {
  /** Roles newest first, optionally by status, each with its application status if any. */
  listRoles(status: string | undefined, limit: number): Promise<Record<string, unknown>[]>;
  /** One role with its scores, newest resume package (signed file links), application and its events. Null if unknown. */
  getRole(roleId: string): Promise<Record<string, unknown> | null>;
  /** Stores a role as added by Muse (status new, so the daily run scores it). Same job URL = the existing role. */
  addRole(role: NewRole): Promise<{ roleId: string; existing: boolean }>;
  /** Approves the newest draft resume of a role still in the review queue (bound to the PDF hash Muse saw). Returns the application id. */
  approveResume(roleId: string, resumeId: string, pdfSha256: string): Promise<string>;
  /** Records that Muse pressed Submit on the employer site for an application in ready_for_user. */
  markSubmittedByMuse(applicationId: string, note: string | null): Promise<void>;
  /** After the application was submitted: move to confirmed/interview/offer/rejected and/or add a note. Returns the status. */
  updateTracking(applicationId: string, status: TrackingStatus | null, note: string | null, confirmationRef: string | null): Promise<string>;
}
