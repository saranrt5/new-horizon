import { describe, expect, it } from "vitest";
import { MockScorer } from "./discovery/scorer";
import { GeminiFirstScorer, isRequestError } from "./gemini";
import { OpenAIBatchScorer, OpenAIBatchTailorer, ProviderError, isOpenAIBatch, parseOutputLine } from "./openai";
import { goodOutput } from "./tailoring/__fixtures__/fixture";

const score = JSON.stringify({ required: 40, responsibilities: 15, domain: 10, level: 12, top_misses: ["sql"] });
const line = (id: string, content: string | null, finish = "stop") =>
  JSON.stringify({
    custom_id: id,
    response: { status_code: 200, body: { model: "gpt-5-mini-2025-08-07", usage: { prompt_tokens: 1000, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 400 } }, choices: [{ finish_reason: finish, message: { content } }] } },
  });

function fakeOpenAI(status: string, output = "") {
  const calls: { url: string; body?: unknown }[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body });
    if (url.endsWith("/files")) return Response.json({ id: "file-in" });
    if (url.endsWith("/batches")) return Response.json({ id: "batch_123" });
    if (url.includes("/batches/")) return Response.json({ status, output_file_id: "file-out" });
    if (url.endsWith("/files/file-out/content")) return new Response(output);
    return new Response("nope", { status: 404 });
  };
  return { fetchFn, calls };
}

describe("OpenAI batch", () => {
  it("uploads one JSON request per role and starts a 24h chat-completions batch", async () => {
    const { fetchFn, calls } = fakeOpenAI("in_progress");
    const id = await new OpenAIBatchScorer("k", "gpt-5-mini", fetchFn).submit([{ roleId: "r1", company: "A", title: "PM", jdText: "jd" }], "masters");
    expect(id).toBe("batch_123");
    expect(isOpenAIBatch(id)).toBe(true);
    const jsonl = await ((calls[0].body as FormData).get("file") as Blob).text();
    expect(JSON.parse(jsonl)).toMatchObject({ custom_id: "r1", url: "/v1/chat/completions", body: { model: "gpt-5-mini", response_format: { type: "json_object" } } });
    expect(JSON.parse(String(calls[1].body))).toEqual({ input_file_id: "file-in", endpoint: "/v1/chat/completions", completion_window: "24h" });
  });

  it("waits while running, then reads scores, prices them at the batch rate and fails bad replies", async () => {
    expect(await new OpenAIBatchScorer("k", "gpt-5-mini", fakeOpenAI("finalizing").fetchFn).collect("batch_123")).toEqual({ status: "pending" });
    const out = [line("r1", score), line("r2", "not json"), line("r3", score, "length")].join("\n");
    const res = await new OpenAIBatchScorer("k", "gpt-5-mini", fakeOpenAI("completed", out).fetchFn).collect("batch_123");
    expect(res).toMatchObject({ status: "done", failedRoleIds: ["r2", "r3"], results: [{ roleId: "r1", score: 77 }] });
    // 600 input at $0.25, 400 cached at $0.025, 200 output at $2, per million, halved for batch.
    if (res.status === "done") expect(res.results[0].costUsd).toBeCloseTo((600 * 0.25 + 400 * 0.025 + 200 * 2) / 2e6, 6);
  });

  it("keeps schema-valid resumes", async () => {
    const res = await new OpenAIBatchTailorer("k", "gpt-5-mini", fakeOpenAI("completed", line("r1", JSON.stringify(goodOutput()))).fetchFn).collect("batch_123");
    expect(res).toMatchObject({ status: "done", results: [{ roleId: "r1", model: "gpt-5-mini" }] });
  });

  it("reads refusals and failed requests as errors", () => {
    expect(parseOutputLine(JSON.stringify({ custom_id: "a", error: { message: "expired" } }))).toMatchObject({ text: null, error: "batch error: expired" });
    expect(parseOutputLine("")).toBeNull();
  });
});

describe("Provider chain with OpenAI", () => {
  const req = [{ roleId: "r1", company: "A", title: "PM", jdText: "fraud" }];

  it("moves on when a provider is out of quota or credits, but not on a malformed request", async () => {
    const claude = new MockScorer();
    const openai = new OpenAIBatchScorer("k", "gpt-5-mini", fakeOpenAI("in_progress").fetchFn);
    const s = new GeminiFirstScorer(openai, claude, isOpenAIBatch, async () => "auto", "openai");
    expect(await s.submit(req, "m")).toBe("batch_123");
    openai.submit = async () => {
      throw new ProviderError("OpenAI /batches answered 429: insufficient_quota", 429);
    };
    expect(await s.submit(req, "m")).toBe("mock_batch_1");
    openai.submit = async () => {
      throw new ProviderError("OpenAI /files answered 400: invalid jsonl", 400);
    };
    await expect(s.submit(req, "m")).rejects.toThrow(/invalid jsonl/);
    expect(claude.submitted).toHaveLength(1);
  });

  it("OpenAI only never reaches Claude; Gemini only skips OpenAI", async () => {
    const claude = new MockScorer();
    const openai = new OpenAIBatchScorer("k", "gpt-5-mini", fakeOpenAI("in_progress").fetchFn);
    let mode: "openai" | "gemini" = "openai";
    const s = new GeminiFirstScorer(openai, claude, isOpenAIBatch, async () => mode, "openai");
    openai.submit = async () => {
      throw new ProviderError("503 overloaded", 503);
    };
    await expect(s.submit(req, "m")).rejects.toThrow(/OpenAI only/);
    mode = "gemini";
    expect(await s.submit(req, "m")).toBe("mock_batch_1"); // the chain's Claude guard refuses this in production
  });

  it("tells malformed requests from refusals", () => {
    expect(isRequestError(new ProviderError("bad", 400))).toBe(true);
    expect(isRequestError(new Error("400 model not supported for batch"))).toBe(false);
    expect(isRequestError(new Error("429 RESOURCE_EXHAUSTED"))).toBe(false);
    expect(isRequestError(new Error("network down"))).toBe(false);
  });
});
