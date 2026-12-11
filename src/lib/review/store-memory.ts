import type { Assessment } from "../tailoring/schema";
import type { Flag } from "../tailoring/validate";
import {
  formAnswers,
  type BankRow,
  type Item,
  type ReviewStore,
} from "./store";
import { diffLine, type DiffRow } from "./diff";

/** In-memory store for tests and sample mode. Mirrors the database rules in 20261204000000_review.sql. */
export class MemoryReviewStore implements ReviewStore {
  skipped = new Set<string>();
  submitted = new Set<string>();

  constructor(
    public items: Item[],
    public diffRows: Record<string, DiffRow[]> = {},
  ) {}

  async diffs(resumeIds: string[]) {
    return new Map(resumeIds.map((id) => [id, this.diffRows[id] ?? []]));
  }

  private find(roleId: string) {
    const i = this.items.find((x) => x.roleId === roleId);
    if (!i) throw new Error(`no role ${roleId}`);
    return i;
  }

  async queue() {
    return this.items
      .filter(
        (i) =>
          i.queueRank !== null &&
          !i.applicationId &&
          !this.skipped.has(i.roleId),
      )
      .sort(
        (a, b) =>
          (b.queueDate ?? "").localeCompare(a.queueDate ?? "") ||
          a.queueRank! - b.queueRank!,
      );
  }
  async approve(roleId: string, resumeId: string, pdfSha256: string) {
    const i = this.find(roleId);
    if (!i.resume || i.resume.id !== resumeId || i.resume.status !== "draft")
      throw new Error(`resume ${resumeId} is not a draft of role ${roleId}`);
    if (i.resume.pdfSha256 !== pdfSha256)
      throw new Error("the PDF changed since it was shown");
    i.resume.status = "approved";
    i.applicationId = `app_${roleId}`;
  }
  async skip(roleId: string) {
    if (!(await this.queue()).some((i) => i.roleId === roleId))
      throw new Error(`role ${roleId} is not in the review queue`);
    this.skipped.add(roleId);
  }
  async unskip(roleId: string) {
    if (!this.skipped.delete(roleId)) throw new Error(`role ${roleId} was not skipped in the last hour`);
  }
  async retailor(roleId: string) {
    const i = this.items.find((x) => x.roleId === roleId);
    if (!i || this.skipped.has(roleId)) throw new Error(`role ${roleId} is not in the review queue`);
    if (i.applicationId) throw new Error(`role ${roleId} already has an approved resume`);
    i.resume = null;
  }
  async readyToApply() {
    return this.items.filter(
      (i) => i.applicationId && !this.submitted.has(i.applicationId),
    );
  }
  async handOffToMuse(applicationId: string) {
    const i = (await this.readyToApply()).find(
      (x) => x.applicationId === applicationId,
    );
    if (!i || i.handedToMuse)
      throw new Error(
        `application ${applicationId} is not waiting for the user, or is already handed off`,
      );
    i.handedToMuse = true;
  }
  async takeBackFromMuse(applicationId: string) {
    const i = (await this.readyToApply()).find(
      (x) => x.applicationId === applicationId,
    );
    if (!i || !i.handedToMuse)
      throw new Error(
        `application ${applicationId} is not with Muse, or was already submitted`,
      );
    i.handedToMuse = false;
  }
  async requestCode(applicationId: string) {
    const i = (await this.readyToApply()).find(
      (x) => x.applicationId === applicationId,
    );
    if (!i)
      throw new Error(
        `application ${applicationId} is not waiting to be submitted`,
      );
    i.codeRequested = true;
    i.emailCode = null;
  }
  async markSubmitted(applicationId: string) {
    if (
      !(await this.readyToApply()).some(
        (i) => i.applicationId === applicationId,
      )
    ) {
      throw new Error(`application ${applicationId} is not ready for the user`);
    }
    this.submitted.add(applicationId);
  }
}

