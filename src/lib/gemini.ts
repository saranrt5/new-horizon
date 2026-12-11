/**
 * Gemini first, then OpenAI, then Claude: scoring and tailoring send each batch to the first provider that accepts it
 * (credits gone, quota, outage, model not offered move it on; a malformed request does not). Batch ids tell the providers
 * apart when results are collected: Gemini "batches/" (paid key "paid:batches/"), OpenAI "batch_", Claude "msgbatch_".
 */
import { GoogleGenAI, type BatchJob, type GenerateContentResponse } from "@google/genai";
import { costUsd, RUBRIC, SCORE_SCHEMA, SCORER_PROMPT_VERSION, toScore, type CollectResult, type ScoreRequest, type ScoreResult, type Scorer, type Usage } from "./discovery/scorer";
import { jobMessage, systemText } from "./tailoring/prompt";
import { isTailoredOutput, parseJsonReply } from "./tailoring/schema";
import { bankForPrompt, type SourceBank } from "./tailoring/sources";
import { MAX_OUTPUT_TOKENS, type TailorCollect, type Tailorer, type TailorRequest, type TailorResult } from "./tailoring/tailorer";
import { TAILOR_PROMPT_VERSION } from "./tailoring/prompt";
import { isOpenAIBatch, OpenAIBatchScorer, OpenAIBatchTailorer } from "./openai";

/**
 * Gemini's free tier (Saran's pick: the $300 Cloud trial can't pay for the Gemini API).
 * Hydrogen first; Google does not document its Batch API support, so 3.5 Flash-Lite, whose
 * free tier includes Batch, takes any batch Hydrogen refuses.
 */
export const GEMINI_HYDROGEN = "gemini-4-hydrogen";
export const GEMINI_LITE = "gemini-3.5-flash-lite";
export const GEMINI_MODELS = [GEMINI_HYDROGEN, GEMINI_LITE];
/** Saran's paid "Luna" key (monthly Google AI plan credits), tried before the free tier. */
export const GEMINI_NEON = "gemini-4-neon";
/** Batches sent with the paid key carry this tag, so they are collected with the same key. */
export const PAID_TAG = "paid:";

export const isGeminiBatch = (id: string) => id.startsWith("batches/");
export const isPaidBatch = (id: string) => id.startsWith(PAID_TAG);

const DONE = new Set(["JOB_STATE_SUCCEEDED", "JOB_STATE_FAILED", "JOB_STATE_CANCELLED", "JOB_STATE_EXPIRED"]);

interface Item {
  key: string;
  text: string | null;
  error?: string;
  usage: Usage;
}

const zero: Usage = { inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0 };

/** Gemini bills thinking as output; cached prompt tokens are part of the prompt count. */
export function geminiUsage(r: GenerateContentResponse | undefined): Usage {
  const m = r?.usageMetadata;
  if (!m) return zero;
  const cached = m.cachedContentTokenCount ?? 0;
  return {
    inputTokens: (m.promptTokenCount ?? 0) - cached,
    cacheWriteTokens: 0,
    cacheReadTokens: cached,
    outputTokens: (m.candidatesTokenCount ?? 0) + (m.thoughtsTokenCount ?? 0),
  };
}

