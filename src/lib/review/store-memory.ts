import type { Flag } from "../tailoring/validate";
import { formAnswers, type BankRow, type Item, type ReviewStore } from "./store";

/** In-memory store for tests and sample mode. Mirrors the database rules in 20261204000000_review.sql. */
export class MemoryReviewStore implements ReviewStore {
  skipped = new Set<string>();
  submitted = new Set<string>();

  constructor(public items: Item[]) {}

  private find(roleId: string) {
    const i = this.items.find((x) => x.roleId === roleId);
    if (!i) throw new Error(`no role ${roleId}`);
    return i;
  }

  async queue() {
    return this.items
      .filter((i) => i.queueRank !== null && !i.applicationId && !this.skipped.has(i.roleId))
      .sort((a, b) => (b.queueDate ?? "").localeCompare(a.queueDate ?? "") || a.queueRank! - b.queueRank!);
  }
  async approve(roleId: string, resumeId: string, pdfSha256: string) {
    const i = this.find(roleId);
    if (!i.resume || i.resume.id !== resumeId || i.resume.status !== "draft") throw new Error(`resume ${resumeId} is not a draft of role ${roleId}`);
    if (i.resume.pdfSha256 !== pdfSha256) throw new Error("the PDF changed since it was shown");
    i.resume.status = "approved";
    i.applicationId = `app_${roleId}`;
  }
  async skip(roleId: string) {
    if (!(await this.queue()).some((i) => i.roleId === roleId)) throw new Error(`role ${roleId} is not in the review queue`);
    this.skipped.add(roleId);
  }
  async readyToApply() {
    return this.items.filter((i) => i.applicationId && !this.submitted.has(i.applicationId));
  }
  async handOffToMuse(applicationId: string) {
    const i = (await this.readyToApply()).find((x) => x.applicationId === applicationId);
    if (!i || i.handedToMuse) throw new Error(`application ${applicationId} is not waiting for the user, or is already handed off`);
    i.handedToMuse = true;
  }
  async takeBackFromMuse(applicationId: string) {
    const i = (await this.readyToApply()).find((x) => x.applicationId === applicationId);
    if (!i || !i.handedToMuse) throw new Error(`application ${applicationId} is not with Muse, or was already submitted`);
    i.handedToMuse = false;
  }
  async requestCode(applicationId: string) {
    const i = (await this.readyToApply()).find((x) => x.applicationId === applicationId);
    if (!i) throw new Error(`application ${applicationId} is not waiting to be submitted`);
    i.codeRequested = true;
    i.emailCode = null;
  }
  async markSubmitted(applicationId: string) {
    if (!(await this.readyToApply()).some((i) => i.applicationId === applicationId)) {
      throw new Error(`application ${applicationId} is not ready for the user`);
    }
    this.submitted.add(applicationId);
  }
}

/** Made-up answer bank for sample mode and tests (the real one lives in Supabase, never in git). */
export const SAMPLE_BANK: BankRow[] = [
  { question_key: "contact.name", question: "Full name", answer: "Sam Example", status: "confirmed", use_in: "form" },
  { question_key: "contact.email", question: "Email", answer: "sam@example.com", status: "confirmed", use_in: "form" },
  { question_key: "contact.phone", question: "Phone", answer: "+1-555-010-0000", status: "confirmed", use_in: "form" },
  { question_key: "work.current_company", question: "Current company", answer: "Example Corp", status: "confirmed", use_in: "form" },
  { question_key: "work_auth.us.authorized", question: "Authorized to work in the US?", answer: "Yes (H-1B)", status: "confirmed", use_in: "form" },
  { question_key: "work_auth.us.sponsorship", question: "Need sponsorship now or later?", answer: "Yes, H-1B transfer", status: "confirmed", use_in: "form" },
  { question_key: "work_auth.india.authorized", question: "Authorized to work in India?", answer: "Yes (citizen)", status: "confirmed", use_in: "form" },
  { question_key: "work_auth.india.sponsorship", question: "Need sponsorship?", answer: "No", status: "confirmed", use_in: "form" },
  { question_key: "eeo.veteran", question: "Veteran status", answer: null, status: "open", use_in: "form" },
  { question_key: "resume.fraud_rules", question: "Tuned fraud rules", answer: "yes", status: "confirmed_no_numbers", use_in: "resume" },
];

/** Three made-up roles: two with a draft resume, one still being tailored. */
export function sampleItems(): Item[] {
  const base = { carriedOver: false, applicationId: null, handedToMuse: false, codeRequested: false, emailCode: null, queueDate: "2026-12-02", fitScoreAfter: null, breakdown: null, topMisses: [] as string[] };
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
      resume: resume(
        "res_1",
        "Northwind's post asks for someone to \"own fraud decisioning end to end\", which is the work I led on the payments fraud platform. I want to join because the risk team ships to every merchant.",
        ["SQL listed as required; no master mentions SQL"],
        [{ path: "competencies[1].items[2]", text: "Digital Wallets (Apple Pay, Google Pay)", reason: "Only in master 1: confirm before approving" }],
      ),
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
      resume: resume("res_2", "Lumen's loyalty program funds rewards with partner brands, as the program I ran did.", [], []),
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
