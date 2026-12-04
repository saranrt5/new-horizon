import { describe, expect, it } from "vitest";
import { toCards } from "./board";

describe("toCards", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const row = (status: string, updated_at: string) => ({ id: status, status, updated_at, roles: { company: "Stripe", title: "PM" } });
  it("puts each application in its lane with days in stage, and drops rejected ones", () => {
    const cards = toCards([row("confirmed", "2026-12-02T12:00:00Z"), row("interview", "2026-12-09T13:00:00Z"), row("rejected", "2026-12-01T00:00:00Z")], now);
    expect(cards.map((c) => [c.lane, c.days])).toEqual([
      ["waiting", 8],
      ["interview", 0],
    ]);
  });
});
