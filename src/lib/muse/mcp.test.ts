import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MemoryReviewStore, sampleItems } from "../review/store-memory";
import { serveMcp, TOOLS, type McpDeps } from "./mcp";
import { MemoryMuseStore } from "./store-memory";

const TOKEN = "muse-secret";

function setup() {
  const muse = new MemoryMuseStore();
  const review = new MemoryReviewStore(sampleItems());
  const deps: McpDeps = { muse, readyToApply: () => review.readyToApply(), report: async () => ({ weeks: [{ week_start: "2026-11-30", interviews: 1 }], overdue: [] }) };
  let id = 0;
  const rpc = async (method: string, params?: object, auth = `Bearer ${TOKEN}`) => {
    const res = await serveMcp(
      new Request("https://nh.example/api/mcp", { method: "POST", headers: { authorization: auth, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) }),
      TOKEN,
      () => deps,
    );
    return { status: res.status, body: res.status === 200 ? await res.json() : null };
  };
  const call = async (name: string, args: object = {}) => (await rpc("tools/call", { name, arguments: args })).body.result;
  return { muse, review, rpc, call };
}

describe("Muse MCP endpoint", () => {
  it("refuses a wrong or missing token, and refuses everyone when MUSE_TOKEN is unset", async () => {
    const { rpc } = setup();
    expect((await rpc("tools/list", {}, "Bearer nope")).status).toBe(401);
    expect((await rpc("tools/list", {}, "")).status).toBe(401);
    const unset = await serveMcp(new Request("https://nh.example/api/mcp", { method: "POST", body: "{}" }), undefined, () => null);
    expect(unset.status).toBe(401);
    const byKey = await serveMcp(
      new Request(`https://nh.example/api/mcp?key=${TOKEN}`, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) }),
      TOKEN,
      () => ({ muse: new MemoryMuseStore(), readyToApply: async () => [], report: async () => ({ weeks: [], overdue: [] }) }),
    );
    expect(byKey.status).toBe(401); // the token is accepted only as a Bearer header
  });

  it("initializes, lists the Muse tools (no skip), and answers notifications with 202", async () => {
    const { rpc } = setup();
    const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "muse", version: "1" } });
    expect(init.body.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} } });
    const note = await serveMcp(
      new Request("https://nh.example/api/mcp", { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) }),
      TOKEN,
      () => ({ muse: new MemoryMuseStore(), readyToApply: async () => [], report: async () => ({ weeks: [], overdue: [] }) }),
    );
    expect(note.status).toBe(202);
    const names = (await rpc("tools/list")).body.result.tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(["list_roles", "get_role", "add_role", "import_hiringcafe", "approve_resume", "list_ready_to_apply", "mark_submitted", "list_handed_off_applications", "get_application_packet", "flag_application_blocker", "post_email_code", "update_tracking", "weekly_report"]);
    expect(names.join(" ")).not.toMatch(/skip/);
    expect((await rpc("resources/list")).body.error.code).toBe(-32601);
  });

  it("lists Muse's handed-off applications and reads one packet", async () => {
    const { call, review } = setup();
    Object.assign(review.items[0], { applicationId: "app_a", handedToMuse: false });
    Object.assign(review.items[1], { applicationId: "app_b", handedToMuse: true });
    const all = (await call("list_ready_to_apply")).structuredContent.applications;
    expect(all.length).toBeGreaterThan(0);
    const mine = (await call("list_handed_off_applications")).structuredContent.applications;
    expect(Array.isArray(mine)).toBe(true);
    expect(mine.map((i: { applicationId: string }) => i.applicationId)).toEqual(["app_b"]);
    const first = all[0];
    expect((await call("get_application_packet", { application_id: first.applicationId })).structuredContent.applicationId).toBe(first.applicationId);
    expect((await call("get_application_packet", { application_id: "nope" })).isError).toBe(true);
  });

  it("adds a role as Muse, dedupes by job URL, lists and reads it", async () => {
    const { call, muse } = setup();
    const added = await call("add_role", { company: "Acme", title: "Staff PM", jd_url: "https://acme.example/jobs/1", geography: "usa", role_family: "staff_pm", jd_text: "Own risk." });
    expect(added.structuredContent).toEqual({ roleId: "role_1", existing: false });
    expect(muse.roles[0]).toMatchObject({ addedBy: "muse", status: "new" });
    expect((await call("add_role", { company: "Acme", title: "Staff Product Manager", jd_url: "https://acme.example/jobs/1", location_text: "New York, NY", jd_text: "x" })).structuredContent.existing).toBe(true);
    // Left out, geography and role family come from the title and place rules; out-of-scope roles are refused.
    await call("add_role", { company: "Wise", title: "Senior Product Manager, Payments", jd_url: "https://wise.example/2", location_text: "Singapore", jd_text: "x" });
    expect(muse.roles[1]).toMatchObject({ geography: "singapore" });
    expect((await call("add_role", { company: "Wise", title: "Software Engineer", jd_url: "https://wise.example/3", location_text: "Singapore", jd_text: "x" })).content[0].text).toMatch(/not one of the 7 target roles/);
    expect((await call("import_hiringcafe", { extract: "url\nhttps://x" })).isError).toBe(true); // no database in this test

    expect((await call("list_roles", { status: "new" })).structuredContent.roles).toHaveLength(2);
    expect((await call("get_role", { role_id: "role_1" })).structuredContent.role.company).toBe("Acme");
    expect((await call("get_role", { role_id: "nope" })).isError).toBe(true);
  });

  it("validates input at the boundary", async () => {
    const { call, muse } = setup();
    for (const bad of [
      { company: "A", title: "T", jd_text: "x" }, // no URL
      { company: "A", title: "T", jd_url: "https://x.example" }, // no job text
      { company: "A", title: "T", jd_url: "javascript:alert(1)", jd_text: "x" },
      { company: "A", title: "T", jd_url: "https://x.example", geography: "london", jd_text: "x" },
      { company: "A", title: 5, jd_url: "https://x.example", jd_text: "x" },
    ]) {
      expect((await call("add_role", bad)).isError).toBe(true);
    }
    expect(muse.roles).toEqual([]);
    expect((await call("list_roles", { limit: 1000 })).isError).toBe(true);
    expect((await call("approve_resume", { role_id: "role_1" })).content[0].text).toMatch(/resume_id is required/);
    expect((await call("skip_role", { role_id: "role_1" })).content[0].text).toMatch(/unknown tool/);
  });

  it("gives fill data only for applications the user approved", async () => {
    const { call, review } = setup();
    expect((await call("list_ready_to_apply")).structuredContent.applications).toEqual([]);
    const first = (await review.queue())[0];
    await review.approve(first.roleId, first.resume!.id, first.resume!.pdfSha256!); // the user, on the review screen
    const apps = (await call("list_ready_to_apply")).structuredContent.applications;
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({ applyUrl: expect.any(String), resume: { status: "approved" }, answers: expect.any(Array) });
  });

  it("approves only the newest unchanged draft of a queued role, then submits only after the user's hand-off, as Muse", async () => {
    const { call, muse } = setup();
    muse.roles.push(
      { id: "q1", status: "queued", addedBy: "app", company: "A", title: "PM", jdUrl: "https://a.example/1", jdText: "x" },
      { id: "n1", status: "new", addedBy: "app", company: "B", title: "PM", jdUrl: "https://b.example/1", jdText: "x" },
    );
    muse.resumes.push(
      { id: "r_old", roleId: "q1", version: 1, status: "draft", pdfSha256: "sha-old" },
      { id: "r_new", roleId: "q1", version: 2, status: "draft", pdfSha256: "sha-new" },
      { id: "r_n1", roleId: "n1", version: 1, status: "draft", pdfSha256: "sha-n1" },
    );
    const approve = (role_id: string, resume_id: string, pdf_sha256: string) => call("approve_resume", { role_id, resume_id, pdf_sha256 });
    expect((await approve("n1", "r_n1", "sha-n1")).content[0].text).toMatch(/not in the review queue/);
    expect((await approve("q1", "r_old", "sha-old")).isError).toBe(true);
    expect((await approve("q1", "r_new", "sha-stale")).isError).toBe(true);
    expect((await approve("q1", "r_new", "sha-new")).structuredContent).toEqual({ applicationId: "app_q1" });
    expect((await approve("q1", "r_new", "sha-new")).isError).toBe(true);
    expect(muse.resumes[1]).toMatchObject({ status: "approved", approvedBy: "muse" });

    expect((await call("mark_submitted", {})).isError).toBe(true);
    expect((await call("mark_submitted", { application_id: "app_q1" })).content[0].text).toMatch(/not handed off/);
    for (const code of ["12", "48 29 13", "<script>"]) expect((await call("post_email_code", { application_id: "app_q1", code })).isError).toBe(true);
    expect((await call("post_email_code", { application_id: "app_q1", code: "482913" })).structuredContent).toEqual({ ok: true });
    expect((await call("flag_application_blocker", { application_id: "app_q1", reason: "CAPTCHA" })).content[0].text).toMatch(/not handed off/);
    muse.apps[0].handedOff = true; // the user pressed "Hand off to Muse"
    expect((await call("flag_application_blocker", { application_id: "app_q1" })).isError).toBe(true); // a reason is required
    expect((await call("flag_application_blocker", { application_id: "app_q1", reason: "Workday asks for a login" })).structuredContent).toEqual({ applicationId: "app_q1", handedBack: true });
    expect(muse.apps[0]).toMatchObject({ handedOff: false, blocker: "Workday asks for a login" });
    muse.apps[0].handedOff = true; // the user cleared it and handed it off again
    expect((await call("mark_submitted", { application_id: "app_q1", note: "Thanks page shown" })).structuredContent).toEqual({ applicationId: "app_q1", status: "submitted" });
    expect((await call("mark_submitted", { application_id: "app_q1" })).content[0].text).toMatch(/not handed off to Muse and waiting/);
    expect(muse.apps[0]).toMatchObject({ status: "submitted", submittedBy: "muse" });
    expect(muse.apps[0].events.map((e) => `${e.actor}:${e.to}`)).toEqual(["muse:ready_for_user", "muse:ready_for_user", "muse:submitted"]);
  });

  it("tracks only after the user submitted, and never sets submitted", async () => {
    const { call, muse } = setup();
    muse.apps.push(
      { id: "app_ready", roleId: "r1", status: "ready_for_user", notes: [], events: [] },
      { id: "app_done", roleId: "r2", status: "submitted", notes: [], events: [] },
    );
    expect((await call("update_tracking", { application_id: "app_ready", status: "interview" })).isError).toBe(true);
    expect((await call("update_tracking", { application_id: "app_done", status: "submitted" })).isError).toBe(true);
    expect((await call("update_tracking", { application_id: "app_done", status: "ready_for_user" })).isError).toBe(true);
    expect((await call("update_tracking", { application_id: "app_done" })).isError).toBe(true);
    expect((await call("update_tracking", { application_id: "app_done", note: "Recruiter emailed" })).structuredContent).toEqual({ status: "submitted" });
    expect(muse.apps[1].events).toEqual([]); // a note alone is no event
    const ok = await call("update_tracking", { application_id: "app_done", status: "interview", note: "Recruiter screen Dec 4" });
    expect(ok.structuredContent).toEqual({ status: "interview" });
    expect(muse.apps[1].events).toEqual([{ actor: "muse", from: "submitted", to: "interview", note: "Recruiter screen Dec 4" }]);
    expect((await call("weekly_report", {})).structuredContent).toEqual({ weeks: [{ week_start: "2026-11-30", interviews: 1 }], overdue: [] });
  });

  it("never reaches the user-only SQL functions", () => {
    for (const f of ["mcp.ts", "store-supabase.ts", "../../app/api/mcp/route.ts"]) {
      expect(readFileSync(new URL(f, import.meta.url), "utf8")).not.toMatch(/user_approve_resume|user_skip_role|user_mark_submitted|\.approve\(|markSubmitted\(|\.skip\(/);
    }
    expect(TOOLS).toHaveLength(13);
  });
});
