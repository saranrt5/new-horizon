import { describe, expect, it } from "vitest";
import { targetRates } from "./targets";

describe("targetRates", () => {
  it("counts only judged first tries, first-draft approvals and interviews among sent applications", () => {
    const r = targetRates({
      firstTries: [
        { status: "done", errors: null },
        { status: "invalid", errors: ["summary[0]: x"] },
        { status: "retired", errors: ["tagline: x"] },
        { status: "retired", errors: [] }, // retired without errors: not judged
        { status: "retired", errors: ["api: overloaded"] }, // retired after an API failure: not judged
        { status: "failed", errors: null },
        { status: "pending", errors: null },
      ],
      resumes: [
        { role_id: "a", status: "approved" },
        { role_id: "b", status: "rejected" },
        { role_id: "b", status: "approved" },
        { role_id: "c", status: "draft" },
      ],
      sentIds: ["x", "y", "z"],
      interviewedIds: ["x", "x", "not-sent"],
    });
    expect(r.firstTryPass).toEqual({ hits: 1, total: 3 });
    expect(r.approvedFirstDraft).toEqual({ hits: 1, total: 2 });
    expect(r.applyToInterview).toEqual({ hits: 1, total: 3 });
  });
});