/** Sends the batch to the first model that accepts it; throws the last refusal. */
async function submitBatch(
  ai: GoogleGenAI,
  models: string[],
  name: string,
  system: string,
  reqs: { key: string; user: string }[],
  maxOutputTokens: number,
): Promise<string> {
  let last: unknown;
  for (const model of models) {
    try {
      return await createBatch(ai, model, name, system, reqs, maxOutputTokens);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

async function createBatch(
  ai: GoogleGenAI,
  model: string,
  name: string,
  system: string,
  reqs: { key: string; user: string }[],
  maxOutputTokens: number,
): Promise<string> {
  const job = await ai.batches.create({
    model,
    src: reqs.map((r) => ({
      metadata: { key: r.key },
      contents: [{ role: "user", parts: [{ text: r.user }] }],
      // No responseJsonSchema or thinkingConfig: Batch rejected every item with them as "invalid argument" (12-04)
      // although live calls take them. The schema rides in the system prompt; the reply is checked after.
      config: {
        systemInstruction: { parts: [{ text: system }] },
        responseMimeType: "application/json",
        maxOutputTokens,
      },
    })),
    config: { displayName: name },
  });
  if (!job.name) throw new Error("Gemini batch has no name");
  return job.name;
}

/** Null while the batch runs. A batch that failed as a whole returns no items; callers handle missing keys. */
async function collectBatch(ai: GoogleGenAI, name: string): Promise<{ model?: string; items: Item[] } | null> {
  const job: BatchJob = await ai.batches.get({ name });
  if (!DONE.has(String(job.state))) return null;
  const model = job.model?.replace(/^models\//, "");
  const items = (job.dest?.inlinedResponses ?? []).map((r) => {
    const cand = r.response?.candidates?.[0];
    const finish = String(cand?.finishReason ?? "");
    const text = r.response?.text ?? null;
    let error = r.error ? `batch error: ${r.error.message ?? r.error.code}` : undefined;
    if (!error && finish === "MAX_TOKENS") error = "cut off at max_tokens";
    else if (!error && !text) error = `no reply (${finish || "empty"})`;
    return { key: r.metadata?.key ?? "", text: error ? null : text, error, usage: geminiUsage(r.response) };
  });
  return { model, items };
}

const parse = (t: string | null): unknown => {
  try {
    return t ? parseJsonReply(t) : null;
  } catch {
    return null;
  }
};

/**
 * The models a Gemini key tries for a batch. A model picked in Settings goes first (the free tier still falls back to its
 * other model); the paid key only sends its own model, so a free-tier pick is never billed on it.
 */
export function pickModels(own: string[], paid: boolean, requests: { route?: Route }[]): string[] {
  const r = requests[0]?.route;
  const pin = r?.provider === "gemini" ? r.model : undefined;
  if (!pin) return own;
  if (own.includes(pin)) return [pin, ...own.filter((m) => m !== pin)];
  if (paid) throw new Error(`model ${pin} is not sent with the paid Gemini key`);
  return [pin];
}

export class GeminiBatchScorer implements Scorer {
  readonly model = GEMINI_HYDROGEN;
  readonly promptVersion = SCORER_PROMPT_VERSION;
  constructor(
    private readonly ai: GoogleGenAI = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }),
    private readonly models: string[] = GEMINI_MODELS,
    private readonly tag = "",
  ) {}

  submit(requests: ScoreRequest[], mastersText: string): Promise<string> {
    const system = `${RUBRIC}\n\nReply with only one JSON object matching this JSON Schema:\n${JSON.stringify(SCORE_SCHEMA)}\n\nMaster resumes (the only evidence):\n\n${mastersText}`;
    const reqs = requests.map((r) => ({ key: r.roleId, user: `Company: ${r.company}\nTitle: ${r.title}\n\nJob description:\n${r.jdText}` }));
    return submitBatch(this.ai, pickModels(this.models, !!this.tag, requests), "new-horizon scoring", system, reqs, 8192).then((n) => this.tag + n); // 8192: room for default thinking, thinkingLevel is no longer sent
  }

  async collect(batchId: string): Promise<CollectResult> {
    const done = await collectBatch(this.ai, batchId.slice(this.tag.length));
    if (!done) return { status: "pending" };
    const { items } = done;
    const model = done.model ?? this.models[0];
    const results: ScoreResult[] = [];
    const failedRoleIds: string[] = [];
    for (const it of items) {
      const parsed = parse(it.text);
      if (!parsed) failedRoleIds.push(it.key);
      else results.push({ roleId: it.key, ...toScore(parsed), usage: it.usage, costUsd: costUsd(model, it.usage, true) });
    }
    return { status: "done", model, results, failedRoleIds };
  }
}

export class GeminiBatchTailorer implements Tailorer {
  readonly promptVersion = TAILOR_PROMPT_VERSION;
  constructor(
    private readonly ai: GoogleGenAI = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }),
    private readonly models: string[] = GEMINI_MODELS,
    private readonly tag = "",
  ) {}

  submit(requests: TailorRequest[], bank: SourceBank, prompt?: string): Promise<string> {
    const system = `${systemText(prompt)}\n\nMaster resumes, numbered by line (the only evidence):\n\n${bankForPrompt(bank)}`;
    const reqs = requests.map((r) => ({ key: r.roleId, user: jobMessage(r) }));
    return submitBatch(this.ai, pickModels(this.models, !!this.tag, requests), "new-horizon tailoring", system, reqs, MAX_OUTPUT_TOKENS).then((n) => this.tag + n);
  }

  async collect(batchId: string): Promise<TailorCollect> {
    const done = await collectBatch(this.ai, batchId.slice(this.tag.length));
    if (!done) return { status: "pending" };
    const model = done.model ?? this.models[0];
    const results: TailorResult[] = done.items.map((it) => {
      const parsed = parse(it.text);
      const output = isTailoredOutput(parsed) ? parsed : null;
      const error = output ? undefined : (it.error ?? (parsed ? "reply did not match the schema" : "reply was not valid JSON"));
      return { roleId: it.key, model, output, error, usage: it.usage, costUsd: costUsd(model, it.usage, true) };
    });
    return { status: "done", results };
  }
}

