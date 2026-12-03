/**
 * Gemini first, Claude after: scoring and tailoring send each batch to Gemini (Saran's Google
 * credits) and fall back to the Claude batch when Gemini refuses it. Once the credits run out,
 * every Gemini submit fails with 429 "prepayment credits are depleted", so the work moves to
 * Claude on its own. Batch ids tell the providers apart when results are collected:
 * Gemini names start with "batches/", Claude ids with "msgbatch_".
 */
import { GoogleGenAI, ThinkingLevel, type BatchJob, type GenerateContentResponse } from "@google/genai";
import { costUsd, RUBRIC, SCORE_SCHEMA, SCORER_PROMPT_VERSION, toScore, type CollectResult, type ScoreRequest, type ScoreResult, type Scorer, type Usage } from "./discovery/scorer";
import { jobMessage, RULES } from "./tailoring/prompt";
import { isTailoredOutput, TAILOR_SCHEMA } from "./tailoring/schema";
import { bankForPrompt, type SourceBank } from "./tailoring/sources";
import { MAX_OUTPUT_TOKENS, type TailorCollect, type Tailorer, type TailorRequest, type TailorResult } from "./tailoring/tailorer";
import { TAILOR_PROMPT_VERSION } from "./tailoring/prompt";

/** Scoring, every geography (the Batch API's documented model). */
export const GEMINI_MODEL = "gemini-3.8-flash";
/** Tailoring, every geography: the stronger model, since resume quality earns the interviews. */
export const GEMINI_TAILOR_MODEL = "gemini-4-neon";

export const isGeminiBatch = (id: string) => id.startsWith("batches/");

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

async function submitBatch(
  ai: GoogleGenAI,
  model: string,
  name: string,
  system: string,
  reqs: { key: string; user: string }[],
  schema: unknown,
  thinkingLevel: ThinkingLevel,
  maxOutputTokens: number,
): Promise<string> {
  const job = await ai.batches.create({
    model,
    src: reqs.map((r) => ({
      metadata: { key: r.key },
      contents: [{ role: "user", parts: [{ text: r.user }] }],
      config: {
        systemInstruction: { parts: [{ text: system }] },
        responseMimeType: "application/json",
        responseJsonSchema: schema,
        thinkingConfig: { thinkingLevel },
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
    return t ? JSON.parse(t) : null;
  } catch {
    return null;
  }
};

export class GeminiBatchScorer implements Scorer {
  readonly model = GEMINI_MODEL;
  readonly promptVersion = SCORER_PROMPT_VERSION;
  constructor(private readonly ai: GoogleGenAI = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })) {}

  submit(requests: ScoreRequest[], mastersText: string): Promise<string> {
    const system = `${RUBRIC}\n\nMaster resumes (the only evidence):\n\n${mastersText}`;
    const reqs = requests.map((r) => ({ key: r.roleId, user: `Company: ${r.company}\nTitle: ${r.title}\n\nJob description:\n${r.jdText}` }));
    return submitBatch(this.ai, GEMINI_MODEL, "new-horizon scoring", system, reqs, SCORE_SCHEMA, ThinkingLevel.LOW, 4096);
  }

  async collect(batchId: string): Promise<CollectResult> {
    const done = await collectBatch(this.ai, batchId);
    if (!done) return { status: "pending" };
    const items = done.items;
    const results: ScoreResult[] = [];
    const failedRoleIds: string[] = [];
    for (const it of items) {
      const parsed = parse(it.text);
      if (!parsed) failedRoleIds.push(it.key);
      else results.push({ roleId: it.key, ...toScore(parsed), usage: it.usage, costUsd: costUsd(GEMINI_MODEL, it.usage, true) });
    }
    return { status: "done", model: GEMINI_MODEL, results, failedRoleIds };
  }
}

export class GeminiBatchTailorer implements Tailorer {
  readonly promptVersion = TAILOR_PROMPT_VERSION;
  /** Models tried in order: Flash takes over if Neon refuses the batch (Google does not document Neon on the Batch API yet). */
  constructor(
    private readonly ai: GoogleGenAI = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }),
    private readonly models: string[] = [GEMINI_TAILOR_MODEL, GEMINI_MODEL],
  ) {}

  async submit(requests: TailorRequest[], bank: SourceBank): Promise<string> {
    const system = `${RULES}\n\nMaster resumes, numbered by line (the only evidence):\n\n${bankForPrompt(bank)}`;
    const reqs = requests.map((r) => ({ key: r.roleId, user: jobMessage(r) }));
    let last: unknown;
    for (const model of this.models) {
      try {
        return await submitBatch(this.ai, model, "new-horizon tailoring", system, reqs, TAILOR_SCHEMA, ThinkingLevel.MEDIUM, MAX_OUTPUT_TOKENS);
      } catch (e) {
        last = e;
      }
    }
    throw last;
  }

  async collect(batchId: string): Promise<TailorCollect> {
    const done = await collectBatch(this.ai, batchId);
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

/** Tries Gemini; on any refusal (credits gone, quota, outage) sends the same batch to Claude. */
async function submitGeminiFirst<A extends unknown[]>(gemini: Batcher<A, unknown>, claude: Batcher<A, unknown>, args: A): Promise<string> {
  try {
    return await gemini.submit(...args);
  } catch (e) {
    console.warn(`Gemini refused the batch, sending it to Claude: ${(e as Error).message}`);
    return claude.submit(...args);
  }
}

export class GeminiFirstScorer implements Scorer {
  readonly model: string;
  readonly promptVersion = SCORER_PROMPT_VERSION;
  constructor(private readonly gemini: Scorer, private readonly claude: Scorer) {
    this.model = claude.model;
  }
  submit(requests: ScoreRequest[], mastersText: string) {
    return submitGeminiFirst(this.gemini, this.claude, [requests, mastersText]);
  }
  collect(batchId: string) {
    return (isGeminiBatch(batchId) ? this.gemini : this.claude).collect(batchId);
  }
}

export class GeminiFirstTailorer implements Tailorer {
  readonly promptVersion = TAILOR_PROMPT_VERSION;
  /** sendToGemini false: new batches go to Claude, but Gemini batches already sent are still collected. */
  constructor(private readonly gemini: Tailorer, private readonly claude: Tailorer, private readonly sendToGemini = true) {}
  submit(requests: TailorRequest[], bank: SourceBank) {
    if (!this.sendToGemini) return this.claude.submit(requests, bank);
    return submitGeminiFirst(this.gemini, this.claude, [requests, bank]);
  }
  collect(batchId: string) {
    return (isGeminiBatch(batchId) ? this.gemini : this.claude).collect(batchId);
  }
}
