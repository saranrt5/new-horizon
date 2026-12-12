import { describe as group, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addCollect, attachCollect, busyLine, describe, todayRuns, type RunRow } from "./runs";

const now = new Date("2026-12-03T21:40:00Z"); // 1:40 PM Pacific
const row = (job: RunRow["job"], hour: number, ok: boolean | null, summary: RunRow["summary"] = null, error: string | null = null): RunRow => ({
  job, started_at: `2026-12-03T${String(hour).padStart(2, "0")}:02:00Z`, finished_at: null, ok, summary, error,
});

group("run log", () => {
  it("matches each scheduled run to what really happened", () => {
    const cards = todayRuns(
      [
        row("discover", 10, true, { inserted: 168, scoring: { roles: 12 }, sourceErrors: [] }),
        row("rank", 14, true, { queued: 10, batches: [{ scored: 12, status: "scored" }] }),
        row("tailor", 15, true, { collected: { saved: 0, failed: 10, invalid: 0 }, submitted: { status: "nothing_to_do" } }),
      ],
      now,
      new Date("2026-12-01T00:00:00Z"),
    );
    expect(cards.map((c) => c.status)).toEqual(["done", "done", "warn", "missed"]);
    expect(todayRuns([], now).map((c) => c.status)).toEqual(["unrecorded", "unrecorded", "unrecorded", "unrecorded"]);
    expect(cards[0].detail).toBe("168 new roles, 12 sent for scoring");
    expect(cards[1].detail).toBe("12 scored, 10 queued");
    expect(cards[2].detail).toBe("10 failed");
  });

  it("shows errors, running and upcoming runs", () => {
    const early = new Date("2026-12-03T14:04:00Z");
    const cards = todayRuns([row("discover", 10, false, null, "boom"), row("rank", 14, null)], early);
    expect(cards.map((c) => c.status)).toEqual(["failed", "running", "upcoming", "upcoming"]);
    expect(cards[1].startedAt).toEqual(new Date("2026-12-03T14:02:00Z"));
    expect(cards[0].error).toBe("boom");
  });

  it("keeps showing the Pacific day's runs after midnight UTC", () => {
    const evening = new Date("2026-12-04T02:38:00Z"); // 6:38 PM Pacific, Dec 3
    expect(todayRuns([row("discover", 10, true, { inserted: 1, scoring: { roles: 1 } })], evening)[0].status).toBe("done");
  });

  it("treats a run cut off by the time limit as failed, and resumes that could not be saved as issues", () => {
    expect(todayRuns([row("discover", 10, null)], new Date("2026-12-03T14:30:00Z"))[0].status).toBe("failed");
    expect(describe("tailor", { collected: { saved: 0, failed: 0, invalid: 0, errors: ["a", "b"] }, submitted: {} })).toEqual({ detail: "2 could not be saved", warn: true, unsavedRoles: ["a", "b"] });
    // A long collect repeats the same role's error: count roles, not lines.
    expect(describe("tailor", { collected: { errors: ["r1: insert failed", "r1: insert failed", "r2: x"] }, submitted: {} }).detail).toBe("2 could not be saved");
  });

  it("flags a skipped tailoring submit", () => {
    expect(describe("tailor", { collected: {}, submitted: { status: "skipped", reason: "over the budget" } })).toEqual({ detail: "over the budget", warn: true, skipped: true });
  });

  it("fills a slot with its latest run and lists Run now presses in time order", () => {
    const at = (hhmm: string) => `2026-12-03T${hhmm}:00Z`;
    const r = (job: RunRow["job"], started: string, summary: RunRow["summary"]): RunRow => ({ job, started_at: at(started), finished_at: null, ok: true, summary, error: null });
    const failed = { collected: { saved: 0, failed: 10 }, submitted: {} };
    const fixed = { collected: { saved: 9, failed: 0 }, submitted: {} };
    const cards = todayRuns(
      [r("tailor", "15:02", failed), r("tailor", "15:40", fixed), r("tailor", "19:33", { collected: { saved: 4 }, retried: 4, submitted: {} })],
      now,
      new Date("2026-12-01T00:00:00Z"),
    );
    expect(cards.map((c) => [c.label, c.status])).toEqual([
      ["Find new roles", "missed"],
      ["Rank and queue", "missed"],
      ["Tailor resumes", "done"],
      ["Tailor the rest", "missed"],
      ["Tailor resumes (Run now)", "done"],
    ]);
    expect(cards[4].detail).toBe("4 resumes ready, 4 stuck roles retried");
    expect(cards[2].onlyRoleFailures).toBeUndefined();
    expect(todayRuns([r("tailor", "15:02", failed)], now)[2].onlyRoleFailures).toBe(true);
  });

  it("leaves out Run now presses from the previous Pacific evening", () => {
    // 02:00 UTC Dec 3 is 6 PM Pacific on Dec 2.
    const late: RunRow = { job: "tailor", started_at: "2026-12-03T02:00:00Z", finished_at: null, ok: true, summary: {}, error: null };
    expect(todayRuns([late], now).length).toBe(4);
  });

  it("names the roles that failed", () => {
    const s = { collected: { invalid: 1, failed: 1, failedRoles: ["Stripe · GenAI PM", "Databricks · AI PM"] } };
    expect(describe("tailor", s).detail).toBe("2 failed (Stripe · GenAI PM; Databricks · AI PM)");
  });

  it("adds Run now's follow-up collects to the one tailor line", () => {
    const first = { collected: { saved: 1, failed: 0, pending: 1, errors: [] }, submitted: { status: "submitted", roles: 9 } };
    const merged = addCollect(first, { batches: 1, saved: 8, failed: 1, pending: 0, errors: ["x"] });
    expect(merged.submitted).toEqual(first.submitted);
    expect(describe("tailor", first).detail).toBe("1 resumes ready, 1 batch still tailoring, 9 sent to tailor");
    expect(describe("tailor", merged)).toEqual({ detail: "9 resumes ready, 1 failed, 1 could not be saved, 9 sent to tailor", warn: true, unsavedRoles: ["x"] });
  });
});

