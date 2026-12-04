import { describe, expect, it } from "vitest";
import { toCards } from "./board";

describe("toCards", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const row = (status: string, updated_at: string, events: { to_status: string; created_at: string }[] = []) => ({
    id: status,
    status,
    updated_at,
    submitted_at: null,
    confirmed_at: null,
    roles: { company: "Stripe", title: "PM" },
    application_events: events,
  });
  it("puts each application in its lane with days in stage, and drops rejected ones", () => {
    const cards = toCards([row("confirmed", "2026-12-02T12:00:00Z"), row("interview", "2026-12-09T13:00:00Z"), row("rejected", "2026-12-01T00:00:00Z")], now);
    expect(cards.map((c) => [c.lane, c.days])).toEqual([
      ["waiting", 8],
      ["interview", 0],
    ]);
  });
  it("counts days from the move into the stage, not a later note that touched the row", () => {
    const [c] = toCards([row("interview", "2026-12-10T11:00:00Z", [{ to_status: "interview", created_at: "2026-12-01T12:00:00Z" }])], now);
    expect(c.days).toBe(9);
  });
});
