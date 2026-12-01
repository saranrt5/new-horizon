import { describe, expect, it } from "vitest";
import type { Geography } from "../domain";
import { pacificDate, selectDailyQueue, type RankCandidate } from "./select";

const make = (geo: Geography, n: number, score: (i: number) => number, prefix: string = geo): RankCandidate[] =>
  Array.from({ length: n }, (_, i) => ({ roleId: `${prefix}-${String(i).padStart(2, "0")}`, geography: geo, score: score(i) }));

const empty = { unreviewedYesterday: [], unreviewedCarried: [] };

describe("selectDailyQueue", () => {
  it("takes at most 20 US roles, best scores first, whatever the score", () => {
    const fresh = [...make("usa", 15, (i) => 30 + i), ...make("bay_area", 10, (i) => 10 + i)];
    const { queue } = selectDailyQueue({ fresh, ...empty });
    expect(queue).toHaveLength(20);
    expect(queue[0].roleId).toBe("usa-14");
    const ids = queue.map((q) => q.roleId);
    expect(ids).toContain("bay_area-05");
    expect(ids).not.toContain("bay_area-04"); // lowest bay_area scores cut
  });

  it("needs more than 65 outside the US and caps each geography at 15", () => {
    const fresh = [...make("chennai", 20, (i) => 60 + i), ...make("singapore", 3, () => 65)];
    const { queue } = selectDailyQueue({ fresh, ...empty });
    expect(queue.every((q) => q.roleId.startsWith("chennai"))).toBe(true);
    expect(queue).toHaveLength(14); // scores 66..79
  });

  it("caps the day at 40, US first, then by score", () => {
    const fresh = [
      ...make("usa", 25, () => 50),
      ...make("canada", 15, () => 70),
      ...make("bengaluru", 15, () => 90),
      ...make("dubai", 15, () => 80),
    ];
    const { queue } = selectDailyQueue({ fresh, ...empty });
    expect(queue).toHaveLength(40);
    expect(queue.slice(0, 20).every((q) => q.roleId.startsWith("usa"))).toBe(true);
    expect(queue.slice(20, 35).every((q) => q.roleId.startsWith("bengaluru"))).toBe(true);
    expect(queue.slice(35).every((q) => q.roleId.startsWith("dubai"))).toBe(true);
    expect(queue.map((q) => q.rank)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
  });

  it("respects a lower review limit set by the user", () => {
    const { queue } = selectDailyQueue(
      { fresh: make("usa", 30, (i) => i), ...empty },
      { dailyReviewLimit: 10, usDailyRoles: 20, nonUsDailyRolesPerGeo: 15, nonUsMinFitScore: 65 },
    );
    expect(queue).toHaveLength(10);
  });

  it("carries an unreviewed role over one day, ahead of new ones, then drops it", () => {
    const yesterday = make("usa", 2, () => 40, "old");
    const fresh = make("usa", 25, () => 95);
    const day2 = selectDailyQueue({ fresh, unreviewedYesterday: yesterday, unreviewedCarried: [] });
    expect(day2.queue.slice(0, 2).map((q) => [q.roleId, q.carriedOver])).toEqual([["old-00", true], ["old-01", true]]);
    expect(day2.queue.filter((q) => q.roleId.startsWith("usa"))).toHaveLength(18);
    expect(day2.dropped).toEqual([]);

    const day3 = selectDailyQueue({ fresh: [], unreviewedYesterday: [], unreviewedCarried: ["old-00", "old-01"] });
    expect(day3.dropped).toEqual(["old-00", "old-01"]);
    expect(day3.queue).toHaveLength(0);
  });
});

describe("pacificDate", () => {
  it("uses the Pacific calendar day and skips weekends", () => {
    expect(pacificDate(new Date("2026-12-01T14:00:00Z"))).toEqual({ date: "2026-12-01", weekday: true });
    expect(pacificDate(new Date("2026-12-05T07:00:00Z"))).toEqual({ date: "2026-12-04", weekday: true }); // Fri 11 PM PT
    expect(pacificDate(new Date("2026-12-05T14:00:00Z")).weekday).toBe(false); // Saturday
  });
});
