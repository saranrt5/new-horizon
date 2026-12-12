import type { SupabaseClient } from "@supabase/supabase-js";
import type { Geography } from "../domain";
import type { Breakdown } from "../discovery/scorer";
import type { Flag } from "../tailoring/validate";
import type { Assessment, LayoutAudit } from "../tailoring/schema";
import { diffLine, sourceLines, type DiffRow } from "./diff";
import { formAnswers, payText, type BankRow, type Item, type ReviewStore } from "./store";

function check<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

interface RoleRow {
  id: string;
  company: string;
  title: string;
  geography: Geography | null;
  location_text: string | null;
  jd_url: string;
  apply_url: string | null;
  pay_min: number | null;
  pay_max: number | null;
  pay_currency: string | null;
  pay_period: string | null;
  status: string;
  queue_date: string | null;
  queue_rank: number | null;
}

const ROLE_COLS =
  "id, company, title, geography, location_text, jd_url, apply_url, pay_min, pay_max, pay_currency, pay_period, status, queue_date, queue_rank";
interface AppRow {
  id: string;
  role_id: string;
  tailored_resume_id: string;
  filing_claim?: string | null;
  muse_handoff_at: string | null;
  code_requested_at: string | null;
  email_code: string | null;
  email_code_at: string | null;
  blocker?: string | null;
  blocker_at?: string | null;
}

/** Emailed codes expire fast; an older one is never offered. */
const CODE_MS = 15 * 60 * 1000;
/** Signed file links last an hour: long enough for one sitting. */
const LINK_SECONDS = 3600;

/** Supabase-backed review store (server only, service role). The user's actions go through the user_* SQL functions. */
export class SupabaseReviewStore implements ReviewStore {
  constructor(private readonly db: SupabaseClient) {}

  async queue(): Promise<Item[]> {
    const roles = check(
      await this.db
        .from("roles")
        .select(ROLE_COLS)
        .in("status", ["queued", "carried_over"])
        .order("queue_date", { ascending: false })
        .order("queue_rank", { ascending: true })
        .limit(200),
      "read queue",
    ) as RoleRow[];
    if (roles.length === 0) return [];
    // An application row means the user already approved this role.
    const apps = check(await this.db.from("applications").select("role_id").in("role_id", roles.map((r) => r.id)), "read applications") as {
      role_id: string;
    }[];
    const reviewed = new Set(apps.map((a) => a.role_id));
    return this.items(roles.filter((r) => !reviewed.has(r.id)), new Map());
  }

  async readyToApply(): Promise<Item[]> {
    const apps = check(
      await this.db
        .from("applications")
        .select("*")
        .eq("status", "ready_for_user")
        .order("updated_at"),
      "read ready applications",
    ) as AppRow[];
    if (apps.length === 0) return [];
    const roles = check(await this.db.from("roles").select(ROLE_COLS).in("id", apps.map((a) => a.role_id)), "read roles") as RoleRow[];
    const byId = new Map(roles.map((r) => [r.id, r]));
    return this.items(
      apps.map((a) => byId.get(a.role_id)!).filter(Boolean),
      new Map(apps.map((a) => [a.role_id, a])),
    );
  }

  async handOffToMuse(applicationId: string) {
    check(await this.db.rpc("user_handoff_to_muse", { p_application: applicationId }), "hand off to Muse");
  }

  async takeBackFromMuse(applicationId: string) {
    check(await this.db.rpc("user_take_back_from_muse", { p_application: applicationId }), "take back from Muse");
  }

  async requestCode(applicationId: string) {
    check(await this.db.rpc("app_request_code", { p_application: applicationId }), "request code");
  }

  async diffs(resumeIds: string[]) {
    const out = new Map<string, DiffRow[]>(resumeIds.map((id) => [id, []]));
    if (!resumeIds.length) return out;
    const rows = check(
      await this.db
        .from("tailored_bullets")
        .select("tailored_resume_id, section, position, text, master_line, master_excerpt, master:resume_sources(slot, label, content_text)")
        .in("tailored_resume_id", resumeIds)
        .order("section")
        .order("position"),
      "read resume lines",
    ) as unknown as {
      tailored_resume_id: string;
      section: string;
      position: number;
      text: string;
      master_line: string;
      master_excerpt: string;
      master: { slot: number; label: string | null; content_text: string | null } | null;
    }[];
    for (const b of rows)
      out.get(b.tailored_resume_id)?.push(
        diffLine({
          section: b.section,
          position: b.position,
          text: b.text,
          master: b.master?.label || `Master ${b.master?.slot ?? "?"}`,
          source: sourceLines(b.master?.content_text, b.master_line, b.master_excerpt),
        }),
      );
    return out;
  }

  async approve(roleId: string, resumeId: string, pdfSha256: string) {
    check(await this.db.rpc("user_approve_resume", { p_role: roleId, p_resume: resumeId, p_pdf_sha256: pdfSha256 }), "approve resume");
  }

