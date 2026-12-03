import { describe, expect, it } from "vitest";
import type { Geography } from "../domain";
import {
  scoringOrder,
  bestGeography,
  geographyForLocation,
  htmlToText,
  noSponsorshipNote,
  parsePayFromText,
  roleFamilyForTitle,
} from "./classify";
import { checkPay, classifyPosting } from "./filters";

describe("roleFamilyForTitle", () => {
  it.each([
    ["Senior Product Manager, Risk", "senior_pm"],
    ["Sr. Product Manager - Growth", "senior_pm"],
    ["Staff Product Manager, Payments", "staff_pm"],
    ["Senior Staff Product Manager", "staff_pm"],
    ["Principal Product Manager, AI", "principal_pm"],
    ["Lead Product Manager", "lead_pm"],
    ["Product Lead, Fraud", "lead_pm"],
    ["Senior Program Manager", "senior_program_manager"],
    ["Lead Program Manager", "lead_program_manager"],
    ["Technical Program Manager", "technical_program_manager"],
    ["Senior Technical Program Manager, Infra", "technical_program_manager"],
    ["Senior Product Manager, Sales Platform", "senior_pm"],
  ])("%s -> %s", (title, family) => expect(roleFamilyForTitle(title)).toBe(family));

  it.each([
    "Product Manager",
    "Associate Product Manager",
    "Senior Product Marketing Manager",
    "Director of Product Management",
    "Group Product Manager",
    "Program Manager",
    "Senior Software Engineer",
    "Product Manager Intern",
  ])("%s is not a target role", (title) => expect(roleFamilyForTitle(title)).toBeNull());
});

describe("geographyForLocation", () => {
  it.each([
    ["San Francisco, CA", "bay_area"],
    ["Oakland, California", "bay_area"],
    ["Palo Alto, CA", "silicon_valley"],
    ["Mountain View", "silicon_valley"],
    ["New York, NY", "usa"],
    ["Remote - US", "usa"],
    ["United States", "usa"],
    ["Toronto, ON", "canada"],
    ["Vancouver, Canada", "canada"],
    ["Bangalore, India", "bengaluru"],
    ["Bengaluru", "bengaluru"],
    ["Chennai, Tamil Nadu", "chennai"],
    ["Hyderabad", "hyderabad"],
    ["Singapore", "singapore"],
    ["Dubai, UAE", "dubai"],
    ["Abu Dhabi", "abu_dhabi"],
  ])("%s -> %s", (loc, geo) => expect(geographyForLocation(loc)).toBe(geo));

  it("leaves out-of-scope and ambiguous places out", () => {
    expect(geographyForLocation("London, United Kingdom")).toBeNull();
    expect(geographyForLocation("Remote")).toBeNull();
    expect(geographyForLocation("Pune, India")).toBeNull();
  });

  it("uses a structured country hint when the text is vague", () => {
    expect(geographyForLocation("Remote", "US")).toBe("usa");
  });

  it("picks the best geography in the approved order across locations", () => {
    expect(bestGeography(["New York, NY", "San Francisco, CA"])?.geography).toBe("bay_area");
    expect(bestGeography(["Singapore", "Toronto, ON"])?.geography).toBe("canada");
  });
});

describe("parsePayFromText", () => {
  it("reads a US range with an em dash and code", () => {
    expect(parsePayFromText("base salary range is $207,000—$244,000 USD.", "usa")).toEqual({
      min: 207000, max: 244000, currency: "USD", period: "year",
    });
  });
  it("reads CA$ and K suffixes", () => {
    expect(parsePayFromText("Pay CA$188K - CA$283K", "canada")).toMatchObject({ min: 188000, max: 283000, currency: "CAD" });
  });
  it("uses the geography's currency for a bare $", () => {
    expect(parsePayFromText("$150,000 - $180,000 per year", "canada")?.currency).toBe("CAD");
  });
  it("reads LPA and monthly AED", () => {
    expect(parsePayFromText("CTC ₹45 - 60 LPA", "bengaluru")).toMatchObject({ min: 4500000, max: 6000000, currency: "INR" });
    expect(parsePayFromText("AED 30,000 - 45,000 per month", "dubai")).toMatchObject({ max: 45000, currency: "AED", period: "month" });
  });
  it("reads hourly pay", () => {
    expect(parsePayFromText("$90 - $110 per hour", "usa")?.period).toBe("hour");
  });
  it("does not mistake years of experience for pay", () => {
    expect(parsePayFromText("You have 5 - 8 years of experience", "usa")).toBeNull();
  });
});

