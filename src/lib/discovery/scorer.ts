import Anthropic from "@anthropic-ai/sdk";
import { MODELS } from "../domain";
import type { Route } from "../gemini";

/**
 * One consistent fit scorer for every role (pilot recommendation): Sonnet 5.5,
 * the pilot rubric, run through the Message Batches API (50% off), with the
 * masters in a cached system block so each role pays full price only for its JD.
 */
export const SCORER_MODEL = MODELS.us;
export const SCORER_PROMPT_VERSION = "fit-v1-pilot-rubric";

export const RUBRIC = `You score how well a candidate's master resumes meet a job's stated requirements.
This is the pre-tailoring fit score: judge the evidence across all masters together.

Rubric, 0-100:
- required (0-50): required/minimum qualifications. Split the 50 points evenly across each listed required item. Full credit for clear evidence, half for adjacent or general evidence, zero if absent.
- responsibilities (0-20): core responsibilities (what you'll do). Same full/half/zero method.
- domain (0-15): domain match (industry, product area, scale).
- level (0-15): level match (years, title level, scope vs the job's level, e.g. Senior vs Staff).
Ignore location, work authorization and pay.

Return the four parts and up to three top misses (short phrases naming job asks the masters do not show).
Be strict and consistent: score the same evidence the same way for every job.`;

export interface ScoreRequest {
  roleId: string;
  company: string;
  title: string;
  jdText: string;
  /** Settings > AI models cell for this role's region; unset sends it down the Auto chain. */
  route?: Route;
}

export interface Breakdown {
  required: number;
  responsibilities: number;
  domain: number;
  level: number;
}

/** The four parts of a fit score, with their maximum points. */
export const SCORE_PARTS: [keyof Breakdown, string, number][] = [
  ["required", "Required skills", 50],
  ["responsibilities", "Responsibilities", 20],
  ["domain", "Domain match", 15],
  ["level", "Level and scope", 15],
];

export interface Usage {
  inputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
}

export interface ScoreResult {
  roleId: string;
  score: number;
  breakdown: Breakdown;
  topMisses: string[];
  usage: Usage;
  costUsd: number;
}

export type CollectResult =
  | { status: "pending" }
  | { status: "done"; model: string; results: ScoreResult[]; failedRoleIds: string[] };

export interface Scorer {
  readonly model: string;
  readonly promptVersion: string;
  /** Sends one batch; returns its id. */
  submit(requests: ScoreRequest[], mastersText: string): Promise<string>;
  /** Reads a batch's results once it has ended. */
  collect(batchId: string): Promise<CollectResult>;
}

// ---------------------------------------------------------------------------
// Cost (USD per million tokens, first-party API, 2026-11). Batch is 50% off.
// ---------------------------------------------------------------------------
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  // shortcut: Neon intro price, doubles on 2027-01-01; update then. Paid via Saran's Google AI plan credits.
  "gemini-4-neon": { input: 3, output: 15, cacheRead: 0.15 },
  // Gemini free tier costs nothing.
  "gemini-4-hydrogen": { input: 0, output: 0, cacheRead: 0 },
  "gemini-3.5-flash-lite": { input: 0, output: 0, cacheRead: 0 },
  // OpenAI list prices; batch halves them like the others. Check openai.com/api/pricing when changing OPENAI_MODEL.
  "gpt-5-mini": { input: 0.25, output: 2, cacheRead: 0.025 },
  "gpt-5": { input: 1.25, output: 10, cacheRead: 0.125 },
};
export const hasPrice = (model: string) => model in PRICES;
/** 1-hour cache writes cost 2x input. */
const CACHE_WRITE_MULTIPLIER = 2;

const family = (m: string) => (m.startsWith("claude-") ? "claude" : m.startsWith("gemini-") ? "gemini" : "openai");
/**
 * A model's price. shortcut: a model with no price here ("price unknown" in Settings) is charged at its provider's
 * dearest known price, so the cap check and the spend log stay on the safe side; add it to PRICES when its price is known.
 */
