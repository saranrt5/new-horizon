import { describe, expect, it } from "vitest";
import { BOARDS, fakeFetch, JOB_BANK_URL } from "./__fixtures__/feeds";
import { runDiscover, runRank } from "./pipeline";
import { MockScorer } from "./scorer";
import { MemoryStore } from "./store-memory";

const MASTERS = "Led fraud and risk products for payments at scale. Machine learning models, experimentation, lending.";

function setup(opts: { masters?: string; scorer?: MockScorer | null } = {}) {
  const store = new MemoryStore();
  store.mastersText = opts.masters ?? MASTERS;
  const scorer = opts.scorer === undefined ? new MockScorer() : opts.scorer;
  let now = new Date("2026-12-01T10:00:00Z"); // Tue 2 AM PT
  const deps = {
    store,
    scorer,
    fetch: fakeFetch,
    boards: BOARDS,
    jobBankCsvUrl: JOB_BANK_URL,
    now: () => now,
  };
  return { store, scorer, deps, setNow: (iso: string) => (now = new Date(iso)) };
}

describe("discover -> score -> rank, end to end", () => {
  it("keeps only target roles in scope and files each filtered role with its reason", async () => {
    const { store, deps } = setup();
    const r = await runDiscover(deps);

    expect(r.fetched).toBe(15); // 7 Greenhouse + 3 Lever + 3 listed Ashby + 2 Job Bank
    expect(r.sourceErrors).toEqual([{ source: "greenhouse:retired-board", error: expect.stringContaining("404") }]);
    expect(r.skipped).toEqual({ title_not_target: 2, geography_out_of_scope: 2 });
    expect(r.inserted).toBe(11);
    expect(r.filtered).toEqual({ pay_below_floor: 2, no_sponsorship: 1 });

    const byUrl = (u: string) => store.roles.find((x) => x.candidate.jdUrl.endsWith(u))!;
    expect(byUrl("/1005")).toMatchObject({ status: "filtered", candidate: { filterReason: "pay_below_floor" } });
    expect(byUrl("/1006")).toMatchObject({ status: "filtered", candidate: { filterReason: "no_sponsorship", geography: "usa" } });
    expect(byUrl("jobposting/9001")).toMatchObject({ status: "filtered", candidate: { filterReason: "pay_below_floor", geography: "canada" } });
    expect(byUrl("/1001").candidate).toMatchObject({ geography: "bay_area", roleFamily: "senior_pm", pay: { max: 244000, currency: "USD" } });
    expect(byUrl("/1007").candidate).toMatchObject({ geography: "bengaluru", roleFamily: "principal_pm", payUnknown: true });
    expect(byUrl("/ab-3").candidate).toMatchObject({ geography: "dubai", pay: { period: "month", currency: "AED" } });
    expect(store.roles.filter((x) => x.status === "new")).toHaveLength(8);
  });

  it("scores only unfiltered roles, in geography order, in one batch", async () => {
    const { deps, scorer } = setup();
    const r = await runDiscover(deps);
    expect(r.scoring.roles).toBe(8);
    expect(r.scoring.batchId).toBe("mock_batch_1");
    const titles = scorer!.submitted[0].map((t) => t.title);
    expect(titles[0]).toBe("Senior Product Manager, Risk"); // Bay Area first
    expect(titles.at(-1)).toBe("Senior Product Manager, Payments"); // Dubai last
  });

  it("builds a weekday queue from the scores and never queues a filtered role", async () => {
    const { store, deps, setNow } = setup();
    await runDiscover(deps);
    setNow("2026-12-01T14:00:00Z"); // 6 AM PT
    const rank = await runRank(deps);

    expect(rank.batches).toEqual([{ batchId: "mock_batch_1", status: "scored", scored: 8, failed: 0 }]);
    expect(rank).toMatchObject({ date: "2026-12-01", weekday: true });
    const queued = store.roles.filter((x) => x.status === "queued").sort((a, b) => a.queueRank! - b.queueRank!);
    expect(queued.length).toBe(rank.queued);
    // US first (3 US roles always qualify), then other geographies only above 65.
    expect(queued.slice(0, 2).map((x) => x.candidate.geography).every((g) => ["bay_area", "usa"].includes(g))).toBe(true);
    for (const q of queued.filter((x) => !["bay_area", "silicon_valley", "usa"].includes(x.candidate.geography))) {
      expect(q.score).toBeGreaterThan(65);
    }
    expect(queued.every((x) => !x.candidate.filterReason)).toBe(true);
    expect(store.runs[0].status).toBe("done");
  });

  it("does not rediscover or rescore the same roles the next day", async () => {
    const { deps, setNow, scorer } = setup();
    await runDiscover(deps);
    setNow("2026-12-01T14:00:00Z");
    await runRank(deps);
    setNow("2026-12-02T10:00:00Z");
    const again = await runDiscover(deps);
    expect(again.inserted).toBe(0);
    expect(again.duplicates).toBe(11);
    expect(again.scoring.roles).toBe(0);
    expect(scorer!.submitted).toHaveLength(1);
  });

  it("carries unreviewed roles over one day, then drops them", async () => {
    const { store, deps, setNow } = setup();
    await runDiscover(deps);
    setNow("2026-12-01T14:00:00Z");
    await runRank(deps);
    const shown = store.roles.filter((x) => x.status === "queued");
    shown.forEach((x) => (x.hasResume = true));
    shown[0].reviewed = true; // the user reviewed one

    setNow("2026-12-02T14:00:00Z");
    const day2 = await runRank(deps);
    expect(day2.carriedOver).toBe(shown.length - 1);
    expect(shown[0].status).toBe("queued");
    expect(shown[0].queueDate).toBe("2026-12-01");

    setNow("2026-12-03T14:00:00Z");
    const day3 = await runRank(deps);
    expect(day3.dropped).toBe(shown.length - 1);
    expect(store.roles.filter((x) => x.status === "dropped")).toHaveLength(shown.length - 1);
  });

  it("carries Friday's unreviewed roles to Monday across the spring DST switch, then drops them", async () => {
    const { store, deps, setNow } = setup();
    setNow("2027-03-12T10:00:00Z"); // Fri 2 AM PST
    await runDiscover(deps);
    setNow("2027-03-12T14:00:00Z"); // Fri 6 AM PST
    const fri = await runRank(deps);
    expect(fri).toMatchObject({ date: "2027-03-12", weekday: true });
    expect(fri.queued).toBeGreaterThan(0);
    store.roles.filter((r) => r.status === "queued").forEach((r) => (r.hasResume = true));

    setNow("2027-03-14T14:00:00Z"); // Sunday, the switch day: no queue
    expect(await runRank(deps)).toMatchObject({ weekday: false, queued: 0 });

    setNow("2027-03-15T14:00:00Z"); // Mon 7 AM PDT
    const mon = await runRank(deps);
    expect(mon).toMatchObject({ date: "2027-03-15", carriedOver: fri.queued });
    expect(store.roles.filter((r) => r.status === "carried_over").every((r) => r.queueDate === "2027-03-15")).toBe(true);

    setNow("2027-03-16T14:00:00Z"); // Tue: carried once already, so dropped
    expect((await runRank(deps)).dropped).toBe(fri.queued);
  });

  it("keeps a role with no resume in the queue without using the next day's cap", async () => {
    const { store, deps, setNow } = setup();
    await runDiscover(deps);
    setNow("2026-12-01T14:00:00Z");
    await runRank(deps);
    const shown = store.roles.filter((x) => x.status === "queued");
    shown.slice(1).forEach((x) => (x.hasResume = true));
    const waiting = shown[0]; // tailoring failed: no resume yet

    for (const iso of ["2026-12-02T14:00:00Z", "2026-12-03T14:00:00Z"]) {
      setNow(iso);
      await runRank(deps);
      expect(waiting).toMatchObject({ status: "queued", queueDate: iso.slice(0, 10) });
    }
    expect(store.roles.filter((x) => x.status === "dropped")).toHaveLength(shown.length - 1);
  });

  it("waits for a batch that is still running and does not rebuild today's queue twice", async () => {
    const { store, deps, setNow, scorer } = setup();
    await runDiscover(deps);
    scorer!.pending = true;
    setNow("2026-12-01T14:00:00Z");
    const first = await runRank(deps);
    expect(first.batches[0].status).toBe("pending");
    expect(first.queued).toBe(0); // nothing scored yet: an empty queue, not unscored roles
    expect(store.runs[0].status).toBe("scoring");

    scorer!.pending = false;
    setNow("2026-12-02T14:00:00Z");
    const next = await runRank(deps);
    expect(next.batches[0].status).toBe("scored");
    expect(next.queued).toBeGreaterThan(0);
    expect((await runRank(deps)).queued).toBe(0); // same day again: no second queue
  });

  it("builds no queue on weekends", async () => {
    const { deps, setNow } = setup();
    await runDiscover(deps);
    setNow("2026-12-05T14:00:00Z"); // Saturday
    expect(await runRank(deps)).toMatchObject({ weekday: false, queued: 0 });
  });

  it("stores roles but holds scoring until a master resume is filled", async () => {
    const { deps } = setup({ masters: "" });
    const r = await runDiscover(deps);
    expect(r.inserted).toBe(11);
    expect(r.scoring).toMatchObject({ batchId: null, roles: 0, note: expect.stringContaining("master") });
  });

  it("stores roles but holds scoring until the API key exists", async () => {
    const { deps } = setup({ scorer: null });
    const r = await runDiscover(deps);
    expect(r.scoring).toMatchObject({ batchId: null, note: expect.stringContaining("API key") });
    expect((await runRank(deps)).batches).toEqual([]);
  });

  it("stays inside the $90 monthly cap", async () => {
    const { store, deps } = setup();
    store.spentBeforeUsd = 90;
    const r = await runDiscover(deps);
    expect(r.scoring).toMatchObject({ batchId: null, note: expect.stringContaining("cap") });
  });

  it("counts a scoring batch that is not collected yet against the cap", async () => {
    const { store, deps } = setup();
    const r = await runDiscover(deps);
    expect(r.scoring.estimatedCostUsd).toBeGreaterThan(0);
    expect(await store.monthToDateSpendUsd()).toBeCloseTo(r.scoring.estimatedCostUsd);
    await runRank(deps); // collected: the estimate gives way to recorded usage
    expect(await store.monthToDateSpendUsd()).toBeCloseTo(store.usage.reduce((s, u) => s + u.costUsd, 0));
  });

  it("scores at most the daily scoring limit, best geographies first", async () => {
    const { store, deps, scorer } = setup();
    store.settings.dailyScoringLimit = 3;
    await runDiscover(deps);
    expect(scorer!.submitted[0].map((t) => (t as { geography?: string }).geography)).toEqual(["bay_area", "usa", "canada"]);
  });
});

