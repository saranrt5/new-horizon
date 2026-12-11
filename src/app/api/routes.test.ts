import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The HTTP layer: each route's own guard, input checks at the boundary, and which
// routes sit behind the app password. Stores are in memory; no network, no database.
vi.mock("server-only", () => ({}));
const getSupabase = vi.fn(() => null as object | null);
vi.mock("@/lib/supabase", () => ({ getSupabase: () => getSupabase() }));
const tracking = vi.hoisted(() => ({
  pendingConfirmations: vi.fn(),
  recordConfirmation: vi.fn(),
  trackingReport: vi.fn(),
  usedReceipts: vi.fn(),
}));
vi.mock("@/lib/tracking/supabase", () => tracking);
const loop = vi.hoisted(() => ({ openApps: vi.fn(), recordSuggestions: vi.fn() }));
vi.mock("@/lib/tracking/loop-db", () => loop);

const { middleware, config } = await import("@/middleware");
const crons = {
  discover: (await import("./cron/discover/route")).GET,
  rank: (await import("./cron/rank/route")).GET,
  tailor: (await import("./cron/tailor/route")).GET,
  collect: (await import("./cron/collect/route")).GET,
};
const apply = await import("./apply/route");
const code = await import("./apply/code/route");
const trackingRoute = await import("./tracking/route");

const post = (url: string, body: unknown) =>
  new Request(url, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });

beforeEach(() => {
  vi.unstubAllEnvs();
  getSupabase.mockReturnValue(null);
});
afterEach(() => vi.unstubAllEnvs());

describe("cron routes (Vercel Cron sends Bearer CRON_SECRET)", () => {
  for (const [name, GET] of Object.entries(crons)) {
    it(`${name}: 503 without a secret set, 401 without the right one, then runs`, async () => {
      const call = (auth?: string) => GET(new Request(`https://app/api/cron/${name}`, { headers: auth ? { authorization: auth } : {} }));
      vi.stubEnv("CRON_SECRET", "");
      expect((await call("Bearer ")).status).toBe(503);
      vi.stubEnv("CRON_SECRET", "s3cret");
      expect((await call()).status).toBe(401);
      expect((await call("Bearer wrong")).status).toBe(401);
      expect((await call("s3cret")).status).toBe(401);
      // Past the guard: stops at the missing database, before any feed or model call.
      const ok = await call("Bearer s3cret");
      expect(ok.status).toBe(503);
      expect(await ok.json()).toEqual({ error: "Supabase is not configured" });
    });
  }

  it("does nothing while Settings > Schedule is paused", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    getSupabase.mockReturnValue({ from: () => ({ select: () => ({ maybeSingle: async () => ({ data: { paused: true } }) }) }) });
    // The collector is the exception: it fetches work already sent and paid for, and starts nothing new.
    for (const [name, GET] of Object.entries(crons)) {
      if (name === "collect") continue;
      const res = await GET(new Request("https://app/api/cron/x", { headers: { authorization: "Bearer s3cret" } }));
      expect(await res.json()).toEqual({ paused: true });
    }
  });
});

describe("/api/apply (extension feed)", () => {
  it("503 without a database; read-only list with sample data", async () => {
    expect((await apply.GET()).status).toBe(503);
    vi.stubEnv("REVIEW_SAMPLE_DATA", "1");
    const res = await apply.GET();
    expect(res.status).toBe(200);
    expect(Array.isArray((await res.json()).applications)).toBe(true);
    expect(Object.keys(apply)).not.toContain("POST");
  });

  it("code request: 400 without an application id, 409 for one not waiting to be submitted", async () => {
    vi.stubEnv("REVIEW_SAMPLE_DATA", "1");
    expect((await code.POST(post("https://app/api/apply/code", "not json"))).status).toBe(400);
    expect((await code.POST(post("https://app/api/apply/code", { applicationId: 7 }))).status).toBe(400);
    expect((await code.POST(post("https://app/api/apply/code", { applicationId: "" }))).status).toBe(400);
    expect((await code.POST(post("https://app/api/apply/code", { applicationId: "nope" }))).status).toBe(409);
  });
});

