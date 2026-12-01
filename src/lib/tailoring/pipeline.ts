/**
 * Daily tailoring, after the rank run builds the review queue:
 *   submit  - tailor every queued role that has no resume yet, in one batch,
 *             within the monthly cap ($75 throttle: US only past it; $90 stop);
 *   collect - when the batch ends, check every line against the masters,
 *             render the 2-page PDF and store it for the user's review.
 * Nothing here approves a resume or submits an application: the user does both.
 */
import { US_GEOGRAPHIES } from "../domain";
import { resumeLines, type Cite, type TailoredOutput } from "./schema";
import { buildBank, parseRef, resolveRef, type SourceBank } from "./sources";
import type { SavedLine, TailoringStore } from "./store";
import { estimateTailorCost, modelFor, type Tailorer, type TailorRequest } from "./tailorer";
import { renderMarkdown, renderPdf, whyCompanyText } from "./render";
import { validateOutput } from "./validate";

export const MAX_ATTEMPTS = 2;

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

export async function runTailorSubmit(deps: TailorDeps): Promise<SubmitSummary> {
  const now = deps.now?.() ?? new Date();
  if (!deps.tailorer) return { status: "skipped", reason: "ANTHROPIC_API_KEY is not set" };
  const sources = await deps.store.getSources();
  if (!sources) return { status: "skipped", reason: "load the resume template and at least one master first" };
  const bank = buildBank(sources.templateText, sources.masters);
  const settings = await deps.store.getSettings();
  const tasks = await deps.store.rolesToTailor(settings.dailyTailoringLimit, MAX_ATTEMPTS);
  if (tasks.length === 0) return { status: "nothing_to_do" };

  let spend = await deps.store.monthToDateSpendUsd(now);
  const picked: (TailorRequest & { attempt: number })[] = [];
  let held = 0;
  for (const t of tasks) {
    const req = { ...t, model: modelFor(t.geography) };
    const est = estimateTailorCost(req, bank);
    const us = !!t.geography && US_GEOGRAPHIES.includes(t.geography);
    const limit = us ? settings.monthlySpendCapUsd : Math.min(settings.tailoringThrottleUsd, settings.monthlySpendCapUsd);
    if (spend + est > limit) {
      held++;
      continue;
    }
    spend += est;
    picked.push(req);
  }
  if (picked.length === 0) return { status: "skipped", reason: "monthly AI spend cap reached", heldForBudget: held };

  const batchId = await deps.tailorer.submit(picked, bank);
  await deps.store.startJobs(batchId, picked.map((p) => ({ roleId: p.roleId, model: p.model, attempt: p.attempt })), now);
  const est = picked.reduce((s, p) => s + estimateTailorCost(p, bank), 0);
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
}

export async function runTailorCollect(deps: TailorDeps): Promise<CollectSummary> {
  const now = deps.now?.() ?? new Date();
  const sum: CollectSummary = { batches: 0, pending: 0, saved: 0, invalid: 0, failed: 0, costUsd: 0 };
  if (!deps.tailorer) return sum;
  const batchIds = await deps.store.pendingBatchIds();
  if (batchIds.length === 0) return sum;
  const sources = await deps.store.getSources();
  if (!sources) return sum;
  const bank = buildBank(sources.templateText, sources.masters);

  for (const batchId of batchIds) {
    sum.batches++;
    const res = await deps.tailorer.collect(batchId);
    if (res.status === "pending") {
      sum.pending++;
      continue;
    }
    await deps.store.logUsage(res.results.map((r) => ({ roleId: r.roleId, model: r.model, usage: r.usage, costUsd: r.costUsd })));
    for (const r of res.results) {
      sum.costUsd += r.costUsd;
      if (!r.output) {
        sum.failed++;
        await deps.store.finishJob(batchId, r.roleId, { status: "failed", errors: [r.error ?? "no output"] }, now);
        continue;
      }
      const report = validateOutput(bank, r.output, await deps.store.jdText(r.roleId));
      const errors = report.errors.map((e) => `${e.path}: ${e.message}`);
      let pdf = null;
      if (report.ok) {
        pdf = await renderPdf(bank, r.output);
        if (!pdf.fits) errors.push(`too long: ${pdf.pages} pages at the smallest font; cut about ${Math.round(report.wordCount * 0.15)} words`);
      }
      if (errors.length > 0 || !pdf) {
        sum.invalid++;
        await deps.store.finishJob(batchId, r.roleId, { status: "invalid", errors }, now);
        continue;
      }
      const flagged = new Set(report.flags.map((f) => f.path));
      const id = await deps.store.saveResume({
        roleId: r.roleId,
        model: r.model,
        promptVersion: deps.tailorer.promptVersion,
        output: r.output,
        markdown: renderMarkdown(bank, r.output, false),
        markdownTagged: renderMarkdown(bank, r.output, true),
        fileName: bank.template.fileName,
        pdf: pdf.pdf,
        pdfSha256: pdf.sha256,
        pageCount: pdf.pages,
        fontSize: pdf.fontSize,
        gaps: r.output.gaps,
        whyCompany: whyCompanyText(r.output),
        report,
        lines: toSavedLines(bank, r.output, flagged),
        costUsd: r.costUsd,
      });
      sum.saved++;
      await deps.store.finishJob(batchId, r.roleId, { status: "done", tailoredResumeId: id }, now);
    }
  }
  sum.costUsd = Number(sum.costUsd.toFixed(5));
  return sum;
}

/** For callers that want to show a citation's source text (review screen). */
export const citedText = resolveRef;
