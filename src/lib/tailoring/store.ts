import type { Geography } from "../domain";
import type { Cell, Region } from "../ai/matrix";
import type { Usage } from "../discovery/scorer";
import type { TailoredOutput } from "./schema";
import type { MasterInput } from "./sources";
import type { ValidationReport } from "./validate";

export interface TailoringSettings {
  monthlySpendCapUsd: number;
  /** Past this month-to-date spend, only US roles are tailored (approved architecture). */
  tailoringThrottleUsd: number;
  /** Most roles sent in one daily batch. */
  dailyTailoringLimit: number;
  /** Share (0-1) of a line's words its cited lines must back (fact check tolerance). */
  factCheckMinSupport: number;
  /** Newest standing instructions, if any. */
  instructions?: string;
  /** Settings > AI models, Tailoring row: provider and model for US and international roles. Unset: Auto. */
  routes?: Record<Region, Cell>;
  /** The prompt to tailor with: Saran's newest saved prompt, compiled when saved, or the built-in one. */
  prompt?: { text: string; version: string };
}

export interface Sources {
  templateText: string;
  masters: MasterInput[];
}

export interface TailorTask {
  roleId: string;
  company: string;
  title: string;
  jdText: string;
  geography: Geography | null;
  /** 1 for the first try, 2 for the retry. */
  attempt: number;
  previousErrors?: string[];
}

/** "retired": a failed try set aside by Retry now. Kept for the record; it no longer counts toward the try limit. */
export type JobStatus = "pending" | "done" | "invalid" | "failed" | "retired";

export interface JobPatch {
  status: Exclude<JobStatus, "pending">;
  errors?: string[];
  tailoredResumeId?: string;
}

export interface SavedLine {
  section: string;
  position: number;
  text: string;
  /** First citation, kept in the original columns; all citations in `cites`. */
  masterSlot: number;
  masterLine: string;
  excerpt: string;
  cites: { ref: string; quote: string; slot: number }[];
  needsConfirmation: boolean;
}

export interface SavedResume {
  roleId: string;
  model: string;
  promptVersion: string;
  output: TailoredOutput;
  markdown: string;
  markdownTagged: string;
  fileName: string;
  pdf: Buffer;
  /** Same content as the PDF, as Word, for edits before sending. */
  docx: Buffer;
  pdfSha256: string;
  pageCount: number;
  fontSize: number;
  gaps: string[];
  whyCompany: string;
  report: ValidationReport;
  lines: SavedLine[];
  costUsd: number;
}

export interface UsageRow {
  roleId: string;
  model: string;
  usage: Usage;
  costUsd: number;
}

export interface StuckRole {
  roleId: string;
  company: string;
  title: string;
  /** The last try's grounding errors. */
  errors: string[];
}

/** Everything the tailoring runs read or write. Supabase in production, memory in tests. */
export interface TailoringStore {
  getSettings(): Promise<TailoringSettings>;
  /** Template + filled masters, or null until the template and at least one master are loaded. */
  getSources(): Promise<Sources | null>;
  /**
   * Queued roles (today's or carried over) with no tailored resume and no
   * pending job, whose unretired attempts number fewer than `maxAttempts`;
   * queue order. Retries carry the previous attempt's errors.
   */
  rolesToTailor(limit: number, maxAttempts: number): Promise<TailorTask[]>;
  /** Queued roles with no resume and no pending job that have used all `maxAttempts` tries; queue order. */
  stuckRoles(maxAttempts: number): Promise<StuckRole[]>;
  /** Marks these roles' finished failed tries retired, so the next submit gets fresh tries (attempt numbers keep counting up). */
  clearFailedTries(roleIds: string[]): Promise<void>;
  jdText(roleId: string): Promise<string>;
  monthToDateSpendUsd(now: Date): Promise<number>;
  /** Records jobs as pending. Refuses (throws) a role and attempt that is already recorded. */
  startJobs(batchId: string, jobs: { roleId: string; model: string; attempt: number; estimatedCostUsd: number; promptVersion?: string }[], now: Date): Promise<void>;
  /** The prompt version a batch was sent with, if recorded. */
  batchPromptVersion(batchId: string): Promise<string | null>;
  /** Moves a reservation's pending jobs to the real batch id once the batch is sent. */
  renameBatch(from: string, to: string): Promise<void>;
  /** Deletes a reservation's pending jobs (the batch was never sent). */
  dropBatch(batchId: string): Promise<void>;
  pendingBatchIds(): Promise<string[]>;
  /** Roles of this batch whose job is still pending (a rerun skips the ones already finished). */
  pendingRoleIds(batchId: string): Promise<Set<string>>;
  /** "Company · Title" for each role id, for run summaries. */
  roleNames(roleIds: string[]): Promise<Map<string, string>>;
  finishJob(batchId: string, roleId: string, patch: JobPatch, now: Date): Promise<void>;
  /** Takes one pending result for this collector; false when another collector has it (claimed under 10 minutes ago). */
  claimJob(batchId: string, roleId: string, now: Date): Promise<boolean>;
  /** Gives a claimed result back after an error, so the next collect retries it at once. */
  releaseJob(batchId: string, roleId: string): Promise<void>;
  /** The newest tailored resume of a role, if any. */
  resumeIdFor(roleId: string): Promise<string | null>;
  /** Stores the PDF, the resume row and one row per line; returns the resume id. */
  saveResume(r: SavedResume): Promise<string>;
  logUsage(rows: UsageRow[]): Promise<void>;
}
