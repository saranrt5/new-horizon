import { beforeAll, describe, expect, it } from "vitest";
import { hasLocalSupabase, localDb, resetDb, seedQueuedRole, seedSources } from "../../test/local-supabase";
import { SupabaseMuseStore } from "../muse/store-supabase";
import { JD, MASTER_2, MASTERS } from "../tailoring/__fixtures__/fixture";
import { runTailorCollect, runTailorSubmit } from "../tailoring/pipeline";
import { SupabaseTailoringStore } from "../tailoring/store-supabase";
import { MockTailorer } from "../tailoring/tailorer";
import { pendingConfirmations, recentSubmissions, recordConfirmation, trackingReport, usedReceipts } from "../tracking/supabase";
import { SAMPLE_BANK } from "./store-memory";
import { SupabaseReviewStore } from "./store-supabase";

// Review, apply, Muse and tracking on the real Supabase stores, through the user_*, muse_* and
// app_* SQL functions. Runs only with a local Supabase.
describe.skipIf(!hasLocalSupabase)("review, Muse and tracking stores on a real Supabase", () => {
  const db = hasLocalSupabase ? localDb() : (null as never);
  const review = new SupabaseReviewStore(db);
  const muse = new SupabaseMuseStore(db);
  const roles: string[] = [];

  beforeAll(async () => {
    await resetDb(db);
    await seedSources(db, MASTER_2, MASTERS);
    roles.push(await seedQueuedRole(db, 1, "usa", JD), await seedQueuedRole(db, 2, "bay_area", JD), await seedQueuedRole(db, 3, "chennai", JD));
    const { error } = await db.from("answer_bank").insert(SAMPLE_BANK.map((r) => ({ ...r, topic: r.question_key.split(".")[0] })));
    if (error) throw error;
    const deps = { store: new SupabaseTailoringStore(db), tailorer: new MockTailorer(), now: () => new Date() };
    await runTailorSubmit(deps);
    expect((await runTailorCollect(deps)).saved).toBe(3);
  });

  it("shows the queue in rank order with signed file links and the country's form answers", async () => {
    const q = await review.queue();
    expect(q.map((i) => i.roleId)).toEqual(roles);
    expect(q[0]).toMatchObject({
      geography: "usa", carriedOver: false, applicationId: null,
      resume: { status: "draft", fileName: "Saran_Ravindranath_Resume.pdf", pdfUrl: expect.stringContaining("/storage/v1/object/sign/tailored/") },
    });
    expect(q[0].answers.map((a) => a.key)).toContain("work_auth.us.sponsorship");
    expect(q[2].answers.map((a) => a.key)).toContain("work_auth.india.authorized");
    expect(q[2].answers.map((a) => a.key)).not.toContain("work_auth.us.sponsorship");
    expect(q[0].openQuestions).toEqual(["Veteran status"]);
  });

  it("approves only the PDF the user saw, then moves the role to the Submit sitting", async () => {
    const [first] = await review.queue();
    await expect(review.approve(first.roleId, first.resume!.id, "0".repeat(64))).rejects.toThrow(/approve resume/);
    await review.approve(first.roleId, first.resume!.id, first.resume!.pdfSha256!);
    await review.skip(roles[1]);
    await expect(review.skip(roles[1])).rejects.toThrow(/not in the review queue/);
    expect((await review.queue()).map((i) => i.roleId)).toEqual([roles[2]]);
    const [ready] = await review.readyToApply();
    expect(ready).toMatchObject({ roleId: first.roleId, applicationId: expect.any(String), resume: { id: first.resume!.id, status: "approved" } });
  });

  it("asks Muse for an emailed code and shows the code it posts", async () => {
    const [ready] = await review.readyToApply();
    await review.requestCode(ready.applicationId!);
    expect((await review.readyToApply())[0]).toMatchObject({ codeRequested: true, emailCode: null });
    await muse.postEmailCode(ready.applicationId!, "ABC123");
    expect((await review.readyToApply())[0]).toMatchObject({ codeRequested: false, emailCode: "ABC123" });
  });

  it("lets Muse submit only an application the user handed off", async () => {
    const [ready] = await review.readyToApply();
    await expect(muse.markSubmittedByMuse(ready.applicationId!, null)).rejects.toThrow(/not handed off/);
    await review.handOffToMuse(ready.applicationId!);
    await expect(review.handOffToMuse(ready.applicationId!)).rejects.toThrow(/already handed off/);
    expect((await review.readyToApply())[0].handedToMuse).toBe(true);
    await muse.markSubmittedByMuse(ready.applicationId!, "submitted on Greenhouse");
    expect(await review.readyToApply()).toEqual([]);
    await expect(review.markSubmitted(ready.applicationId!)).rejects.toThrow(/not ready/);
  });

  it("matches a receipt once, and reports it", async () => {
    const pending = await pendingConfirmations(db);
    expect(pending).toEqual([{ applicationId: expect.any(String), company: "Acme Pay 1", title: "Senior Product Manager, Fraud", submittedAt: expect.any(String) }]);
    const app = pending[0].applicationId;
    expect(await usedReceipts(db, ["m1"])).toEqual(new Set());
    await recordConfirmation(db, { applicationId: app, mailId: "m1", at: new Date().toISOString(), subject: "Thanks for applying" });
    expect(await usedReceipts(db, ["m1", "m2"])).toEqual(new Set(["m1"]));
    expect(await pendingConfirmations(db)).toEqual([]);
    expect(await recentSubmissions(db)).toEqual([
      { company: "Acme Pay 1", title: "Senior Product Manager, Fraud", status: "confirmed", submittedBy: "muse", submittedAt: expect.any(String), confirmedAt: expect.any(String) },
    ]);
    const report = await trackingReport(db);
    expect(report.overdue).toEqual([]);
    expect(report.weeks.length).toBeGreaterThan(0);
  });

  it("lets Muse track an application after it is submitted, and not before", async () => {
    const app = (await db.from("applications").select("id").eq("role_id", roles[0]).single()).data!.id;
    expect(await muse.updateTracking(app, "interview", "phone screen booked", null)).toBe("interview");
    const role = await muse.getRole(roles[0]);
    expect(role).toMatchObject({
      role: { id: roles[0], status: "queued" },
      resume: { status: "approved", pdf_url: expect.stringContaining("/storage/v1/object/sign/") },
      application: { status: "interview", application_events: expect.arrayContaining([expect.objectContaining({ actor: "muse", to_status: "interview" })]) },
    });
    expect(role!.resume).not.toHaveProperty("pdf_path");
  });

  it("lets Muse approve the newest draft of a queued role; the user can still submit it", async () => {
    const res = (await db.from("tailored_resumes").select("id, pdf_sha256").eq("role_id", roles[2]).single()).data!;
    await expect(muse.approveResume(roles[1], res.id, res.pdf_sha256)).rejects.toThrow(/not in the review queue/); // skipped
    const app = await muse.approveResume(roles[2], res.id, res.pdf_sha256);
    await expect(muse.updateTracking(app, "interview", null, null)).rejects.toThrow(/only after/);
    await review.markSubmitted(app);
    expect(await review.readyToApply()).toEqual([]);
    expect(await review.queue()).toEqual([]);
  });

  it("adds a role once per job URL, and lists roles with their applications", async () => {
    const r = { company: "Ramp", title: "Senior PM, Risk", jdUrl: "https://example.com/ramp/1", jdText: "Own fraud.", geography: "usa" as const };
    const first = await muse.addRole(r);
    expect(first.existing).toBe(false);
    expect(await muse.addRole(r)).toEqual({ roleId: first.roleId, existing: true });
    const listed = await muse.listRoles("new", 10);
    expect(listed).toEqual([expect.objectContaining({ id: first.roleId, added_by: "muse", source: "muse", applications: null })]);
    const all = await muse.listRoles(undefined, 10);
    expect(all.length).toBe(4);
    expect(all.find((x) => x.id === roles[0])!.applications).toEqual({ id: expect.any(String), status: "interview" });
    expect(await muse.getRole("00000000-0000-0000-0000-000000000000")).toBeNull();
  });
});
