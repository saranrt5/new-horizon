import { beforeAll, describe, expect, it } from "vitest";
import { hasLocalSupabase, localDb, resetDb, seedQueuedRole, seedSources } from "../../test/local-supabase";
import { JD, MASTER_2, MASTERS } from "./__fixtures__/fixture";
import { runTailorCollect, runTailorSubmit } from "./pipeline";
import { MemoryTailoringStore } from "./store-memory";
import { SupabaseTailoringStore } from "./store-supabase";
import { MockTailorer } from "./tailorer";

// The tailoring run on the real Supabase store: the database's grounding trigger checks
// every stored line, and Storage keeps the PDF and Word files. Runs only with a local Supabase.
describe.skipIf(!hasLocalSupabase)("tailoring store on a real Supabase", () => {
  const db = hasLocalSupabase ? localDb() : (null as never);
  const sb = new SupabaseTailoringStore(db);
  const now = new Date("2026-12-02T15:00:00Z");
  const tailorer = new MockTailorer();
  const deps = { store: sb, tailorer, now: () => now };
  let us = "";
  let india = "";

  beforeAll(async () => {
    await resetDb(db);
    us = await seedQueuedRole(db, 1, "usa", JD);
    india = await seedQueuedRole(db, 2, "chennai", JD);
  });

  it("holds tailoring until the template and a master are loaded", async () => {
    expect(await sb.getSources()).toBeNull();
    expect(await runTailorSubmit(deps)).toMatchObject({ status: "skipped" });
    await seedSources(db, MASTER_2, MASTERS);
    const s = await sb.getSources();
    expect(s?.templateText).toBe(MASTER_2);
    expect(s?.masters.map((m) => [m.slot, m.precedence, !!m.flagSoleFacts, !!m.noNumbers]).sort()).toEqual([
      [1, 2, true, false], [2, 1, false, false], [3, 3, false, true],
    ]);
    expect(await sb.getSettings()).toEqual({ monthlySpendCapUsd: 90, tailoringThrottleUsd: 75, dailyTailoringLimit: 60, factCheckMinSupport: 0.6, models: {} });
  });

  it("sends the same roles, models and estimates as the memory store", async () => {
    const mem = new MemoryTailoringStore({ templateText: MASTER_2, masters: MASTERS });
    mem.roles = [
      { id: us, company: "Acme Pay 1", title: "Senior Product Manager, Fraud", jdText: JD, geography: "usa", status: "queued", queueRank: 1 },
      { id: india, company: "Acme Pay 2", title: "Senior Product Manager, Fraud", jdText: JD, geography: "chennai", status: "queued", queueRank: 2 },
    ];
    const memSub = await runTailorSubmit({ store: mem, tailorer: new MockTailorer(), now: () => now });
    const sub = await runTailorSubmit(deps);
    expect(sub).toEqual({ ...memSub, batchId: "mock_tailor_1" });
    expect(tailorer.submitted[0].map((r) => [r.roleId, r.model])).toEqual([[us, "claude-sonnet-5-5"], [india, "claude-haiku-5-5"]]);
    expect(await sb.pendingBatchIds()).toEqual(["mock_tailor_1"]);
    expect(await sb.pendingRoleIds("mock_tailor_1")).toEqual(new Set([us, india]));
    // Sent but not collected: the estimate holds room under the cap, and the roles are not offered again.
    expect(await sb.monthToDateSpendUsd(now)).toBeCloseTo(sub.estimatedCostUsd!, 4);
    expect(await sb.rolesToTailor(60, 2)).toEqual([]);
  });

  it("stores each resume, its files and its sourced lines, and closes the jobs", async () => {
    const sum = await runTailorCollect(deps);
    expect(sum).toMatchObject({ batches: 1, saved: 2, invalid: 0, failed: 0, errors: [] });
    const id = await sb.resumeIdFor(us);
    const { data: r } = await db.from("tailored_resumes").select("version, file_name, pdf_path, docx_path, status").eq("id", id!).single();
    expect(r).toMatchObject({ version: 1, file_name: "Saran_Ravindranath_Resume.pdf", status: "draft", pdf_path: `${us}/v1/Saran_Ravindranath_Resume.pdf` });
    const pdf = await db.storage.from("tailored").download(r!.pdf_path);
    expect(Buffer.from(await pdf.data!.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    expect((await db.storage.from("tailored").download(r!.docx_path)).error).toBeNull();
    const { count } = await db.from("tailored_bullets").select("id", { count: "exact", head: true }).eq("tailored_resume_id", id!);
    expect(count).toBeGreaterThan(5);
    const { data: jobs } = await db.from("tailoring_jobs").select("status, finished_at").order("attempt");
    expect(jobs).toEqual([{ status: "done", finished_at: expect.any(String) }, { status: "done", finished_at: expect.any(String) }]);
    expect(await sb.pendingBatchIds()).toEqual([]);
  });

  it("is idempotent: a retried tailor run saves, logs and sends nothing twice", async () => {
    const usage = async () => (await db.from("ai_usage").select("id", { count: "exact", head: true }).eq("purpose", "tailoring")).count;
    expect(await usage()).toBe(2);
    // The cron route runs collect, then submit.
    expect(await runTailorCollect(deps)).toMatchObject({ batches: 0, saved: 0 });
    expect(await runTailorSubmit(deps)).toEqual({ status: "nothing_to_do" });
    expect(tailorer.submitted).toHaveLength(1);
    expect(await usage()).toBe(2);
    const { count } = await db.from("tailored_resumes").select("id", { count: "exact", head: true });
    expect(count).toBe(2);
  });

  it("refuses a line whose quote is not in the cited master, and keeps no half-saved resume", async () => {
    const role = await seedQueuedRole(db, 3, "usa", JD);
    const good = (await db.from("tailored_resumes").select("*").eq("role_id", us).single()).data!;
    const lines = (await db.from("tailored_bullets").select("*").eq("tailored_resume_id", good.id).order("position")).data!;
    const bad = {
      roleId: role, model: "m", promptVersion: "p", output: good.output_json, markdown: "", markdownTagged: "",
      fileName: "Saran_Ravindranath_Resume.pdf", pdf: Buffer.from("%PDF-1.4"), docx: Buffer.from("PK"), pdfSha256: "x".repeat(64),
      pageCount: 2, fontSize: 10, gaps: [], whyCompany: "", report: { errors: [], warnings: [], wordCount: 1, whyWordCount: 0, flags: [] },
      lines: [{ section: "summary", position: 0, text: "Made up", masterSlot: 2, masterLine: "2", excerpt: "never said this anywhere", cites: [{ ref: "M2:2", quote: "never said this anywhere", slot: 2 }], needsConfirmation: false }],
      costUsd: 0,
    } as unknown as Parameters<typeof sb.saveResume>[0];
    await expect(sb.saveResume(bad)).rejects.toThrow(/insert resume lines/);
    expect(await sb.resumeIdFor(role)).toBeNull();
    expect((await db.storage.from("tailored").list(`${role}/v1`)).data).toEqual([]);
    expect(lines.length).toBeGreaterThan(0);
  });

  it("offers a retry with the first attempt's errors, and stops after two attempts", async () => {
    const role = (await db.from("roles").select("id").eq("jd_url", "https://example.com/jobs/3").single()).data!.id;
    await sb.startJobs("b1", [{ roleId: role, model: "claude-sonnet-5-5", attempt: 1, estimatedCostUsd: 0.1 }], now);
    await sb.finishJob("b1", role, { status: "invalid", errors: ["summary: number not in masters"] }, now);
    expect(await sb.rolesToTailor(60, 2)).toEqual([
      expect.objectContaining({ roleId: role, attempt: 2, previousErrors: ["summary: number not in masters"] }),
    ]);
    await sb.startJobs("b2", [{ roleId: role, model: "claude-sonnet-5-5", attempt: 2, estimatedCostUsd: 0.1 }], now);
    await sb.finishJob("b2", role, { status: "failed", errors: ["no output"] }, now);
    expect(await sb.rolesToTailor(60, 2)).toEqual([]);
    expect(await sb.jdText(role)).toBe(JD);
  });

  it("sends each role once when two tailor runs overlap (a cron retry)", async () => {
    const role = await seedQueuedRole(db, 4, "usa", JD);
    const t = new MockTailorer();
    const d = { store: sb, tailorer: t, now: () => now };
    const runs = await Promise.all([runTailorSubmit(d), runTailorSubmit(d)]);
    expect(runs.map((r) => r.status).sort()).toEqual(["skipped", "submitted"]);
    expect(t.submitted).toHaveLength(1); // only one batch paid for
    const { data } = await db.from("tailoring_jobs").select("batch_id, status").eq("role_id", role);
    expect(data).toEqual([{ batch_id: "mock_tailor_1", status: "pending" }]);
    expect(await sb.pendingBatchIds()).toEqual(["mock_tailor_1"]);
  });

  it("drops a reservation that was never sent", async () => {
    const role = await seedQueuedRole(db, 5, "usa", JD);
    await sb.startJobs("reserved:x", [{ roleId: role, model: "claude-sonnet-5-5", attempt: 1, estimatedCostUsd: 0.1 }], now);
    await sb.renameBatch("reserved:x", "reserved:y");
    expect(await sb.pendingRoleIds("reserved:y")).toEqual(new Set([role]));
    await sb.dropBatch("reserved:y");
    expect(await sb.pendingRoleIds("reserved:y")).toEqual(new Set());
  });
});