describe("overlapping discover runs (a cron retry while a run is still going)", () => {
  it("sends one scoring batch; the second run is skipped before it reads the feeds", async () => {
    const { store, deps, scorer } = setup();
    const [a, b] = await Promise.all([runDiscover(deps), runDiscover(deps)]);
    expect([a.inserted, b.inserted].sort()).toEqual([0, 11]);
    expect([a, b].find((r) => r.inserted === 0)!.scoring.note).toMatch(/another discover run/);
    expect(scorer!.submitted).toHaveLength(1);
    expect(store.runs).toHaveLength(1);
  });

  it("does not let a run that died block the next one, after 10 minutes", async () => {
    const { store, deps, setNow, scorer } = setup();
    await store.startRun(new Date("2026-12-01T09:55:00Z")); // died without finishing
    setNow("2026-12-01T10:00:00Z");
    expect((await runDiscover(deps)).scoring.note).toMatch(/another discover run/);
    setNow("2026-12-01T10:06:00Z");
    expect((await runDiscover(deps)).inserted).toBe(11);
    expect(store.runs.map((r) => r.status)).toEqual(["failed", "scoring"]);
    expect(scorer!.submitted).toHaveLength(1);
  });

  it("reports a storage failure when starting as an error, not a skip", async () => {
    const { store, deps } = setup();
    store.startRun = async () => {
      throw new Error("start run: connection refused");
    };
    await expect(runDiscover(deps)).rejects.toThrow(/connection refused/);
  });
});

it("keeps role reservations after an uncertain scoring response", async () => {
  const {store, scorer, deps} = setup();
  let calls = 0;
  scorer!.submit = async () => { calls++; throw Error("provider response lost"); };
  await expect(runDiscover(deps)).rejects.toThrow("provider response lost");
  expect(store.runs[0].roleIds.length).toBeGreaterThan(0);
  await runDiscover(deps);
  expect(calls).toBe(1);
});
