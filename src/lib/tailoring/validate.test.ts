import { describe, expect, it } from "vitest";
import { bank, goodOutput, JD } from "./__fixtures__/fixture";
import { parseRef, quoteIn, resolveRef } from "./sources";
import { assessmentTotals, isTailoredOutput, type Assessment } from "./schema";
import { capitalRuns, checkAssessment, umbrellas, validateOutput } from "./validate";

const codes = (o = goodOutput()) => validateOutput(bank(), o, JD).errors.map((e) => e.code);

describe("source bank", () => {
  it("reads every role of the preferred master, including one after a page break", () => {
    const b = bank();
    expect(b.preferred.id).toBe("M2");
    expect(b.roles.map((r) => r.employer)).toEqual(["Bigmart Groceries (via Consultco)", "Example Bank (via Outsourceco)", "Parts Online", "Old Bank"]);
    expect(b.roles[0]).toMatchObject({ location: "Springfield, CA", dates: "Sep 2021 - Present", ref: "M2:15-16" });
    expect(b.template).toMatchObject({ name: "ALEX EXAMPLE", fileName: "Saran_Ravindranath_Resume.pdf", maxPages: 3 });
  });

  it("resolves line ranges and line ids, and quotes across wrapped lines", () => {
    const b = bank();
    expect(parseRef("M3:3.2")).toEqual({ master: "M3", loc: "3.2" });
    expect(parseRef("M4:1")).toBeNull();
    const r = resolveRef(b, "M2:21-22")!;
    expect(quoteIn("cutting chargebacks 40%", r.text)).toBe(true);
    expect(resolveRef(b, "M2:999")).toBeNull();
    expect(resolveRef(b, "M2:1-40")).toBeNull(); // too wide to be one citation
    expect(resolveRef(b, "M3:3.2")?.text).toMatch(/^Presented risk trade-offs/);
  });
});

