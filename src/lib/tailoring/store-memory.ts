import type { Geography } from "../domain";
import type { JobPatch, JobStatus, SavedResume, Sources, StuckRole, TailoringSettings, TailoringStore, TailorTask, UsageRow } from "./store";

export interface MemRole {
  id: string;
  company: string;
  title: string;
  jdText: string;
  geography: Geography | null;
  status: "queued" | "carried_over" | "new";
  queueRank: number;
}

interface MemJob {
  batchId: string;
  promptVersion?: string;
  roleId: string;
  model: string;
  attempt: number;
  estimatedCostUsd: number;
  status: JobStatus;
  errors: string[];
  tailoredResumeId?: string;
}

/** In-memory store for tests and local runs. */
export class MemoryTailoringStore implements TailoringStore {
  settings: TailoringSettings = { monthlySpendCapUsd: 90, tailoringThrottleUsd: 75, dailyTailoringLimit: 60, factCheckMinSupport: 0.6 };
  spend = 0;
  roles: MemRole[] = [];
  jobs: MemJob[] = [];
  resumes: (SavedResume & { id: string })[] = [];
  usage: UsageRow[] = [];

  constructor(public sources: Sources | null) {}

  async getSettings() {
    return this.settings;
  }
  async getSources() {
    return this.sources;
  }
  async rolesToTailor(limit: number, maxAttempts: number): Promise<TailorTask[]> {
    return this.roles
      .filter((r) => r.status === "queued" || r.status === "carried_over")
      .filter((r) => !this.resumes.some((x) => x.roleId === r.id))
      .filter((r) => !this.jobs.some((j) => j.roleId === r.id && j.status === "pending"))
      .filter((r) => this.jobs.filter((j) => j.roleId === r.id && j.status !== "retired").length < maxAttempts)
      .sort((a, b) => a.queueRank - b.queueRank)
      .slice(0, limit)
      .map((r) => {
        const past = this.jobs.filter((j) => j.roleId === r.id);
        const last = past[past.length - 1];
        return {
          roleId: r.id,
          company: r.company,
          title: r.title,
          jdText: r.jdText,
          geography: r.geography,
          attempt: (last?.attempt ?? 0) + 1,
          previousErrors: last?.errors.length ? last.errors : undefined,
        };
      });
  }
  async stuckRoles(maxAttempts: number): Promise<StuckRole[]> {
    return this.roles
      .filter((r) => r.status === "queued" || r.status === "carried_over")
      .filter((r) => !this.resumes.some((x) => x.roleId === r.id))
      .sort((a, b) => a.queueRank - b.queueRank)
      .flatMap((r) => {
        const past = this.jobs.filter((j) => j.roleId === r.id);
        if (past.filter((j) => j.status !== "retired").length < maxAttempts || past.some((j) => j.status === "pending")) return [];
        return [{ roleId: r.id, company: r.company, title: r.title, errors: past[past.length - 1].errors }];
      });
  }
  async clearFailedTries(roleIds: string[]) {
    for (const j of this.jobs) if (roleIds.includes(j.roleId) && (j.status === "invalid" || j.status === "failed")) j.status = "retired";
  }
  async jdText(roleId: string) {
    return this.roles.find((r) => r.id === roleId)?.jdText ?? "";
  }
  async monthToDateSpendUsd() {
    const pending = this.jobs.filter((j) => j.status === "pending").reduce((s, j) => s + j.estimatedCostUsd, 0);
    return this.spend + pending + this.usage.filter((u) => !u.model.startsWith("gemini-")).reduce((s, u) => s + u.costUsd, 0);
  }
  async startJobs(batchId: string, jobs: { roleId: string; model: string; attempt: number; estimatedCostUsd: number; promptVersion?: string }[]) {
    // Same rule as the database's unique (role_id, attempt): all or nothing.
    if (jobs.some((j) => this.jobs.some((x) => x.roleId === j.roleId && x.attempt === j.attempt))) {
      throw new Error("duplicate key value violates unique constraint \"tailoring_jobs_role_attempt_unique\"");
    }
    for (const j of jobs) this.jobs.push({ batchId, ...j, status: "pending", errors: [] });
  }
  async batchPromptVersion(batchId: string) {
    return this.jobs.find((j) => j.batchId === batchId && j.promptVersion)?.promptVersion ?? null;
  }
  async renameBatch(from: string, to: string) {
    for (const j of this.jobs) if (j.batchId === from && j.status === "pending") j.batchId = to;
  }
  async dropBatch(batchId: string) {
    this.jobs = this.jobs.filter((j) => !(j.batchId === batchId && j.status === "pending"));
  }
  async pendingBatchIds() {
    return [...new Set(this.jobs.filter((j) => j.status === "pending").map((j) => j.batchId))];
  }
  async pendingRoleIds(batchId: string) {
    return new Set(this.jobs.filter((j) => j.batchId === batchId && j.status === "pending").map((j) => j.roleId));
  }
  async roleNames(roleIds: string[]) {
    return new Map(this.roles.filter((r) => roleIds.includes(r.id)).map((r) => [r.id, `${r.company} · ${r.title}`]));
  }
  claims = new Map<string, number>();
  async claimJob(batchId: string, roleId: string, now: Date) {
    const k = `${batchId}/${roleId}`;
    const j = this.jobs.find((x) => x.batchId === batchId && x.roleId === roleId && x.status === "pending");
    const at = this.claims.get(k);
    if (!j || (at !== undefined && now.getTime() - at < 10 * 60_000)) return false;
    this.claims.set(k, now.getTime());
    return true;
  }
  async releaseJob(batchId: string, roleId: string) {
    this.claims.delete(`${batchId}/${roleId}`);
  }
  async finishJob(batchId: string, roleId: string, patch: JobPatch) {
    const j = this.jobs.find((x) => x.batchId === batchId && x.roleId === roleId);
    if (!j) throw new Error(`no job ${batchId}/${roleId}`);
    j.status = patch.status;
    j.errors = patch.errors ?? [];
    j.tailoredResumeId = patch.tailoredResumeId;
  }
  async resumeIdFor(roleId: string) {
    return this.resumes.filter((r) => r.roleId === roleId).pop()?.id ?? null;
  }
  /** Set to make saveResume throw for this role (crash tests). */
  failSaveFor: string | null = null;
  async saveResume(r: SavedResume) {
    if (this.failSaveFor === r.roleId) throw new Error("storage down");
    const id = `resume_${this.resumes.length + 1}`;
    this.resumes.push({ ...r, id });
    return id;
  }
  async logUsage(rows: UsageRow[]) {
    this.usage.push(...rows);
  }
}
