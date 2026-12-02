import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { TailoredOutput } from "../schema";
import { buildBank, type MasterInput } from "../sources";

const dir = join(process.cwd(), "src/lib/tailoring/__fixtures__");
const read = (f: string) => readFileSync(join(dir, f), "utf8");

/** A made-up person in the same text layout as the real masters (real masters never go in git). */
export const MASTER_2 = read("master-2.txt");
export const MASTERS: MasterInput[] = [
  { slot: 2, label: "Program Management", text: MASTER_2, precedence: 1 },
  { slot: 1, label: "Product Management", text: read("master-1.txt"), precedence: 2, flagSoleFacts: true },
  { slot: 3, label: "Confirmed answers", text: read("master-3.md"), precedence: 3, noNumbers: true },
];
export const JD = read("jd.txt");
export const bank = () => buildBank(MASTER_2, MASTERS);

/** A resume that passes every check. Tests copy it and break one thing. */
export function goodOutput(): TailoredOutput {
  return {
    tagline: { text: "Senior Product Manager | Payments | Fraud & Risk", cites: [{ ref: "M2:2", quote: "Payments | Fraud & Risk" }] },
    summary: [
      {
        text: "Senior Product Manager with 12+ years across e-commerce and banking, focused on payments and fraud.",
        cites: [{ ref: "M2:6", quote: "with 12+ years across e-commerce and banking" }],
      },
      {
        text: "Presented risk trade-offs, including fraud versus conversion, to VPs and directors.",
        cites: [{ ref: "M3:3.2", quote: "Presented risk trade-offs, including fraud versus conversion" }],
      },
    ],
    competencies: [
      {
        group: "Fraud & Risk",
        items: ["Chargeback Reduction", "Fraud Rules & Order Blocking", "Risk Decisioning"],
        cites: [{ ref: "M2:12", quote: "Fraud, Risk & Disputes: Chargeback Reduction" }],
      },
      {
        group: "Payments",
        items: ["3-D Secure (3DS) & Strong Customer Authentication", "Payment Gateway Integration (Worldpay, CyberSource)"],
        cites: [{ ref: "M2:10-11", quote: "Payment Gateway Integration (Worldpay, CyberSource)" }],
      },
    ],
    experience: [
      {
        title: "Senior Product Manager",
        employer: "Bigmart Groceries (via Consultco)",
        location: "Springfield, CA",
        dates: "Sep 2021 - Present",
        header_ref: "M2:15-16",
        scope: { text: "Own payments and loyalty products for the grocery app", cites: [{ ref: "M2:17", quote: "Own payments and loyalty products" }] },
        subsections: [
          {
            heading: "Payments and loyalty products",
            bullets: [
              {
                text: "Found international transactions that bypassed 3-D Secure and blocked those orders, cutting chargebacks 40%",
                cites: [{ ref: "M2:21-22", quote: "blocked those orders, cutting chargebacks 40%" }],
              },
              {
                text: "Cut processor fees $1.1M a year by removing two redundant authorization calls",
                cites: [{ ref: "M2:19-20", quote: "Cut processor fees $1.1M a year" }],
              },
              {
                text: "Worked on account security and identity risk (account takeover, login fraud or identity verification)",
                cites: [{ ref: "M3:3.1", quote: "Worked on account security and identity risk" }],
              },
            ],
          },
        ],
        compact: false,
      },
      {
        title: "Lead Business Analyst",
        employer: "Example Bank (via Outsourceco)",
        location: "Chennai, India",
        dates: "May 2019 - Jul 2021",
        header_ref: "M2:25-26",
        scope: { text: "", cites: [] },
        subsections: [
          {
            heading: "",
            bullets: [{ text: "Automated purchase-order creation across SAP and ServiceNow for $9M in annual savings", cites: [{ ref: "M2:27", quote: "Automated purchase-order creation across SAP" }] }],
          },
        ],
        compact: false,
      },
      {
        title: "Technical Analyst",
        employer: "Parts Online",
        location: "Denver, CO",
        dates: "Mar 2018 - Jan 2019",
        header_ref: "M2:28-29",
        scope: { text: "", cites: [] },
        subsections: [{ heading: "", bullets: [{ text: "Redesigned checkout as a single page, lifting conversion 11%", cites: [{ ref: "M2:30", quote: "Redesigned checkout as a single page" }] }] }],
        compact: false,
      },
      {
        title: "Analyst",
        employer: "Old Bank",
        location: "Chennai, India",
        dates: "Mar 2011 - Apr 2013",
        header_ref: "M2:32-33",
        scope: { text: "", cites: [] },
        subsections: [{ heading: "", bullets: [{ text: "SME for UK payments processing 2M+ transactions a month", cites: [{ ref: "M2:34", quote: "SME for UK payments processing" }] }] }],
        compact: true,
      },
    ],
    projects: [],
    education: [
      {
        text: "Master of Business Administration (MBA), Example University, Distinction, 2009",
        cites: [{ ref: "M2:37", quote: "Master of Business Administration (MBA)" }],
      },
    ],
    tools: [{ text: "Payments: Worldpay | CyberSource | 3-D Secure", cites: [{ ref: "M2:40", quote: "Worldpay | CyberSource | 3-D Secure" }] }],
    gaps: ["real-time ML detection", "crypto"],
    questions: ["How many orders a day did the grocery app take?"],
    why_company: [
      {
        text: "Acme Pay is building the trust layer for online payments, which is the work I have done on a grocery payments flow.",
        jd_quotes: ["building the trust layer for online payments"],
        cites: [{ ref: "M2:7", quote: "grocery payments flow end to end" }],
        motivation: true,
      },
      {
        text: "The role owns fraud rules and chargeback reduction, where I cut chargebacks 40% by blocking orders that bypassed 3-D Secure.",
        jd_quotes: ["own fraud rules and chargeback reduction"],
        cites: [{ ref: "M2:7", quote: "cut chargebacks 40% by blocking orders" }],
        motivation: false,
      },
    ],
  };
}