describe("/api/tracking (receipt headers from the extension)", () => {
  const submittedAt = "2026-12-01T10:00:00Z";
  const receipt = (id: string, subject = "Thank you for applying to Acme") =>
    ({ id, from: "no-reply@acme.com", subject, snippet: "", date: Date.parse(submittedAt) + 3600_000 });

  beforeEach(() => {
    getSupabase.mockReturnValue({});
    tracking.pendingConfirmations.mockResolvedValue([{ applicationId: "a1", company: "Acme", title: "Senior PM", submittedAt }]);
    tracking.usedReceipts.mockResolvedValue(new Set<string>());
    tracking.trackingReport.mockResolvedValue({ overdue: [] });
    tracking.recordConfirmation.mockReset();
    loop.openApps.mockResolvedValue([]);
    loop.recordSuggestions.mockImplementation(async (_db: unknown, s: unknown[]) => s);
  });

  it("503 without a database", async () => {
    getSupabase.mockReturnValue(null);
    expect((await trackingRoute.GET()).status).toBe(503);
    expect((await trackingRoute.POST(post("https://app/api/tracking", { mails: [] }))).status).toBe(503);
  });

  it("400 unless mails is a list of at most 500", async () => {
    for (const body of ["not json", {}, { mails: "x" }, { mails: Array.from({ length: 501 }, (_, i) => receipt(`m${i}`)) }]) {
      expect((await trackingRoute.POST(post("https://app/api/tracking", body))).status).toBe(400);
    }
    expect(tracking.recordConfirmation).not.toHaveBeenCalled();
  });

  it("confirms with a new receipt, never with one that already confirmed an application", async () => {
    tracking.usedReceipts.mockResolvedValue(new Set(["old"]));
    const res = await trackingRoute.POST(post("https://app/api/tracking", { mails: [receipt("old"), null, { id: 5 }] }));
    expect(res.status).toBe(200);
    expect((await res.json()).confirmed).toEqual([]);

    const res2 = await trackingRoute.POST(post("https://app/api/tracking", { mails: [receipt("new", "Thank you for applying to Acme" + " x".repeat(400))] }));
    expect((await res2.json()).confirmed).toHaveLength(1);
    expect(tracking.recordConfirmation).toHaveBeenCalledTimes(1);
    expect(tracking.recordConfirmation.mock.calls[0][1]).toMatchObject({ applicationId: "a1", mailId: "new" });
    expect(tracking.recordConfirmation.mock.calls[0][1].subject.length).toBeLessThanOrEqual(300);
  });

  it("turns an interview email into a suggestion, and changes no status", async () => {
    tracking.usedReceipts.mockResolvedValue(new Set());
    loop.openApps.mockResolvedValue([{ applicationId: "a1", company: "Acme", title: "Staff PM", status: "confirmed", submittedAt: "2026-11-01T00:00:00Z" }]);
    const res = await trackingRoute.POST(post("https://app/api/tracking", { mails: [{ id: "iv", from: "talent@acme.com", subject: "Acme interview: your availability", snippet: "", date: Date.parse("2026-12-01") }] }));
    const body = await res.json();
    expect(body.suggested).toBe(1);
    expect(loop.recordSuggestions.mock.calls[0][1]).toMatchObject([{ applicationId: "a1", mailId: "iv", kind: "interview" }]);
    expect(tracking.recordConfirmation).not.toHaveBeenCalled();
  });
});

describe("app password (middleware)", () => {
  const req = (auth?: string) => new NextRequest("https://app/review", { headers: auth ? { authorization: auth } : {} });
  const basic = (pw: string) => `Basic ${btoa(`saran:${pw}`)}`;

  it("answers 503 everywhere unless APP_RUNNING=1", () => {
    vi.stubEnv("APP_PASSWORD", "pw");
    vi.stubEnv("APP_RUNNING", "");
    expect(middleware(req(basic("pw"))).status).toBe(503);
    expect(middleware(new NextRequest("https://app/api/cron/discover")).status).toBe(503);
    vi.stubEnv("APP_RUNNING", "1");
    expect(middleware(new NextRequest("https://app/api/cron/discover")).headers.get("x-middleware-next")).toBe("1");
  });

  it("lets nobody in without APP_PASSWORD set, refuses a wrong one, admits the right one", () => {
    vi.stubEnv("APP_RUNNING", "1");
    vi.stubEnv("APP_PASSWORD", "");
    expect(middleware(req(basic(""))).status).toBe(401);
    vi.stubEnv("APP_PASSWORD", "pw");
    expect(middleware(req()).status).toBe(401);
    expect(middleware(req(basic("nope"))).status).toBe(401);
    expect(middleware(req("Bearer pw")).status).toBe(401);
    expect(middleware(req(basic("pw"))).headers.get("x-middleware-next")).toBe("1");
  });

  // Next matches the pattern against the whole path.
  const guarded = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);

  it("covers the pages and extension routes; skips only cron and Muse", () => {
    for (const p of ["/", "/review", "/apply", "/resumes", "/report", "/api/apply", "/api/apply/code", "/api/tracking", "/api/telegram", "/api/export", "/track", "/insights"]) expect(guarded(p), p).toBe(true);
    for (const p of ["/api/cron/discover", "/api/cron/tailor", "/api/mcp", "/_next/static/x.js"]) expect(guarded(p), p).toBe(false);
  });

  it("every API route is behind the password or checks its own secret", () => {
    const api = join(process.cwd(), "src/app/api");
    const routes = (readdirSync(api, { recursive: true }) as string[]).filter((f) => f.endsWith("route.ts"));
    expect(routes.length).toBeGreaterThanOrEqual(7);
    for (const f of routes) {
      const path = "/api/" + relative(api, join(api, f)).replace(/\/?route\.ts$/, "");
      if (guarded(path)) continue;
      const src = readFileSync(join(api, f), "utf8");
      expect(/guardCron\(|serveMcp\(/.test(src), `${path} skips the app password but has no guard`).toBe(true);
    }
  });
});
