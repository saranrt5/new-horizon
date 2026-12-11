import { describe, expect, it } from "vitest";
import { bankForOutput, buildBank as buildBankLead, leadSlot, trackFor } from "./sources";
import { bank, goodOutput, JD, MASTER_2, MASTERS } from "./__fixtures__/fixture";
import { importPilotMarkdown } from "./import-md";
import { MAX_ATTEMPTS, resetStuckRoles, runTailorCollect, runTailorSubmit, stopTailoring } from "./pipeline";
import { docxName, fmtDates, layoutAudit, renderDocx, renderMarkdown, renderPdf } from "./render";
import { MemoryTailoringStore, type MemRole } from "./store-memory";
import { estimateTailorCost, MockTailorer, mockOutput } from "./tailorer";
import { validateOutput } from "./validate";

const role = (id: string, geography: MemRole["geography"], queueRank: number): MemRole => ({
  id, company: "Acme Pay", title: "Senior Product Manager, Fraud", jdText: JD, geography, status: "queued", queueRank,
});

function setup(roles: MemRole[]) {
  const store = new MemoryTailoringStore({ templateText: MASTER_2, masters: MASTERS });
  store.roles = roles;
  const tailorer = new MockTailorer();
  return { store, tailorer, deps: { store, tailorer, now: () => new Date("2026-12-02T15:00:00Z") } };
}

describe("model routing and cost", () => {
  it("budgets the worst case: a few cents to ~20 cents per US resume, much less elsewhere", () => {
    const b = bank();
    const us = estimateTailorCost({ roleId: "a", company: "", title: "", jdText: JD, model: "claude-sonnet-5-5" }, b);
    const india = estimateTailorCost({ roleId: "a", company: "", title: "", jdText: JD, model: "claude-haiku-5-5" }, b);
    expect(us).toBeGreaterThan(0);
    expect(us).toBeGreaterThan(0.2); // full 64K output ceiling at batch price
    expect(us).toBeLessThan(0.4);
    expect(india).toBeLessThan(us / 5);
  });
});

describe("mock tailorer", () => {
  it("produces a resume that passes every grounding check", () => {
    const b = bank();
    const out = mockOutput(b, { roleId: "r", company: "Acme", title: "PM", jdText: JD });
    expect(validateOutput(b, out, JD).errors).toEqual([]);
    expect(out.experience).toHaveLength(b.roles.length);
  });
});