describe("checkPay (floors from the approved geography map)", () => {
  it("passes when the top of the range reaches the floor", () => {
    expect(checkPay({ min: 180000, max: 200000, currency: "USD", period: "year" }, "usa")).toBe("meets_floor");
    expect(checkPay({ min: 150000, max: 199999, currency: "USD", period: "year" }, "bay_area")).toBe("below_floor");
  });
  it("reads Canada in CAD, not USD", () => {
    expect(checkPay({ min: 150000, max: 210000, currency: "CAD", period: "year" }, "canada")).toBe("meets_floor");
  });
  it("uses city medians for India, Singapore and the UAE", () => {
    expect(checkPay({ min: 4000000, max: 4700000, currency: "INR", period: "year" }, "chennai")).toBe("meets_floor");
    expect(checkPay({ min: 4000000, max: 4700000, currency: "INR", period: "year" }, "bengaluru")).toBe("below_floor");
    expect(checkPay({ min: 30000, max: 40000, currency: "AED", period: "month" }, "dubai")).toBe("below_floor");
    expect(checkPay({ min: 30000, max: 45000, currency: "AED", period: "month" }, "dubai")).toBe("meets_floor");
  });
  it("treats no pay or another currency as unknown (kept, flagged)", () => {
    expect(checkPay(null, "usa")).toBe("unknown");
    expect(checkPay({ min: 100000, max: 120000, currency: "USD", period: "year" }, "bengaluru")).toBe("unknown");
  });
});

describe("noSponsorshipNote", () => {
  it.each([
    "We are unable to sponsor or take over sponsorship of an employment visa at this time.",
    "Candidates must be authorized to work in the US without the need for current or future sponsorship.",
    "No visa sponsorship is available for this role.",
    "This role requires an active security clearance.",
    "We do not offer visa sponsorship.",
  ])("flags: %s", (t) => expect(noSponsorshipNote(`Great team. ${t} Apply now.`)).not.toBeNull());

  it.each([
    "We sponsor visas for this role.",
    "Visa sponsorship is available.",
    "Fraud and risk at scale.",
  ])("does not flag: %s", (t) => expect(noSponsorshipNote(t)).toBeNull());
});

describe("classifyPosting", () => {
  const base = { source: "greenhouse" as const, externalId: "1", company: "Acme", jdUrl: "https://x/1", jdText: "" };
  it("does not need sponsorship for India roles", () => {
    const c = classifyPosting({ ...base, title: "Senior Product Manager", locations: ["Chennai"], jdText: "No visa sponsorship." });
    expect(c.kind === "candidate" && c.candidate.filterReason).toBeNull();
  });
  it("filters US roles that rule out sponsorship", () => {
    const c = classifyPosting({ ...base, title: "Senior Product Manager", locations: ["Seattle, WA"], jdText: "No visa sponsorship." });
    expect(c.kind === "candidate" && c.candidate.filterReason).toBe("no_sponsorship");
  });
});

describe("htmlToText", () => {
  it("decodes Greenhouse's escaped HTML", () => {
    expect(htmlToText("&lt;p&gt;A &amp;amp; B&lt;/p&gt;&lt;ul&gt;&lt;li&gt;one&lt;/li&gt;&lt;/ul&gt;")).toBe("A & B\n- one");
  });
});

describe("scoringOrder", () => {
  it("scores hand-added roles first, then by geography, then oldest first", () => {
    const r = (id: string, geography: Geography, discovered_at: string, added_by = "app") => ({ id, geography, discovered_at, added_by });
    const rows = [
      r("sf-new", "bay_area", "2026-12-02"),
      r("sf-old", "bay_area", "2026-12-01"),
      r("ca", "canada", "2026-11-30"),
      r("blr-muse", "bengaluru", "2026-12-03", "muse"),
      r("hyd-user", "hyderabad", "2026-12-03", "user"),
    ];
    expect(rows.sort(scoringOrder).map((x) => x.id)).toEqual(["blr-muse", "hyd-user", "sf-old", "sf-new", "ca"]);
  });
});
