import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { digestLines } = await import("./digest");

describe("morning digest", () => {
  it("lists only what is there, uploads first", () => {
    const lines = digestLines({ newRoles: { greenhouse: 2, hiringcafe: 14 }, review: 9, submit: 0, withMuse: 0, handedBack: 1, suggestions: 0, followUps: 3, rounds: [] });
    expect(lines).toEqual(["New roles since yesterday: 16 (14 from HiringCafe uploads, 2 from Greenhouse).", "Review: 9 ready.", "Muse handed back 1: see Apply.", "Follow-ups due: 3."]);
    expect(digestLines({ newRoles: {}, review: 0, submit: 0, withMuse: 0, handedBack: 0, suggestions: 0, followUps: 0, rounds: [] })).toEqual(["No new roles since yesterday."]);
  });
});