  async skip(roleId: string) {
    check(await this.db.rpc("user_skip_role", { p_role: roleId }), "skip role");
  }

  async unskip(roleId: string) {
    check(await this.db.rpc("user_unskip_role", { p_role: roleId }), "undo skip");
  }

  async retailor(roleId: string) {
    check(await this.db.rpc("user_retailor_role", { p_role: roleId }), "tailor again");
  }

  async markSubmitted(applicationId: string) {
    check(await this.db.rpc("user_mark_submitted", { p_application: applicationId }), "mark submitted");
  }

  private async items(roles: RoleRow[], apps: Map<string, AppRow>): Promise<Item[]> {
    if (roles.length === 0) return [];
    const ids = roles.map((r) => r.id);
    const [resumes, scores, bank] = await Promise.all([
      this.db
        .from("tailored_resumes")
        .select("id, role_id, version, status, file_name, pdf_sha256, pdf_path, docx_path, gaps, review_flags, why_company, assessment:output_json->assessment, layout:output_json->layout, questions:output_json->questions")
        .in("role_id", ids)
        .neq("status", "rejected")
        .order("version", { ascending: false }),
      this.db.from("scores").select("role_id, stage, score, breakdown, top_misses").in("role_id", ids).order("created_at", { ascending: false }),
      this.db.from("answer_bank").select("question_key, question, answer, status, use_in"),
    ]);
    const resumeRows = check(resumes, "read resumes") as {
      id: string;
      role_id: string;
      status: "draft" | "approved" | "rejected";
      file_name: string;
      pdf_sha256: string | null;
      pdf_path: string | null;
      docx_path: string | null;
      gaps: string[];
      review_flags: Flag[];
      why_company: string | null;
      assessment: Assessment | null;
      layout: LayoutAudit | null;
      questions: string[] | null;
    }[];
    const scoreRows = check(scores, "read scores") as { role_id: string; stage: string; score: number; breakdown: Breakdown | null; top_misses: string[] | null }[];
    const bankRows = check(bank, "read answer bank") as BankRow[];

    const paths = resumeRows.flatMap((r) => [r.pdf_path, r.docx_path]).filter((p): p is string => !!p);
    const links = new Map<string, string>();
    if (paths.length > 0) {
      const signed = check(await this.db.storage.from("tailored").createSignedUrls(paths, LINK_SECONDS), "sign file links");
      (signed ?? []).forEach((s) => s.path && s.signedUrl && links.set(s.path, s.signedUrl));
    }

    return roles.map((r) => {
      const app = apps.get(r.id);
      const appId = app?.id ?? null;
      // Newest version for review; on the apply screen exactly the resume the application was approved with.
      const res = resumeRows.find((x) => x.role_id === r.id && (!app || x.id === app.tailored_resume_id));
      const row = (stage: string) => scoreRows.find((s) => s.role_id === r.id && s.stage === stage);
      const score = (stage: string) => row(stage)?.score ?? null;
      const { answers, open } = formAnswers(r.geography, bankRows);
      return {
        roleId: r.id,
        company: r.company,
        title: r.title,
        geography: r.geography,
        locationText: r.location_text,
        jdUrl: r.jd_url,
        applyUrl: r.apply_url ?? r.jd_url,
        pay: payText(r.pay_min, r.pay_max, r.pay_currency, r.pay_period),
        queueDate: r.queue_date,
        queueRank: r.queue_rank,
        carriedOver: r.status === "carried_over",
        fitScore: score("pre_tailor"),
        fitScoreAfter: score("post_tailor"),
        breakdown: row("pre_tailor")?.breakdown ?? null,
        topMisses: row("pre_tailor")?.top_misses ?? [],
        resume: res
          ? {
              id: res.id,
              status: res.status,
              fileName: res.file_name,
              pdfSha256: res.pdf_sha256,
              pdfUrl: res.pdf_path ? (links.get(res.pdf_path) ?? null) : null,
              docxUrl: res.docx_path ? (links.get(res.docx_path) ?? null) : null,
              gaps: res.gaps ?? [],
              flags: res.review_flags ?? [],
              whyCompany: res.why_company ?? "",
              assessment: res.assessment,
              layout: res.layout,
              questions: res.questions ?? [],
            }
          : null,
        answers,
        openQuestions: open,
        applicationId: appId,
        filingAttempted: !!app?.filing_claim,
        museHandoffAt: app?.muse_handoff_at ?? null,
        handedToMuse: !!app?.muse_handoff_at,
        blocker: app?.blocker ? { reason: app.blocker, at: app.blocker_at ?? "" } : null,
        codeRequested: !!app?.code_requested_at && !app.email_code,
        emailCode: app?.email_code && Date.now() - Date.parse(app.email_code_at!) < CODE_MS ? app.email_code : null,
      };
    });
  }
}