/** Made-up answer bank for sample mode and tests (the real one lives in Supabase, never in git). */
export const SAMPLE_BANK: BankRow[] = [
  {
    question_key: "contact.name",
    question: "Full name",
    answer: "Sam Example",
    status: "confirmed",
    use_in: "form",
  },
  {
    question_key: "contact.email",
    question: "Email",
    answer: "sam@example.com",
    status: "confirmed",
    use_in: "form",
  },
  {
    question_key: "contact.phone",
    question: "Phone",
    answer: "+1-555-010-0000",
    status: "confirmed",
    use_in: "form",
  },
  {
    question_key: "work.current_company",
    question: "Current company",
    answer: "Example Corp",
    status: "confirmed",
    use_in: "form",
  },
  {
    question_key: "work_auth.us.authorized",
    question: "Authorized to work in the US?",
    answer: "Yes (H-1B)",
    status: "confirmed",
    use_in: "form",
  },
  {
    question_key: "work_auth.us.sponsorship",
    question: "Need sponsorship now or later?",
    answer: "Yes, H-1B transfer",
    status: "confirmed",
    use_in: "form",
  },
  {
    question_key: "work_auth.india.authorized",
    question: "Authorized to work in India?",
    answer: "Yes (citizen)",
    status: "confirmed",
    use_in: "form",
  },
  {
    question_key: "work_auth.india.sponsorship",
    question: "Need sponsorship?",
    answer: "No",
    status: "confirmed",
    use_in: "form",
  },
  {
    question_key: "eeo.veteran",
    question: "Veteran status",
    answer: null,
    status: "open",
    use_in: "form",
  },
  {
    question_key: "resume.fraud_rules",
    question: "Tuned fraud rules",
    answer: "yes",
    status: "confirmed_no_numbers",
    use_in: "resume",
  },
];

const SAMPLE_SCORECARD: Assessment = {
  hiring_goal: "Own fraud decisioning for card payments at senior level.",
  eligibility: [],
  criteria: [
    {
      name: "Fraud rules",
      weight: 30,
      must_have: true,
      before: 50,
      before_evidence: "M2:7 buried on page 2",
      after: 75,
      after_evidence: "Moved to the first role",
      new_from_notes: false,
    },
    {
      name: "Chargebacks",
      weight: 20,
      must_have: true,
      before: 75,
      before_evidence: "M2:9",
      after: 100,
      after_evidence: "55% fewer chargebacks up top",
      new_from_notes: false,
    },
    {
      name: "SQL",
      weight: 15,
      must_have: false,
      before: 0,
      before_evidence: "",
      after: 0,
      after_evidence: "",
      new_from_notes: false,
    },
  ],
  readability: ["a", "b", "c", "d", "e"].map((check) => ({
    check,
    before: 1,
    after: 2,
  })),
  keywords: [
    {
      term: "fraud decisioning",
      importance: "must",
      before: "different_words",
      after: "demonstrated",
      evidence: "First bullet",
    },
    {
      term: "chargebacks",
      importance: "must",
      before: "in_notes",
      after: "demonstrated",
      evidence: "Second bullet",
    },
    {
      term: "SQL",
      importance: "nice",
      before: "missing",
      after: "missing",
      evidence: "No master mentions SQL",
    },
  ],
  still_missing: ["SQL"],
  red_flags: [
    {
      concern: "SQL is required",
      evidence: "Post lists SQL",
      why_it_matters: "Screeners filter on it",
      resolution: "Answer the question below",
      status: "open",
    },
  ],
  new_concerns: [],
  biggest_reason: "Fraud work moved to the top of page 1.",
  skim: {
    qualified_for: "Senior PM, fraud and risk",
    remembered: ["55% fewer chargebacks", "checkout +11%"],
  },
};

