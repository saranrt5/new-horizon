import { describe, expect, it } from "vitest";
import { matchConfirmations, type Mail, type Pending } from "./match";

const t = (iso: string) => Date.parse(iso);
const pending: Pending[] = [
  { applicationId: "cb-risk", company: "Coinbase", title: "Senior Product Manager, Risk", submittedAt: "2026-12-01T17:00:00Z" },
  { applicationId: "cb-pay", company: "Coinbase", title: "Senior Product Manager, Payments", submittedAt: "2026-12-01T17:05:00Z" },
  { applicationId: "affirm", company: "Affirm, Inc.", title: "Staff Product Manager, Loyalty", submittedAt: "2026-12-01T17:10:00Z" },
  { applicationId: "stripe", company: "Stripe", title: "Staff PM, Risk", submittedAt: "2026-12-01T17:20:00Z" },
];
const mail = (id: string, from: string, subject: string, at: string, snippet = ""): Mail => ({ id, from, subject, snippet, date: t(at) });

describe("matchConfirmations", () => {
  it("matches receipts by company, title and time; skips rejections, old mail and other companies", () => {
    const mails = [
      mail("m0", "Coinbase <no-reply@greenhouse.io>", "Thank you for applying to Coinbase", "2026-11-20T10:00:00Z"), // before submit
      mail("m1", "Coinbase <no-reply@us.greenhouse-mail.io>", "Thank you for applying to Coinbase", "2026-12-01T17:06:00Z", "We received your application for Senior Product Manager, Payments."),
      mail("m2", "Coinbase <no-reply@us.greenhouse-mail.io>", "Thank you for applying to Coinbase", "2026-12-01T17:01:00Z", "for the Senior Product Manager, Risk role"),
      mail("m3", "Affirm Recruiting <no-reply@hire.lever.co>", "Your application to Affirm", "2026-12-01T17:12:00Z"),
      mail("m4", "Stripe <no-reply@ashbyhq.com>", "Update on your application", "2026-12-01T18:00:00Z", "Unfortunately we have decided to move forward with other candidates."),
      mail("m5", "Ramp <jobs@ramp.com>", "Thanks for applying!", "2026-12-01T18:00:00Z"),
    ];
    const got = Object.fromEntries(matchConfirmations(pending, mails).map((m) => [m.applicationId, m.mailId]));
    expect(got).toEqual({ "cb-risk": "m2", "cb-pay": "m1", affirm: "m3" });
  });

  it("uses each email once and falls back to the earliest application", () => {
    const mails = [mail("m1", "no-reply@greenhouse.io", "Thanks for applying to Coinbase", "2026-12-01T17:30:00Z")];
    expect(matchConfirmations(pending, mails).map((m) => m.applicationId)).toEqual(["cb-risk"]);
  });

  it("needs the whole company name, not a fragment of another word", () => {
    const p: Pending[] = [{ applicationId: "ramp", company: "Ramp", title: "Senior PM", submittedAt: "2026-12-01T17:00:00Z" }];
    expect(matchConfirmations(p, [mail("m1", "x@trampoline.io", "Thanks for applying to Trampoline", "2026-12-01T18:00:00Z")])).toEqual([]);
  });
});
