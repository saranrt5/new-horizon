import { beforeAll, describe, expect, it } from "vitest";
import { hasLocalSupabase, localDb, resetDb } from "../../test/local-supabase";
import { BOARDS, fakeFetch, JOB_BANK_URL } from "./__fixtures__/feeds";
import { runDiscover, runRank } from "./pipeline";
import { MockScorer } from "./scorer";
import { MemoryStore } from "./store-memory";
import { SupabaseStore } from "./store-supabase";

const MASTER = "Led fraud and risk products for payments at scale. Machine learning models, experimentation, lending.";

/** jd_url -> status / rank / filter reason, the same shape for both stores. */
type Snapshot = Record<string, { status: string; rank: number | null; filter: string | null }>;

// The same pipeline runs on the memory store (what every other test uses) and on the real
// Supabase store; both must end in the same state. Runs only with a local Supabase.
describe.skipIf(!hasLocalSupabase)("discovery store on a real Supabase", () => {
  const db = hasLocalSupabase ? localDb() : (null as never);
  const sb = new SupabaseStore(db);
  const mem = new MemoryStore();
  let now = new Date("2026-12-01T10:00:00Z"); // Tue 2 AM PT
  const deps = (store: SupabaseStore | MemoryStore, scorer: MockScorer) => ({
    store, scorer, fetch: fakeFetch, boards: BOARDS, jobBankCsvUrl: JOB_BANK_URL, now: () => now,
  });
  const sbScorer = new MockScorer();
  const memScorer = new MockScorer();

  const sbSnapshot = async (): Promise<Snapshot> => {
    const { data, error } = await db.from("roles").select("jd_url, status, queue_rank, filter_reason");
    if (error) throw error;
    return Object.fromEntries(data.map((r) => [r.jd_url, { status: r.status, rank: r.queue_rank, filter: r.filter_reason }]));
  };
  const memSnapshot = (): Snapshot =>
    Object.fromEntries(mem.roles.map((r) => [r.candidate.jdUrl, { status: r.status, rank: r.queueRank, filter: r.candidate.filterReason }]));

  beforeAll(async () => {
    await resetDb(db);
    const { error } = await db.from("resume_sources").insert({ kind: "master", slot: 1, label: "Product", content_text: MASTER, precedence: 1 });
    if (error) throw error;
    mem.mastersText = await sb.getMastersText();
    mem.settings = await sb.getSettings();
  });

  it("reads settings and masters as stored", async () => {
    expect(await sb.getSettings()).toEqual({
      dailyReviewLimit: 40, usDailyRoles: 20, nonUsDailyRolesPerGeo: 15, nonUsMinFitScore: 65, monthlySpendCapUsd: 90, dailyScoringLimit: 60,
    });
    expect(await sb.getMastersText()).toBe(`=== Master 1 (Product) ===\n${MASTER}`);
  });

  it("discovers, filters and sends the same roles for scoring as the memory store", async () => {
    const a = await runDiscover(deps(sb, sbScorer));
    const b = await runDiscover(deps(mem, memScorer));
    expect({ ...a, runId: 0 }).toEqual({ ...b, runId: 0 });
    expect(a.inserted).toBe(11);
    expect(await sbSnapshot()).toEqual(memSnapshot());
    expect(sbScorer.submitted[0].map((t) => t.title)).toEqual(memScorer.submitted[0].map((t) => t.title));
    // The batch is in flight: its estimate counts against the cap and its roles are not offered again.
    expect(await sb.pendingRuns()).toEqual([{ id: a.runId, batchId: "mock_batch_1", roleIds: expect.any(Array) }]);
    expect(await sb.monthToDateSpendUsd(now)).toBeCloseTo(a.scoring.estimatedCostUsd, 4);
    expect(await sb.rolesToScore(60)).toEqual([]);
  });

  it("counts only Claude usage against the cap: Gemini runs on its own credits", async () => {
    const row = (model: string, cost: number) => ({ purpose: "other", model, batch: true, cost_usd: cost });
    const before = await sb.monthToDateSpendUsd(new Date());
    expect((await db.from("ai_usage").insert([row("claude-sonnet-5-5", 0.5), row("gemini-3.5-flash-lite", 2)])).error).toBeNull();
    expect(await sb.monthToDateSpendUsd(new Date())).toBeCloseTo(before + 0.5, 4);
    expect((await db.from("ai_usage").delete().eq("purpose", "other")).error).toBeNull();
  });

  it("finds stored roles by job URL and by dedupe key", async () => {
    const { data } = await db.from("roles").select("jd_url, dedupe_key").limit(1).single();
    const found = await sb.findExisting([data!.jd_url, "https://example.com/none"], [data!.dedupe_key, "nobody|nothing|usa"]);
    expect(found).toEqual({ urls: new Set([data!.jd_url]), keys: new Set([data!.dedupe_key]) });
  });

  it("builds the same weekday queue as the memory store", async () => {
    // The database stamps discovered_at with the real clock; put it at the test's 2 AM run.
    await db.from("roles").update({ discovered_at: "2026-12-01T10:00:00Z" }).not("id", "is", null);
    now = new Date("2026-12-01T14:00:00Z"); // 6 AM PT
    const a = await runRank(deps(sb, sbScorer));
    const b = await runRank(deps(mem, memScorer));
    expect(a).toEqual({ ...b, batches: [{ ...b.batches[0] }] });
    expect(a.queued).toBeGreaterThan(0);
    expect(await sbSnapshot()).toEqual(memSnapshot());
    expect(await sb.hasQueue("2026-12-01")).toBe(true);
    expect(await sb.pendingRuns()).toEqual([]);
    // Collected: the estimate is gone, recorded usage (0 for the mock) remains.
    expect(await sb.monthToDateSpendUsd(now)).toBe(0);
    const { count } = await db.from("scores").select("id", { count: "exact", head: true });
    expect(count).toBe(8);
  });

  it("is idempotent: a retried discover or rank run changes nothing and sends nothing", async () => {
    const before = await sbSnapshot();
    const again = await runDiscover(deps(sb, sbScorer));
    expect(again).toMatchObject({ inserted: 0, duplicates: 11, scoring: { roles: 0 } });
    expect(await runRank(deps(sb, sbScorer))).toMatchObject({ batches: [], queued: 0, dropped: 0 });
    expect(await sbSnapshot()).toEqual(before);
    expect(sbScorer.submitted).toHaveLength(1);
    const { count } = await db.from("scores").select("id", { count: "exact", head: true });
    expect(count).toBe(8); // nothing scored twice
  });

  it("keeps shown roles that never got a resume, like the memory store", async () => {
    for (const iso of ["2026-12-02T14:00:00Z", "2026-12-03T14:00:00Z"]) {
      now = new Date(iso);
      const a = await runRank(deps(sb, sbScorer));
      const b = await runRank(deps(mem, memScorer));
      expect(a).toEqual(b);
      expect(await sbSnapshot()).toEqual(memSnapshot());
    }
    // No resumes in this database, so nothing could be reviewed: nothing is carried over or dropped.
    expect(Object.values(await sbSnapshot()).some((r) => r.status === "dropped")).toBe(false);
  });

  it("lets one discover run go at a time, so scoring is sent once", async () => {
    await resetDb(db);
    await db.from("resume_sources").insert({ kind: "master", slot: 1, label: "Product", content_text: MASTER, precedence: 1 });
    const scorer = new MockScorer();
    now = new Date("2026-12-01T10:00:00Z");
    const runs = await Promise.all([runDiscover(deps(sb, scorer)), runDiscover(deps(sb, scorer))]);
    expect(runs.map((r) => r.inserted).sort()).toEqual([0, 11]);
    expect(scorer.submitted).toHaveLength(1);
    const { data } = await db.from("discovery_runs").select("status");
    expect(data).toEqual([{ status: "scoring" }]);
  });

  it("fails a run that died, so it can't block the next one", async () => {
    const id = await sb.startRun(new Date("2026-12-01T09:00:00Z"));
    await db.from("discovery_runs").update({ started_at: "2026-12-01T09:00:00Z" }).eq("id", id);
    await expect(sb.startRun(now)).rejects.toThrow(/discovery_runs_one_running/);
    await sb.failStaleRuns(new Date("2026-12-01T09:50:00Z"), now);
    const { data } = await db.from("discovery_runs").select("status, error").eq("id", id).single();
    expect(data).toEqual({ status: "failed", error: "stopped before it finished" });
  });

  it("marks a run failed with its error", async () => {
    const id = await sb.startRun(now);
    await sb.finishRun(id, { status: "failed", error: "feed down" }, now);
    const { data } = await db.from("discovery_runs").select("status, error, finished_at").eq("id", id).single();
    expect(data).toMatchObject({ status: "failed", error: "feed down", finished_at: expect.any(String) });
  });
});
