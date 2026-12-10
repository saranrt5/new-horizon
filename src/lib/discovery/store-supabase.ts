import type { SupabaseClient } from "@supabase/supabase-js";
import type { Geography } from "../domain";
import { monthSpendUsd } from "../spend";
import { boardFromUrl } from "./boards";
import { scoringOrder } from "./classify";
import { dedupeKey } from "./filters";
import type { CollectResult } from "./scorer";
import type { QueueInput, QueueOutput } from "./select";
import type { DiscoverySettings, DiscoveryStore, PendingRun, RunPatch, ScoreTask } from "./store";
import type { Candidate } from "./types";

function check<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

const chunks = <T,>(xs: T[], n = 200): T[][] =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

function roleRow(c: Candidate, addedBy: "app" | "user" | "muse" = "app") {
  return {
    source: c.source,
    added_by: addedBy,
    external_id: c.externalId,
    company: c.company,
    title: c.title,
    role_family: c.roleFamily,
    geography: c.geography,
    location_text: c.locationText,
    remote: c.remote ?? null,
    ats: c.ats,
    jd_url: c.jdUrl,
    apply_url: c.applyUrl ?? null,
    jd_text: c.jdText,
    pay_min: c.pay?.min ?? null,
    pay_max: c.pay?.max ?? null,
    pay_currency: c.pay?.currency ?? null,
    pay_period: c.pay?.period ?? null,
    pay_source_url: c.pay ? c.jdUrl : null,
    pay_unknown: c.payUnknown,
    sponsorship_note: c.sponsorshipNote,
    status: c.filterReason ? "filtered" : "new",
    filter_reason: c.filterReason,
    dedupe_key: dedupeKey(c),
  };
}

/** Supabase-backed store (server only, service role). Schema: supabase/migrations. */
export class SupabaseStore implements DiscoveryStore {
  constructor(private readonly db: SupabaseClient) {}

  async getSettings(): Promise<DiscoverySettings> {
    const s = check(await this.db.from("app_settings").select("*").single(), "read settings") as Record<string, number>;
    return {
      dailyReviewLimit: s.daily_review_limit,
      usDailyRoles: s.us_daily_roles,
      nonUsDailyRolesPerGeo: s.non_us_daily_roles_per_geo,
      nonUsMinFitScore: s.non_us_min_fit_score,
      monthlySpendCapUsd: Number(s.monthly_spend_cap_usd),
      dailyScoringLimit: s.daily_scoring_limit,
    };
  }

  async getMastersText(): Promise<string> {
    const rows = check(
      await this.db
        .from("resume_sources")
        .select("slot, label, content_text")
        .eq("kind", "master")
        .not("content_text", "is", null)
        .order("precedence", { ascending: true, nullsFirst: false })
        .order("slot"),
      "read masters",
    ) as { slot: number; label: string | null; content_text: string }[];
    return rows.map((r) => `=== Master ${r.slot}${r.label ? ` (${r.label})` : ""} ===\n${r.content_text}`).join("\n\n");
  }

  async findExisting(urls: string[], keys: string[]) {
    const out = { urls: new Set<string>(), keys: new Set<string>() };
    for (const part of chunks(urls)) {
      const rows = check(await this.db.from("roles").select("jd_url").in("jd_url", part), "find urls") as { jd_url: string }[];
      rows.forEach((r) => out.urls.add(r.jd_url));
    }
    for (const part of chunks(keys)) {
      const rows = check(await this.db.from("roles").select("dedupe_key").in("dedupe_key", part), "find keys") as { dedupe_key: string }[];
      rows.forEach((r) => out.keys.add(r.dedupe_key));
    }
    return out;
  }

  async insertRoles(cands: Candidate[]) {
    for (const part of chunks(cands, 100)) {
      check(await this.db.from("roles").upsert(part.map((c) => roleRow(c)), { onConflict: "jd_url", ignoreDuplicates: true }), "insert roles");
    }
  }

  async addFind(c: Candidate, by: "user" | "muse" = "user") {
    type Found = { id: string; status: string; source: string; jd_url: string } | undefined;
    // Same link, or the same role reached through another link (company, title, place).
    const found =
      (check(await this.db.from("roles").select("id, status, source, jd_url").eq("jd_url", c.jdUrl).limit(1), "find role") as Found[])[0] ??
      (check(await this.db.from("roles").select("id, status, source, jd_url").eq("dedupe_key", dedupeKey(c)).limit(1), "find role") as Found[])[0];
    if (!found) {
      check(await this.db.from("roles").insert(roleRow(c, by)), "add role");
      return "added" as const;
    }
    if (found.status !== "new" || found.source === "hiringcafe") return "exists" as const;
    // Keep the pasted board link when the stored one isn't a board link, so learnedBoards() can read it.
    const jd_url = boardFromUrl(found.jd_url) ? found.jd_url : c.jdUrl;
    check(await this.db.from("roles").update({ source: "hiringcafe", added_by: by, discovered_at: new Date().toISOString(), jd_url }).eq("id", found.id), "tag role");
    return "promoted" as const;
  }

