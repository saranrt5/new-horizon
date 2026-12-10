import type { SupabaseClient } from "@supabase/supabase-js";
import { dedupeKey } from "../discovery/filters";
import type { MuseStore, NewRole, TrackingStatus } from "./store";

function check<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

const ROLE_COLS =
  "id, company, title, role_family, geography, location_text, jd_url, apply_url, pay_min, pay_max, pay_currency, pay_period, status, filter_reason, queue_date, queue_rank, source, added_by, discovered_at";

/** Supabase-backed Muse store (server only, service role). Writes go through the muse_* SQL functions. */
export class SupabaseMuseStore implements MuseStore {
  constructor(private readonly db: SupabaseClient) {}

  async listRoles(status: string | undefined, limit: number) {
    let q = this.db.from("roles").select(`${ROLE_COLS}, applications(id, status)`).order("discovered_at", { ascending: false }).limit(limit);
    if (status) q = q.eq("status", status);
    return check(await q, "list roles") as Record<string, unknown>[];
  }

  async getRole(roleId: string) {
    const role = check(await this.db.from("roles").select(`${ROLE_COLS}, jd_text`).eq("id", roleId).maybeSingle(), "read role");
    if (!role) return null;
    const [scores, resumes, apps] = await Promise.all([
      this.db.from("scores").select("stage, score, breakdown, top_misses, model, created_at").eq("role_id", roleId).order("created_at", { ascending: false }),
      this.db
        .from("tailored_resumes")
        .select("id, version, status, file_name, pdf_sha256, pdf_path, docx_path, page_count, gaps, review_flags, why_company, approved_at")
        .eq("role_id", roleId)
        .order("version", { ascending: false })
        .limit(1),
      this.db.from("applications").select("id, status, submitted_at, confirmed_at, confirmation_ref, notes, application_events(actor, from_status, to_status, note, created_at)").eq("role_id", roleId),
    ]);
    const resume = (check(resumes, "read resume") as Record<string, unknown>[])[0] ?? null;
    if (resume) {
      // Signed links (1 hour) instead of storage paths.
      for (const key of ["pdf_path", "docx_path"] as const) {
        const path = resume[key] as string | null;
        resume[key.replace("_path", "_url")] = path
          ? (check(await this.db.storage.from("tailored").createSignedUrl(path, 3600), "sign file link")?.signedUrl ?? null)
          : null;
        delete resume[key];
      }
    }
    return { role, scores: check(scores, "read scores"), resume, application: (check(apps, "read application") as unknown[])[0] ?? null };
  }

  async addRole(r: NewRole) {
    const found = check(await this.db.from("roles").select("id").eq("jd_url", r.jdUrl).maybeSingle(), "find role") as { id: string } | null;
    if (found) return { roleId: found.id, existing: true };
    const row = check(
      await this.db
        .from("roles")
        .insert({
          source: r.source ?? "muse",
          added_by: "muse",
          company: r.company,
          title: r.title,
          jd_url: r.jdUrl,
          apply_url: r.applyUrl ?? null,
          location_text: r.locationText ?? null,
          geography: r.geography ?? null,
          role_family: r.roleFamily ?? null,
          jd_text: r.jdText,
          dedupe_key: r.geography ? dedupeKey({ company: r.company, title: r.title, geography: r.geography }) : null,
        })
        .select("id")
        .single(),
      "add role",
    ) as { id: string };
    return { roleId: row.id, existing: false };
  }

  async approveResume(roleId: string, resumeId: string, pdfSha256: string) {
    return check(await this.db.rpc("muse_approve_resume", { p_role: roleId, p_resume: resumeId, p_pdf_sha256: pdfSha256 }), "approve resume") as string;
  }

  async markSubmittedByMuse(applicationId: string, note: string | null) {
    check(await this.db.rpc("muse_mark_submitted", { p_application: applicationId, p_note: note }), "mark submitted");
  }

  async flagBlocker(applicationId: string, reason: string) {
    check(await this.db.rpc("muse_flag_blocker", { p_application: applicationId, p_reason: reason }), "flag blocker");
  }

  async postEmailCode(applicationId: string, code: string) {
    check(await this.db.rpc("muse_post_code", { p_application: applicationId, p_code: code }), "post code");
  }

  async updateTracking(applicationId: string, status: TrackingStatus | null, note: string | null, confirmationRef: string | null) {
    return check(
      await this.db.rpc("muse_update_tracking", { p_application: applicationId, p_status: status, p_note: note, p_confirmation_ref: confirmationRef }),
      "update tracking",
    ) as string;
  }
}