describe("grounding checks", () => {
  it("passes a resume where every line traces to a master", () => {
    const rep = validateOutput(bank(), goodOutput(), JD);
    expect(rep.errors).toEqual([]);
    expect(rep.flags).toEqual([]);
  });

  it("lets the headline name the target role family in the posting's words, after his own title", () => {
    const o = goodOutput();
    o.tagline.text = "Senior Product Manager, Fraud and Chargeback Reduction";
    o.tagline.cites = [{ ref: "M2:15", quote: "Senior Product Manager | Bigmart" }];
    expect(codes(o)).toEqual([]);
    o.tagline.text = "Director of Product, Fraud"; // not his title
    expect(codes(o)).toContain("tagline_title");
    o.tagline.text = "Senior Product Manager, Real-time ML Detection"; // posting words, but an upgrade claim
    expect(codes(o)).toContain("claim_upgrade");
    o.tagline.text = "Senior Product Manager, 8+ Years in Fraud"; // a number only the posting has
    expect(codes(o)).toContain("number_not_in_source");
  });

  it("accepts role dates in either dash style", () => {
    const o = goodOutput();
    o.experience[0].dates = "Sep 2021 – Present";
    expect(codes(o)).toEqual([]);
  });

  it("rejects a subsection heading that is not copied from the job's lines", () => {
    const o = goodOutput();
    o.experience[0].subsections[0].heading = "Led 500 ML engineers on Kubernetes";
    expect(codes(o)).toEqual(["heading_not_in_source"]);
    o.experience[0].subsections[0].heading = "Automated purchase-order creation"; // another job's line
    expect(codes(o)).toEqual(["heading_not_in_source"]);
  });

  it("rejects a line with no citation, a bad reference, or a quote the master lacks", () => {
    const o = goodOutput();
    o.summary[0].cites = [];
    o.experience[0].subsections[0].bullets[0].cites[0].ref = "M2:500";
    o.experience[0].subsections[0].bullets[1].cites[0].quote = "Cut processor fees $2M a year";
    expect(codes(o)).toEqual(expect.arrayContaining(["no_citation", "bad_ref", "quote_not_in_master"]));
  });

  it("rejects numbers, names and stronger claims the cited lines do not have", () => {
    const o = goodOutput();
    o.experience[0].subsections[0].bullets[0].text += " across 37 markets";
    o.experience[1].subsections[0].bullets[0].text = "Automated purchase-order creation across SAP, Coupa and ServiceNow for $9M in annual savings";
    o.experience[2].subsections[0].bullets[0].text = "Led an ML redesign of checkout as a single page, lifting conversion 11%";
    const c = codes(o);
    expect(c.filter((x) => x === "number_not_in_source")).toHaveLength(1);
    expect(c).toContain("claim_upgrade");
    const names = validateOutput(bank(), (() => {
      const p = goodOutput();
      p.experience[1].subsections[0].bullets[0].text = "Automated purchase-order creation across SAP and NetSuite for $9M in annual savings";
      return p;
    })(), JD).errors.map((e) => e.message);
    expect(names.join(" ")).toMatch(/NetSuite/);
  });

  it("applies the settled conflict: the chargeback cut is never described as ML", () => {
    const o = goodOutput();
    o.experience[0].subsections[0].bullets[0] = {
      text: "Cut chargebacks 40% with ML fraud controls",
      cites: [{ ref: "M1:8", quote: "Cut chargebacks 40% with ML fraud controls" }],
    };
    expect(codes(o)).toContain("conflict:chargeback-not-ml");
  });

  it("flags facts found only in master 1 for the user to confirm", () => {
    const o = goodOutput();
    o.experience[0].subsections[0].bullets.push({
      text: "Launched digital wallet integrations (Apple Pay, Google Pay) across web and mobile checkout",
      cites: [{ ref: "M1:7", quote: "Launched digital wallet integrations" }],
    });
    const rep = validateOutput(bank(), o, JD);
    expect(rep.errors).toEqual([]);
    expect(rep.flags).toHaveLength(1);
    expect(rep.flags[0].reason).toMatch(/only in M1/);
  });

  it("keeps master 3 lines free of numbers and never narrows an umbrella fact", () => {
    expect(umbrellas("Worked on risk (account takeover, login fraud or identity verification). (Q2)")).toEqual([
      ["account takeover", "login fraud", "identity verification"],
    ]);
    expect(umbrellas("(Q13; type of work unconfirmed, do not name chatbot, agent or RAG)")).toEqual([]);
    const o = goodOutput();
    o.experience[0].subsections[0].bullets[2].text = "Worked on account takeover prevention";
    o.summary[1].text = "Presented risk trade-offs to 5 VPs and directors";
    const c = codes(o);
    expect(c).toContain("umbrella_narrowed");
    expect(c).toContain("number_not_in_source");
  });

  it("requires every employer of master 2, with dates and location as written", () => {
    const o = goodOutput();
    o.experience.splice(3, 1);
    o.experience[1].dates = "2019 - 2021";
    o.experience[2].title = "Senior Technical Analyst";
    const c = codes(o);
    expect(c).toContain("role_dropped");
    expect(c).toContain("role_header_changed");
    expect(c).toContain("unknown_role");
  });

  it("requires competency items copied exactly", () => {
    const o = goodOutput();
    o.competencies[0].items.push("Real-time Fraud Detection");
    expect(codes(o)).toContain("item_not_in_source");
  });

  it("grounds every 'Why company' sentence in the job post or the masters", () => {
    const o = goodOutput();
    o.why_company.push({ text: "I have always loved Acme Pay.", jd_quotes: [], cites: [], motivation: true });
    o.why_company.push({ text: "Acme Pay is the market leader.", jd_quotes: ["the market leader in payments"], cites: [], motivation: false });
    // The answer is left out; the resume itself still passes.
    const rep = validateOutput(bank(), o, JD);
    expect(rep.errors).toEqual([]);
    expect(rep.dropWhy).toBe(true);
    expect(rep.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(["why_ungrounded", "quote_not_in_jd"]));
    expect(validateOutput(bank(), goodOutput(), JD).dropWhy).toBe(false);
  });
});

