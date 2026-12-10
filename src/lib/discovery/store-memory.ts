import { boardFromUrl } from "./boards";
import type { Geography } from "../domain";
import { geographyRank } from "./classify";
import { dedupeKey } from "./filters";
import type { CollectResult } from "./scorer";
import type { QueueInput, QueueOutput } from "./select";
import { DEFAULT_QUEUE_SETTINGS } from "./select";
import type { DiscoverySettings, DiscoveryStore, PendingRun, RunPatch, ScoreTask } from "./store";
import type { Candidate } from "./types";

export interface MemRole {
  id: string;
  candidate: Candidate;
  dedupeKey: string;
  status: "new" | "filtered" | "queued" | "skipped" | "carried_over" | "dropped" | "closed";
  discoveredAt: Date;
  score: number | null;
  queueDate: string | null;
  queueRank: number | null;
  /** Stands in for "an application exists for this role" (the review screen's output). */
  reviewed: boolean;
  /** Stands in for "a tailored resume exists for this role". */
  hasResume?: boolean;
}

/** In-memory store with the same rules as the Supabase store. For tests and dry runs. */
export class MemoryStore implements DiscoveryStore {
  roles: MemRole[] = [];
  runs: { id: string; status: string; startedAt?: Date; batchId: string | null; roleIds: string[]; estimatedCostUsd?: number; stats?: unknown; error?: string | null }[] = [];
  usage: { roleId: string; model: string; costUsd: number; at: Date }[] = [];
  settings: DiscoverySettings = { ...DEFAULT_QUEUE_SETTINGS, monthlySpendCapUsd: 90, dailyScoringLimit: 60 };
  mastersText = "";
  spentBeforeUsd = 0;
  private seq = 0;
  private clock = new Date(0);