group("attachCollect", () => {
  it("puts each batch's results on the run line that sent it, the rest on the fallback", async () => {
    const lines = [
      { id: 2, summary: { submitted: { batchId: "b2" } } },
      { id: 1, summary: { submitted: { batchId: "b1" } } },
    ];
    const updates: [string, Record<string, unknown>][] = [];
    // Chainable stand-in for the Supabase client: every call returns the builder; awaiting it gives the rows.
    const db = {
      from(table: string) {
        let cols = "";
        let upd: Record<string, unknown> | null = null;
        const q: Record<string, unknown> = {
          select: (c: string) => ((cols = c), q),
          update: (u: Record<string, unknown>) => ((upd = u), q),
          eq: (_k: string, v: unknown) => (upd && updates.push([String(v), upd]), q),
          then: (res: (x: unknown) => void) =>
            res({ data: table === "run_log" ? (cols === "summary" ? { summary: null } : lines) : null, error: table === "run_log" ? null : { message: "no table" } }),
        };
        for (const m of ["gte", "order", "limit", "single", "is", "upsert"]) q[m] = () => q;
        return q;
      },
    } as unknown as SupabaseClient;
    const b = (batchId: string, saved: number, failedRoles: string[] = []) => ({ batchId, saved, invalid: failedRoles.length, failed: 0, costUsd: 0, failedRoles });
    await attachCollect(db, { batches: 2, pending: 0, saved: 3, invalid: 1, failed: 0, costUsd: 0, errors: [], byBatch: [b("b1", 1, ["Stripe · PM"]), b("old", 2)] }, "9");
    const got = Object.fromEntries(updates.map(([id, u]) => [id, (u.summary as Record<string, Record<string, unknown>>).collected]));
    expect(got["1"]).toMatchObject({ saved: 1, invalid: 1, failedRoles: ["Stripe · PM"] });
    expect(got["9"]).toMatchObject({ saved: 2 });
    expect(got["2"]).toBeUndefined();
  });
});

group("busyLine", () => {
  it("says how many came back and when the next 5-minute check is", () => {
    const since = new Date("2026-12-05T02:04:34Z");
    const line = busyLine({ count: 4, since, total: 4, ready: 0, failed: 0 }, new Date("2026-12-05T02:12:00Z"));
    expect(line).toBe("Tailoring 4 resumes · sent 6:04 PM · 0 of 4 ready · checking every 5 min, last 6:10 PM, next ~6:15 PM");
  });
  it("skips 'last' before the first check after sending", () => {
    const line = busyLine({ count: 1, since: new Date("2026-12-05T02:04:34Z"), total: 1, ready: 0, failed: 0 }, new Date("2026-12-05T02:04:50Z"));
    expect(line).toContain("checking every 5 min, next ~6:05 PM");
  });
  it("names the models writing right now", () => {
    const line = busyLine({ count: 23, since: new Date("2026-12-11T04:50:59Z"), total: 23, ready: 0, failed: 0, models: [["claude-opus-5-5", 21], ["claude-haiku-5-5", 2]] }, new Date("2026-12-11T04:52:00Z"));
    expect(line).toMatch(/^Tailoring 23 resumes on Opus 5\.5 \(21\) and Haiku 5\.5 \(2\) · sent 8:50 PM/);
    expect(busyLine({ count: 1, since: new Date(), total: 1, ready: 0, failed: 0, models: [["claude-opus-5-5", 1]] })).toContain("1 resume on Opus 5.5 ·");
  });
});