describe("render", () => {
  it("writes markdown with and without source tags", () => {
    const md = renderMarkdown(bank(), goodOutput(), true);
    expect(md).toContain("{M2:21-22}");
    expect(md).toContain("alex@example.com");
    expect(renderMarkdown(bank(), goodOutput(), false)).not.toMatch(/\{M\d/);
    // The skill's reply sections go in the review copy only.
    expect(md).toMatch(/## CUT[^#]*Own roadmaps/);
    expect(md).toContain("yours to rewrite");
    expect(renderMarkdown(bank(), goodOutput(), false)).not.toContain("NOT CLAIMED");
  });

  it("renders a PDF within 3 pages at the 10 pt body and audits it (section H)", async () => {
    const pdf = await renderPdf(bank(), goodOutput());
    expect(pdf.fits).toBe(true);
    expect(pdf.fontSize).toBe(10);
    expect(pdf.pages).toBeLessThanOrEqual(3);
    // The fixture is short, so the page check fails and says to expand.
    const target = pdf.layout.checks.at(-1)!;
    expect(target.pass).toBe(false);
    expect(target.note).toMatch(/under target/);
    expect(pdf.pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("passes 2.5 to 3 pages, never more than 3", () => {
    const target = (p: number, f: number) => layoutAudit(p, f).checks.at(-1)!;
    expect(target(3, 0.5).pass).toBe(true);
    expect(target(3, 1).pass).toBe(true);
    expect(layoutAudit(3, 0.5).pages).toBe(2.5);
    expect(target(4, 0.2).note).toMatch(/over the limit/);
    expect(target(2, 0.5).note).toMatch(/under target/);
  });

  it("writes the same resume as a Word file", async () => {
    const docx = await renderDocx(bank(), goodOutput());
    expect(docx.subarray(0, 2).toString()).toBe("PK");
    expect(docxName("Saran_Ravindranath_Resume.pdf")).toBe("Saran_Ravindranath_Resume.docx");
    const { default: JSZip } = await import("jszip"); // ships with docx
    const xml = await (await JSZip.loadAsync(docx)).file("word/document.xml")!.async("string");
    expect(xml).toContain('w:ascii="Helvetica"');
    expect(xml).not.toContain("Arial");
    expect(xml).toContain("Sep 2021 – Present");
  });

  it("prints every date range in one format", () => {
    expect(fmtDates("Sep 2021 - Present")).toBe("Sep 2021 – Present");
    expect(fmtDates("May 2019 -Jul 2021")).toBe("May 2019 – Jul 2021");
    expect(fmtDates("2009")).toBe("2009");
  });
});

describe("daily tailoring run", () => {
  it("tailors with the models picked in Settings for US and other regions, Claude roles in one batch", async () => {
    const { store, tailorer, deps } = setup([role("us1", "usa", 1), role("in1", "chennai", 2)]);
    store.settings.routes = { us: { provider: "claude", model: "claude-opus-5-5" }, intl: { provider: "claude", model: "claude-haiku-5-5" } };
    await runTailorSubmit(deps);
    expect(tailorer.submitted).toHaveLength(1);
    expect(tailorer.submitted[0].map((r) => [r.model, r.route])).toEqual([
      ["claude-opus-5-5", { provider: "claude", model: "claude-opus-5-5" }],
      ["claude-haiku-5-5", { provider: "claude", model: "claude-haiku-5-5" }],
    ]);
  });

  it("sends each region to its own provider, one batch per provider, and Tailor again can pin one", async () => {
    const { store, tailorer, deps } = setup([role("us1", "usa", 1), role("in1", "chennai", 2)]);
    store.settings.routes = { us: { provider: "claude", model: null }, intl: { provider: "gemini", model: "gemini-3.5-flash-lite" } };
    await runTailorSubmit(deps);
    expect(tailorer.submitted.map((b) => b.map((r) => [r.roleId, r.route?.provider, r.model]))).toEqual([
      [["us1", "claude", "claude-sonnet-5-5"]],
      [["in1", "gemini", "gemini-3.5-flash-lite"]],
    ]);
    const pinned = setup([role("in2", "chennai", 1)]);
    pinned.store.settings.routes = store.settings.routes;
    await runTailorSubmit(pinned.deps, ["in2"], "claude");
    expect(pinned.tailorer.submitted[0].map((r) => [r.route, r.model])).toEqual([[{ provider: "claude" }, "claude-haiku-5-5"]]);
  });

  it("tailors with the saved prompt and labels each resume with the prompt that wrote it", async () => {
    const { store, tailorer, deps } = setup([role("us1", "usa", 1)]);
    store.settings.prompt = { text: "Saved prompt v7", version: "tailor-v5.1-custom-abc" };
    await runTailorSubmit(deps);
    expect(tailorer.prompts).toEqual(["Saved prompt v7"]);
    store.settings.prompt = { text: "Edited again", version: "tailor-v5.1-custom-def" }; // changed before collect
    await runTailorCollect(deps);
    expect(store.resumes[0].promptVersion).toBe("tailor-v5.1-custom-abc");
  });

  it("two collectors at once (Collect now and the 5-minute job) save each resume once", async () => {
    const { store, deps } = setup([role("us1", "usa", 1), role("in1", "chennai", 2)]);
    await runTailorSubmit(deps);
    const [a, b] = await Promise.all([runTailorCollect(deps), runTailorCollect(deps)]);
    expect(a.saved + b.saved).toBe(2);
    expect(store.resumes.map((r) => r.roleId).sort()).toEqual(["in1", "us1"]);
  });

  it("Stop cancels what is out: nothing is saved and the roles keep both tries", async () => {
    const { store, deps } = setup([role("us1", "usa", 1)]);
    await runTailorSubmit(deps);
    expect(await stopTailoring(deps)).toBe(1);
    expect(await runTailorCollect(deps)).toMatchObject({ saved: 0 });
    expect(store.jobs.map((j) => j.status)).toEqual(["retired"]);
    expect((await store.rolesToTailor(10, 2)).map((t) => t.roleId)).toEqual(["us1"]);
  });

  it("tailors queued roles, checks them and stores a generic-name PDF with sourced lines", async () => {
    const { store, tailorer, deps } = setup([role("us1", "usa", 1), role("in1", "chennai", 2)]);
    const sub = await runTailorSubmit(deps);
    expect(sub).toMatchObject({ status: "submitted", roles: 2 });
    expect(tailorer.submitted[0].map((r) => r.model)).toEqual(["claude-sonnet-5-5", "claude-haiku-5-5"]);

    const col = await runTailorCollect(deps);
    expect(col).toMatchObject({ saved: 2, invalid: 0, failed: 0 });
    const r = store.resumes[0];
    expect(r.fileName).toBe("Saran_Ravindranath_Resume.pdf");
    expect(r.pageCount).toBeLessThanOrEqual(2);
    expect(r.lines.length).toBeGreaterThan(0);
    for (const l of r.lines) expect(l.cites.length).toBeGreaterThan(0);
    expect(store.jobs.every((j) => j.status === "done")).toBe(true);

    // Nothing left to do on the next run.
    expect(await runTailorSubmit(deps)).toMatchObject({ status: "nothing_to_do" });
  });

  it("waits for a batch that has not ended", async () => {
    const { store, tailorer, deps } = setup([role("us1", "usa", 1)]);
    await runTailorSubmit(deps);
    tailorer.pending = true;
    expect(await runTailorCollect(deps)).toMatchObject({ pending: 1, saved: 0 });
    expect(await runTailorSubmit(deps)).toMatchObject({ status: "nothing_to_do" }); // no double send
    expect(store.resumes).toHaveLength(0);
  });

  it("rejects an ungrounded resume, retries once with the errors, then stops", async () => {
    const { store, tailorer, deps } = setup([role("us1", "usa", 1)]);
    tailorer.breakRoles.add("us1");
    await runTailorSubmit(deps);
    expect(await runTailorCollect(deps)).toMatchObject({ invalid: 1, saved: 0 });
    expect(store.resumes).toHaveLength(0);

    await runTailorSubmit(deps);
    const retry = tailorer.submitted[1][0];
    expect(retry.previousErrors?.join(" ")).toMatch(/led/i);
    await runTailorCollect(deps);
    expect(store.jobs.map((j) => j.status)).toEqual(["invalid", "invalid"]);
    expect(await runTailorSubmit(deps)).toMatchObject({ status: "nothing_to_do" });

    // Tailor now: the failed tries are kept as retired, and the role gets two fresh tries (attempt 3 onward) with the last errors.
    expect((await store.stuckRoles(MAX_ATTEMPTS)).map((s) => s.roleId)).toEqual(["us1"]);
    expect(await resetStuckRoles(deps)).toBe(1);
    tailorer.breakRoles.delete("us1");
    expect(await runTailorSubmit(deps)).toMatchObject({ status: "submitted", roles: 1 });
    expect(store.jobs.map((j) => [j.attempt, j.status])).toEqual([[1, "retired"], [2, "retired"], [3, "pending"]]);
    expect(tailorer.submitted[2][0].previousErrors?.join(" ")).toMatch(/led/i);
    expect(await store.stuckRoles(MAX_ATTEMPTS)).toEqual([]); // a pending try is not stuck
    await runTailorCollect(deps);
    expect(store.resumes).toHaveLength(1);
    expect(await resetStuckRoles(deps)).toBe(0);
  });

  it("holds non-US roles past the $75 throttle and everything at the $90 cap", async () => {
    const a = setup([role("us1", "usa", 1), role("in1", "chennai", 2)]);
    a.store.spend = 75;
    expect(await runTailorSubmit(a.deps)).toMatchObject({ status: "submitted", roles: 1, heldForBudget: 1 });
    expect(a.tailorer.submitted[0].map((r) => r.roleId)).toEqual(["us1"]);

    const b = setup([role("us1", "usa", 1)]);
    b.store.spend = 90;
    expect(await runTailorSubmit(b.deps)).toMatchObject({ status: "skipped", heldForBudget: 1 });
  });

  it("counts a batch that is sent but not collected against the cap", async () => {
    const { store, deps } = setup([role("us1", "usa", 1)]);
    store.spend = 89.6;
    expect(await runTailorSubmit(deps)).toMatchObject({ status: "submitted", roles: 1 });
    store.roles.push(role("us2", "usa", 2));
    expect(await runTailorSubmit(deps)).toMatchObject({ status: "skipped", heldForBudget: 1 });
  });

  it("waits for an API key and for the resume sources", async () => {
    const { store, deps } = setup([role("us1", "usa", 1)]);
    expect(await runTailorSubmit({ ...deps, tailorer: null })).toMatchObject({ status: "skipped" });
    store.sources = null;
    expect(await runTailorSubmit(deps)).toMatchObject({ status: "skipped" });
  });
});

describe("pilot markdown import", () => {
  it("reads a pilot-format resume with {source} tags", () => {
    const md = [
      "# ALEX EXAMPLE",
      "Senior Product Manager | Payments | Fraud & Risk {M2:2}",
      "contact",
      "## PROFESSIONAL EXPERIENCE",
      "### Senior Product Manager | Bigmart Groceries (via Consultco) | Springfield, CA | Sep 2021 - Present",
      "- Presented risk trade-offs, including fraud versus conversion, to VPs and directors {M3.2}",
      "---",
      "- Gaps (job asks, masters don't support): (1) crypto; (2) real-time ML detection",
    ].join("\n");
    const out = importPilotMarkdown(bank(), md);
    expect(out.tagline.cites[0].ref).toBe("M2:2");
    expect(out.experience[0].subsections[0].bullets[0].cites[0].ref).toBe("M3:3.2");
    expect(out.gaps).toEqual(["crypto", "real-time ML detection"]);
  });
});

describe("collect after a partial run", () => {
  it("never logs cost or saves a resume twice, and retries only what failed to store", async () => {
    const { store, tailorer, deps } = setup([role("us1", "usa", 1), role("us2", "usa", 2)]);
    await runTailorSubmit(deps);
    const batchId = tailorer.submitted.length && (await store.pendingBatchIds())[0];
    const original = tailorer.collect.bind(tailorer);
    tailorer.collect = async (id: string) => {
      const res = await original(id);
      if (res.status === "done") res.results.forEach((r) => (r.costUsd = 0.01));
      return res;
    };
    store.failSaveFor = "us2";
    const first = await runTailorCollect(deps);
    expect(first).toMatchObject({ saved: 1 });
    expect(first.errors).toHaveLength(1);
    expect(await store.pendingBatchIds()).toEqual([batchId]);

    store.failSaveFor = null;
    const second = await runTailorCollect(deps);
    expect(second).toMatchObject({ saved: 1 });
    expect(store.resumes.map((r) => r.roleId)).toEqual(["us1", "us2"]);
    expect(store.usage.map((u) => u.roleId)).toEqual(["us1", "us2"]); // each logged once
  });
});

describe("overlapping tailor runs (a cron retry while a run is still sending)", () => {
  it("sends and pays for each role once; the second run is refused before it sends", async () => {
    const { store, tailorer, deps } = setup([role("us1", "usa", 1), role("in1", "chennai", 2)]);
    const [a, b] = await Promise.all([runTailorSubmit(deps), runTailorSubmit(deps)]);
    expect([a.status, b.status].sort()).toEqual(["skipped", "submitted"]);
    expect([a, b].find((x) => x.status === "skipped")!.reason).toMatch(/another tailor run/);
    expect(tailorer.submitted).toHaveLength(1);
    expect(store.jobs.map((j) => [j.roleId, j.batchId])).toEqual([["us1", "mock_tailor_1"], ["in1", "mock_tailor_1"]]);
    expect((await runTailorCollect(deps)).saved).toBe(2);
  });

  it("reports a storage failure while reserving as an error, not a skip", async () => {
    const { store, tailorer, deps } = setup([role("us1", "usa", 1)]);
    store.startJobs = async () => {
      throw new Error("start tailoring jobs: connection refused");
    };
    await expect(runTailorSubmit(deps)).rejects.toThrow(/connection refused/);
    expect(tailorer.submitted).toHaveLength(0);
  });

  it("frees the roles when sending the batch fails", async () => {
    const { store, tailorer, deps } = setup([role("us1", "usa", 1)]);
    tailorer.submit = async () => {
      throw new Error("Anthropic down");
    };
    await expect(runTailorSubmit(deps)).rejects.toThrow(/Anthropic down/);
    expect(store.jobs).toEqual([]);
    expect(await store.rolesToTailor(60, 2)).toHaveLength(1);
  });

  it("frees roles reserved by a run that died before sending, after 15 minutes", async () => {
    const { store, tailorer, deps } = setup([role("us1", "usa", 1)]);
    await store.startJobs("reserved:2026-12-02T14:50:00.000Z:abc", [{ roleId: "us1", model: "claude-sonnet-5-5", attempt: 1, estimatedCostUsd: 0.1 }]);
    const early = { ...deps, now: () => new Date("2026-12-02T15:00:00Z") };
    expect(await runTailorCollect(early)).toMatchObject({ batches: 0 });
    expect(await runTailorSubmit(early)).toEqual({ status: "nothing_to_do" }); // still reserved
    const late = { ...deps, now: () => new Date("2026-12-02T15:06:00Z") };
    await runTailorCollect(late);
    expect(store.jobs).toEqual([]);
    expect(await runTailorSubmit(late)).toMatchObject({ status: "submitted", roles: 1 });
    expect(tailorer.submitted).toHaveLength(1);
  });
});

describe("a batch that failed as a whole", () => {
  it("fails the roles it returned nothing for, so they retry instead of waiting forever", async () => {
    const { store, tailorer, deps } = setup([role("us1", "usa", 1), role("us2", "usa", 2)]);
    await runTailorSubmit(deps);
    tailorer.collect = async () => ({ status: "done", results: [] });
    expect(await runTailorCollect(deps)).toMatchObject({ failed: 2 });
    expect(await store.pendingBatchIds()).toEqual([]);
    expect(await store.rolesToTailor(60, 2)).toHaveLength(2);
  });
});

it("never selects or sends work when tailoring is paused at zero", async () => {
  const {store, deps} = setup([role("zero","usa",1)]);
  store.settings.dailyTailoringLimit = 0;
  store.rolesToTailor = async () => { throw Error("unexpected selection"); };
  expect(await runTailorSubmit(deps)).toEqual({status:"nothing_to_do"});
});

describe("lead master by role type", () => {
  const T = "Saran\nsaran@example.com\n";
  const m = (slot: 1 | 2 | 3, title: string, precedence: number) => ({ slot, precedence, noNumbers: slot === 3, text: `${title} | Acme  Sep 2021 - Present\nSunnyvale, CA\n- Shipped 3 things\n` });
  const masters = [m(2, "Technical Program Manager", 1), m(3, "Senior Product Manager", 3)];
  it("product jobs lead with the product master, program jobs with the program master", () => {
    expect(trackFor("Staff Product Manager, Growth")).toBe("product");
    expect(trackFor("Senior Technical Program Manager")).toBe("program");
    expect(leadSlot(masters, "product")).toBe(3);
    expect(leadSlot(masters, "program")).toBe(2);
    const b = buildBankLead(T, masters, 3);
    expect(b.roles[0].title).toBe("Senior Product Manager");
    expect(b.preferred.noNumbers).toBe(false);
  });
  it("collect finds the lead from the first job the model wrote", () => {
    expect(bankForOutput(T, masters, { title: "Senior Product Manager", employer: "Acme" }).preferred.slot).toBe(3);
    expect(bankForOutput(T, masters, { title: "Technical Program Manager", employer: "Acme" }).preferred.slot).toBe(2);
  });
});