describe("claims and employers", () => {
  it("rejects a line that says things its (real) citation does not", () => {
    const o = goodOutput();
    o.experience[0].subsections[0].bullets[0].text = "Doubled revenue by launching a mortgage lending platform";
    expect(codes(o)).toContain("claim_not_supported");
  });

  it("uses the tolerance from Settings", () => {
    const o = goodOutput();
    o.experience[0].subsections[0].bullets[0].text = "Found international transactions that bypassed 3-D Secure and blocked those orders across regions";
    const at = (min: number) => validateOutput(bank(), o, JD, min).errors.filter((e) => e.code === "claim_not_supported");
    expect(at(0.9)).not.toEqual([]);
    expect(at(0.4)).toEqual([]);
  });

  it("rejects an achievement moved under another employer", () => {
    const o = goodOutput();
    const moved = o.experience[0].subsections[0].bullets.shift()!;
    o.experience[1].subsections[0].bullets.push(moved);
    expect(codes(o)).toContain("wrong_employer");
  });

  it("keeps confirmed (id-cited) facts under the current job only", () => {
    const o = goodOutput();
    o.experience[2].subsections[0].bullets.push({
      text: "Presented risk trade-offs, including fraud versus conversion, to VPs and directors",
      cites: [{ ref: "M3:3.2", quote: "Presented risk trade-offs" }],
    });
    expect(codes(o)).toContain("wrong_employer");
  });
});

describe("names and titles (resume-tailor claim check)", () => {
  it("finds capitalised runs outside sentence starts", () => {
    expect(capitalRuns("Led the move to Kubernetes as Head of Growth, with 2M+ users. Owned Worldpay")).toEqual([
      "Kubernetes", "Head of Growth", "Worldpay",
    ]);
  });

  it("rejects a tool or a recombined title the cited lines lack", () => {
    const o = goodOutput();
    o.experience[0].subsections[0].bullets[1].text += " on Kubernetes";
    o.summary[0].text = o.summary[0].text.replace("Senior Product Manager", "Senior Product Director");
    const msgs = validateOutput(bank(), o, JD).errors.filter((e) => e.code === "name_not_in_source").map((e) => e.message);
    expect(msgs.join(" ")).toMatch(/Kubernetes.*Product Director|Product Director.*Kubernetes/);
  });

  it("accepts a name the masters have on another line; a number from another line goes to confirmation", () => {
    const o = goodOutput();
    o.experience[1].subsections[0].bullets[0].text = "Automated purchase-order creation across SAP and CyberSource for $9M in annual savings";
    o.experience[2].subsections[0].bullets[0].text += " across 40 markets";
    const rep = validateOutput(bank(), o, JD);
    expect(rep.errors).toEqual([]);
    expect(rep.flags.map((f) => f.reason).join(" ")).toMatch(/40/);
    o.experience[2].subsections[0].bullets[0].text += " and 37 countries";
    expect(validateOutput(bank(), o, JD).errors.map((e) => e.message).join(" ")).toMatch(/"37" does not appear in any master/);
  });

  it("flags a name found only in master 1 for confirmation", () => {
    const o = goodOutput();
    o.experience[0].scope.text += " with Apple Pay";
    const rep = validateOutput(bank(), o, JD);
    expect(rep.errors).toEqual([]);
    expect(rep.flags.map((f) => f.reason).join(" ")).toMatch(/Apple Pay/);
  });

  it("accepts names joined by 'and' or 'at' when each is in the masters", () => {
    const o = goodOutput();
    o.experience[1].subsections[0].bullets[0].text = "Automated purchase-order creation across SAP at Worldpay and CyberSource for $9M in annual savings";
    expect(validateOutput(bank(), o, JD).errors.filter((e) => e.code === "name_not_in_source")).toEqual([]);
    o.experience[1].subsections[0].bullets[0].text = "Automated purchase-order creation across SAP at Worldpay and Kubernetes for $9M in annual savings";
    expect(validateOutput(bank(), o, JD).errors.map((e) => e.message).join(" ")).toMatch(/Kubernetes/);
  });

  it("lets a competency group take its name from another master line", () => {
    const o = goodOutput();
    o.competencies[1].group = "Payments & Fintech";
    o.competencies[1].cites = [{ ref: "M2:11", quote: "Integration (Worldpay, CyberSource) | Settlement" }];
    o.competencies[1].items = ["Settlement"];
    expect(validateOutput(bank(), o, JD).errors.filter((e) => e.code === "claim_not_supported")).toEqual([]);
  });

  it("flags a competency group named only from master 1", () => {
    const o = goodOutput();
    o.competencies[1].group = "Digital Wallet Integrations";
    o.competencies[1].cites = [{ ref: "M2:11", quote: "Integration (Worldpay, CyberSource) | Settlement" }];
    o.competencies[1].items = ["Settlement"];
    const rep = validateOutput(bank(), o, JD);
    expect(rep.errors.filter((e) => e.code === "claim_not_supported")).toEqual([]);
    expect(rep.flags.map((f) => f.path)).toContain("competencies[1]");
  });

  it("never takes a name from a master's do-not-name note", () => {
    const o = goodOutput();
    o.experience[0].subsections[0].bullets.push({
      text: "Worked on LLM / GenAI applications at work using RAG",
      cites: [{ ref: "M3:3.3", quote: "Worked on LLM / GenAI applications at work" }],
    });
    const msgs = validateOutput(bank(), o, JD).errors.map((e) => e.message).join(" ");
    expect(msgs).toMatch(/"RAG"/);
  });
});


