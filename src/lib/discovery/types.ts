import type { Geography, RoleFamily } from "../domain";

export type Ats = "greenhouse" | "lever" | "ashby";
/** "hiringcafe": a role the user (or Muse) found on HiringCafe and pasted in; it gets priority. */
export type SourceName = Ats | "job_bank" | "hiringcafe";

export type PayPeriod = "year" | "month" | "hour";

export interface Pay {
  min: number | null;
  max: number | null;
  currency: string | null; // ISO code: USD, CAD, INR, SGD, AED
  period: PayPeriod;
}

/** One posting as read from a source, before any filtering. */
export interface RawPosting {
  source: SourceName;
  externalId: string;
  company: string;
  title: string;
  /** Every location string the posting lists (primary first). */
  locations: string[];
  /** Country hint from structured fields (e.g. Lever `country`, Ashby address). */
  countryHint?: string | null;
  remote?: boolean | null;
  jdUrl: string;
  applyUrl?: string | null;
  jdText: string;
  /** Pay from structured fields, when the source has them. Text is parsed as a fallback. */
  pay?: Pay | null;
  postedAt?: string | null;
}

/** A posting that matched a target title and geography, ready to store. */
export interface Candidate extends RawPosting {
  roleFamily: RoleFamily;
  geography: Geography;
  locationText: string;
  ats: Ats | null;
  pay: Pay | null;
  payUnknown: boolean;
  sponsorshipNote: string | null;
  /** Null when the candidate passes every filter. */
  filterReason: FilterReason | null;
}

export type FilterReason = "pay_below_floor" | "no_sponsorship";

/** Why a posting was not even kept as a candidate. Counted, not stored. */
export type SkipReason = "title_not_target" | "geography_out_of_scope";

/** Injectable fetch so tests never touch the network. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
