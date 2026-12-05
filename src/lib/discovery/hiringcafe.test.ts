import { describe, expect, it } from "vitest";
import { fakeFetch } from "./__fixtures__/feeds";
import { boardFromUrl, mergeBoards } from "./boards";
import { addHiringCafeFind } from "./pipeline";
import { selectDailyQueue } from "./select";
import { MemoryStore } from "./store-memory";

describe("HiringCafe finds", () => {
  it("reads the board from an employer's Greenhouse, Lever or Ashby link, and nothing else", () => {
    expect(boardFromUrl("https://job-boards.greenhouse.io/acme/jobs/1001")).toMatchObject({ ats: "greenhouse", token: "acme", jobId: "1001" });
    expect(boardFromUrl("https://jobs.lever.co/tala/abc-123/apply")).toMatchObject({ ats: "lever", token: "tala", jobId: "abc-123" });
    expect(boardFromUrl("https://jobs.ashbyhq.com/ramp/9f1e")).toMatchObject({ ats: "ashby", token: "ramp", company: "Ramp", jobId: "9f1e" });
    expect(boardFromUrl("https://hiringcafe.com/job/123")).toBeNull();
    expect(boardFromUrl("not a url")).toBeNull();
  });

  it("adds a find from the employer's board, tags it, and learns that board", async () => {
    const store = new MemoryStore();
    const deps = { store, fetch: fakeFetch };
    const r = await addHiringCafeFind(deps, "https://job-boards.greenhouse.io/acme/jobs/1001");
    expect(r).toMatchObject({ result: "added", title: "Senior Product Manager, Risk", filtered: null });
    expect(store.roles[0].candidate).toMatchObject({ source: "hiringcafe", ats: "greenhouse" });
    expect(await store.learnedBoards()).toEqual([{ ats: "greenhouse", token: "acme", company: "Acme" }]);
    expect((await addHiringCafeFind(deps, "https://job-boards.greenhouse.io/acme/jobs/1001")).result).toBe("exists");
    await expect(addHiringCafeFind(deps, "https://job-boards.greenhouse.io/acme/jobs/1003")).rejects.toThrow(/not one of the 7 target roles/);
    await expect(addHiringCafeFind(deps, "https://hiringcafe.com/job/1")).rejects.toThrow(/employer's job link/);
  });

  it("re-tags a role the daily run already found", async () => {
    const store = new MemoryStore();
    await addHiringCafeFind({ store, fetch: fakeFetch }, "https://job-boards.greenhouse.io/acme/jobs/1001");
    store.roles[0].candidate.source = "greenhouse";
    store.roles[0].discoveredAt = new Date(-1);
    expect((await addHiringCafeFind({ store, fetch: fakeFetch }, "https://job-boards.greenhouse.io/acme/jobs/1001")).result).toBe("promoted");
    expect(store.roles[0].candidate.source).toBe("hiringcafe");
    expect(store.roles[0].discoveredAt.getTime()).toBeGreaterThan(-1);
  });

  it("merges learned boards into the daily list once", () => {
    const base = [{ ats: "greenhouse" as const, token: "Stripe", company: "Stripe" }];
    const merged = mergeBoards(base, [
      { ats: "greenhouse", token: "stripe", company: "Stripe" },
      { ats: "lever", token: "tala", company: "Tala" },
      { ats: "lever", token: "tala", company: "Tala" },
    ]);
    expect(merged.map((b) => b.token)).toEqual(["Stripe", "tala"]);
  });

  it("queues finds first, ahead of US roles, but keeps the fit line", () => {
    const fresh = [
      { roleId: "us-high", geography: "usa" as const, score: 90 },
      { roleId: "find-blr", geography: "bengaluru" as const, score: 70, priority: true },
      { roleId: "find-low", geography: "singapore" as const, score: 50, priority: true },
    ];
    const { queue } = selectDailyQueue({ fresh, unreviewedYesterday: [], unreviewedCarried: [], waitingForResume: [] });
    expect(queue.map((q) => q.roleId)).toEqual(["find-blr", "us-high"]);
  });
});