  async learnedBoards() {
    const rows = check(await this.db.from("roles").select("jd_url, company").eq("source", "hiringcafe"), "read HiringCafe finds") as {
      jd_url: string;
      company: string;
    }[];
    return rows.flatMap((r) => {
      const b = boardFromUrl(r.jd_url);
      return b ? [{ ats: b.ats, token: b.token, company: r.company }] : [];
    });
  }

  private async scoredRoleIds(ids: string[]): Promise<Map<string, number>> {
    const latest = new Map<string, number>();
    for (const part of chunks(ids)) {
      const rows = check(
        await this.db
          .from("scores")
          .select("role_id, score, created_at")
          .eq("stage", "pre_tailor")
          .in("role_id", part)
          .order("created_at", { ascending: false }),
        "read scores",
      ) as { role_id: string; score: number }[];
      for (const r of rows) if (!latest.has(r.role_id)) latest.set(r.role_id, r.score);
    }
    return latest;
  }

  async rolesToScore(limit: number): Promise<ScoreTask[]> {
    // Scored and in-flight roles are excluded in the query, before the limit, so they can't fill the window.
    const held = check(await this.db.from("discovery_runs").select("scoring_role_ids").in("status", ["running", "scoring", "failed"]).neq("scoring_role_ids", "{}"), "read scoring reservations");
    const pending = (held ?? []).flatMap((r) => r.scoring_role_ids as string[]);
    let q = this.db
      .from("unscored_new_roles")
      .select("id, company, title, jd_text, geography, discovered_at, added_by")
      .order("discovered_at", { ascending: false })
      .limit(2000);
    if (pending.length) q = q.not("id", "in", `(${pending.join(",")})`);
    const rows = check(await q, "read new roles") as { id: string; company: string; title: string; jd_text: string | null; geography: Geography; discovered_at: string; added_by: string }[];
    return rows
      .sort(scoringOrder)
      .slice(0, limit)
      .map((r) => ({ roleId: r.id, company: r.company, title: r.title, jdText: r.jd_text ?? "", geography: r.geography }));
  }

  async monthToDateSpendUsd(now: Date) {
    return monthSpendUsd(this.db, now);
  }

  async startRun(now: Date) {
    const row = check(
      await this.db.from("discovery_runs").insert({ started_at: now.toISOString() }).select("id").single(),
      "start run",
    ) as { id: string };
    return row.id;
  }

  async failStaleRuns(before: Date, now: Date) {
    check(
      await this.db
        .from("discovery_runs")
        .update({ status: "failed", finished_at: now.toISOString(), error: "stopped before it finished" })
        .eq("status", "running")
        .lt("started_at", before.toISOString()),
      "fail stale runs",
    );
  }

  async reserveScoring(id: string, roleIds: string[], cost: number) {
    check(await this.db.from("discovery_runs").update({ scoring_role_ids: roleIds, estimated_cost_usd: cost })
      .eq("id", id).eq("status", "running").eq("scoring_role_ids", "{}").select("id").single(), "reserve scoring");
  }

  async finishRun(id: string, patch: RunPatch, now: Date) {
    const update: Record<string, unknown> = { status: patch.status };
    if (patch.status !== "scoring") update.finished_at = now.toISOString();
    if (patch.stats) update.stats = patch.stats;
    if (patch.scoringBatchId !== undefined) update.scoring_batch_id = patch.scoringBatchId;
    if (patch.scoringRoleIds) update.scoring_role_ids = patch.scoringRoleIds;
    if (patch.estimatedCostUsd !== undefined) update.estimated_cost_usd = patch.estimatedCostUsd;
    if (patch.error !== undefined) update.error = patch.error;
    check(await this.db.from("discovery_runs").update(update).eq("id", id), "finish run");
  }