export function priceOf(model: string): { input: number; output: number; cacheRead: number } {
  const p = PRICES[model];
  if (p) return p;
  const same = Object.entries(PRICES).filter(([id]) => family(id) === family(model)).map(([, v]) => v);
  return { input: Math.max(...same.map((x) => x.input)), output: Math.max(...same.map((x) => x.output)), cacheRead: Math.max(...same.map((x) => x.cacheRead)) };
}

export function costUsd(model: string, u: Usage, batch: boolean): number {
  const p = priceOf(model);
  const dollars =
    (u.inputTokens * p.input +
      u.cacheWriteTokens * p.input * CACHE_WRITE_MULTIPLIER +
      u.cacheReadTokens * p.cacheRead +
      u.outputTokens * p.output) /
    1_000_000;
  return Number((batch ? dollars / 2 : dollars).toFixed(5));
}

/** Rough tokens for budgeting before sending (about 4 characters per token). */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

/**
 * Worst-case cost of scoring `requests` (assumes no cache hits), used to check
 * the monthly cap before a batch is sent.
 */
export function estimateBatchCost(requests: ScoreRequest[], mastersText: string, model = SCORER_MODEL): number {
  const fixed = estimateTokens(RUBRIC) + estimateTokens(mastersText);
  let total = 0;
  for (const r of requests) {
    total += costUsd(model, { inputTokens: fixed + estimateTokens(r.jdText) + 50, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 300 }, true);
  }
  return Number(total.toFixed(4));
}

// ---------------------------------------------------------------------------
// Output validation (shared by the real and mock scorers).
// ---------------------------------------------------------------------------
export const SCORE_SCHEMA = {
  type: "object",
  properties: {
    required: { type: "integer", description: "0-50" },
    responsibilities: { type: "integer", description: "0-20" },
    domain: { type: "integer", description: "0-15" },
    level: { type: "integer", description: "0-15" },
    top_misses: { type: "array", items: { type: "string" } },
  },
  required: ["required", "responsibilities", "domain", "level", "top_misses"],
  additionalProperties: false,
} as const;

const clamp = (n: unknown, max: number) => Math.max(0, Math.min(max, Math.round(Number(n) || 0)));

/** The score is always the sum of the clamped parts, so it is consistent by construction. */
export function toScore(raw: unknown): { score: number; breakdown: Breakdown; topMisses: string[] } {
  const o = (raw ?? {}) as Record<string, unknown>;
  const breakdown = {
    required: clamp(o.required, 50),
    responsibilities: clamp(o.responsibilities, 20),
    domain: clamp(o.domain, 15),
    level: clamp(o.level, 15),
  };
  const topMisses = Array.isArray(o.top_misses) ? o.top_misses.map(String).slice(0, 3) : [];
  const score = breakdown.required + breakdown.responsibilities + breakdown.domain + breakdown.level;
  return { score, breakdown, topMisses };
}

function jobMessage(r: ScoreRequest): string {
  return `Company: ${r.company}\nTitle: ${r.title}\n\nJob description:\n${r.jdText}`;
}

/** The Claude model for a request: the one picked in Settings when the route names Claude, else the default. */
export const claudeModel = (route: Route | undefined, fallback: string) => (route?.provider === "claude" && route.model ? route.model : fallback);

// ---------------------------------------------------------------------------
// Real scorer: Anthropic Message Batches API.
// ---------------------------------------------------------------------------
export class AnthropicBatchScorer implements Scorer {
  readonly model = SCORER_MODEL;
  readonly promptVersion = SCORER_PROMPT_VERSION;
  constructor(private readonly client: Anthropic = new Anthropic()) {}

