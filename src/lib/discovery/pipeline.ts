import { BOARDS, boardFromUrl, mergeBoards, type Board } from "./boards";
import { classifyPosting, dedupe, dedupeKey } from "./filters";
import { estimateBatchCost, type Scorer } from "./scorer";
import { pacificDate, selectDailyQueue } from "./select";
import { fetchAshby } from "./sources/ashby";
import { fetchGreenhouse } from "./sources/greenhouse";
import { fetchJobBank, parseCsv } from "./sources/jobbank";
import { fetchLever } from "./sources/lever";
import type { DiscoveryStore } from "./store";
import type { Candidate, FetchLike, RawPosting, SkipReason } from "./types";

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

/**
 * A role the user found on HiringCafe. HiringCafe's terms allow personal use only (no copying), so the app
 * never reads HiringCafe: it reads the same job from the employer's public board, which is already allowed,
 * and from then on reads that whole board every day.
 */
export async function addHiringCafeFind(deps: Pick<PipelineDeps, "store" | "fetch">, jobUrl: string, row?: FindRow, boards = new Map<string, Promise<RawPosting[]>>()): Promise<FindResult> {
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
  // No board, or the board no longer lists it: use what the user gave us, if it is enough to score.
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
    throw new Error(c.reason === "title_not_target" ? `"${p.title}" is not one of the 7 target roles.` : `"${p.title}" is outside the 10 target places.`);
  const result = await deps.store.addFind({ ...c.candidate, source: "hiringcafe" });
  return { result, company: p.company, title: p.title, filtered: c.candidate.filterReason };
}

export interface FindRow {
  company: string;
  title: string;
  locations: string[];
  jdText: string;
}
export type FindResult = { result: "added" | "promoted" | "exists"; company: string; title: string; filtered: string | null };

const CSV_COLUMNS: Record<keyof FindRow | "url", string[]> = {
  url: ["url", "job url", "job link", "link", "apply url", "apply link", "application url", "job posting url", "posting url"],
  company: ["company", "company name", "employer", "organization"],
  title: ["title", "job title", "position", "role", "job"],
  locations: ["location", "locations", "job location", "city", "workplace"],
  jdText: ["description", "job description", "jd", "jd text", "details"],
};
export const MAX_CSV_ROWS = 100;

/**
 * Roles Saran exported from HiringCafe himself, one per row. Header names are matched loosely (see CSV_COLUMNS);
 * only a job link is required. Each row goes through addHiringCafeFind, so it gets the same rules and priority.
 */
export async function importHiringCafeCsv(deps: Pick<PipelineDeps, "store" | "fetch">, csv: string) {
  const [header, ...rows] = parseCsv(csv);
  const norm = (header ?? []).map((h) => h.toLowerCase().replace(/[_\s]+/g, " ").trim());
  const col = Object.fromEntries(Object.entries(CSV_COLUMNS).map(([k, names]) => [k, norm.findIndex((h) => names.includes(h))])) as Record<keyof typeof CSV_COLUMNS, number>;
  if (col.url < 0) throw new Error(`No job link column. Name one column "url" (also read: ${CSV_COLUMNS.url.slice(1, 4).join(", ")}).`);
  if (rows.length > MAX_CSV_ROWS) throw new Error(`${rows.length} rows: upload at most ${MAX_CSV_ROWS} at a time.`);
  const get = (r: string[], k: keyof typeof CSV_COLUMNS) => (col[k] >= 0 ? (r[col[k]] ?? "").trim() : "");
  const boards = new Map<string, Promise<RawPosting[]>>();
  const seen = new Set<string>();
  return mapLimit(rows, 4, async (r) => {
    const url = get(r, "url");
    if (seen.has(url)) return { url, company: get(r, "company"), title: get(r, "title"), error: "Same link as an earlier row." };
    seen.add(url);
    const row: FindRow = { company: get(r, "company"), title: get(r, "title"), locations: get(r, "locations").split(/\s*[;|]\s*/).filter(Boolean), jdText: get(r, "jdText") };
    try {
      if (!/^https?:\/\//i.test(url)) throw new Error("No job link (http or https).");
      return { url, ...(await addHiringCafeFind(deps, url, row, boards)) };
    } catch (e) {
      return { url, company: row.company, title: row.title, error: e instanceof Error ? e.message : String(e) };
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

/** 6 AM run: read finished scoring batches, then build today's review queue (weekdays only). */
export async function runRank(deps: PipelineDeps): Promise<RankReport> {
  const now = (deps.now ?? (() => new Date()))();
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
