import { describe, expect, it } from "vitest";
import { hotTopics, runTopics, stuckTopic } from "./dashboard";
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
    // The role still waiting for its resume is not review work.
    expect(review.count).toBe(2);
    expect(review.detail).toBe("2 US, 0 other regions · 1 on its last day · about 10 min");
    expect(t.find((h) => h.key === "facts")!.count).toBe(1);
  });

  it("flags spend near the cap and lists roles handed to Muse apart from yours", () => {
    const [handed] = sampleItems();
    handed.handedToMuse = true;
    const t = hotTopics([], [handed], [], 75, 90);
    expect(t.map((h) => h.key)).toEqual(["spend", "muse"]);
    expect(t[1].title).toBe("1 application with Muse, not submitted yet");
    expect(hotTopics([], [], [], null, 90)).toEqual([]);
  });

  it("turns failed and missed runs into urgent items, with Retry for tailoring", () => {
    const at = new Date("2026-12-03T15:00:00Z");
    const t = runTopics([
      { at, job: "discover", label: "Find new roles", status: "done", detail: "168 new roles" },
      { at, job: "tailor", label: "Tailor resumes", status: "failed", detail: "", error: "cut off" },
      { at, job: "rank", label: "Rank and queue", status: "failed", detail: "", error: "boom" },
    ]);
    expect(t.map((x) => [x.title, x.tone, x.retry])).toEqual([
      ["Tailor resumes failed", "urgent", true],
      ["Rank and queue failed", "urgent", false],
    ]);
    expect(t[1].detail).toBe("boom");
  });

  it("drops a problem once a later run of the same job finished, and leaves tailoring issues to stuck roles", () => {
    const t = (h: number) => new Date(`2026-12-04T${h}:00:00Z`);
    const items = runTopics([
      { at: t(10), job: "discover", label: "Find new roles", status: "warn", detail: "2 boards not reached" },
      { at: t(14), job: "rank", label: "Rank and queue", status: "failed", detail: "", error: "boom" },
      { at: t(15), job: "tailor", label: "Tailor resumes", status: "warn", detail: "10 failed", onlyRoleFailures: true },
      { at: t(17), job: "tailor", label: "Tailor resumes (Run now)", status: "warn", detail: "2 could not be saved" },
      { at: t(16), job: "rank", label: "Rank and queue (Run now)", status: "done", detail: "12 scored" },
    ]);
    // Role failures show as stuck roles; a resume that could not be saved still needs a look.
    expect(items.map((x) => x.title)).toEqual(["Find new roles needs a look", "Tailor resumes (Run now) needs a look"]);
  });

  it("clears a could-not-be-saved run once none of its roles is still pending", () => {
    const at = new Date("2026-12-04T17:00:00Z");
    const card = { at, job: "tailor" as const, label: "Tailor resumes (Run now)", status: "warn" as const, detail: "2 could not be saved", unsavedRoles: ["a", "b"] };
    expect(runTopics([card], new Set(["b", "z"]))).toHaveLength(1);
    expect(runTopics([card], new Set(["z"]))).toEqual([]);
    // Without current state it stays, and a skipped send never clears this way.
    expect(runTopics([card])).toHaveLength(1);
    expect(runTopics([{ ...card, skipped: true }], new Set())).toHaveLength(1);
  });

  it("names roles that used both tailoring tries, with Retry", () => {
    expect(stuckTopic([])).toEqual([]);
    const [s] = stuckTopic([
      { company: "Stripe", title: "Staff PM, Agentic Commerce" },
      { company: "Databricks", title: "Sr. PM, Compute Platform" },
      { company: "Databricks", title: "Sr. PM, Databricks AI" },
    ]);
    // No in-place retry: it goes to Review, where the user presses Tailor (no silent paid work).
    expect(s).toMatchObject({ count: 3, title: "3 roles have no resume yet", action: "Retry in Review", href: "/review" });
    expect(s.retry).toBeUndefined();
    expect(s.detail).toMatch(/^Stripe, Staff PM, Agentic Commerce · Databricks, Sr. PM, Compute Platform and 1 more\. Both tries failed/);
  });

  it("offers Retry for roles with one failed try too", () => {
    const [s] = stuckTopic([{ company: "Stripe", title: "Staff PM" }, { company: "Databricks", title: "Sr. PM" }], 0);
    expect(s).toMatchObject({ count: 2, href: "/review" });
    expect(s.detail).toMatch(/The last try failed or none has run yet\./);
  });
});
