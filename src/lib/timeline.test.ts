import { describe, expect, it } from "vitest";
import { roleTimeline, type RoleHistory } from "./timeline";

const base: RoleHistory = {
  role: { discovered_at: "2026-12-03T10:02:00Z", source: "greenhouse", status: "queued", first_queue_date: "2026-12-03", filter_reason: null },
  scores: [{ score: 75, model: "claude-sonnet-5-5", stage: "pre_tailor", created_at: "2026-12-03T14:01:00Z" }],
  jobs: [],
  events: [],
};

describe("role timeline", () => {
  it("tells the story in order and says what is next", () => {
    const t = roleTimeline({
      ...base,
      jobs: [
        { attempt: 1, model: "claude-sonnet-5-5", status: "failed", errors: ["invalid_request_error"], created_at: "2026-12-03T15:02:00Z", finished_at: "2026-12-03T15:40:00Z" },
        { attempt: 2, model: "gemini-3-pro", status: "pending", errors: [], created_at: "2026-12-03T18:04:00Z", finished_at: null },
      ],
    });
    expect(t.map((s) => s.title)).toEqual([
      "Found", "Scored 75", "Queued for review", "Tailoring sent", "Tailoring failed", "Tailoring sent",
      "Next: the resume is collected at the next tailoring run",
    ]);
    expect(t[1].detail).toBe("By Claude Sonnet");
    expect(t[4]).toMatchObject({ tone: "failed", error: "invalid_request_error" });
  });

  it("follows the application after approval", () => {
    const t = roleTimeline({
      ...base,
      jobs: [{ attempt: 1, model: "claude-sonnet-5-5", status: "done", errors: [], created_at: "2026-12-03T15:02:00Z", finished_at: "2026-12-03T15:30:00Z" }],
      events: [
        { actor: "user", to_status: "ready_for_user", note: null, created_at: "2026-12-03T17:00:00Z" },
        { actor: "muse", to_status: "submitted", note: null, created_at: "2026-12-03T19:00:00Z" },
      ],
    });
    expect(t.slice(-3).map((s) => s.title)).toEqual(["Resume approved", "Submitted", "Next: the receipt email, matched within 48 hours"]);
    expect(t.at(-2)!.detail).toBe("By Muse");
  });
});