  async getSettings() {
    return this.settings;
  }
  async getMastersText() {
    return this.mastersText;
  }
  async addFind(c: Candidate) {
    const found = this.roles.find((r) => r.candidate.jdUrl === c.jdUrl || r.dedupeKey === dedupeKey(c));
    if (!found) {
      await this.insertRoles([c]);
      return "added" as const;
    }
    if (found.status !== "new" || found.candidate.source === "hiringcafe") return "exists" as const;
    const jdUrl = boardFromUrl(found.candidate.jdUrl) ? found.candidate.jdUrl : c.jdUrl; // mirrors store-supabase
    found.candidate = { ...found.candidate, source: "hiringcafe", jdUrl };
    found.discoveredAt = this.clock; // a promoted find counts as fresh again, so it can still be queued
    return "promoted" as const;
  }
  async learnedBoards() {
    return this.roles.flatMap((r) => {
      const b = r.candidate.source === "hiringcafe" ? boardFromUrl(r.candidate.jdUrl) : null;
      return b ? [{ ats: b.ats, token: b.token, company: r.candidate.company }] : [];
    });
  }
  async findExisting(urls: string[], keys: string[]) {
    const u = new Set(this.roles.map((r) => r.candidate.jdUrl).filter((x) => urls.includes(x)));
    const k = new Set(this.roles.map((r) => r.dedupeKey).filter((x) => keys.includes(x)));
    return { urls: u, keys: k };
  }
  async insertRoles(cands: Candidate[]) {
    for (const c of cands) {
      this.roles.push({
        id: `role-${++this.seq}`,
        candidate: c,
        dedupeKey: dedupeKey(c),
        status: c.filterReason ? "filtered" : "new",
        discoveredAt: this.clock,
        score: null,
        queueDate: null,
        queueRank: null,
        reviewed: false,
      });
    }
  }
  async rolesToScore(limit: number): Promise<ScoreTask[]> {
    const pending = new Set(this.runs.filter((r) => r.status !== "done").flatMap((r) => r.roleIds));
    return this.roles
      .filter((r) => r.status === "new" && r.score === null && !pending.has(r.id))
      .sort(
        (a, b) =>
          geographyRank(a.candidate.geography) - geographyRank(b.candidate.geography) ||
          b.discoveredAt.getTime() - a.discoveredAt.getTime(),
      )
      .slice(0, limit)
      .map((r) => ({
        roleId: r.id,
        company: r.candidate.company,
        title: r.candidate.title,
        jdText: r.candidate.jdText,
        geography: r.candidate.geography as Geography,
      }));
  }
  async monthToDateSpendUsd() {
    const pending = this.runs.filter((r) => r.status !== "done").reduce((s, r) => s + (r.estimatedCostUsd ?? 0), 0);
    return this.spentBeforeUsd + pending + this.usage.filter((u) => !u.model.startsWith("gemini-")).reduce((s, u) => s + u.costUsd, 0);
  }
  async startRun(now: Date) {
    // Same rule as the unique index discovery_runs_one_running.
    if (this.runs.some((r) => r.status === "running")) throw new Error('duplicate key value violates unique constraint "discovery_runs_one_running"');
    this.clock = now;
    const id = `run-${this.runs.length + 1}`;
    this.runs.push({ id, status: "running", startedAt: now, batchId: null, roleIds: [] });
    return id;
  }
  async failStaleRuns(before: Date) {
    for (const r of this.runs) if (r.status === "running" && r.startedAt! < before) Object.assign(r, { status: "failed", error: "stopped before it finished" });
  }
  async reserveScoring(id: string, roleIds: string[], cost: number) {
    const run = this.runs.find((r) => r.id === id && r.status === "running" && !r.roleIds.length);
    if (!run) throw new Error("Scoring reservation expired");
    Object.assign(run, { roleIds, estimatedCostUsd: cost });
  }
  async finishRun(id: string, patch: RunPatch) {
    const run = this.runs.find((r) => r.id === id);
    if (!run) throw new Error(`no run ${id}`);
    run.status = patch.status;
    if (patch.scoringBatchId !== undefined) run.batchId = patch.scoringBatchId;
    if (patch.scoringRoleIds) run.roleIds = patch.scoringRoleIds;
    if (patch.stats) run.stats = patch.stats;
    if (patch.estimatedCostUsd !== undefined) run.estimatedCostUsd = patch.estimatedCostUsd;
    if (patch.error !== undefined) run.error = patch.error;
  }
  async pendingRuns(): Promise<PendingRun[]> {
    return this.runs
      .filter((r) => r.status === "scoring" && r.batchId)
      .map((r) => ({ id: r.id, batchId: r.batchId as string, roleIds: r.roleIds }));
  }
  async saveScores(done: Extract<CollectResult, { status: "done" }>, model: string) {
    for (const res of done.results) {
      const role = this.roles.find((r) => r.id === res.roleId);
      if (role) role.score = res.score;
      this.usage.push({ roleId: res.roleId, model, costUsd: res.costUsd, at: this.clock });
    }
  }
  async queueState(date: string, freshSince: Date): Promise<QueueInput> {
    const cand = (r: MemRole) => ({ roleId: r.id, geography: r.candidate.geography, score: r.score ?? 0, priority: r.candidate.source === "hiringcafe" });
    const shown = (r: MemRole) => r.queueDate !== null && r.queueDate < date && !r.reviewed && (r.status === "queued" || r.status === "carried_over");
    const earlier = (r: MemRole) => shown(r) && !!r.hasResume;
    return {
      fresh: this.roles
        .filter((r) => r.status === "new" && r.score !== null && r.discoveredAt >= freshSince)
        .map(cand),
      unreviewedYesterday: this.roles.filter((r) => r.status === "queued" && earlier(r)).map(cand),
      unreviewedCarried: this.roles.filter((r) => r.status === "carried_over" && earlier(r)).map((r) => r.id),
      waitingForResume: this.roles.filter((r) => shown(r) && !r.hasResume).sort((a, b) => (a.queueRank ?? 0) - (b.queueRank ?? 0)).map((r) => ({ roleId: r.id, carried: r.status === "carried_over" })),
    };
  }
  async hasQueue(date: string) {
    return this.roles.some((r) => r.queueDate === date);
  }
  async maxQueueRank(date: string) {
    return Math.max(0, ...this.roles.filter((r) => r.queueDate === date).map((r) => r.queueRank ?? 0));
  }
  async applyQueue(date: string, out: QueueOutput) {
    for (const q of out.queue) {
      const r = this.roles.find((x) => x.id === q.roleId);
      if (!r) continue;
      r.status = q.carriedOver ? "carried_over" : "queued";
      r.queueDate = date;
      r.queueRank = q.rank;
    }
    for (const id of out.dropped) {
      const r = this.roles.find((x) => x.id === id);
      if (r) Object.assign(r, { status: "dropped", queueRank: null });
    }
  }
}
