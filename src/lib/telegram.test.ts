import { describe, expect, it } from "vitest";
import { findChat, isQuiet, rankAlerts, sendTelegram, spendAlert, tailorAlerts } from "./telegram";

const at = (iso: string) => new Date(iso);

describe("telegram alerts", () => {
  it("holds alerts 10 PM to 6 AM Pacific, except codes", () => {
    expect(isQuiet(at("2026-12-03T14:30:00Z"), "queue_ready")).toBe(false); // 6:30 AM PST
    expect(isQuiet(at("2026-12-03T13:59:00Z"), "queue_ready")).toBe(true); // 5:59 AM PST
    expect(isQuiet(at("2026-12-04T06:00:00Z"), "spend")).toBe(true); // 10 PM PST
    expect(isQuiet(at("2026-12-04T06:00:00Z"), "code_needed")).toBe(false);
  });

  it("announces the queue once per day and flags stuck batches", () => {
    const a = rankAlerts({ batches: [{ batchId: "b1", status: "pending", scored: 0, failed: 0 }], date: "2026-12-04", weekday: true, queued: 10, carriedOver: 2, dropped: 0 });
    expect(a.map((x) => x.key)).toEqual(["queue:2026-12-04", "stuck:b1"]);
    expect(a[0].text).toBe("Queue ready: 10 roles to review, 2 on their last day. About 50 min.");
    expect(rankAlerts({ batches: [], date: "d", weekday: false, queued: 0, carriedOver: 0, dropped: 0 })).toEqual([]);
  });

  it("reports ready and failed resumes per tailor run", () => {
    const a = tailorAlerts({ batches: 1, pending: 0, saved: 1, invalid: 1, failed: 9, costUsd: 0, errors: [] }, "2026-12-03T15");
    expect(a.map((x) => x.event)).toEqual(["resumes_ready", "run_failed"]);
    expect(a[0].text).toBe("1 resume ready to review.");
    expect(a[1].text).toContain("Tailoring failed for 10 roles (9 errored, 1 failed the checks)");
  });

  it("sends only the highest spend level crossed, keyed by month", () => {
    expect(spendAlert(40, 90, at("2026-12-03T00:00:00Z"))).toBeNull();
    expect(spendAlert(75, 90, at("2026-12-03T00:00:00Z"))?.key).toBe("spend:2026-12:80");
    expect(spendAlert(95, 90, at("2026-12-03T00:00:00Z"))?.text).toContain("stop until next month");
  });

  it("posts plain text with an app button and finds the private chat", async () => {
    process.env.VERCEL_PROJECT_PRODUCTION_URL = "nh.example";
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fake = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : {} });
      return Response.json({ ok: true, result: [{ message: { chat: { id: -5, type: "group" } } }, { message: { chat: { id: 42, type: "private", username: "saran" } } }] });
    }) as typeof fetch;
    await sendTelegram("T", 42, "hi", "/review", fake);
    expect(calls[0].url).toBe("https://api.telegram.org/botT/sendMessage");
    expect(calls[0].body).toMatchObject({ chat_id: 42, text: "hi", reply_markup: { inline_keyboard: [[{ url: "https://nh.example/review" }]] } });
    expect(await findChat("T", fake)).toEqual({ id: 42, name: "@saran" });
  });
});
