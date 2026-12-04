import { describe as group, expect, it } from "vitest";
import { addCollect, collapsePresses, describe, todayRuns, type RunRow } from "./runs";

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
    expect(describe("tailor", { collected: { saved: 0, failed: 0, invalid: 0, errors: ["a", "b"] }, submitted: {} })).toEqual({ detail: "2 could not be saved", warn: true });
  });

  it("flags a skipped tailoring submit", () => {
    expect(describe("tailor", { collected: {}, submitted: { status: "skipped", reason: "over the budget" } })).toEqual({ detail: "over the budget", warn: true });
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

  it("adds Run now's follow-up collects to the one tailor line", () => {
    const first = { collected: { saved: 1, failed: 0, pending: 1, errors: [] }, submitted: { status: "submitted", roles: 9 } };
    const merged = addCollect(first, { batches: 1, saved: 8, failed: 1, pending: 0, errors: ["x"] });
    expect(merged.submitted).toEqual(first.submitted);
    expect(describe("tailor", first).detail).toBe("1 resumes ready, 1 batch still tailoring, 9 sent to tailor");
    expect(describe("tailor", merged)).toEqual({ detail: "9 resumes ready, 1 failed, 1 could not be saved, 9 sent to tailor", warn: true });
  });

  it("shows back-to-back Run now presses as one card with the latest result", () => {
    const at = (h: number) => new Date(`2026-12-03T${h}:00:00Z`);
    const press = (h: number, detail: string) => ({ at: at(h), job: "tailor" as const, label: "Tailor resumes (Run now)", status: "done" as const, detail });
    const slot = { at: at(18), job: "tailor" as const, label: "Tailor the rest", status: "done" as const, detail: "x" };
    const out = collapsePresses([press(16, "a"), press(17, "b"), slot, press(19, "c")]);
    expect(out.map((c) => [c.label, c.detail, c.presses])).toEqual([
      ["Tailor resumes (Run now)", "b", 2],
      ["Tailor the rest", "x", undefined],
      ["Tailor resumes (Run now)", "c", undefined],
    ]);
    expect(out[0].at).toEqual(at(16));
    expect(out[0].until).toEqual(at(17));
  });
});
