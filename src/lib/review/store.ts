import type { Geography } from "../domain";
import type { Breakdown } from "../discovery/scorer";
import type { Flag } from "../tailoring/validate";
import type { Assessment, LayoutAudit } from "../tailoring/schema";
import type { DiffRow } from "./diff";

export type Region = "us" | "canada" | "india" | "singapore" | "uae";

/** Work-authorization answers differ by country; answer_bank keys `work_auth.<region>.*` apply only there. */
export const REGION: Record<Geography, Region> = {
  bay_area: "us",
  silicon_valley: "us",
  usa: "us",
  canada: "canada",
  bengaluru: "india",
  chennai: "india",
  hyderabad: "india",
  singapore: "singapore",
  dubai: "uae",
  abu_dhabi: "uae",
};

export interface BankRow {
  question_key: string;
  question: string;
  answer: string | null;
  status: "open" | "confirmed" | "confirmed_no_numbers" | "partial";
  use_in: "resume" | "form" | "both";
}

export interface FormAnswer {
  key: string;
  question: string;
  answer: string;
}

/** The answer-bank rows that belong on this role's form, plus the questions still open (the user answers those). */
export function formAnswers(geo: Geography | null, rows: BankRow[]): { answers: FormAnswer[]; open: string[] } {
  const prefix = geo ? `work_auth.${REGION[geo]}.` : null;
  const form = rows
    .filter((r) => r.use_in !== "resume")
    .filter((r) => !r.question_key.startsWith("work_auth.") || (prefix !== null && r.question_key.startsWith(prefix)))
    .sort((a, b) => a.question_key.localeCompare(b.question_key));
  return {
    answers: form.filter((r) => r.status !== "open" && r.answer).map((r) => ({ key: r.question_key, question: r.question, answer: r.answer! })),
    open: form.filter((r) => r.status === "open").map((r) => r.question),
  };
}

export interface ResumeView {
  id: string;
  status: "draft" | "approved" | "rejected";
  fileName: string;
  pdfSha256: string | null;
  /** Short-lived signed links (null in sample mode). */
  pdfUrl: string | null;
  docxUrl: string | null;
  gaps: string[];
  /** Master-1-only facts the user must confirm before approving. */
  flags: Flag[];
  whyCompany: string;
  /** Before/after scorecard from the tailoring run (none on older resumes). */
  assessment?: Assessment | null;
  /** Section H: rendered PDF vs the layout spec and 2.5-page target (prompt v2 resumes only). */
  layout?: LayoutAudit | null;
  /** Follow-up questions, each tied to a remaining gap. */
  questions?: string[];
}

/** One role as the review and apply screens (and the autofill extension) see it. */
export interface Item {
  roleId: string;
  company: string;
  title: string;
  geography: Geography | null;
  locationText: string | null;
  jdUrl: string;
  applyUrl: string | null;
  pay: string | null;
  queueDate: string | null;
  queueRank: number | null;
  carriedOver: boolean;
  fitScore: number | null;
  fitScoreAfter: number | null;
  /** The pre-tailoring score by part, and the job-post requirements the masters miss. */
  breakdown: Breakdown | null;
  topMisses: string[];
  resume: ResumeView | null;
  answers: FormAnswer[];
  openQuestions: string[];
  /** Set once the resume is approved (application ready_for_user). */
  applicationId: string | null;
  /** The user pressed "Hand off to Muse": Muse may submit this one. */
  handedToMuse: boolean;
  /** Muse stopped and handed it back: what stopped it. Cleared when it is handed off again. */
  blocker?: { reason: string; at: string } | null;
  filingAttempted?: boolean;
  museHandoffAt?: string | null;
  /** The form asked for an emailed code and no code has been posted yet: Muse reads the mail and posts it. */
  codeRequested: boolean;
  /** Code Muse read from the mail (15 minutes), the extension's backup to its own Gmail read. */
  emailCode: string | null;
}

/** Everything the review and apply screens read or write. Supabase in production, memory in tests and sample mode. */
export interface ReviewStore {
  /** Queued or carried-over roles the user has not approved or skipped; US first, then score (queue_rank). */
  queue(): Promise<Item[]>;
  /** Each resume's cited lines beside their master lines (see diff.ts), keyed by resume id. */
  diffs(resumeIds: string[]): Promise<Map<string, DiffRow[]>>;
  /** The user approves the resume they saw (bound to its PDF hash); the application becomes ready_for_user. */
  approve(roleId: string, resumeId: string, pdfSha256: string): Promise<void>;
  skip(roleId: string): Promise<void>;
  /** Puts a role skipped in the last hour back where it was. */
  unskip(roleId: string): Promise<void>;
  /** Throws out the role's draft so the next batch tailors it again. Refused once approved. */
  retailor(roleId: string): Promise<void>;
  /** Approved and not yet submitted: the daily Submit sitting. */
  readyToApply(): Promise<Item[]>;
  /** The user pressed Submit on the employer site. */
  markSubmitted(applicationId: string): Promise<void>;
  /** The user lets Muse submit this application. */
  handOffToMuse(applicationId: string): Promise<void>;
  /** The user takes a handed-off application back before Muse submits it. */
  takeBackFromMuse(applicationId: string): Promise<void>;
  /** The form shows a code field: ask Muse to read the code from the mail (clears an older code). */
  requestCode(applicationId: string): Promise<void>;
}

export function payText(min: number | null, max: number | null, currency: string | null, period: string | null): string | null {
  if (min == null && max == null) return null;
  const f = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));
  const range = min != null && max != null ? `${f(min)}-${f(max)}` : f((min ?? max)!);
  return `${currency ?? ""} ${range}${period && period !== "year" ? ` per ${period}` : ""}`.trim();
}
