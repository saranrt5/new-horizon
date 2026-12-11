import Anthropic from "@anthropic-ai/sdk";
import { MODELS, US_GEOGRAPHIES, type Geography, type TailorModel } from "../domain";
import { costUsd, estimateTokens, type Usage } from "../discovery/scorer";
import { jobMessage, RULES, systemBlocks, TAILOR_PROMPT_VERSION, type TailorJob } from "./prompt";
import { isTailoredOutput, parseJsonReply, type Line, type TailoredOutput } from "./schema";
import { bankForPrompt, norm, type SourceBank } from "./sources";

/** US roles and every other geography each get their own model: Saran's pick in Settings, else Sonnet 5.5 / Haiku 5.5. */
export function modelFor(geography: Geography | null, picked: { us?: TailorModel; other?: TailorModel } = {}): string {
  return geography && US_GEOGRAPHIES.includes(geography) ? (picked.us ?? MODELS.us) : (picked.other ?? MODELS.otherGeos);
}

/** Batch price of one typical resume (cached prompt + masters, a JD, a reply with thinking), shown next to each model in Settings. */
export const typicalResumeUsd = (model: string) =>
  costUsd(model, { inputTokens: 3000, cacheWriteTokens: 0, cacheReadTokens: 12000, outputTokens: 8000 }, true);

export interface TailorRequest extends TailorJob {
  model: string;
}

export interface TailorResult {
  roleId: string;
  model: string;
  output: TailoredOutput | null;
  /** Why output is null (refusal, cut off, bad JSON, API error). */
  error?: string;
  usage: Usage;
  costUsd: number;
}

export type TailorCollect = { status: "pending" } | { status: "done"; results: TailorResult[] };

export interface Tailorer {
  readonly promptVersion: string;
  /** `prompt`: the compiled tailoring prompt (Settings); the built-in one when left out. */
  submit(requests: TailorRequest[], bank: SourceBank, prompt?: string): Promise<string>;
  collect(batchId: string): Promise<TailorCollect>;
  /** Live count of finished requests in a batch, where the provider reports it (Claude does); null when it can't say. */
  progress?(batchId: string): Promise<BatchProgress | null>;
  /** Stop a batch: requests not yet started never run; finished ones still come back from collect. */
  cancel?(batchId: string): Promise<void>;
}

export interface BatchProgress {
  done: number;
  failed: number;
  total: number;
  ended: boolean;
}

/** Output ceiling per request (thinking + the JSON reply + scorecard). 32000 cut 9 of 23 replies off on 12-11. The cap check budgets for all of it. */
export const MAX_OUTPUT_TOKENS = 64000;

/**
 * Worst-case cost of one tailoring request, for the cap check: the cached
 * prefix (rules + masters) priced as a cache write, and the full output ceiling.
 */
export function estimateTailorCost(req: TailorRequest, bank: SourceBank, prompt?: string): number {
  const prefix = estimateTokens(prompt ?? RULES) + estimateTokens(bankForPrompt(bank));
  const input = estimateTokens(req.jdText) + 300 + (req.previousErrors?.length ? 1500 : 0);
  return costUsd(req.model, { inputTokens: input, cacheWriteTokens: prefix, cacheReadTokens: 0, outputTokens: MAX_OUTPUT_TOKENS }, true);
}

const zero: Usage = { inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0 };

// ---------------------------------------------------------------------------
// Real tailorer: Message Batches API (50% off), structured output, cached masters.
// ---------------------------------------------------------------------------
export class AnthropicBatchTailorer implements Tailorer {
  readonly promptVersion = TAILOR_PROMPT_VERSION;
  constructor(private readonly client: Anthropic = new Anthropic()) {}

