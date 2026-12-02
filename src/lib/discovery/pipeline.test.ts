import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Board } from "./boards";
import { runDiscover, runRank } from "./pipeline";
import { MockScorer } from "./scorer";
import { MemoryStore } from "./store-memory";
import type { FetchLike } from "./types";

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8");

const ROUTES: Record<string, string> = {
  "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true": "greenhouse-acme.json",
  "https://api.lever.co/v0/postings/tala?mode=json": "lever-tala.json",
  "https://api.ashbyhq.com/posting-api/job-board/ramp?includeCompensation=true": "ashby-ramp.json",
  "https://open.canada.ca/jobbank.csv": "jobbank.csv",
};

const BOARDS: Board[] = [
  { ats: "greenhouse", token: "acme", company: "Acme" },
  { ats: "lever", token: "tala", company: "Tala" },
  { ats: "ashby", token: "ramp", company: "Ramp" },
  { ats: "greenhouse", token: "retired-board", company: "Gone" },
];

/** Serves fixtures; any other URL is a 404 (the tests never touch the network). */
const fakeFetch: FetchLike = async (url) => {
  const file = ROUTES[url];
  return file ? new Response(fixture(file), { status: 200 }) : new Response("not found", { status: 404 });
};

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
    jobBankCsvUrl: "https://open.canada.ca/jobbank.csv",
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
