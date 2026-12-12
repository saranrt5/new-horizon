import { isTailorModel } from "../domain";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Geography } from "../domain";
import { monthSpendUsd } from "../spend";
import { docxName } from "./render";
import type { JobPatch, SavedResume, Sources, StuckRole, TailoringSettings, TailoringStore, TailorTask, UsageRow } from "./store";

function check<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

/** Supabase-backed tailoring store (server only, service role). Schema: supabase/migrations. */
export class SupabaseTailoringStore implements TailoringStore {
  constructor(private readonly db: SupabaseClient) {}

  async getSettings(): Promise<TailoringSettings> {
    const s = check(await this.db.from("app_settings").select("*").single(), "read settings") as Record<string, number> & { tailor_model_us?: string | null; tailor_model_other?: string | null };
    const ins = await this.db.from("tailor_instructions").select("body").order("id", { ascending: false }).limit(1);
    const pr = await this.db.from("tailor_prompts").select("compiled, version").order("id", { ascending: false }).limit(1);
    const saved = pr.data?.[0] as { compiled: string; version: string } | undefined;
    return {
      instructions: (ins.data?.[0]?.body as string | undefined) ?? undefined,
      prompt: saved ? { text: saved.compiled, version: saved.version } : undefined,
      models: {
        us: isTailorModel(s.tailor_model_us) ? s.tailor_model_us : undefined,
        other: isTailorModel(s.tailor_model_other) ? s.tailor_model_other : undefined,
      },
      monthlySpendCapUsd: Number(s.monthly_spend_cap_usd),
      tailoringThrottleUsd: Number(s.tailoring_throttle_usd),
      dailyTailoringLimit: s.daily_tailoring_limit,
      factCheckMinSupport: Number(s.fact_check_min_support ?? 60) / 100,
    };
  }

  async getSources(): Promise<Sources | null> {
    const rows = check(
      await this.db
        .from("resume_sources")
        .select("kind, slot, label, content_text, precedence, flag_sole_facts, no_numbers")
        .not("content_text", "is", null),
      "read resume sources",
    ) as {
      kind: string;
      slot: 1 | 2 | 3;
      label: string | null;
      content_text: string;
      precedence: number | null;
      flag_sole_facts: boolean;
      no_numbers: boolean;
    }[];
    const template = rows.find((r) => r.kind === "template");
    const masters = rows.filter((r) => r.kind === "master");
    if (!template || masters.length === 0) return null;
    return {
      templateText: template.content_text,
      masters: masters.map((m) => ({
        slot: m.slot,
        label: m.label,
        text: m.content_text,
        precedence: m.precedence ?? 10 + m.slot,
        flagSoleFacts: m.flag_sole_facts,
        noNumbers: m.no_numbers,
      })),
    };
  }

  /** Queued roles with their tries, minus those that already have a resume. */
  private async openRoles() {
    const roles = check(
      await this.db
        .from("roles")
        .select("id, company, title, jd_text, geography, queue_date, queue_rank")
        .in("status", ["queued", "carried_over"])
        .not("jd_text", "is", null)
        .order("queue_date", { ascending: true })
        .order("queue_rank", { ascending: true })
        .limit(500),
      "read queued roles",
    ) as { id: string; company: string; title: string; jd_text: string; geography: Geography | null }[];
    if (roles.length === 0) return [];
    const ids = roles.map((r) => r.id);
    const resumes = check(await this.db.from("tailored_resumes").select("id, role_id, status").in("role_id", ids), "read resumes") as {
      id: string;
      role_id: string;
      status: string;
    }[];
    const jobs = check(
      await this.db.from("tailoring_jobs").select("role_id, attempt, status, errors, tailored_resume_id").in("role_id", ids).order("attempt"),
      "read tailoring jobs",
    ) as { role_id: string; attempt: number; status: string; errors: string[]; tailored_resume_id: string | null }[];
    // A draft thrown out with Tailor again (rejected) neither blocks the role nor uses up one of its tries.
    const rejected = new Set(resumes.filter((r) => r.status === "rejected").map((r) => r.id));
    const hasResume = new Set(resumes.filter((r) => r.status !== "rejected").map((r) => r.role_id));
    return roles
      .filter((r) => !hasResume.has(r.id))
      .map((r) => {
        const all = jobs.filter((j) => j.role_id === r.id);
        // Retired tries stay for the record but don't count; numbering keeps going so (role_id, attempt) stays unique.
        return { ...r, past: all.filter((j) => j.status !== "retired" && !(j.tailored_resume_id && rejected.has(j.tailored_resume_id))), last: all.at(-1), next: (all.at(-1)?.attempt ?? 0) + 1 };
      });
  }

