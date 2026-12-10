import type { Geography } from "../domain";
import type { CollectResult, ScoreRequest } from "./scorer";
import type { QueueInput, QueueOutput, QueueSettings } from "./select";
import type { Board } from "./boards";
import type { Candidate } from "./types";

export interface DiscoverySettings extends QueueSettings {
  monthlySpendCapUsd: number;
  dailyScoringLimit: number;
}

export type ScoreTask = ScoreRequest & { geography: Geography };

export interface RunPatch {
  status: "scoring" | "done" | "failed";
  stats?: Record<string, unknown>;
  scoringBatchId?: string | null;
  scoringRoleIds?: string[];
  /** Held against the monthly cap until the batch is collected. */
  estimatedCostUsd?: number;
  error?: string | null;
}

export interface PendingRun {
  id: string;
  batchId: string;
  roleIds: string[];
}

/** Everything the discover and rank runs read or write. Supabase in production, memory in tests. */
export interface DiscoveryStore {
  getSettings(): Promise<DiscoverySettings>;
  /** All filled master resumes, as one text block (empty string when none are filled yet). */
  getMastersText(): Promise<string>;
  /** Which of these URLs / dedupe keys are already stored. */
  findExisting(jdUrls: string[], dedupeKeys: string[]): Promise<{ urls: Set<string>; keys: Set<string> }>;
  insertRoles(cands: Candidate[]): Promise<void>;
  /**
   * Stores a role the user found on HiringCafe (source 'hiringcafe', added by the user).
   * A role already stored and still 'new' is re-tagged and counted as found now, so it gets the same priority.
   */
  addFind(c: Candidate, by?: "user" | "muse"): Promise<"added" | "promoted" | "exists">;
  /** Boards of HiringCafe finds, read every day from then on. */
  learnedBoards(): Promise<Board[]>;
  /** Unfiltered 'new' roles with no pre-tailor score and not in a pending batch, best geography first, newest first. */
  rolesToScore(limit: number): Promise<ScoreTask[]>;
  monthToDateSpendUsd(now: Date): Promise<number>;
  /** Starts a run. Refuses (throws) while another run is still running: one discover run at a time. */
  startRun(now: Date): Promise<string>;
  /** Marks runs still 'running' that started before this time as failed (they died without finishing). */
  failStaleRuns(before: Date, now: Date): Promise<void>;
  reserveScoring(id: string, roleIds: string[], cost: number): Promise<void>;
  finishRun(id: string, patch: RunPatch, now: Date): Promise<void>;
  pendingRuns(): Promise<PendingRun[]>;
  saveScores(done: Extract<CollectResult, { status: "done" }>, model: string, promptVersion: string): Promise<void>;
  /** Queue inputs for a weekday (Pacific date, YYYY-MM-DD). */
  queueState(date: string, freshSince: Date): Promise<QueueInput>;
  /** True when a queue was already built for this date (keeps the rank run idempotent). */
  hasQueue(date: string): Promise<boolean>;
  applyQueue(date: string, out: QueueOutput): Promise<void>;
  /** Highest queue rank on this date (0 when none). */
  maxQueueRank(date: string): Promise<number>;
}
