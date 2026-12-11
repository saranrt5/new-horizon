import { BOARDS, boardFromUrl, mergeBoards, type Board } from "./boards";
import { classifyPosting, dedupe, dedupeKey } from "./filters";
import { estimateBatchCost, type Scorer } from "./scorer";
import { pacificDate, selectDailyQueue } from "./select";
import { passesFitLine } from "../rules";
import { fetchAshby } from "./sources/ashby";
import { fetchGreenhouse } from "./sources/greenhouse";
import { fetchJobBank } from "./sources/jobbank";
import { fetchLever } from "./sources/lever";
import type { DiscoveryStore } from "./store";
import type { Candidate, FetchLike, RawPosting, SkipReason } from "./types";
import type { ExtractRow } from "../intake/extract";

// This module discovers, filters, scores and ranks roles. It never creates,
// fills or submits an application: the user presses Submit on every one.

export interface PipelineDeps {
  store: DiscoveryStore;
  /** Null until the Anthropic API key exists: roles are stored and wait for scoring. */
  scorer: Scorer | null;
  fetch: FetchLike;
  now?: () => Date;
  boards?: Board[];
  /** Monthly Canada Job Bank open-data CSV; skipped when unset. */
  jobBankCsvUrl?: string | null;
  concurrency?: number;
}

export interface DiscoverReport {
  runId: string;
  fetched: number;
  sourceErrors: { source: string; error: string }[];
  skipped: Record<SkipReason, number>;
  candidates: number;
  filtered: Record<string, number>;
  duplicates: number;
  inserted: number;
  scoring: { batchId: string | null; roles: number; estimatedCostUsd: number; note?: string };
}

export interface RankReport {
  batches: { batchId: string; status: "pending" | "scored"; scored: number; failed: number }[];
  date: string;
  weekday: boolean;
  queued: number;
  carriedOver: number;
  dropped: number;
}

/** A role is scored again later rather than being shown without a score. Fresh roles stay eligible this long. */
export const FRESH_DAYS = 14;

/** A discover run that is still 'running' after this died (the route stops at 60 seconds). */
const STALE_RUN_MS = 10 * 60 * 1000;

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

async function fetchBoard(fetchFn: FetchLike, b: Board): Promise<RawPosting[]> {
  return b.ats === "greenhouse"
    ? fetchGreenhouse(fetchFn, b.token, b.company)
    : b.ats === "lever"
      ? fetchLever(fetchFn, b.token, b.company)
      : fetchAshby(fetchFn, b.token, b.company);
}

async function fetchAll(deps: PipelineDeps) {
  const boards = deps.boards ?? mergeBoards(BOARDS, await deps.store.learnedBoards());
  const errors: DiscoverReport["sourceErrors"] = [];
  const jobs: { name: string; run: () => Promise<RawPosting[]> }[] = boards.map((b) => ({
    name: `${b.ats}:${b.token}`,
    run: () => fetchBoard(deps.fetch, b),
  }));
  if (deps.jobBankCsvUrl) {
    const url = deps.jobBankCsvUrl;
    jobs.push({ name: "job_bank", run: () => fetchJobBank(deps.fetch, url) });
  }
  const results = await mapLimit(jobs, deps.concurrency ?? 4, async (j) => {
    try {
      return await j.run();
    } catch (e) {
      errors.push({ source: j.name, error: e instanceof Error ? e.message : String(e) });
      return [];
    }
  });
  return { postings: results.flat(), errors };
}

/** A HiringCafe find the rules turn down (title or place outside the targets): the Inbox shows it as filtered, not as missing info. */
export class FindRejected extends Error {}

/**
 * A role found on HiringCafe, uploaded by the user or by Muse. HiringCafe's terms allow personal use only (no copying), so the app
 * never reads HiringCafe: it reads the same job from the employer's public board, which is already allowed,
 * and from then on reads that whole board every day.
 */