  async pendingRuns(): Promise<PendingRun[]> {
    const rows = check(
      await this.db.from("discovery_runs").select("id, scoring_batch_id, scoring_role_ids").eq("status", "scoring"),
      "read pending runs",
    ) as { id: string; scoring_batch_id: string | null; scoring_role_ids: string[] }[];
    return rows
      .filter((r) => r.scoring_batch_id)
      .map((r) => ({ id: r.id, batchId: r.scoring_batch_id as string, roleIds: r.scoring_role_ids ?? [] }));
  }

  async saveScores(done: Extract<CollectResult, { status: "done" }>, model: string, promptVersion: string) {
    if (!done.results.length) return;
    check(
      await this.db.from("scores").insert(
        done.results.map((r) => ({
          role_id: r.roleId,
          stage: "pre_tailor",
          score: r.score,
          breakdown: r.breakdown,
          top_misses: r.topMisses,
          model,
          prompt_version: promptVersion,
        })),
      ),
      "save scores",
    );
    check(
      await this.db.from("ai_usage").insert(
        done.results.map((r) => ({
          purpose: "scoring",
          model,
          batch: true,
          input_tokens: r.usage.inputTokens,
          cache_write_tokens: r.usage.cacheWriteTokens,
          cache_read_tokens: r.usage.cacheReadTokens,
          output_tokens: r.usage.outputTokens,
          cost_usd: r.costUsd,
          role_id: r.roleId,
        })),
      ),
      "record usage",
    );
  }

  async queueState(date: string, freshSince: Date): Promise<QueueInput> {
    const fresh = check(
      await this.db.from("roles").select("id, geography, source").eq("status", "new").gte("discovered_at", freshSince.toISOString()),
      "read fresh roles",
    ) as { id: string; geography: Geography; source: string }[];
    const shown = check(
      await this.db.from("roles").select("id, geography, status, queue_rank, source").in("status", ["queued", "carried_over"]).lt("queue_date", date),
      "read shown roles",
    ) as { id: string; geography: Geography; status: string; queue_rank: number | null; source: string }[];

    const reviewed = new Set<string>();
    for (const part of chunks(shown.map((r) => r.id))) {
      const rows = check(await this.db.from("applications").select("role_id").in("role_id", part), "read applications") as {
        role_id: string;
      }[];
      rows.forEach((r) => reviewed.add(r.role_id));
    }
    const withResume = new Set<string>();
    for (const part of chunks(shown.map((r) => r.id))) {
      const rows = check(await this.db.from("tailored_resumes").select("role_id").in("role_id", part), "read resumes") as {
        role_id: string;
      }[];
      rows.forEach((r) => withResume.add(r.role_id));
    }
    const scores = await this.scoredRoleIds([...fresh, ...shown].map((r) => r.id));
    const cand = (r: { id: string; geography: Geography; source: string }) => ({
      roleId: r.id,
      geography: r.geography,
      score: scores.get(r.id) ?? 0,
      priority: r.source === "hiringcafe",
    });
    const unreviewed = shown.filter((r) => !reviewed.has(r.id));
    const open = unreviewed.filter((r) => withResume.has(r.id));
    return {
      fresh: fresh.filter((r) => scores.has(r.id)).map(cand),
      unreviewedYesterday: open.filter((r) => r.status === "queued").map(cand),
      unreviewedCarried: open.filter((r) => r.status === "carried_over").map((r) => r.id),
      // In their old queue order, so the queue reads the same each day.
      waitingForResume: unreviewed.filter((r) => !withResume.has(r.id)).sort((a, b) => (a.queue_rank ?? 0) - (b.queue_rank ?? 0)).map((r) => ({ roleId: r.id, carried: r.status === "carried_over" })),
    };
  }

  async hasQueue(date: string) {
    const res = await this.db.from("roles").select("id", { count: "exact", head: true }).eq("queue_date", date);
    if (res.error) throw new Error(`check queue: ${res.error.message}`);
    return (res.count ?? 0) > 0;
  }

  async maxQueueRank(date: string) {
    const rows = check(await this.db.from("roles").select("queue_rank").eq("queue_date", date).order("queue_rank", { ascending: false }).limit(1), "read queue rank") as { queue_rank: number | null }[];
    return rows[0]?.queue_rank ?? 0;
  }

  async applyQueue(date: string, out: QueueOutput) {
    for (const q of out.queue) {
      check(
        await this.db
          .from("roles")
          .update({ status: q.carriedOver ? "carried_over" : "queued", queue_date: date, queue_rank: q.rank })
          .eq("id", q.roleId),
        "queue role",
      );
    }
    for (const part of chunks(out.dropped)) {
      check(await this.db.from("roles").update({ status: "dropped", queue_rank: null }).in("id", part), "drop roles");
    }
  }
}
