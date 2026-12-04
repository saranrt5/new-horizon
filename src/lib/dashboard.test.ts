import { describe, expect, it } from "vitest";
import { hotTopics, runTopics } from "./dashboard";
import { sampleItems } from "./review/store-memory";

describe("Today hot topics", () => {
  it("lists what needs the user, urgent first, with counts from the queue", () => {
    const queue = sampleItems();
    const [ready] = sampleItems();
    ready.applicationId = "app_1";
    ready.codeRequested = true;
    const t = hotTopics(queue, [ready], [{ company: "Acme", title: "PM" }], 10, 90);
    expect(t.map((h) => h.key)).toEqual(["receipts", "codes", "review", "submit", "facts"]);
    const review = t.find((h) => h.key === "review")!;
    expect(review.count).toBe(3);
    expect(review.detail).toBe("2 US, 1 other regions · 1 waiting for its resume · 1 on its last day · about 15 min");
    expect(t.find((h) => h.key === "facts")!.count).toBe(1);
  });

  it("flags spend near the cap and hides roles already handed to Muse", () => {
    const [handed] = sampleItems();
    handed.handedToMuse = true;
    const t = hotTopics([], [handed], [], 75, 90);
    expect(t.map((h) => h.key)).toEqual(["spend"]);
    expect(hotTopics([], [], [], null, 90)).toEqual([]);
  });

  it("turns failed and missed runs into urgent items, with Retry for tailoring", () => {
    const at = new Date("2026-12-03T15:00:00Z");
    const t = runTopics([
      { at, label: "Find new roles", status: "done", detail: "168 new roles" },
      { at, label: "Tailor resumes", status: "warn", detail: "10 failed" },
      { at, label: "Rank and queue", status: "failed", detail: "", error: "boom" },
    ]);
    expect(t.map((x) => [x.title, x.tone, x.retry])).toEqual([
      ["Tailor resumes needs a look", "attention", true],
      ["Rank and queue failed", "urgent", false],
    ]);
    expect(t[1].detail).toBe("boom");
  });
});