  async stuckRoles(maxAttempts: number): Promise<StuckRole[]> {
    return (await this.openRoles())
      .filter((r) => r.past.length >= maxAttempts && !r.past.some((j) => j.status === "pending"))
      .map((r) => ({ roleId: r.id, company: r.company, title: r.title, errors: r.last?.errors ?? [] }));
  }

  async clearFailedTries(roleIds: string[]) {
    if (!roleIds.length) return;
    check(
      await this.db.from("tailoring_jobs").update({ status: "retired" }).in("role_id", roleIds).in("status", ["invalid", "failed"]),
      "retire failed tries",
    );
  }

  async rolesToTailor(limit: number, maxAttempts: number): Promise<TailorTask[]> {
    if (limit <= 0) return [];
    const out: TailorTask[] = [];
    for (const r of await this.openRoles()) {
      const past = r.past;
      if (past.some((j) => j.status === "pending") || past.length >= maxAttempts) continue;
      const last = r.last;
      out.push({
        roleId: r.id,
        company: r.company,
        title: r.title,
        jdText: r.jd_text,
        geography: r.geography,
        attempt: r.next,
        previousErrors: last?.errors?.length ? last.errors : undefined,
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  async jdText(roleId: string): Promise<string> {
    const r = check(await this.db.from("roles").select("jd_text").eq("id", roleId).single(), "read job text") as { jd_text: string | null };
    return r.jd_text ?? "";
  }

  async monthToDateSpendUsd(now: Date) {
    return monthSpendUsd(this.db, now);
  }

  async startJobs(batchId: string, jobs: { roleId: string; model: string; attempt: number; estimatedCostUsd: number; promptVersion?: string }[], now: Date) {
    check(
      await this.db.from("tailoring_jobs").insert(
        jobs.map((j) => ({ role_id: j.roleId, batch_id: batchId, model: j.model, attempt: j.attempt, estimated_cost_usd: j.estimatedCostUsd, prompt_version: j.promptVersion ?? null, created_at: now.toISOString() })),
      ),
      "start tailoring jobs",
    );
  }

  async renameBatch(from: string, to: string) {
    check(await this.db.from("tailoring_jobs").update({ batch_id: to }).eq("batch_id", from).eq("status", "pending"), "rename tailoring batch");
  }

  async dropBatch(batchId: string) {
    check(await this.db.from("tailoring_jobs").delete().eq("batch_id", batchId).eq("status", "pending"), "drop tailoring reservation");
  }

  async pendingBatchIds() {
    const rows = check(await this.db.from("tailoring_jobs").select("batch_id").eq("status", "pending"), "read pending jobs") as {
      batch_id: string;
    }[];
    return [...new Set(rows.map((r) => r.batch_id))];
  }

  async batchPromptVersion(batchId: string) {
    const rows = check(await this.db.from("tailoring_jobs").select("prompt_version").eq("batch_id", batchId).not("prompt_version", "is", null).limit(1), "read batch prompt") as { prompt_version: string }[];
    return rows[0]?.prompt_version ?? null;
  }

  async pendingRoleIds(batchId: string) {
    const rows = check(
      await this.db.from("tailoring_jobs").select("role_id").eq("batch_id", batchId).eq("status", "pending"),
      "read pending roles",
    ) as { role_id: string }[];
    return new Set(rows.map((r) => r.role_id));
  }

  async roleNames(roleIds: string[]) {
    if (!roleIds.length) return new Map<string, string>();
    const rows = check(await this.db.from("roles").select("id, company, title").in("id", roleIds), "read role names") as {
      id: string;
      company: string;
      title: string;
    }[];
    return new Map(rows.map((r) => [r.id, `${r.company} · ${r.title}`]));
  }

  async claimJob(batchId: string, roleId: string, now: Date) {
    const stale = new Date(now.getTime() - 10 * 60_000).toISOString();
    const rows = check(
      await this.db
        .from("tailoring_jobs")
        .update({ collecting_at: now.toISOString() })
        .eq("batch_id", batchId)
        .eq("role_id", roleId)
        .eq("status", "pending")
        .or(`collecting_at.is.null,collecting_at.lt.${stale}`)
        .select("role_id"),
      "claim tailoring result",
    ) as { role_id: string }[];
    return rows.length > 0;
  }

  async releaseJob(batchId: string, roleId: string) {
    check(await this.db.from("tailoring_jobs").update({ collecting_at: null }).eq("batch_id", batchId).eq("role_id", roleId).eq("status", "pending"), "release tailoring result");
  }

  async finishJob(batchId: string, roleId: string, patch: JobPatch, now: Date) {
    check(
      await this.db
        .from("tailoring_jobs")
        .update({
          status: patch.status,
          errors: patch.errors ?? [],
          tailored_resume_id: patch.tailoredResumeId ?? null,
          finished_at: now.toISOString(),
        })
        .eq("batch_id", batchId)
        .eq("role_id", roleId),
      "finish tailoring job",
    );
  }

  async resumeIdFor(roleId: string) {
    const rows = check(
      await this.db.from("tailored_resumes").select("id").eq("role_id", roleId).order("version", { ascending: false }).limit(1),
      "read resume",
    ) as { id: string }[];
    return rows[0]?.id ?? null;
  }

  async saveResume(r: SavedResume): Promise<string> {
    const sources = check(await this.db.from("resume_sources").select("id, kind, slot"), "read source ids") as {
      id: string;
      kind: string;
      slot: number;
    }[];
    const template = sources.find((s) => s.kind === "template")!;
    const masterId = (slot: number) => sources.find((s) => s.kind === "master" && s.slot === slot)!.id;
    const prev = check(
      await this.db.from("tailored_resumes").select("version").eq("role_id", r.roleId).order("version", { ascending: false }).limit(1),
      "read resume versions",
    ) as { version: number }[];
    const version = (prev[0]?.version ?? 0) + 1;
    const path = `${r.roleId}/v${version}/${r.fileName}`;
    // upsert: a save that failed after uploading (12-11: the old 2-page check) leaves files at a version no row uses;
    // the retry overwrites them instead of failing forever. A version that has a row is never written again (version+1).
    const up = await this.db.storage.from("tailored").upload(path, r.pdf, { contentType: "application/pdf", upsert: true });
    if (up.error) throw new Error(`upload resume PDF: ${up.error.message}`);
    const docxPath = `${r.roleId}/v${version}/${docxName(r.fileName)}`;
    const upDocx = await this.db.storage.from("tailored").upload(docxPath, r.docx, {
      contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      upsert: true,
    });
    if (upDocx.error) {
      await this.db.storage.from("tailored").remove([path]);
      throw new Error(`upload resume Word file: ${upDocx.error.message}`);
    }

    const row = check(
      await this.db
        .from("tailored_resumes")
        .insert({
          role_id: r.roleId,
          version,
          template_id: template.id,
          model: r.model,
          prompt_version: r.promptVersion,
          markdown: r.markdown,
          markdown_tagged: r.markdownTagged,
          output_json: r.output,
          pdf_path: path,
          docx_path: docxPath,
          pdf_sha256: r.pdfSha256,
          page_count: r.pageCount,
          font_size: r.fontSize,
          file_name: r.fileName,
          gaps: r.gaps,
          why_company: r.whyCompany,
          validation: { errors: r.report.errors, warnings: r.report.warnings, wordCount: r.report.wordCount, whyWordCount: r.report.whyWordCount },
          review_flags: r.report.flags,
          cost_usd: r.costUsd,
        })
        .select("id")
        .single(),
      "insert tailored resume",
    ) as { id: string };

    const lines = r.lines.map((l) => ({
      tailored_resume_id: row.id,
      section: l.section,
      position: l.position,
      text: l.text,
      master_id: masterId(l.masterSlot),
      master_line: l.masterLine,
      master_excerpt: l.excerpt,
      cites: l.cites,
      needs_confirmation: l.needsConfirmation,
    }));
    const ins = await this.db.from("tailored_bullets").insert(lines);
    if (ins.error) {
      // Keep the store consistent: a resume whose lines fail the database's grounding check is not kept.
      await this.db.from("tailored_resumes").delete().eq("id", row.id);
      await this.db.storage.from("tailored").remove([path, docxPath]);
      throw new Error(`insert resume lines: ${ins.error.message}`);
    }
    return row.id;
  }

  async logUsage(rows: UsageRow[]) {
    if (rows.length === 0) return;
    check(
      await this.db.from("ai_usage").insert(
        rows.map((r) => ({
          purpose: "tailoring",
          model: r.model || "unknown",
          batch: true,
          input_tokens: r.usage.inputTokens,
          cache_write_tokens: r.usage.cacheWriteTokens,
          cache_read_tokens: r.usage.cacheReadTokens,
          output_tokens: r.usage.outputTokens,
          cost_usd: r.costUsd,
          role_id: r.roleId,
        })),
      ),
      "log tailoring usage",
    );
  }
}