type Batcher<A extends unknown[], C> = { submit(...a: A): Promise<string>; collect(id: string): Promise<C> };

/**
 * Settings > AI models. auto: paid Gemini, free Gemini, OpenAI, then Claude, each when the one before refuses.
 * gemini / openai: that provider only, never another. claude: straight to Claude. Scoring and tailoring can each be set apart.
 */
export const AI_PROVIDERS = ["auto", "gemini", "openai", "claude"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
/** Where one batch goes (Settings > AI models matrix): a provider, and the model picked for it (unset: that provider's default). */
export interface Route {
  provider: AiProvider;
  model?: string;
}
export type ProviderMode = () => Promise<AiProvider>;
type Layer = "gemini" | "openai";
const AUTO: ProviderMode = async () => "auto";
const LABEL: Record<Layer, string> = { gemini: "Gemini", openai: "OpenAI" };

/**
 * A request the provider found malformed (400/422 that is not about the model, quota or billing): another provider would
 * refuse it too and bill for trying, so it is reported instead of passed on. Every other refusal moves the batch on.
 */
export function isRequestError(e: unknown): boolean {
  const status = (e as { status?: number })?.status ?? Number(/^(\d{3})\b/.exec((e as Error)?.message ?? "")?.[1]);
  return (status === 400 || status === 422) && !/model|support|not found|quota|billing|credit|exhaust|limit/i.test((e as Error)?.message ?? "");
}

const layerOf = (b: unknown): Layer | null => ((b as { layer?: Layer })?.layer ?? null);

/** A batch's own route wins over the chain's mode (every batch the pipelines send carries one). */
const modeOf = async (requests: { route?: Route }[], mode: ProviderMode) => requests[0]?.route?.provider ?? (await mode());

async function submitLayer<A extends unknown[]>(first: Batcher<A, unknown>, fallback: Batcher<A, unknown>, args: A, mode: AiProvider, layer: Layer): Promise<string> {
  if (mode !== "auto" && mode !== layer) return fallback.submit(...args);
  try {
    return await first.submit(...args);
  } catch (e) {
    if (isRequestError(e)) throw e;
    if (mode === layer && layerOf(fallback) !== layer)
      throw new Error(`${LABEL[layer]} refused the batch and the AI provider is set to ${LABEL[layer]} only: ${(e as Error).message}`);
    console.warn(`${LABEL[layer]} refused the batch, trying the next provider: ${(e as Error).message}`);
    return fallback.submit(...args);
  }
}

export class GeminiFirstScorer implements Scorer {
  readonly model: string;
  readonly promptVersion = SCORER_PROMPT_VERSION;
  /** `owns` picks the batches this layer's key sent; the rest go to the fallback. `layer` names its provider (Gemini or OpenAI). */
  constructor(
    private readonly gemini: Scorer,
    private readonly claude: Scorer,
    private readonly owns = isGeminiBatch,
    private readonly mode: ProviderMode = AUTO,
    readonly layer: Layer = "gemini",
  ) {
    this.model = claude.model;
  }
  async submit(requests: ScoreRequest[], mastersText: string) {
    return submitLayer(this.gemini, this.claude, [requests, mastersText], await modeOf(requests, this.mode), this.layer);
  }
  collect(batchId: string) {
    return (this.owns(batchId) ? this.gemini : this.claude).collect(batchId);
  }
}

export class GeminiFirstTailorer implements Tailorer {
  readonly promptVersion = TAILOR_PROMPT_VERSION;
  /** sendToGemini false: new batches skip this layer, but batches it already sent are still collected. */
  constructor(
    private readonly gemini: Tailorer,
    private readonly claude: Tailorer,
    private readonly sendToGemini = true,
    private readonly owns = isGeminiBatch,
    private readonly mode: ProviderMode = AUTO,
    readonly layer: Layer = "gemini",
  ) {}
  async submit(requests: TailorRequest[], bank: SourceBank, prompt?: string) {
    const mode = await modeOf(requests, this.mode);
    // A batch routed to this provider by name is sent even with Gemini tailoring off.
    if (!this.sendToGemini && mode !== this.layer) return this.claude.submit(requests, bank, prompt);
    return submitLayer(this.gemini, this.claude, [requests, bank, prompt], mode, this.layer);
  }
  collect(batchId: string) {
    return (this.owns(batchId) ? this.gemini : this.claude).collect(batchId);
  }
  async progress(batchId: string) {
    const t = this.owns(batchId) ? this.gemini : this.claude;
    return t.progress ? t.progress(batchId) : null;
  }
  async cancel(batchId: string) {
    const t = this.owns(batchId) ? this.gemini : this.claude;
    if (t.cancel) await t.cancel(batchId);
  }
}

const paidAi = () => new GoogleGenAI({ apiKey: process.env.GEMINI_PAID_API_KEY });

/** Paid Neon (GEMINI_PAID_API_KEY), free Gemini (GEMINI_API_KEY), OpenAI (OPENAI_API_KEY), then Claude; each key optional. */
export function geminiFirstScorer(claude: Scorer, mode: ProviderMode = AUTO): Scorer {
  let s = onlyWhenAllowed(claude, mode);
  if (process.env.OPENAI_API_KEY) s = new GeminiFirstScorer(new OpenAIBatchScorer(), s, isOpenAIBatch, mode, "openai");
  if (process.env.GEMINI_API_KEY) s = new GeminiFirstScorer(new GeminiBatchScorer(), s, isGeminiBatch, mode);
  if (process.env.GEMINI_PAID_API_KEY) s = new GeminiFirstScorer(new GeminiBatchScorer(paidAi(), [GEMINI_NEON], PAID_TAG), s, isPaidBatch, mode);
  return s;
}

/** Claude is last in the chain: reaching it in Gemini-only or OpenAI-only mode means that provider has no key. */
function onlyWhenAllowed<T extends { submit(...a: never[]): Promise<string> }>(claude: T, mode: ProviderMode): T {
  return Object.assign(Object.create(claude), {
    async submit(...a: Parameters<T["submit"]>) {
      const m = await modeOf((a[0] ?? []) as { route?: Route }[], mode);
      if (m === "gemini" || m === "openai") throw new Error(`The AI provider is set to ${LABEL[m]} only, but no ${LABEL[m]} key is set`);
      return claude.submit(...a);
    },
  });
}

/** Same order for tailoring. sendToGemini false keeps new batches off Gemini but still collects Gemini ones. */
export function geminiFirstTailorer(claude: Tailorer, sendToGemini: boolean, mode: ProviderMode = AUTO): Tailorer {
  let t = onlyWhenAllowed(claude, mode);
  if (process.env.OPENAI_API_KEY) t = new GeminiFirstTailorer(new OpenAIBatchTailorer(), t, true, isOpenAIBatch, mode, "openai");
  if (process.env.GEMINI_API_KEY) t = new GeminiFirstTailorer(new GeminiBatchTailorer(), t, sendToGemini, isGeminiBatch, mode);
  if (process.env.GEMINI_PAID_API_KEY) t = new GeminiFirstTailorer(new GeminiBatchTailorer(paidAi(), [GEMINI_NEON], PAID_TAG), t, sendToGemini, isPaidBatch, mode);
  return t;
}
