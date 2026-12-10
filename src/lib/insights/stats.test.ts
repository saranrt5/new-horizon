import { describe, expect, it } from "vitest";
import { attribution, DIMENSIONS, fitBand, rate, recommendFloor, type AppFact } from "./stats";

const app = (fit: number | null, responded: boolean, extra: Partial<AppFact> = {}): AppFact => ({
  fit, source: "hiringcafe", ats: "greenhouse", region: "usa", model: "claude-sonnet-5-5", submittedBy: "user", responded, ...extra,
});
const many = (k: number, fit: number, replies: number) => Array.from({ length: k }, (_, i) => app(fit, i < replies));

describe("insights", () => {
  it("hides a rate below 10 applications", () => {
    expect(rate("x", many(9, 80, 3)).pct).toBeNull();
    expect(rate("x", many(10, 80, 3)).pct).toBe(30);
  });

  it("bands fit scores and labels missing values unknown", () => {
    expect([fitBand(null), fitBand(59), fitBand(60), fitBand(85), fitBand(100)]).toEqual(["unknown", "Under 60", "60-69", "80-89", "90+"]);
    const rows = attribution([app(70, true, { ats: null }), app(70, false)], DIMENSIONS.ats[1]);
    expect(rows.map((r) => r.key).sort()).toEqual(["greenhouse", "unknown"]);
  });

  it("suggests a higher floor only when low bands reply at under half the overall rate", () => {
    const apps = [...many(12, 65, 0), ...many(12, 75, 3), ...many(12, 85, 4)];
    expect(recommendFloor(apps, 60)).toMatchObject({ floor: 70 });
    expect(recommendFloor(apps, 70)).toBeNull(); // 70-79 replies at 25% vs 19% overall: keep it
    expect(recommendFloor(many(20, 65, 0), 60)).toBeNull(); // too few applications
    expect(recommendFloor([...many(12, 65, 2), ...many(12, 75, 2), ...many(12, 85, 2)], 60)).toBeNull();
  });
});
