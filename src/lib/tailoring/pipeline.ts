/**
 * Daily tailoring, after the rank run builds the review queue:
 *   submit  - tailor every queued role that has no resume yet, in one batch,
 *             within the monthly cap ($75 throttle: US only past it; $90 stop);
 *   collect - when the batch ends, check every line against the masters,
 *             render the PDF (3 pages at most) and store it for the user's review.
 * Nothing here approves a resume or submits an application: the user does both.
 */
import { US_GEOGRAPHIES } from "../domain";
import { resumeLines, type Cite, type TailoredOutput } from "./schema";
import { bankForOutput, buildBank, leadSlot, parseRef, resolveRef, trackFor, type SourceBank } from "./sources";
import type { JobPatch, SavedLine, TailoringStore } from "./store";
import { DEFAULT_ROUTES, routeFor, type Matrix } from "../ai/matrix";
import type { AiProvider } from "../gemini";
import { estimateTailorCost, type Tailorer, type TailorRequest, type TailorResult } from "./tailorer";
import { renderDocx, renderMarkdown, renderPdf, whyCompanyText } from "./render";
import { validateOutput } from "./validate";

export const MAX_ATTEMPTS = 2;
const NO_USAGE = { inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0 };

/** Batch id of jobs recorded but not sent yet: `reserved:<ISO time>:<random>`. */
const RESERVED = "reserved:";
/** A run that died between reserving and sending: after this, its roles are freed for the next run. */
const RESERVATION_MS = 15 * 60 * 1000;

export interface TailorDeps {
  store: TailoringStore;
  tailorer: Tailorer | null;
  now?: () => Date;
}

export interface SubmitSummary {
  status: "submitted" | "nothing_to_do" | "skipped";
  reason?: string;
  batchId?: string;
  roles?: number;
  heldForBudget?: number;
  estimatedCostUsd?: number;
}

/**
 * Retry now (a person pressed it): roles that used both tries get a fresh start, so the next submit sends them again.
 * The crons never call this, so failing roles can't spend money on their own. Returns how many were reset.
 */
export async function resetStuckRoles(deps: TailorDeps): Promise<number> {
  const stuck = await deps.store.stuckRoles(MAX_ATTEMPTS);
  await deps.store.clearFailedTries(stuck.map((s) => s.roleId));
  return stuck.length;
}

/**
 * Stop (a person pressed it): cancel every batch still out. Requests not yet started never run and cost nothing;
 * resumes already written still land on the next collect. Returns how many batches were stopped.
 */
export async function stopTailoring(deps: TailorDeps): Promise<number> {
  let stopped = 0;
  for (const id of await deps.store.pendingBatchIds()) {
    if (id.startsWith(RESERVED)) await deps.store.dropBatch(id);
    else if (deps.tailorer?.cancel) await deps.tailorer.cancel(id);
    else continue;
    stopped++;
  }
  return stopped;
}

/**
 * `only`: send just these roles (Tailor again); `pin` sends them to that provider instead of the one Settings picks for
 * their region. The daily limit and cap still apply.
 */