export async function addHiringCafeFind(
  deps: Pick<PipelineDeps, "store" | "fetch">,
  jobUrl: string,
  row?: FindRow,
  boards = new Map<string, Promise<RawPosting[]>>(),
  by: "user" | "muse" = "user",
): Promise<FindResult> {
  const url = jobUrl.trim();
  const board = boardFromUrl(url);
  let p: RawPosting | undefined;
  if (board) {
    const key = `${board.ats}:${board.token}`;
    if (!boards.has(key)) boards.set(key, fetchBoard(deps.fetch, board));
    const postings = await boards.get(key)!.catch(() => [] as RawPosting[]);
    p =
      postings.find((x) => x.externalId === board.jobId) ??
      postings.find((x) => new URL(x.jdUrl).pathname.split("/").includes(board.jobId));
  }
  // No board, or the board no longer lists it: use what the extract gave us, if it is enough to score.
  if (!p && row?.company && row.title && row.jdText) {
    p = { source: "hiringcafe", externalId: url, company: row.company, title: row.title, locations: row.locations, jdUrl: url, applyUrl: url, jdText: row.jdText };
  }
  if (!p) {
    throw new Error(
      board
        ? `${board.company} no longer lists that job on its board.`
        : row
          ? "Needs a Greenhouse, Lever or Ashby link, or company, title and job description."
          : "Paste the employer's job link (Greenhouse, Lever or Ashby). HiringCafe's Apply button opens it.",
    );
  }
  const c = classifyPosting(p);
  if (c.kind === "skip")
    throw new FindRejected(c.reason === "title_not_target" ? `"${p.title}" is not one of the 7 target roles.` : `"${p.title}" is outside the 10 target places.`);
  const result = await deps.store.addFind({ ...c.candidate, source: "hiringcafe" }, by);
  return { result, company: p.company, title: p.title, filtered: c.candidate.filterReason, location: c.candidate.locationText };
}

export interface FindRow {
  company: string;
  title: string;
  locations: string[];
  jdText: string;
}
export type FindResult = { result: "added" | "promoted" | "exists"; company: string; title: string; filtered: string | null; location?: string };

export const MAX_EXTRACT_ROWS = 500;

/** What happened to one row of an uploaded extract, as the Inbox shows it. */
export interface IntakeRowResult {
  url: string;
  company: string;
  title: string;
  location: string;
  outcome: "added" | "already_had" | "filtered" | "needs_info";
  reason: string;
}

const FILTER_WORDS: Record<string, string> = { pay_below_floor: "Pay below your floor", no_sponsorship: "Rules out sponsorship" };

/**
 * Rows of a HiringCafe extract (CSV or markdown, see src/lib/intake/extract.ts), uploaded by the user or by Muse.
 * Each row goes through addHiringCafeFind, so it gets the same rules and priority. One result per row, never a throw per row.
 */
