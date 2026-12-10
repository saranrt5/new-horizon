import { describe, expect, it } from "vitest";
import { detectFormat, parseExtract } from "./extract";

describe("parseExtract: CSV", () => {
  it("reads loose headers, quoted fields, a BOM and pay", () => {
    const csv =
      '﻿Job_URL,Company Name,Job Title,Location,Salary Range,Description\n' +
      'https://boards.greenhouse.io/stripe/jobs/1,Stripe,"Staff Product Manager, Risk",San Francisco; Remote US,"$240,000 - $290,000","Own fraud ""signals""\nand risk"\n' +
      "\n";
    const { format, rows } = parseExtract(csv);
    expect(format).toBe("csv");
    expect(rows).toEqual([
      {
        url: "https://boards.greenhouse.io/stripe/jobs/1",
        company: "Stripe",
        title: "Staff Product Manager, Risk",
        locations: ["San Francisco", "Remote US"],
        jdText: 'Own fraud "signals"\nand risk',
        pay: "$240,000 - $290,000",
      },
    ]);
  });

  it("names the missing link column", () => {
    expect(() => parseExtract("company,title,location\nAcme,PM,Austin")).toThrow(/No job link column/);
  });
});

describe("parseExtract: markdown", () => {
  const md = `# HiringCafe search: senior product manager

## Staff Product Manager, Risk at Stripe
Location: San Francisco, CA
$240k - $290k
[Apply](https://boards.greenhouse.io/stripe/jobs/123)
Own the risk platform roadmap.

---

### Wise - Senior Product Manager, Payments
- Location: Singapore
- Pay: S$200k - S$240k
- https://jobs.lever.co/wise/abc-def
Cross-border payments.

## Lead PM
https://jobs.ashbyhq.com/plaid-inc/9f8e
Location: Remote, USA

## Duplicate of Stripe
https://boards.greenhouse.io/stripe/jobs/123/
`;
  it("splits cards, picks the employer link, title, company, place and pay", () => {
    expect(detectFormat(md)).toBe("markdown");
    const { rows } = parseExtract(md);
    expect(rows.map((r) => [r.company, r.title, r.locations, r.pay, r.url])).toEqual([
      ["Stripe", "Staff Product Manager, Risk", ["San Francisco, CA"], "$240k - $290k", "https://boards.greenhouse.io/stripe/jobs/123"],
      ["Wise", "Senior Product Manager, Payments", ["Singapore"], "S$200k - S$240k", "https://jobs.lever.co/wise/abc-def"],
      ["Plaid Inc", "Lead PM", ["Remote, USA"], "", "https://jobs.ashbyhq.com/plaid-inc/9f8e"],
    ]);
    expect(rows[0].jdText).toContain("Own the risk platform roadmap.");
    expect(rows[1].jdText).toBe("Cross-border payments.");
  });

  it("skips cards that only link to hiring.cafe", () => {
    expect(parseExtract("## PM at Acme\nhttps://hiring.cafe/job/1\n").rows).toEqual([]);
  });
});