  async submit(requests: TailorRequest[], bank: SourceBank, prompt?: string): Promise<string> {
    const system = systemBlocks(bank, prompt);
    const batch = await this.client.messages.batches.create({
      requests: requests.map((r) => ({
        custom_id: r.roleId,
        params: {
          model: r.model,
          max_tokens: MAX_OUTPUT_TOKENS,
          // Adaptive thinking at medium effort: careful extraction without paying for max depth.
          thinking: { type: "adaptive" },
          // No output format: TAILOR_SCHEMA is too large for Claude's grammar ("compiled grammar is too large", 12-04); the prompt carries it.
          output_config: { effort: "medium" },
          system,
          messages: [{ role: "user", content: jobMessage(r) }],
        },
      })),
    });
    return batch.id;
  }

  async cancel(batchId: string): Promise<void> {
    await this.client.messages.batches.cancel(batchId);
  }

  async progress(batchId: string): Promise<BatchProgress> {
    const b = await this.client.messages.batches.retrieve(batchId);
    const c = b.request_counts;
    const failed = c.errored + c.canceled + c.expired;
    return { done: c.succeeded, failed, total: c.processing + c.succeeded + failed, ended: b.processing_status === "ended" };
  }

  async collect(batchId: string): Promise<TailorCollect> {
    const batch = await this.client.messages.batches.retrieve(batchId);
    if (batch.processing_status !== "ended") return { status: "pending" };
    const results: TailorResult[] = [];
    for await (const item of await this.client.messages.batches.results(batchId)) {
      if (item.result.type !== "succeeded") {
        // Keep the API's own reason: "batch errored" alone hid why every request failed (12-03).
        const why = item.result.type === "errored" ? `: ${item.result.error.error.type}: ${item.result.error.error.message}` : "";
        results.push({ roleId: item.custom_id, model: "", output: null, error: `batch ${item.result.type}${why}`, usage: zero, costUsd: 0 });
        continue;
      }
      const msg = item.result.message;
      const usage: Usage = {
        inputTokens: msg.usage.input_tokens,
        cacheWriteTokens: msg.usage.cache_creation_input_tokens ?? 0,
        cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
        outputTokens: msg.usage.output_tokens,
      };
      const cost = costUsd(msg.model, usage, true);
      const text = msg.content.find((b) => b.type === "text");
      let parsed: unknown = null;
      let error: string | undefined;
      if (msg.stop_reason === "refusal") error = "refused";
      else if (msg.stop_reason === "max_tokens") error = "cut off at max_tokens";
      else {
        try {
          parsed = text && text.type === "text" ? parseJsonReply(text.text) : null;
        } catch {
          error = "reply was not valid JSON";
        }
      }
      const output = isTailoredOutput(parsed) ? parsed : null;
      results.push({ roleId: item.custom_id, model: msg.model, output, error: output ? undefined : (error ?? "reply did not match the schema"), usage, costUsd: cost });
    }
    return { status: "done", results };
  }
}

