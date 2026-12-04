import { describe, expect, it } from "vitest";
import { dashboardOrder, WIDGET_KEYS } from "./dashboard-widgets";

describe("dashboardOrder", () => {
  it("defaults to every widget in the default order", () => {
    expect(dashboardOrder({})).toEqual(WIDGET_KEYS);
  });
  it("keeps the saved order, drops hidden and unknown keys, adds new ones last", () => {
    const got = dashboardOrder({
      dashboard_order: ["spend", "gone", "timeline"],
      dashboard_hidden: ["kpis"],
    });
    expect(got.slice(0, 2)).toEqual(["spend", "timeline"]);
    expect(got).not.toContain("kpis");
    expect(got).not.toContain("gone");
    expect(got).toHaveLength(WIDGET_KEYS.length - 1);
  });
});