export async function runTailorSubmit(deps: TailorDeps, only?: string[], pin?: AiProvider): Promise<SubmitSummary> {
  const now = deps.now?.() ?? new Date();
  if (!deps.tailorer) return { status: "skipped", reason: "ANTHROPIC_API_KEY is not set" };
  const sources = await deps.store.getSources();
  if (!sources) return { status: "skipped", reason: "load the resume template and at least one master first" };
  const settings = await deps.store.getSettings();
  if (settings.dailyTailoringLimit <= 0) return { status: "nothing_to_do" };
  const tasks = (await deps.store.rolesToTailor(only ? 500 : settings.dailyTailoringLimit, MAX_ATTEMPTS)).filter((t) => !only || only.includes(t.roleId)).slice(0, settings.dailyTailoringLimit);
  if (tasks.length === 0) return { status: "nothing_to_do" };

  let spend = await deps.store.monthToDateSpendUsd(now);
  const picked: (TailorRequest & { attempt: number; est: number; lead?: number })[] = [];
  let held = 0;
  const matrix = { tailor: settings.routes ?? DEFAULT_ROUTES } as Matrix;
  for (const t of tasks) {
    const req = { ...t, ...routeFor(matrix, "tailor", t.geography, pin), instructions: settings.instructions };
    const lead = leadSlot(sources.masters, trackFor(t.title));
    const est = estimateTailorCost(req, buildBank(sources.templateText, sources.masters, lead), settings.prompt?.text);
    const us = !!t.geography && US_GEOGRAPHIES.includes(t.geography);
    const limit = us ? settings.monthlySpendCapUsd : Math.min(settings.tailoringThrottleUsd, settings.monthlySpendCapUsd);
    if (spend + est > limit) {
      held++;
      continue;
    }
    spend += est;
    picked.push({ ...req, est, lead });
  }
  if (picked.length === 0) return { status: "skipped", reason: "monthly AI spend cap reached", heldForBudget: held };

  // One batch per lead master and route: the cached prompt names the lead, and a batch goes to one provider.
  // Claude takes a model per request; Gemini and OpenAI one per batch, so their picked models split batches too.
  const groups = new Map<string, typeof picked>();
  for (const p of picked) {
    const k = `${p.lead}|${p.route?.provider}|${p.route?.provider === "claude" ? "" : (p.route?.model ?? "")}`;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  const batchIds: string[] = [];
  for (const group of groups.values()) {
    const lead = group[0].lead;
    // Record the jobs before sending, under a reservation id: a second run that overlaps this one
    // (a cron retry) is refused here, by the unique role + attempt, before it pays for a batch.
    const reservation = `${RESERVED}${now.toISOString()}:${Math.random().toString(36).slice(2)}`;
    try {
      const promptVersion = settings.prompt?.version ?? deps.tailorer.promptVersion;
      await deps.store.startJobs(reservation, group.map((p) => ({ roleId: p.roleId, model: p.model, attempt: p.attempt, estimatedCostUsd: p.est, promptVersion })), now);
    } catch (e) {
      // Only the role + attempt conflict means another run has them; any other error is a real failure.
      if (!/tailoring_jobs_role_attempt_unique/.test((e as Error).message)) throw e;
      if (batchIds.length) continue;
      return { status: "skipped", reason: "another tailor run is already sending these roles" };
    }
    try {
      batchIds.push(await deps.tailorer.submit(group, buildBank(sources.templateText, sources.masters, lead), settings.prompt?.text));
    } catch (e) {
      await deps.store.dropBatch(reservation);
      throw e;
    }
    await deps.store.renameBatch(reservation, batchIds[batchIds.length - 1]);
  }
  const batchId = batchIds.join(",");
  const est = picked.reduce((s, p) => s + p.est, 0);
  return { status: "submitted", batchId, roles: picked.length, heldForBudget: held, estimatedCostUsd: Number(est.toFixed(4)) };
}

/** One stored row per resume line; the first citation also fills the original columns. */
export function toSavedLines(bank: SourceBank, o: TailoredOutput, flagged: Set<string>): SavedLine[] {
  const counters = new Map<string, number>();
  return resumeLines(o).map(({ path, section, line }) => {
    const position = counters.get(section) ?? 0;
    counters.set(section, position + 1);
    const cites = line.cites.map((c: Cite) => ({ ref: c.ref, quote: c.quote, slot: Number(parseRef(c.ref)!.master.slice(1)) }));
    const first = cites[0];
    return {
      section,
      position,
      text: line.text,
      masterSlot: first.slot,
      masterLine: parseRef(first.ref)!.loc,
      excerpt: first.quote,
      cites,
      needsConfirmation: flagged.has(path),
    };
  });
}

export interface CollectSummary {
  batches: number;
  pending: number;
  saved: number;
  invalid: number;
  failed: number;
  costUsd: number;
  /** Results that could not be stored this run (they stay pending and are retried). */
  errors: string[];
  /** Each finished batch's own results, so they can be added to the run that sent it. */
  byBatch: BatchResult[];
}

export interface BatchResult {
  batchId: string;
  saved: number;
  invalid: number;
  failed: number;
  costUsd: number;
  /** "Company · Title" of the roles that failed or failed the checks. */
  failedRoles: string[];
}

async function processResult(deps: TailorDeps, bank: SourceBank, r: TailorResult, minSupport: number, promptVersion: string): Promise<JobPatch> {
  // Saved on an earlier run that stopped before closing the job: close it, don't save again.
  const existing = await deps.store.resumeIdFor(r.roleId);
  if (existing) return { status: "done", tailoredResumeId: existing };
  // "api: " marks a provider failure, so a retired try can still be told apart from a fact-check miss.
  // Stopped by the person: set aside, so it doesn't use up one of the role's two tries.
  if (!r.output && /^batch canceled/.test(r.error ?? "")) return { status: "retired", errors: ["stopped before it was written"] };
  if (!r.output) return { status: "failed", errors: [`api: ${r.error ?? "no output"}`] };
  const report = validateOutput(bank, r.output, await deps.store.jdText(r.roleId), minSupport);
  const errors = report.errors.map((e) => `${e.path}: ${e.message}`);
  if (!report.ok) return { status: "invalid", errors };
  // An ungrounded why-company answer is left out of everything saved, not just the answer field.
  const draft = report.dropWhy ? { ...r.output, why_company: [] } : r.output;
  const pdf = await renderPdf(bank, draft);
  if (!pdf.fits) {
    return { status: "invalid", errors: [`too long: ${pdf.layout.pages} pages; the limit is 3. Cut about ${Math.round(report.wordCount * (1 - 3 / pdf.layout.pages))} words per the 3C cut order`] };
  }
  // Section H travels with the resume so Review can show it.
  const out = { ...draft, layout: pdf.layout };
  const flagged = new Set(report.flags.map((f) => f.path));
  const id = await deps.store.saveResume({
    roleId: r.roleId,
    model: r.model,
    promptVersion,
    output: out,
    markdown: renderMarkdown(bank, out, false),
    markdownTagged: renderMarkdown(bank, out, true),
    fileName: bank.template.fileName,
    pdf: pdf.pdf,
    docx: await renderDocx(bank, out, pdf.fontSize),
    pdfSha256: pdf.sha256,
    pageCount: pdf.pages,
    fontSize: pdf.fontSize,
    gaps: out.gaps,
    whyCompany: whyCompanyText(out),
    report,
    lines: toSavedLines(bank, out, flagged),
    costUsd: r.costUsd,
  });
  return { status: "done", tailoredResumeId: id };
}

export async function runTailorCollect(deps: TailorDeps): Promise<CollectSummary> {
  const now = deps.now?.() ?? new Date();
  const sum: CollectSummary = { batches: 0, pending: 0, saved: 0, invalid: 0, failed: 0, costUsd: 0, errors: [], byBatch: [] };
  if (!deps.tailorer) return sum;
  const batchIds = await deps.store.pendingBatchIds();
  if (batchIds.length === 0) return sum;
  const sources = await deps.store.getSources();
  if (!sources) return sum;
  const { factCheckMinSupport } = await deps.store.getSettings();

  for (const batchId of batchIds) {
    if (batchId.startsWith(RESERVED)) {
      // Not sent (yet). Free the roles if the run that reserved them died before sending.
      const at = Date.parse(batchId.slice(RESERVED.length, batchId.lastIndexOf(":")));
      if (!(now.getTime() - at < RESERVATION_MS)) await deps.store.dropBatch(batchId);
      continue;
    }
    sum.batches++;
    const res = await deps.tailorer.collect(batchId);
    if (res.status === "pending") {
      sum.pending++;
      continue;
    }
    // Only results still pending: a rerun after a crash or timeout never logs cost or saves a resume twice.
    const pending = await deps.store.pendingRoleIds(batchId);
    // A batch that failed as a whole (Gemini can) returns no result for some roles: fail those, so they retry.
    const missing = [...pending].filter((id) => !res.results.some((x) => x.roleId === id));
    const results = [...res.results, ...missing.map((roleId) => ({ roleId, model: "", output: null, error: "no result in the batch", usage: NO_USAGE, costUsd: 0 }))];
    const b: BatchResult = { batchId, saved: 0, invalid: 0, failed: 0, costUsd: 0, failedRoles: [] };
    const promptVersion = (await deps.store.batchPromptVersion(batchId)) ?? deps.tailorer.promptVersion;
    const bad: string[] = [];
    for (const r of results.filter((x) => pending.has(x.roleId))) {
      // Another collector (the 5-minute job, Collect now, an open Review page) may be on this batch too: one saves each result.
      if (!(await deps.store.claimJob(batchId, r.roleId, now))) continue;
      try {
        const bank = bankForOutput(sources.templateText, sources.masters, r.output?.experience?.[0]);
        const patch = await processResult(deps, bank, r, factCheckMinSupport, promptVersion);
        // Cost is logged in the same step that closes the job, so it is counted once.
        await deps.store.logUsage([{ roleId: r.roleId, model: r.model, usage: r.usage, costUsd: r.costUsd }]);
        await deps.store.finishJob(batchId, r.roleId, patch, now);
        b.costUsd += r.costUsd;
        if (patch.status === "done") b.saved++;
        else {
          bad.push(r.roleId);
          if (patch.status === "invalid") b.invalid++;
          else b.failed++;
        }
      } catch (e) {
        // Leave this job pending; the next run picks it up. Other results carry on.
        sum.errors.push(`${r.roleId}: ${(e as Error).message}`);
        await deps.store.releaseJob(batchId, r.roleId).catch(() => undefined);
      }
    }
    const names = await deps.store.roleNames(bad);
    b.failedRoles = bad.map((id) => names.get(id) ?? id);
    b.costUsd = Number(b.costUsd.toFixed(5));
    sum.saved += b.saved;
    sum.invalid += b.invalid;
    sum.failed += b.failed;
    sum.costUsd += b.costUsd;
    sum.byBatch.push(b);
  }
  sum.costUsd = Number(sum.costUsd.toFixed(5));
  return sum;
}

/** For callers that want to show a citation's source text (review screen). */
export const citedText = resolveRef;
