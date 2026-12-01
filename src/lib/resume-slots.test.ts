import { describe, expect, it } from "vitest";
import { DEFAULT_SLOTS, readyToTailor } from "./resume-slots";

describe("resume slots", () => {
  it("starts with 1 template and 3 empty master slots", () => {
    expect(DEFAULT_SLOTS.filter((s) => s.kind === "template")).toHaveLength(1);
    expect(DEFAULT_SLOTS.filter((s) => s.kind === "master")).toHaveLength(3);
    expect(DEFAULT_SLOTS.every((s) => s.isEmpty)).toBe(true);
  });
  it("is not ready to tailor until template and a master are filled", () => {
    expect(readyToTailor(DEFAULT_SLOTS)).toEqual({
      ready: false,
      missing: ["resume template", "at least one master resume"],
    });
    const filled = DEFAULT_SLOTS.map((s) =>
      s.kind === "template" || s.slot === 2 ? { ...s, isEmpty: false } : s,
    );
    expect(readyToTailor(filled).ready).toBe(true);
  });
});