describe("parseJsonReply", () => {
  it("reads bare JSON and JSON in a code fence", async () => {
    const { parseJsonReply } = await import("./schema");
    expect(parseJsonReply('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonReply('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(() => parseJsonReply("not json")).toThrow();
  });
});

describe("isTailoredOutput", () => {
  it("rejects a reply missing a nested field", async () => {
    const { isTailoredOutput } = await import("./schema");
    const good = goodOutput();
    expect(isTailoredOutput(good)).toBe(true);
    const bad = structuredClone(good) as unknown as { experience: Record<string, unknown>[] };
    delete bad.experience[0].scope;
    expect(isTailoredOutput(bad)).toBe(false);
  });
});

describe("scorecard", () => {
  const a = (): Assessment => ({
    hiring_goal: "Own fraud rules for online payments at senior level.",
    eligibility: [],
    criteria: [
      { name: "Fraud rules", weight: 30, must_have: true, before: 50, before_evidence: "M2:7", after: 75, after_evidence: "moved up", new_from_notes: false },
      { name: "Chargebacks", weight: 20, must_have: true, before: 75, before_evidence: "", after: 75, after_evidence: "", new_from_notes: false },
      { name: "Checkout", weight: 15, must_have: false, before: 25, before_evidence: "", after: 50, after_evidence: "", new_from_notes: true },
      { name: "SQL", weight: 15, must_have: false, before: 0, before_evidence: "", after: 0, after_evidence: "", new_from_notes: false },
      { name: "Stakeholders", weight: 10, must_have: false, before: 100, before_evidence: "", after: 100, after_evidence: "", new_from_notes: false },
    ],
    readability: ["a", "b", "c", "d", "e"].map((check) => ({ check, before: 1, after: 2 })),
    keywords: [],
    still_missing: [],
    red_flags: [],
    new_concerns: [],
    biggest_reason: "Fraud work moved to the top.",
    skim: { qualified_for: "Senior PM, fraud", remembered: ["55% fewer chargebacks", "checkout +11%"] },
  });

  it("adds up weights x credit plus readability, and accepts a well-formed card", () => {
    // before: 15 + 15 + 3.75 + 0 + 10 + 5 = 48.75; after: 22.5 + 15 + 7.5 + 0 + 10 + 10 = 65
    expect(assessmentTotals(a())).toEqual({ before: 49, after: 65, change: 16 });
    expect(checkAssessment(a())).toEqual([]);
    expect(isTailoredOutput({ ...goodOutput(), assessment: a() })).toBe(true);
    expect(codes({ ...goodOutput(), assessment: a() })).not.toContain("scorecard");
  });

  it("warns on weights that do not sum to 90, off-step credit and bad readability", () => {
    const x = a();
    x.criteria[0].weight = 35;
    x.criteria[1].after = 60 as never;
    x.readability = x.readability.slice(0, 4);
    x.readability[0].after = 3;
    const msgs = checkAssessment(x).map((i) => i.message).join(" | ");
    expect(msgs).toMatch(/sum to 95/);
    expect(msgs).toMatch(/60 is not/);
    expect(msgs).toMatch(/4 readability/);
    expect(msgs).toMatch(/3 is not 0, 1 or 2/);
    const y = a();
    y.criteria[0].weight = 50;
    y.criteria[1].weight = 0;
    y.criteria[2].weight = -5;
    y.criteria[3].weight = 35;
    expect(checkAssessment(y).map((i) => i.message).join(" | ")).toMatch(/weight -5;.*weight 0;|weight 0;.*weight -5;/);
    // A warning, never a reason to throw the resume away.
    expect(codes({ ...goodOutput(), assessment: x })).not.toContain("scorecard");
    expect(validateOutput(bank(), { ...goodOutput(), assessment: x }, JD).warnings.map((w) => w.code)).toContain("scorecard");
  });
});
