import { describe, expect, it } from "vitest";
import { hotTopics } from "./dashboard";
import { sampleItems } from "./review/store-memory";

describe("Today hot topics", () => {
  it("lists what needs the user, urgent first, with counts from the queue", () => {
    const queue = sampleItems();
    const [ready] = sampleItems();
    ready.applicationId = "app_1";
    ready.codeRequested = true;
    const t = hotTopics(queue, [ready], [{ company: "Acme", title: "PM" }], 10, 90);
    expect(t.map((h) => h.key)).toEqual(["receipts", "review", "submit", "codes", "facts"]);
    const review = t.find((h) => h.key === "review")!;
    expect(review.count).toBe(3);
    expect(review.detail).toBe("2 US, 1 other regions. 1 role carried over from yesterday and drops tonight. About 15 minutes.");
    expect(t.find((h) => h.key === "facts")!.count).toBe(1);
  });

  it("flags spend near the cap and hides roles already handed to Muse", () => {
    const [handed] = sampleItems();
    handed.handedToMuse = true;
    const t = hotTopics([], [handed], [], 75, 90);
    expect(t.map((h) => h.key)).toEqual(["spend"]);
    expect(hotTopics([], [], [], null, 90)).toEqual([]);
  });
});