export async function importFindRows(deps: Pick<PipelineDeps, "store" | "fetch">, rows: ExtractRow[], by: "user" | "muse" = "user"): Promise<IntakeRowResult[]> {
  if (rows.length > MAX_EXTRACT_ROWS) throw new Error(`${rows.length} rows: upload at most ${MAX_EXTRACT_ROWS} at a time.`);
  const boards = new Map<string, Promise<RawPosting[]>>();
  const seen = new Set<string>();
  return mapLimit(rows, 4, async (r): Promise<IntakeRowResult> => {
    const base = { url: r.url, company: r.company, title: r.title, location: r.locations.join("; ") };
    const key = r.url.toLowerCase().replace(/\/+$/, "");
    if (seen.has(key)) return { ...base, outcome: "already_had", reason: "Same link as an earlier row." };
    seen.add(key);
    // Pay written apart from the description still counts toward the pay floor.
    const row: FindRow = { company: r.company, title: r.title, locations: r.locations, jdText: [r.pay && `Pay: ${r.pay}`, r.jdText].filter(Boolean).join("\n") };
    try {
      if (!/^https?:\/\//i.test(r.url)) throw new Error("No job link (http or https).");
      const f = await addHiringCafeFind(deps, r.url, row, boards, by);
      const named = { ...base, company: f.company, title: f.title, location: f.location ?? base.location };
      if (f.result === "exists") return { ...named, outcome: "already_had", reason: "Already in the app." };
      if (f.filtered) return { ...named, outcome: "filtered", reason: FILTER_WORDS[f.filtered] ?? f.filtered.replace(/_/g, " ") };
      return { ...named, outcome: "added", reason: f.result === "promoted" ? "Found by the daily run; moved up." : "Scored and tailored next." };
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      return { ...base, outcome: e instanceof FindRejected ? "filtered" : "needs_info", reason };
    }
  });
}

/** 2 AM run: read feeds, keep target roles, store them, send new ones to the scorer. */
export async function runDiscover(deps: PipelineDeps): Promise<DiscoverReport> {
  const now = deps.now ?? (() => new Date());
  const { store } = deps;
  await store.failStaleRuns(new Date(now().getTime() - STALE_RUN_MS), now());
  let runId: string;
  try {
    runId = await store.startRun(now());
  } catch (e) {
    // Only the one-run-at-a-time rule means another run is going; any other error is a real failure.
    if (!/discovery_runs_one_running/.test((e as Error).message)) throw e;
    return {
      runId: "",
      fetched: 0,
      sourceErrors: [],
      skipped: { title_not_target: 0, geography_out_of_scope: 0 },
      candidates: 0,
      filtered: {},
      duplicates: 0,
      inserted: 0,
      scoring: { batchId: null, roles: 0, estimatedCostUsd: 0, note: "another discover run is still running: skipped" },
    };
  }
  try {
    const { postings, errors } = await fetchAll(deps);

    const skipped: Record<SkipReason, number> = { title_not_target: 0, geography_out_of_scope: 0 };
    const kept: Candidate[] = [];
    for (const p of postings) {
      const c = classifyPosting(p);
      if (c.kind === "skip") skipped[c.reason]++;
      else kept.push(c.candidate);
    }
    const unique = dedupe(kept);
    const existing = await store.findExisting(unique.map((c) => c.jdUrl), unique.map(dedupeKey));
    const fresh = unique.filter((c) => !existing.urls.has(c.jdUrl) && !existing.keys.has(dedupeKey(c)));
    await store.insertRoles(fresh);

    const filtered: Record<string, number> = {};
    for (const c of fresh) if (c.filterReason) filtered[c.filterReason] = (filtered[c.filterReason] ?? 0) + 1;

    const scoring = await sendScoring(deps, now(), runId);
    const report: DiscoverReport = {
      runId,
      fetched: postings.length,
      sourceErrors: errors,
      skipped,
      candidates: kept.length,
      filtered,
      duplicates: kept.length - fresh.length,
      inserted: fresh.length,
      scoring: { batchId: scoring.batchId, roles: scoring.roleIds.length, estimatedCostUsd: scoring.cost, note: scoring.note },
    };
    await store.finishRun(
      runId,
      {
        status: scoring.batchId ? "scoring" : "done",
        stats: { ...report, runId: undefined },
        scoringBatchId: scoring.batchId,
        scoringRoleIds: scoring.roleIds,
        estimatedCostUsd: scoring.cost,
      },
      now(),
    );
    return report;
  } catch (e) {
    await store.finishRun(runId, { status: "failed", error: e instanceof Error ? e.message : String(e) }, now());
    throw e;
  }
}

async function sendScoring(deps: PipelineDeps, now: Date, runId: string) {
  const { store, scorer } = deps;
  const settings = await store.getSettings();
  const none = (note: string) => ({ batchId: null, roleIds: [] as string[], cost: 0, note });
  if (!scorer) return none("no Anthropic API key yet: scoring waits");

  const masters = await store.getMastersText();
  if (!masters.trim()) return none("no master resume filled yet: scoring waits");
  let tasks = await store.rolesToScore(settings.dailyScoringLimit);
  if (!tasks.length) return none("nothing new to score");

  // Stay inside the monthly cap: drop the lowest-priority roles until the worst case fits.
  const spent = await store.monthToDateSpendUsd(now);
  const room = settings.monthlySpendCapUsd - spent;
  while (tasks.length && estimateBatchCost(tasks, masters) > room) {
    tasks = tasks.slice(0, Math.floor(tasks.length * 0.8));
  }
  if (!tasks.length) return none(`monthly cap reached ($${spent.toFixed(2)} of $${settings.monthlySpendCapUsd})`);

  const cost = estimateBatchCost(tasks, masters);
  // Keep the reservation on an uncertain provider result so a retry cannot bill these roles twice.
  await store.reserveScoring(runId, tasks.map((t) => t.roleId), cost);
  const batchId = await scorer.submit(tasks, masters);
  return { batchId, roleIds: tasks.map((t) => t.roleId), cost, note: undefined };
}

/** Reads finished scoring batches into fit scores. */
async function collectScores(deps: PipelineDeps, now: Date): Promise<RankReport["batches"]> {
  const { store, scorer } = deps;
  const batches: RankReport["batches"] = [];
  for (const run of scorer ? await store.pendingRuns() : []) {
    const res = await scorer!.collect(run.batchId);
    if (res.status === "pending") {
      batches.push({ batchId: run.batchId, status: "pending", scored: 0, failed: 0 });
      continue;
    }
    await store.saveScores(res, res.model, scorer!.promptVersion);
    await store.finishRun(run.id, { status: "done" }, now);
    batches.push({ batchId: run.batchId, status: "scored", scored: res.results.length, failed: res.failedRoleIds.length });
  }
  return batches;
}

/**
 * Right after an upload: send the new roles to the scorer without reading every board (that is the 2 AM run's job).
 * Same one-run-at-a-time rule and monthly cap as the daily run.
 */
export async function runScoreNow(deps: PipelineDeps): Promise<{ batchId: string | null; roles: number; note?: string }> {
  const now = deps.now ?? (() => new Date());
  await deps.store.failStaleRuns(new Date(now().getTime() - STALE_RUN_MS), now());
  let runId: string;
  try {
    runId = await deps.store.startRun(now());
  } catch (e) {
    if (!/discovery_runs_one_running/.test((e as Error).message)) throw e;
    return { batchId: null, roles: 0, note: "another run is going: these roles are scored with it" };
  }
  try {
    const s = await sendScoring(deps, now(), runId);
    await deps.store.finishRun(runId, { status: s.batchId ? "scoring" : "done", stats: { upload: true, note: s.note }, scoringBatchId: s.batchId, scoringRoleIds: s.roleIds, estimatedCostUsd: s.cost }, now());
    return { batchId: s.batchId, roles: s.roleIds.length, note: s.note };
  } catch (e) {
    await deps.store.finishRun(runId, { status: "failed", error: e instanceof Error ? e.message : String(e) }, now());
    throw e;
  }
}

/**
 * Every few minutes after an upload: collect finished scores and add scored uploads that pass the fit line to today's
 * queue, after what is there, so they get tailored today instead of tomorrow. Before today's queue exists the 6 AM run
 * builds it with them first.
 */
/** Collect finished upload scores without queueing anything (the collector while the schedule is paused). */
export const collectUploadScores = (deps: PipelineDeps) => collectScores(deps, (deps.now ?? (() => new Date()))());

export async function queueFinds(deps: PipelineDeps): Promise<{ batches: RankReport["batches"]; queued: number }> {
  const now = (deps.now ?? (() => new Date()))();
  const batches = await collectScores(deps, now);
  const { date } = pacificDate(now);
  if (!(await deps.store.hasQueue(date))) return { batches, queued: 0 };
  const settings = await deps.store.getSettings();
  const state = await deps.store.queueState(date, new Date(now.getTime() - FRESH_DAYS * 86_400_000));
  const finds = state.fresh.filter((c) => c.priority && passesFitLine(c.geography, c.score, settings.nonUsMinFitScore));
  if (!finds.length) return { batches, queued: 0 };
  const after = await deps.store.maxQueueRank(date);
  await deps.store.applyQueue(date, { queue: finds.map((c, i) => ({ roleId: c.roleId, rank: after + i + 1, carriedOver: false })), dropped: [] });
  return { batches, queued: finds.length };
}

/** 6 AM run: read finished scoring batches, then build today's review queue (weekdays only). */
export async function runRank(deps: PipelineDeps): Promise<RankReport> {
  const now = (deps.now ?? (() => new Date()))();
  const { store } = deps;
  const batches = await collectScores(deps, now);

  const { date, weekday } = pacificDate(now);
  if (!weekday || (await store.hasQueue(date))) {
    return { batches, date, weekday, queued: 0, carriedOver: 0, dropped: 0 };
  }

  const settings = await store.getSettings();
  const freshSince = new Date(now.getTime() - FRESH_DAYS * 86_400_000);
  const state = await store.queueState(date, freshSince);
  const out = selectDailyQueue(state, settings);
  await store.applyQueue(date, out);
  return {
    batches,
    date,
    weekday,
    queued: out.queue.length,
    carriedOver: out.queue.filter((q) => q.carriedOver).length,
    dropped: out.dropped.length,
  };
}