// ---------------------------------------------------------------------------
// Mock tailorer for tests and for running before API keys exist (Max starts
// 2026-12-02). Builds a resume by quoting master lines verbatim, picked by
// keyword overlap with the job post. Grounded by construction; not a quality
// signal.
// ---------------------------------------------------------------------------
const STOP = new Set("the and for with you our are will that this from have your who team work what about into their they them can all has more than across".split(" "));
const wordSet = (t: string) => new Set(t.toLowerCase().split(/[^a-z0-9+#]+/).filter((w) => w.length > 3 && !STOP.has(w)));

interface Unit {
  ref: string;
  text: string;
}

/** Bullets of the preferred master as citable units (a bullet plus its wrapped lines). */
export function bulletUnits(bank: SourceBank, fromLine: number, toLine: number): Unit[] {
  const m = bank.preferred;
  const units: Unit[] = [];
  let start = -1;
  const flush = (end: number) => {
    if (start < 0) return;
    const text = norm(m.lines.slice(start - 1, end).join("\n"));
    if (text) units.push({ ref: start === end ? `${m.id}:${start}` : `${m.id}:${start}-${end}`, text });
    start = -1;
  };
  for (let n = fromLine; n <= toLine; n++) {
    const raw = m.lines[n - 1] ?? "";
    const isBullet = /^\s*[•●]/.test(raw);
    const isCont = /^\s{2,}\S/.test(raw) && !isBullet && start > 0;
    if (isBullet) {
      flush(n - 1);
      start = n;
    } else if (!isCont) {
      flush(n - 1);
    }
  }
  flush(toLine);
  return units;
}

const firstWords = (s: string, n = 6) => s.split(" ").slice(0, n).join(" ");
const cite = (u: Unit): Line => ({ text: u.text, cites: [{ ref: u.ref, quote: firstWords(u.text) }] });

export function mockOutput(bank: SourceBank, job: TailorJob): TailoredOutput {
  const jd = wordSet(job.jdText);
  const overlap = (t: string) => [...wordSet(t)].filter((w) => jd.has(w)).length;
  const roleLines = bank.roles.map((r) => Number(r.ref.split(":")[1].split("-")[0]));
  const m = bank.preferred;
  const experience = bank.roles.map((r, i) => {
    const from = roleLines[i] + 2;
    const to = (roleLines[i + 1] ?? m.lines.length + 1) - 1;
    const units = bulletUnits(bank, from, to).sort((a, b) => overlap(b.text) - overlap(a.text));
    const keep = i === 0 ? 6 : r.dates.match(/(\d{4}) -/)?.[1] && Number(r.dates.match(/(\d{4}) -/)![1]) >= 2016 ? 2 : 1;
    return {
      title: r.title,
      employer: r.employer,
      location: r.location,
      dates: r.dates,
      header_ref: r.ref,
      scope: { text: "", cites: [] },
      subsections: [{ heading: "", bullets: units.slice(0, keep).map(cite) }],
      compact: keep === 1,
    };
  });
  const header = m.lines.findIndex((l) => /\|/.test(l) && !/@/.test(l));
  const tagline = norm(m.lines[header] ?? "");
  return {
    tagline: { text: tagline, cites: [{ ref: `${m.id}:${header + 1}`, quote: firstWords(tagline, 4) }] },
    summary: [],
    competencies: [],
    experience,
    projects: [],
    education: [],
    tools: [],
    gaps: [...jd].filter((w) => !wordSet(m.text).has(w)).slice(0, 5),
    why_company: [],
  };
}

export class MockTailorer implements Tailorer {
  readonly promptVersion = "mock";
  private batches = new Map<string, TailorResult[]>();
  private n = 0;
  pending = false;
  submitted: TailorRequest[][] = [];
  prompts: (string | undefined)[] = [];
  /** Role ids whose reply should come back broken (for retry tests). */
  breakRoles = new Set<string>();

  async submit(requests: TailorRequest[], bank: SourceBank, prompt?: string): Promise<string> {
    this.submitted.push(requests);
    this.prompts.push(prompt);
    const results = requests.map((r) => {
      const output = mockOutput(bank, r);
      if (this.breakRoles.has(r.roleId)) output.experience[0].subsections[0].bullets[0].text += " Led a team of 40 ML engineers.";
      return { roleId: r.roleId, model: r.model, output, usage: zero, costUsd: 0 };
    });
    const id = `mock_tailor_${++this.n}`;
    this.batches.set(id, results);
    return id;
  }

  /** A batch stopped before any request ran: every result comes back canceled. */
  async cancel(batchId: string): Promise<void> {
    const results = this.batches.get(batchId);
    if (results) this.batches.set(batchId, results.map((r) => ({ ...r, output: null, error: "batch canceled" })));
  }

  async collect(batchId: string): Promise<TailorCollect> {
    if (this.pending) return { status: "pending" };
    const results = this.batches.get(batchId);
    if (!results) throw new Error(`unknown batch ${batchId}`);
    return { status: "done", results };
  }
}
