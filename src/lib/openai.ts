/**
 * OpenAI Batch API (chat completions), called with fetch so there is no SDK to keep current.
 * Batch ids start with "batch_", which tells them apart from Claude ("msgbatch_") and Gemini ("batches/", "paid:").
 * The key stays in Vercel env (OPENAI_API_KEY); it never reaches the database or the browser.
 */
import { costUsd, hasPrice, RUBRIC, SCORE_SCHEMA, SCORER_PROMPT_VERSION, toScore, type CollectResult, type ScoreRequest, type ScoreResult, type Scorer, type Usage } from "./discovery/scorer";
import { jobMessage, systemText, TAILOR_PROMPT_VERSION } from "./tailoring/prompt";
import { isTailoredOutput, parseJsonReply } from "./tailoring/schema";
import { bankForPrompt, type SourceBank } from "./tailoring/sources";
import type { Route } from "./gemini";
import { MAX_OUTPUT_TOKENS, type TailorCollect, type Tailorer, type TailorRequest, type TailorResult } from "./tailoring/tailorer";

export const OPENAI_DEFAULT_MODEL = "gpt-5-mini";
const API = "https://api.openai.com/v1";

export const isOpenAIBatch = (id: string) => id.startsWith("batch_");

/** OPENAI_MODEL when it has a price (the spend cap needs one), else the default. */
export function openaiModel(): string {
  const m = process.env.OPENAI_MODEL?.trim();
  return m && hasPrice(m) ? m : OPENAI_DEFAULT_MODEL;
}

/** An HTTP refusal, with the status the provider chain reads to decide whether to fall back. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

async function call(fetchFn: FetchLike, key: string, path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetchFn(`${API}${path}`, { ...init, headers: { authorization: `Bearer ${key}`, ...(init.headers ?? {}) }, cache: "no-store" });
  if (!res.ok) {
    // Only the provider's own error text; never echo the request (it holds the key in a header, not the body, but keep it short).
    const body = (await res.text().catch(() => "")).slice(0, 300);
    throw new ProviderError(`OpenAI ${path} answered ${res.status}: ${body}`, res.status);
  }
  return res;
}

interface Line {
  key: string;
  text: string | null;
  error?: string;
  usage: Usage;
  model?: string;
}

const zero: Usage = { inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0 };

export function openaiUsage(u: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | undefined): Usage {
  if (!u) return zero;
  const cached = u.prompt_tokens_details?.cached_tokens ?? 0;
  return { inputTokens: (u.prompt_tokens ?? 0) - cached, cacheWriteTokens: 0, cacheReadTokens: cached, outputTokens: u.completion_tokens ?? 0 };
}

/** One result line of a batch output file. */
export function parseOutputLine(raw: string): Line | null {
  if (!raw.trim()) return null;
  const o = JSON.parse(raw) as {
    custom_id: string;
    error?: { message?: string } | null;
    response?: { status_code: number; body?: { model?: string; usage?: Parameters<typeof openaiUsage>[0]; choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[] } };
  };
  const body = o.response?.body;
  const choice = body?.choices?.[0];
  let error: string | undefined;
  if (o.error) error = `batch error: ${o.error.message ?? "unknown"}`;
  else if (o.response && o.response.status_code >= 400) error = `request failed (${o.response.status_code})`;
  else if (choice?.finish_reason === "length") error = "cut off at max_tokens";
  else if (choice?.message?.refusal) error = "refused";
  else if (!choice?.message?.content) error = "no reply";
  return { key: o.custom_id, text: error ? null : choice!.message!.content!, error, usage: openaiUsage(body?.usage), model: body?.model };
}

class OpenAIBatch {
  constructor(
    private readonly key: string,
    readonly model: string,
    private readonly fetchFn: FetchLike,
  ) {}

  async submit(system: string, reqs: { key: string; user: string }[], maxTokens: number, model = this.model): Promise<string> {
    const jsonl = reqs
      .map((r) =>
        JSON.stringify({
          custom_id: r.key,
          method: "POST",
          url: "/v1/chat/completions",
          body: {
            model,
            messages: [
              { role: "system", content: system },
              { role: "user", content: r.user },
            ],
            response_format: { type: "json_object" },
            max_completion_tokens: maxTokens,
          },
        }),
      )
      .join("\n");
    const form = new FormData();
    form.append("purpose", "batch");
    form.append("file", new Blob([jsonl], { type: "application/jsonl" }), "batch.jsonl");
    const file = (await (await call(this.fetchFn, this.key, "/files", { method: "POST", body: form })).json()) as { id: string };
    const batch = (await (
      await call(this.fetchFn, this.key, "/batches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input_file_id: file.id, endpoint: "/v1/chat/completions", completion_window: "24h" }),
      })
    ).json()) as { id: string };
    return batch.id;
  }

  /** Null while the batch runs. A batch that failed as a whole returns no lines; callers treat missing keys as failed. */
  async collect(id: string): Promise<Line[] | null> {
    const b = (await (await call(this.fetchFn, this.key, `/batches/${encodeURIComponent(id)}`)).json()) as {
      status: string;
      output_file_id?: string | null;
      error_file_id?: string | null;
    };
    if (!["completed", "failed", "expired", "cancelled"].includes(b.status)) return null;
    const lines: Line[] = [];
    for (const f of [b.output_file_id, b.error_file_id]) {
      if (!f) continue;
      const text = await (await call(this.fetchFn, this.key, `/files/${encodeURIComponent(f)}/content`)).text();
      for (const raw of text.split("\n")) {
        const l = parseOutputLine(raw);
        if (l) lines.push(l);
      }
    }
    return lines;
  }
}

