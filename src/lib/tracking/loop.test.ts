import { describe, expect, it } from "vitest";
import { classifyMail, comp, followUpDue, starLines, suggestOutcomes, withMuse } from "./loop";

const now = new Date("2026-12-10T12:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * 864e5).toISOString();

describe("interview loop", () => {
  it("lists applications handed to Muse, oldest handoff first, and nothing else", () => {
    const r = withMuse([
      { id: "mine", handedToMuse: false, museHandoffAt: null },
      { id: "new", handedToMuse: true, museHandoffAt: ago(1) },
      { id: "old", handedToMuse: true, museHandoffAt: ago(3) },
    ]);
    expect(r.map((x) => x.id)).toEqual(["old", "new"]);
  });

  it("makes a follow-up due 5 days after submit, then again 7 days after the last one", () => {
    expect(followUpDue({ status: "submitted", submittedAt: ago(4), lastFollowUpAt: null }, now)).toBe(false);
    expect(followUpDue({ status: "confirmed", submittedAt: ago(5), lastFollowUpAt: null }, now)).toBe(true);
    expect(followUpDue({ status: "submitted", submittedAt: ago(12), lastFollowUpAt: ago(3) }, now)).toBe(false);
    expect(followUpDue({ status: "submitted", submittedAt: ago(20), lastFollowUpAt: ago(7) }, now)).toBe(true);
    expect(followUpDue({ status: "interview", submittedAt: ago(20), lastFollowUpAt: null }, now)).toBe(false);
  });

  it("values an offer: steady and year-one total comp", () => {
    expect(comp({ base: 240_000, bonusPct: 15, equityTotal: 400_000, vestYears: 4, signOn: 30_000, currency: "USD" })).toEqual({
      bonus: 36_000,
      equityPerYear: 100_000,
      steady: 376_000,
      yearOne: 406_000,
    });
    expect(comp({ base: 100, bonusPct: 0, equityTotal: 50, vestYears: 0, signOn: 0, currency: "USD" }).equityPerYear).toBe(0);
  });

  it("reads scheduling, offer and rejection emails, but not 'next steps' alone", () => {
    expect(classifyMail({ subject: "Stripe: schedule a call with the hiring manager", snippet: "" })).toBe("interview");
    expect(classifyMail({ subject: "Next steps", snippet: "We will move forward with your application review." })).toBeNull();
    expect(classifyMail({ subject: "Your offer letter", snippet: "" })).toBe("offer");
    expect(classifyMail({ subject: "Update", snippet: "Unfortunately we decided to pursue other candidates" })).toBe("rejection");
  });

  it("suggests only for one clear application, after its submit", () => {
    const apps = [
      { applicationId: "a1", company: "Stripe, Inc.", title: "Staff Product Manager", status: "confirmed", submittedAt: ago(10) },
      { applicationId: "a2", company: "Wise", title: "Senior PM", status: "interview", submittedAt: ago(10) },
    ];
    const mail = (id: string, from: string, subject: string, days: number) => ({ id, from, subject, snippet: "", date: Date.parse(ago(days)) });
    const s = suggestOutcomes(apps, [
      mail("m1", "recruiting@stripe.com", "Stripe interview: your availability", 2),
      mail("m2", "talent@wise.com", "Wise interview schedule", 2), // already interviewing
      mail("m3", "x@stripe.com", "Stripe interview", 20), // before the submit
      mail("m4", "jobs@wise.com", "Wise: unfortunately not moving forward", 1),
    ]);
    expect(s.map((x) => [x.applicationId, x.mailId, x.kind])).toEqual([
      ["a1", "m1", "interview"],
      ["a2", "m4", "rejection"],
    ]);
  });

  it("finds result lines in the masters, filtered by words", () => {
    const masters = [{ slot: 2, content_text: "Summary\n- Cut chargebacks 32% across 14 markets by launching 3-D Secure 2 with Adyen\n- Led a team of product managers on the payments platform" }];
    expect(starLines(masters, "")).toEqual([{ ref: "M2:2", text: "Cut chargebacks 32% across 14 markets by launching 3-D Secure 2 with Adyen" }]);
    expect(starLines(masters, "fraud loyalty")).toEqual([]);
    expect(starLines(masters, "chargebacks")).toHaveLength(1);
  });
});