  async submit(requests: ScoreRequest[], mastersText: string): Promise<string> {
    const batch = await this.client.messages.batches.create({
      requests: requests.map((r) => ({
        custom_id: r.roleId,
        params: {
          model: claudeModel(r.route, this.model),
          max_tokens: 1024,
          // One structured answer, no tool use: thinking off keeps cost and output stable.
          thinking: { type: "between_tools" },
          output_config: { effort: "low", format: { type: "json_schema", schema: SCORE_SCHEMA } },
          system: [
            { type: "text", text: RUBRIC },
            {
              type: "text",
              text: `Master resumes (the only evidence):\n\n${mastersText}`,
              cache_control: { type: "ephemeral", ttl: "1h" },
            },
          ],
          messages: [{ role: "user", content: jobMessage(r) }],
        },
      })),
    });
    return batch.id;
  }

  async collect(batchId: string): Promise<CollectResult> {
    const batch = await this.client.messages.batches.retrieve(batchId);
    if (batch.processing_status !== "ended") return { status: "pending" };
    const results: ScoreResult[] = [];
    const failedRoleIds: string[] = [];
    let model: string = this.model;
    for await (const item of await this.client.messages.batches.results(batchId)) {
      if (item.result.type !== "succeeded") {
        failedRoleIds.push(item.custom_id);
        continue;
      }
      const msg = item.result.message;
      const text = msg.content.find((b) => b.type === "text");
      let parsed: unknown;
      try {
        parsed = text && text.type === "text" ? JSON.parse(text.text) : null;
      } catch {
        parsed = null;
      }
      if (!parsed || msg.stop_reason === "refusal" || msg.stop_reason === "max_tokens") {
        failedRoleIds.push(item.custom_id);
        continue;
      }
      const usage: Usage = {
        inputTokens: msg.usage.input_tokens,
        cacheWriteTokens: msg.usage.cache_creation_input_tokens ?? 0,
        cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
        outputTokens: msg.usage.output_tokens,
      };
      model = msg.model;
      results.push({ roleId: item.custom_id, ...toScore(parsed), usage, costUsd: costUsd(msg.model, usage, true) });
    }
    return { status: "done", model, results, failedRoleIds };
  }
}

// ---------------------------------------------------------------------------
// Mock scorer for tests and for running before API keys exist: deterministic
// keyword overlap between the JD and the masters. Not a quality signal.
// ---------------------------------------------------------------------------
const STOP = new Set(
  "the and for with you our are will that this from have your who team work what about into their they them can all has more than across".split(" "),
);
const words = (t: string) =>
  new Set(t.toLowerCase().split(/[^a-z0-9+#]+/).filter((w) => w.length > 3 && !STOP.has(w)));

export class MockScorer implements Scorer {
  readonly model = "mock-keyword-overlap";
  readonly promptVersion = "mock";
  private batches = new Map<string, ScoreResult[]>();
  private n = 0;
  /** Set to true to make collect() report the batch as still running. */
  pending = false;
  submitted: ScoreRequest[][] = [];

  async submit(requests: ScoreRequest[], mastersText: string): Promise<string> {
    this.submitted.push(requests);
    const master = words(mastersText);
    const results = requests.map((r) => {
      const jd = [...words(r.jdText)];
      const overlap = jd.length ? jd.filter((w) => master.has(w)).length / jd.length : 0;
      const senior = /staff|principal|lead/i.test(r.title) ? 0.7 : 1;
      const parsed = toScore({
        required: 50 * overlap,
        responsibilities: 20 * overlap,
        domain: 15 * overlap,
        level: 15 * senior,
        top_misses: jd.filter((w) => !master.has(w)).slice(0, 3),
      });
      const usage = { inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0 };
      return { roleId: r.roleId, ...parsed, usage, costUsd: 0 };
    });
    const id = `mock_batch_${++this.n}`;
    this.batches.set(id, results);
    return id;
  }

  async collect(batchId: string): Promise<CollectResult> {
    if (this.pending) return { status: "pending" };
    const results = this.batches.get(batchId);
    if (!results) throw new Error(`unknown batch ${batchId}`);
    return { status: "done", model: this.model, results, failedRoleIds: [] };
  }
}
