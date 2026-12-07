/**
 * Tailor resumes on this machine, without Supabase: reads the template and
 * masters from files, tailors each job, runs the same grounding checks and
 * writes one folder per role:
 *
 *   <out>/<role>/Saran_Ravindranath_Resume.pdf   the file to upload (generic name)
 *   <out>/<role>/resume-with-sources.md         every line tagged with its master lines
 *   <out>/<role>/why-company.md                 "Why <company>?" draft
 *   <out>/<role>/report.json                    errors, flags to confirm, gaps, cost
 *
 * Usage:
 *   npx tsx scripts/tailor-local.ts --sources sources.json --jobs jobs.json --out out/ [--mode mock|live]
 *
 * sources.json: { "template": "path.txt", "masters": [{ "slot": 2, "path": "...", "precedence": 1,
 *                 "flagSoleFacts": false, "noNumbers": false, "label": "..." }, ...] }
 * jobs.json:    [{ "id": "coinbase-sr-pm-risk", "company": "Coinbase", "title": "...",
 *                  "geography": "usa", "jd": "path/to/jd.md" }, ...]
 *
 * --mode live calls the Anthropic API (one request per role, not a batch) and
 * needs ANTHROPIC_API_KEY. It spends real money: about $0.05 per US role.
 * Default is mock (no API calls). Nothing here submits anything anywhere.
 *
 * Model test set (testing strategy item 7): run it live on the golden jobs before any prompt or
 * validator change. It ends with the first-try fact-check pass rate (PRD target 60%) and the error
 * codes behind first-try failures, also saved as <out>/eval-summary.json.
 */
import Anthropic from "@anthropic-ai/sdk";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Geography } from "../src/lib/domain";
import { costUsd, type Usage } from "../src/lib/discovery/scorer";
import { jobMessage, systemBlocks, type TailorJob } from "../src/lib/tailoring/prompt";
import { renderMarkdown, renderPdf, whyCompanyText } from "../src/lib/tailoring/render";
import { isTailoredOutput, TAILOR_SCHEMA, type TailoredOutput } from "../src/lib/tailoring/schema";
import { buildBank, type MasterInput, type SourceBank } from "../src/lib/tailoring/sources";
import { mockOutput, modelFor } from "../src/lib/tailoring/tailorer";
import { validateOutput } from "../src/lib/tailoring/validate";

const arg = (name: string, dflt?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? process.argv[i + 1] : dflt;
  if (v === undefined) throw new Error(`missing --${name}`);
  return v;
};

interface SourcesFile {
  template: string;
  masters: (Omit<MasterInput, "text"> & { path: string })[];
}
interface JobFile {
  id: string;
  company: string;
  title: string;
  geography: Geography;
  jd: string;
}

async function live(client: Anthropic, bank: SourceBank, job: TailorJob, model: string) {
  const msg = await client.messages.create({
    model,
    max_tokens: 16000,
    thinking: { type: "adaptive" },
    output_config: { effort: "medium", format: { type: "json_schema", schema: TAILOR_SCHEMA } },
    system: systemBlocks(bank),
    messages: [{ role: "user", content: jobMessage(job) }],
  });
  const usage: Usage = {
    inputTokens: msg.usage.input_tokens,
    cacheWriteTokens: msg.usage.cache_creation_input_tokens ?? 0,
    cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
    outputTokens: msg.usage.output_tokens,
  };
  const text = msg.content.find((b) => b.type === "text");
  let out: unknown = null;
  if (msg.stop_reason === "end_turn" && text && text.type === "text") out = JSON.parse(text.text);
  return { output: isTailoredOutput(out) ? out : null, cost: costUsd(model, usage, false), stop: msg.stop_reason };
}

async function main() {
  const sourcesPath = resolve(arg("sources"));
  const base = dirname(sourcesPath);
  const src = JSON.parse(readFileSync(sourcesPath, "utf8")) as SourcesFile;
  const at = (p: string) => resolve(base, p);
  const bank = buildBank(
    readFileSync(at(src.template), "utf8"),
    src.masters.map((m) => ({ ...m, text: readFileSync(at(m.path), "utf8") })),
  );
  const jobsPath = resolve(arg("jobs"));
  const jobs = JSON.parse(readFileSync(jobsPath, "utf8")) as JobFile[];
  const outDir = resolve(arg("out"));
  const mode = arg("mode", "mock");
  const client = mode === "live" ? new Anthropic() : null;
  let total = 0;
  const firstTry: { id: string; ok: boolean; codes: string[] }[] = [];

  for (const j of jobs) {
    const jdText = readFileSync(resolve(dirname(jobsPath), j.jd), "utf8");
    const model = modelFor(j.geography);
    const job: TailorJob = { roleId: j.id, company: j.company, title: j.title, jdText };
    let output: TailoredOutput | null = null;
    let report = null;
    let cost = 0;
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (client) {
        const r = await live(client, bank, job, model);
        cost += r.cost;
        output = r.output;
        if (!output) {
          job.previousErrors = [`no usable reply (stop reason ${r.stop})`];
          continue;
        }
      } else {
        output = mockOutput(bank, job);
      }
      report = validateOutput(bank, output, jdText);
      if (attempt === 1) firstTry.push({ id: j.id, ok: report.ok, codes: report.errors.map((e) => e.code) });
      if (report.ok) break;
      job.previousErrors = report.errors.map((e) => `${e.path}: ${e.message}`);
    }
    total += cost;
    const dir = join(outDir, j.id);
    mkdirSync(dir, { recursive: true });
    if (!output || !report) {
      writeFileSync(join(dir, "report.json"), JSON.stringify({ ok: false, errors: job.previousErrors, cost }, null, 2));
      console.log(`${j.id}: FAILED (${job.previousErrors?.[0]})`);
      continue;
    }
    if (report.dropWhy) output = { ...output, why_company: [] };
    const pdf = await renderPdf(bank, output);
    if (report.ok && pdf.fits) writeFileSync(join(dir, bank.template.fileName), pdf.pdf);
    writeFileSync(join(dir, "resume-with-sources.md"), renderMarkdown(bank, output, true));
    writeFileSync(join(dir, "why-company.md"), `# Why ${j.company}?\n\n${whyCompanyText(output)}\n`);
    writeFileSync(
      join(dir, "report.json"),
      JSON.stringify({ ...report, ok: report.ok && pdf.fits, model, pages: pdf.pages, fontSize: pdf.fontSize, cost, gaps: output.gaps }, null, 2),
    );
    console.log(
      `${j.id}: ${report.ok && pdf.fits ? "ok" : "REJECTED"} | ${model} | ${pdf.pages} pages | ${report.errors.length} errors | ${report.flags.length} to confirm | ${output.gaps.length} gaps | $${cost.toFixed(3)}`,
    );
  }
  console.log(`total cost $${total.toFixed(3)}`);
  const passed = firstTry.filter((f) => f.ok).length;
  const codes: Record<string, number> = {};
  for (const c of firstTry.flatMap((f) => f.codes)) codes[c] = (codes[c] ?? 0) + 1;
  console.log(`first try passed ${passed} of ${firstTry.length} (target 60%) | first-try errors: ${JSON.stringify(codes)}`);
  writeFileSync(join(outDir, "eval-summary.json"), JSON.stringify({ firstTryPassed: passed, firstTries: firstTry.length, codes, roles: firstTry, cost: total }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