const parse = (t: string | null): unknown => {
  try {
    return t ? parseJsonReply(t) : null;
  } catch {
    return null;
  }
};

/** The model picked in Settings when the batch is routed to OpenAI, else the default. */
const routed = (requests: { route?: Route }[], fallback: string) => {
  const r = requests[0]?.route;
  return r?.provider === "openai" && r.model ? r.model : fallback;
};

/**
 * The reply names the model that ran; a dated snapshot ("gpt-5-mini-2025-08-07") is billed as its base model.
 * One with no price at all is charged at OpenAI's dearest known price (costUsd), never under it.
 */
export const billed = (asked: string, replied?: string) => {
  if (!replied) return asked;
  const base = replied.replace(/-\d{4}-\d{2}-\d{2}$/, "");
  return hasPrice(replied) ? replied : hasPrice(base) ? base : replied;
};

export class OpenAIBatchScorer implements Scorer {
  readonly model: string;
  readonly promptVersion = SCORER_PROMPT_VERSION;
  private readonly batch: OpenAIBatch;
  constructor(key = process.env.OPENAI_API_KEY ?? "", model = openaiModel(), fetchFn: FetchLike = fetch) {
    this.model = model;
    this.batch = new OpenAIBatch(key, model, fetchFn);
  }
  submit(requests: ScoreRequest[], mastersText: string) {
    const system = `${RUBRIC}\n\nReply with only one JSON object matching this JSON Schema:\n${JSON.stringify(SCORE_SCHEMA)}\n\nMaster resumes (the only evidence):\n\n${mastersText}`;
    return this.batch.submit(system, requests.map((r) => ({ key: r.roleId, user: jobMessage(r) })), 4096, routed(requests, this.model));
  }
  async collect(batchId: string): Promise<CollectResult> {
    const lines = await this.batch.collect(batchId);
    if (!lines) return { status: "pending" };
    const results: ScoreResult[] = [];
    const failedRoleIds: string[] = [];
    let ran = this.model;
    for (const l of lines) {
      const parsed = parse(l.text);
      const model = billed(this.model, l.model);
      ran = model;
      if (!parsed) failedRoleIds.push(l.key);
      else results.push({ roleId: l.key, ...toScore(parsed), usage: l.usage, costUsd: costUsd(model, l.usage, true) });
    }
    return { status: "done", model: ran, results, failedRoleIds };
  }
}

export class OpenAIBatchTailorer implements Tailorer {
  readonly promptVersion = TAILOR_PROMPT_VERSION;
  private readonly batch: OpenAIBatch;
  constructor(key = process.env.OPENAI_API_KEY ?? "", private readonly model = openaiModel(), fetchFn: FetchLike = fetch) {
    this.batch = new OpenAIBatch(key, model, fetchFn);
  }
  submit(requests: TailorRequest[], bank: SourceBank, prompt?: string) {
    const system = `${systemText(prompt)}\n\nMaster resumes, numbered by line (the only evidence):\n\n${bankForPrompt(bank)}`;
    return this.batch.submit(system, requests.map((r) => ({ key: r.roleId, user: jobMessage(r) })), MAX_OUTPUT_TOKENS, routed(requests, this.model));
  }
  async collect(batchId: string): Promise<TailorCollect> {
    const lines = await this.batch.collect(batchId);
    if (!lines) return { status: "pending" };
    const results: TailorResult[] = lines.map((l) => {
      const parsed = parse(l.text);
      const output = isTailoredOutput(parsed) ? parsed : null;
      const error = output ? undefined : (l.error ?? (parsed ? "reply did not match the schema" : "reply was not valid JSON"));
      const model = billed(this.model, l.model);
      return { roleId: l.key, model, output, error, usage: l.usage, costUsd: costUsd(model, l.usage, true) };
    });
    return { status: "done", results };
  }
}