/** Three made-up roles: two with a draft resume, one still being tailored. */
export function sampleItems(): Item[] {
  const base = {
    carriedOver: false,
    applicationId: null,
    handedToMuse: false,
    codeRequested: false,
    emailCode: null,
    queueDate: "2026-12-02",
    fitScoreAfter: null,
    breakdown: null,
    topMisses: [] as string[],
  };
  const resume = (id: string, why: string, gaps: string[], flags: Flag[]) => ({
    id,
    status: "draft" as const,
    fileName: "Saran_Ravindranath_Resume.pdf",
    pdfSha256: `sha-${id}`,
    pdfUrl: null,
    docxUrl: null,
    gaps,
    flags,
    whyCompany: why,
  });
  const us = formAnswers("usa", SAMPLE_BANK);
  const india = formAnswers("chennai", SAMPLE_BANK);
  return [
    {
      ...base,
      roleId: "role_1",
      company: "Northwind Payments",
      title: "Senior Product Manager, Risk",
      geography: "usa",
      locationText: "Remote, US",
      jdUrl: "https://example.com/northwind/jobs/1",
      applyUrl: "https://example.com/northwind/jobs/1/apply",
      pay: "USD 207K-244K",
      queueRank: 1,
      fitScore: 89,
      fitScoreAfter: 92,
      breakdown: { required: 44, responsibilities: 18, domain: 14, level: 13 },
      topMisses: ["SQL for ad hoc risk analysis", "Chargeback dispute tooling"],
      resume: {
        ...resume(
          "res_1",
          'Northwind\'s post asks for someone to "own fraud decisioning end to end", which is the work I led on the payments fraud platform. I want to join because the risk team ships to every merchant.',
          ["SQL listed as required; no master mentions SQL"],
          [
            {
              path: "competencies[1].items[2]",
              text: "Digital Wallets (Apple Pay, Google Pay)",
              reason: "Only in master 1: confirm before approving",
            },
          ],
        ),
        assessment: SAMPLE_SCORECARD,
        questions: ["Did you write SQL for the chargeback analysis?"],
      },
      answers: us.answers,
      openQuestions: us.open,
    },
    {
      ...base,
      roleId: "role_2",
      company: "Lumen Credit",
      title: "Staff Product Manager, Loyalty",
      geography: "bay_area",
      locationText: "San Francisco, CA",
      jdUrl: "https://example.com/lumen/jobs/2",
      applyUrl: "https://example.com/lumen/jobs/2/apply",
      pay: "USD 230K-290K",
      queueRank: 2,
      carriedOver: true,
      fitScore: 74,
      breakdown: { required: 36, responsibilities: 15, domain: 11, level: 12 },
      topMisses: ["Loyalty program P&L ownership"],
      resume: resume(
        "res_2",
        "Lumen's loyalty program funds rewards with partner brands, as the program I ran did.",
        [],
        [],
      ),
      answers: us.answers,
      openQuestions: us.open,
    },
    {
      ...base,
      roleId: "role_3",
      company: "Kestrel Finance",
      title: "Senior Product Manager, Fraud",
      geography: "chennai",
      locationText: "Chennai, India",
      jdUrl: "https://example.com/kestrel/jobs/3",
      applyUrl: "https://example.com/kestrel/jobs/3/apply",
      pay: null,
      queueRank: 3,
      fitScore: 81,
      resume: null,
      answers: india.answers,
      openQuestions: india.open,
    },
  ];
}

/** Sample lines against their masters: res_1 sits under the approval threshold, res_2 (9 added lines) over it. */
export function sampleDiffs(): Record<string, DiffRow[]> {
  const rows = (master: string, pairs: [string, string][]) =>
    pairs.map(([text, source], position) => diffLine({ section: "experience", position, text, source, master }));
  return {
    res_1: rows("Master 1 (payments)", [
      ["Led the payments fraud platform serving 4M merchants", "Led the payments fraud platform serving 4M merchants"],
      ["Cut chargeback losses 18% with real-time risk rules", "Cut chargeback losses 18% by shipping real-time risk rules in 2023"],
      ["Owned fraud decisioning roadmap across three engineering teams", "Owned the fraud decisioning roadmap across three engineering teams"],
      ["Partnered with compliance on dispute tooling for card networks", "Ran weekly reviews of model precision with data science"],
    ]),
    res_2: rows("Master 2 (loyalty)", [
      ["Ran the loyalty program funded by partner brands", "Ran the loyalty program funded by partner brands"],
      ["Grew rewards enrollment 32% in two quarters", "Grew rewards enrollment 32% in two quarters"],
      ["Owned loyalty P&L and partner revenue forecasting", "Launched the referral bonus for new members"],
      ["Negotiated co-marketing terms with national retail partners", "Wrote the spec for tiered points"],
      ["Built pricing experiments on reward redemption value", "Moved the member app to a new design system"],
      ["Defined credit card rewards strategy with finance leadership", "Reported weekly churn to the leadership team"],
      ["Drove member lifetime value through personalized offers", "Shipped push notifications for expiring points"],
      ["Scaled partner onboarding from manual setup to self-serve", "Hired two product managers"],
      ["Aligned risk, legal and marketing on program terms", "Ran quarterly planning for the growth team"],
      ["Introduced cohort analysis for redemption behavior", "Owned the points ledger migration"],
      ["Presented program economics to the executive committee", "Cut support tickets with better help articles"],
    ]),
  };
}
