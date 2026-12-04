/**
 * Gemini first, Claude after: scoring and tailoring send each batch to Gemini's free tier and
 * fall back to the Claude batch when Gemini refuses it (daily free limit reached, model not
 * offered, outage), so the work moves to Claude on its own. Batch ids tell the providers apart when results are collected:
 * Gemini names start with "batches/", Claude ids with "msgbatch_".
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { GoogleGenAI, type BatchJob, type GenerateContentResponse } from "@google/genai";
import { costUsd, RUBRIC, SCORE_SCHEMA, SCORER_PROMPT_VERSION, toScore, type CollectResult, type ScoreRequest, type ScoreResult, type Scorer, type Usage } from "./discovery/scorer";
import { jobMessage, RULES } from "./tailoring/prompt";
import { isTailoredOutput, parseJsonReply, TAILOR_SHAPE } from "./tailoring/schema";
import { bankForPrompt, type SourceBank } from "./tailoring/sources";
import { MAX_OUTPUT_TOKENS, type TailorCollect, type Tailorer, type TailorRequest, type TailorResult } from "./tailoring/tailorer";
import { TAILOR_PROMPT_VERSION } from "./tailoring/prompt";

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
    return submitBatch(this.ai, this.models, "new-horizon scoring", system, reqs, 8192).then((n) => this.tag + n); // 8192: room for default thinking, thinkingLevel is no longer sent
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

  submit(requests: TailorRequest[], bank: SourceBank): Promise<string> {
    const system = `${RULES}\n\n${TAILOR_SHAPE}\n\nMaster resumes, numbered by line (the only evidence):\n\n${bankForPrompt(bank)}`;
    const reqs = requests.map((r) => ({ key: r.roleId, user: jobMessage(r) }));
    return submitBatch(this.ai, this.models, "new-horizon tailoring", system, reqs, MAX_OUTPUT_TOKENS).then((n) => this.tag + n);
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

/** Settings > AI provider. auto: Gemini first, Claude when Gemini refuses. gemini: never Claude. claude: skip Gemini. */
export const AI_PROVIDERS = ["auto", "gemini", "claude"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
export type ProviderMode = () => Promise<AiProvider>;
const AUTO: ProviderMode = async () => "auto";

/** Reads Settings > AI provider at submit time, so a change applies from the next run. Auto if unset or unreadable. */
export const aiProvider =
  (db: SupabaseClient): ProviderMode =>
  async () => {
    const { data } = await db.from("app_settings").select("ai_provider").single();
    return AI_PROVIDERS.includes(data?.ai_provider) ? data!.ai_provider : "auto";
  };

/**
 * Tries Gemini; on any refusal (credits gone, quota, outage) sends the same batch to the fallback.
 * In gemini-only mode the fallback is used only when it is another Gemini key, so nothing reaches Claude.
 */
async function submitGeminiFirst<A extends unknown[]>(
  gemini: Batcher<A, unknown>,
  fallback: Batcher<A, unknown>,
  args: A,
  mode: AiProvider,
): Promise<string> {
  if (mode === "claude") return fallback.submit(...args);
  try {
    return await gemini.submit(...args);
  } catch (e) {
    const onlyGemini = mode === "gemini" && !(fallback instanceof GeminiFirstScorer || fallback instanceof GeminiFirstTailorer);
    if (onlyGemini) throw new Error(`Gemini refused the batch and the AI provider is set to Gemini only: ${(e as Error).message}`);
    console.warn(`Gemini refused the batch, trying the next provider: ${(e as Error).message}`);
    return fallback.submit(...args);
  }
}

export class GeminiFirstScorer implements Scorer {
  readonly model: string;
  readonly promptVersion = SCORER_PROMPT_VERSION;
  /** `owns` picks the batches this wrapper's Gemini key sent; the rest go to the fallback. */
  constructor(
    private readonly gemini: Scorer,
    private readonly claude: Scorer,
    private readonly owns = isGeminiBatch,
    private readonly mode: ProviderMode = AUTO,
  ) {
    this.model = claude.model;
  }
  async submit(requests: ScoreRequest[], mastersText: string) {
    return submitGeminiFirst(this.gemini, this.claude, [requests, mastersText], await this.mode());
  }
  collect(batchId: string) {
    return (this.owns(batchId) ? this.gemini : this.claude).collect(batchId);
  }
}

export class GeminiFirstTailorer implements Tailorer {
  readonly promptVersion = TAILOR_PROMPT_VERSION;
  /** sendToGemini false: new batches go to Claude, but Gemini batches already sent are still collected. */
  constructor(
    private readonly gemini: Tailorer,
    private readonly claude: Tailorer,
    private readonly sendToGemini = true,
    private readonly owns = isGeminiBatch,
    private readonly mode: ProviderMode = AUTO,
  ) {}
  async submit(requests: TailorRequest[], bank: SourceBank) {
    if (!this.sendToGemini) return this.claude.submit(requests, bank);
    return submitGeminiFirst(this.gemini, this.claude, [requests, bank], await this.mode());
  }
  collect(batchId: string) {
    return (this.owns(batchId) ? this.gemini : this.claude).collect(batchId);
  }
}

const paidAi = () => new GoogleGenAI({ apiKey: process.env.GEMINI_PAID_API_KEY });

/** Paid Neon (GEMINI_PAID_API_KEY), then the free tier (GEMINI_API_KEY), then Claude; each key optional. */
export function geminiFirstScorer(claude: Scorer, mode: ProviderMode = AUTO): Scorer {
  let s = noGeminiKeys(claude, mode);
  if (process.env.GEMINI_API_KEY) s = new GeminiFirstScorer(new GeminiBatchScorer(), s, isGeminiBatch, mode);
  if (process.env.GEMINI_PAID_API_KEY) s = new GeminiFirstScorer(new GeminiBatchScorer(paidAi(), [GEMINI_NEON], PAID_TAG), s, isPaidBatch, mode);
  return s;
}

/** With no Gemini key the chain is Claude alone; Gemini only must still keep batches off Claude. */
function noGeminiKeys<T extends { submit(...a: never[]): Promise<string> }>(claude: T, mode: ProviderMode): T {
  if (process.env.GEMINI_API_KEY || process.env.GEMINI_PAID_API_KEY) return claude;
  return Object.assign(Object.create(claude), {
    async submit(...a: Parameters<T["submit"]>) {
      if ((await mode()) === "gemini") throw new Error("The AI provider is set to Gemini only, but no Gemini key is set");
      return claude.submit(...a);
    },
  });
}

/** Same order for tailoring. sendToGemini false keeps new batches on Claude but still collects Gemini ones. */
export function geminiFirstTailorer(claude: Tailorer, sendToGemini: boolean, mode: ProviderMode = AUTO): Tailorer {
  let t = noGeminiKeys(claude, mode);
  if (process.env.GEMINI_API_KEY) t = new GeminiFirstTailorer(new GeminiBatchTailorer(), t, sendToGemini, isGeminiBatch, mode);
  if (process.env.GEMINI_PAID_API_KEY) t = new GeminiFirstTailorer(new GeminiBatchTailorer(paidAi(), [GEMINI_NEON], PAID_TAG), t, sendToGemini, isPaidBatch, mode);
  return t;
}
