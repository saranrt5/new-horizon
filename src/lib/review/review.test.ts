import { describe, expect, it } from "vitest";
import { isAuthorized } from "../auth";
import { formAnswers, payText } from "./store";
import { MemoryReviewStore, SAMPLE_BANK, sampleItems } from "./store-memory";

describe("review and apply flow (sample data)", () => {
  it("queue -> approve -> Submit sitting -> marked submitted by the user", async () => {
    const s = new MemoryReviewStore(sampleItems());
    const queue = await s.queue();
    expect(queue.map((i) => i.company)).toEqual(["Northwind Payments", "Lumen Credit", "Kestrel Finance"]);
    const first = queue[0];
    expect(first.resume?.flags).toHaveLength(1);
    expect(first.resume?.gaps).toHaveLength(1);
    expect(first.resume?.whyCompany).toContain("Northwind");

    await expect(s.approve(first.roleId, first.resume!.id, "some-other-pdf")).rejects.toThrow(/changed/);
    await s.approve(first.roleId, first.resume!.id, first.resume!.pdfSha256!);
    await s.skip("role_2");
    await expect(s.approve("role_3", "res_x", "x")).rejects.toThrow(/not a draft/); // still tailoring

    expect((await s.queue()).map((i) => i.roleId)).toEqual(["role_3"]);
    const ready = await s.readyToApply();
    expect(ready.map((i) => i.roleId)).toEqual(["role_1"]);
    // What the extension needs to fill the form.
    expect(ready[0]).toMatchObject({ applyUrl: expect.any(String), resume: { fileName: "Saran_Ravindranath_Resume.pdf", status: "approved" } });
    expect(ready[0].answers.map((a) => a.key)).toContain("contact.email");

    await s.requestCode(ready[0].applicationId!);
    expect((await s.readyToApply())[0]).toMatchObject({ codeRequested: true, emailCode: null, handedToMuse: false });
    await s.handOffToMuse(ready[0].applicationId!);
    await expect(s.handOffToMuse(ready[0].applicationId!)).rejects.toThrow(/already handed off/);
    await s.takeBackFromMuse(ready[0].applicationId!);
    expect((await s.readyToApply())[0].handedToMuse).toBe(false);
    await expect(s.takeBackFromMuse(ready[0].applicationId!)).rejects.toThrow(/not with Muse/);

    await s.markSubmitted(ready[0].applicationId!); // the user can still submit it themselves
    expect(await s.readyToApply()).toEqual([]);
    await expect(s.markSubmitted(ready[0].applicationId!)).rejects.toThrow(/not ready/);
    await expect(s.skip("role_2")).rejects.toThrow(/not in the review queue/);
  });
});

describe("formAnswers", () => {
  it("keeps only this country's work-authorization answers and lists open questions", () => {
    const us = formAnswers("bay_area", SAMPLE_BANK);
    expect(us.answers.map((a) => a.key)).toEqual([
      "contact.email",
      "contact.name",
      "contact.phone",
      "work_auth.us.authorized",
      "work_auth.us.sponsorship",
      "work.current_company",
    ]);
    expect(us.open).toEqual(["Veteran status"]);
    expect(formAnswers("chennai", SAMPLE_BANK).answers.find((a) => a.key === "work_auth.india.sponsorship")?.answer).toBe("No");
    expect(formAnswers(null, SAMPLE_BANK).answers.some((a) => a.key.startsWith("work_auth."))).toBe(false);
  });
});

describe("payText", () => {
  it("formats posted ranges", () => {
    expect(payText(207000, 244000, "USD", "year")).toBe("USD 207K-244K");
    expect(payText(null, 90, "USD", "hour")).toBe("USD 90 per hour");
    expect(payText(null, null, null, null)).toBeNull();
  });
});

describe("isAuthorized", () => {
  const basic = (s: string) => `Basic ${btoa(s)}`;
  it("needs the app password", () => {
    expect(isAuthorized(basic("me:secret"), "secret")).toBe(true);
    expect(isAuthorized(basic("me:secreT"), "secret")).toBe(false);
    expect(isAuthorized(basic("me:secret2"), "secret")).toBe(false);
    expect(isAuthorized(basic("me:"), "secret")).toBe(false);
    expect(isAuthorized(null, "secret")).toBe(false);
    expect(isAuthorized(basic("me:secret"), undefined)).toBe(false);
    expect(isAuthorized("Basic !!!", "secret")).toBe(false);
  });
});
