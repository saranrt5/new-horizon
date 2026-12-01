import { describe, expect, it } from "vitest";
import {
  buildReviewQueue,
  canApproveResume,
  canSetApplicationStatus,
  modelForGeography,
  passesFitLine,
} from "./rules";

describe("modelForGeography", () => {
  it("uses Sonnet for US geographies", () => {
    expect(modelForGeography("bay_area")).toBe("claude-sonnet-5-5");
    expect(modelForGeography("usa")).toBe("claude-sonnet-5-5");
  });
  it("uses Haiku elsewhere", () => {
    expect(modelForGeography("chennai")).toBe("claude-haiku-5-5");
    expect(modelForGeography("canada")).toBe("claude-haiku-5-5");
  });
});

describe("passesFitLine", () => {
  it("lets every US role through", () => expect(passesFitLine("usa", 10)).toBe(true));
  it("needs more than 65 outside the US", () => {
    expect(passesFitLine("singapore", 65)).toBe(false);
    expect(passesFitLine("singapore", 66)).toBe(true);
  });
});

describe("who can submit or approve", () => {
  it("only the user submits", () => {
    expect(canSetApplicationStatus("user", "submitted")).toBe(true);
    expect(canSetApplicationStatus("app", "submitted")).toBe(false);
    expect(canSetApplicationStatus("muse", "submitted")).toBe(false);
  });
  it("Muse can only prepare and fill", () => {
    expect(canSetApplicationStatus("muse", "ready_for_user")).toBe(true);
    expect(canSetApplicationStatus("muse", "confirmed")).toBe(false);
  });
  it("only the user approves a resume", () => {
    expect(canApproveResume("user")).toBe(true);
    expect(canApproveResume("muse")).toBe(false);
    expect(canApproveResume("app")).toBe(false);
  });
});

describe("buildReviewQueue", () => {
  it("puts US first, then score, capped at 40", () => {
    const roles = [
      { id: "a", geography: "chennai" as const, score: 95 },
      { id: "b", geography: "usa" as const, score: 70 },
      { id: "c", geography: "bay_area" as const, score: 80 },
    ];
    expect(buildReviewQueue(roles).map((r) => r.id)).toEqual(["c", "b", "a"]);
    const many = Array.from({ length: 60 }, (_, i) => ({ id: String(i), geography: "usa" as const, score: i }));
    expect(buildReviewQueue(many, 100)).toHaveLength(40);
    expect(buildReviewQueue(many, 10)).toHaveLength(10);
  });
});
