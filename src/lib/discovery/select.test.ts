import { describe, expect, it } from "vitest";
import type { Geography } from "../domain";
import { pacificDate, selectDailyQueue, type RankCandidate } from "./select";

const make = (geo: Geography, n: number, score: (i: number) => number, prefix: string = geo): RankCandidate[] =>
  Array.from({ length: n }, (_, i) => ({ roleId: `${prefix}-${String(i).padStart(2, "0")}`, geography: geo, score: score(i) }));

const empty = { unreviewedYesterday: [], unreviewedCarried: [], waitingForResume: [] };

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
    const day2 = selectDailyQueue({ fresh, unreviewedYesterday: yesterday, unreviewedCarried: [], waitingForResume: [] });
    expect(day2.queue.slice(0, 2).map((q) => [q.roleId, q.carriedOver])).toEqual([["old-00", true], ["old-01", true]]);
    expect(day2.queue.filter((q) => q.roleId.startsWith("usa"))).toHaveLength(18);
    expect(day2.dropped).toEqual([]);

    const day3 = selectDailyQueue({ fresh: [], unreviewedYesterday: [], unreviewedCarried: ["old-00", "old-01"], waitingForResume: [] });
    expect(day3.dropped).toEqual(["old-00", "old-01"]);
    expect(day3.queue).toHaveLength(0);
  });

  it("keeps roles still waiting for a resume, after the capped queue and outside the caps", () => {
    const fresh = make("usa", 25, () => 95);
    const waiting = [{ roleId: "wait-0", carried: true }, { roleId: "wait-1", carried: false }];
    const { queue, dropped } = selectDailyQueue({ ...empty, fresh, waitingForResume: waiting });
    expect(queue).toHaveLength(22); // 20 US + 2 waiting
    expect(queue.slice(20).map((q) => [q.roleId, q.rank, q.carriedOver])).toEqual([["wait-0", 21, true], ["wait-1", 22, false]]);
    expect(dropped).toEqual([]);
  });
});

describe("pacificDate", () => {
  it("uses the Pacific calendar day and skips weekends", () => {
    expect(pacificDate(new Date("2026-12-01T14:00:00Z"))).toEqual({ date: "2026-12-01", weekday: true });
    expect(pacificDate(new Date("2026-12-05T07:00:00Z"))).toEqual({ date: "2026-12-04", weekday: true }); // Fri 11 PM PT
    expect(pacificDate(new Date("2026-12-05T14:00:00Z")).weekday).toBe(false); // Saturday
  });

  // The crons are fixed in UTC (10:00, 14:00, 15:00, 18:00), so their Pacific time moves an hour with DST.
  it("keeps every cron on the same Pacific day across both DST switches", () => {
    for (const day of ["2027-03-14", "2027-03-15", "2027-11-07", "2027-11-08"]) {
      for (const hour of ["10", "14", "15", "18"]) {
        expect(pacificDate(new Date(`${day}T${hour}:00:00Z`)).date).toBe(day);
      }
    }
    expect(pacificDate(new Date("2027-03-14T14:00:00Z")).weekday).toBe(false); // spring-forward Sunday
    expect(pacificDate(new Date("2027-03-15T14:00:00Z")).weekday).toBe(true); // 7 AM PDT Monday
    expect(pacificDate(new Date("2027-11-08T14:00:00Z")).weekday).toBe(true); // 6 AM PST Monday
  });

  it("puts midnight UTC on the previous Pacific day, in both PST and PDT", () => {
    expect(pacificDate(new Date("2027-03-13T00:00:00Z"))).toEqual({ date: "2027-03-12", weekday: true }); // Fri 4 PM PST
    expect(pacificDate(new Date("2027-03-16T00:00:00Z"))).toEqual({ date: "2027-03-15", weekday: true }); // Mon 5 PM PDT
    expect(pacificDate(new Date("2027-03-14T07:59:00Z")).date).toBe("2027-03-13"); // Sat 11:59 PM PST
    expect(pacificDate(new Date("2027-03-14T08:00:00Z")).date).toBe("2027-03-14"); // Sun 0:00 PST
    // Fall back: 1:30 AM happens twice; both are Sunday.
    expect(pacificDate(new Date("2027-11-07T08:30:00Z")).date).toBe("2027-11-07");
    expect(pacificDate(new Date("2027-11-07T09:30:00Z")).date).toBe("2027-11-07");
  });
});
