import type { GoogleGenAI } from "@google/genai";
import { describe, expect, it } from "vitest";
import { MockScorer } from "./discovery/scorer";
import { GEMINI_LITE, GEMINI_HYDROGEN, GEMINI_NEON, PAID_TAG, isPaidBatch, GeminiBatchScorer, GeminiBatchTailorer, GeminiFirstScorer, GeminiFirstTailorer, geminiFirstScorer, geminiUsage } from "./gemini";
import { bank, goodOutput } from "./tailoring/__fixtures__/fixture";
import { MockTailorer } from "./tailoring/tailorer";

const reply = (key: string, text: string, finishReason = "STOP") => ({
  metadata: { key },
  response: {
    text,
    candidates: [{ finishReason }],
    usageMetadata: { promptTokenCount: 1000, cachedContentTokenCount: 400, candidatesTokenCount: 100, thoughtsTokenCount: 50 },
  },
});

function fakeAi(state: string, inlinedResponses: unknown[] = [], model?: string) {
  const created: { model: string; src: { metadata: { key: string }; config: Record<string, unknown> }[] }[] = [];
  const ai = {
    batches: {
      create: async (body: (typeof created)[number]) => {
        created.push(body);
        return { name: "batches/abc" };
      },
      get: async () => ({ state, model, dest: { inlinedResponses } }),
    },
  };
  return { ai: ai as unknown as GoogleGenAI, created };
}

const score = JSON.stringify({ required: 40, responsibilities: 15, domain: 10, level: 12, top_misses: ["sql"] });

describe("Gemini scorer", () => {
  it("sends one keyed JSON request per role", async () => {
    const { ai, created } = fakeAi("JOB_STATE_PENDING");
    const id = await new GeminiBatchScorer(ai).submit([{ roleId: "r1", company: "A", title: "PM", jdText: "jd" }], "masters");
    expect(id).toBe("batches/abc");
    expect(created[0].model).toBe(GEMINI_HYDROGEN);
    expect(created[0].src[0].metadata).toEqual({ key: "r1" });
    expect(created[0].src[0].config).toMatchObject({ responseMimeType: "application/json" });
  });

  it("waits while running, then reads scores by key and prices thinking as output", async () => {
    expect(await new GeminiBatchScorer(fakeAi("JOB_STATE_RUNNING").ai).collect("batches/abc")).toEqual({ status: "pending" });
    const res = await new GeminiBatchScorer(fakeAi("JOB_STATE_SUCCEEDED", [reply("r1", score), reply("r2", "not json"), { metadata: { key: "r3" }, error: { message: "quota" } }]).ai).collect("batches/abc");
    expect(res).toMatchObject({ status: "done", model: GEMINI_HYDROGEN, failedRoleIds: ["r2", "r3"], results: [{ roleId: "r1", score: 77 }] });
    expect(geminiUsage(reply("x", "").response as never)).toEqual({ inputTokens: 600, cacheWriteTokens: 0, cacheReadTokens: 400, outputTokens: 150 });
  });
});

describe("Gemini tailorer", () => {
  it("keeps schema-valid resumes and reports cut-off replies as errors", async () => {
    const out = JSON.stringify(goodOutput());
    const { ai } = fakeAi("JOB_STATE_SUCCEEDED", [reply("r1", out), reply("r2", out, "MAX_TOKENS")]);
    const res = await new GeminiBatchTailorer(ai).collect("batches/abc");
    if (res.status !== "done") throw new Error("expected done");
    expect(res.results.map((r) => [r.roleId, r.model, !!r.output, r.error])).toEqual([
      ["r1", GEMINI_HYDROGEN, true, undefined],
      ["r2", GEMINI_HYDROGEN, false, "cut off at max_tokens"],
    ]);
    expect(res.results[0].costUsd).toBe(0); // free tier
  });
});

describe("Gemini first, Claude after", () => {
  it("uses Gemini while it accepts, and Claude once credits are depleted", async () => {
    const claude = new MockScorer();
    const { ai } = fakeAi("JOB_STATE_SUCCEEDED", [reply("r1", score)]);
    const gemini = new GeminiBatchScorer(ai);
    const s = new GeminiFirstScorer(gemini, claude);
    const req = [{ roleId: "r1", company: "A", title: "PM", jdText: "fraud payments" }];

    expect(await s.submit(req, "fraud")).toBe("batches/abc");
    expect(claude.submitted).toHaveLength(0);
    expect(await s.collect("batches/abc")).toMatchObject({ model: GEMINI_HYDROGEN });

    gemini.submit = async () => {
      throw Object.assign(new Error("429 RESOURCE_EXHAUSTED: Your prepayment credits are depleted"), { status: 429 });
    };
    const id = await s.submit(req, "fraud");
    expect(id).toBe("mock_batch_1");
    expect(claude.submitted).toHaveLength(1);
    expect(await s.collect(id)).toMatchObject({ model: "mock-keyword-overlap" });
  });

  it("tailors with Hydrogen, then Flash-Lite if Hydrogen refuses, and labels results with the model that ran", async () => {
    const { ai, created } = fakeAi("JOB_STATE_SUCCEEDED", [reply("r1", JSON.stringify(goodOutput()))], `models/${GEMINI_LITE}`);
    const create = ai.batches.create.bind(ai.batches);
    ai.batches.create = (async (body: { model: string }) => {
      if (body.model === GEMINI_HYDROGEN) throw new Error("400 model not supported for batch");
      return create(body as never);
    }) as never;
    const t = new GeminiBatchTailorer(ai);
    expect(await t.submit([{ roleId: "r1", company: "A", title: "PM", jdText: "jd", model: "claude-sonnet-5-5" }], bank())).toBe("batches/abc");
    expect(created.map((c) => c.model)).toEqual([GEMINI_LITE]);
    expect(await t.collect("batches/abc")).toMatchObject({ results: [{ model: GEMINI_LITE }] });
  });

  it("with Gemini tailoring off, sends new batches to Claude but still collects Gemini ones", async () => {
    const claude = new MockTailorer();
    const t = new GeminiFirstTailorer(new GeminiBatchTailorer(fakeAi("JOB_STATE_SUCCEEDED", [reply("r1", JSON.stringify(goodOutput()))]).ai), claude, false);
    expect(await t.submit([{ roleId: "r1", company: "A", title: "PM", jdText: "jd", model: "claude-sonnet-5-5" }], bank())).toBe("mock_tailor_1");
    expect(await t.collect("batches/abc")).toMatchObject({ results: [{ roleId: "r1", model: GEMINI_HYDROGEN }] });
  });

  it("does the same for tailoring", async () => {
    const claude = new MockTailorer();
    const gemini = new GeminiBatchTailorer(fakeAi("JOB_STATE_PENDING").ai);
    gemini.submit = async () => {
      throw new Error("403 billing disabled");
    };
    const t = new GeminiFirstTailorer(gemini, claude);
    const id = await t.submit([{ roleId: "r1", company: "A", title: "PM", jdText: "jd", model: "claude-sonnet-5-5" }], bank());
    expect(id).toBe("mock_tailor_1");
    expect((await t.collect(id)).status).toBe("done");
  });

  it("tries paid Neon first, then the free tier, then Claude, and collects each batch with the key that sent it", async () => {
    const claude = new MockScorer();
    const paidAi = fakeAi("JOB_STATE_SUCCEEDED", [reply("r1", score)], `models/${GEMINI_NEON}`);
    const freeAi = fakeAi("JOB_STATE_SUCCEEDED", [reply("r1", score)]);
    const paid = new GeminiBatchScorer(paidAi.ai, [GEMINI_NEON], PAID_TAG);
    const free = new GeminiBatchScorer(freeAi.ai);
    const s = new GeminiFirstScorer(paid, new GeminiFirstScorer(free, claude), isPaidBatch);
    const req = [{ roleId: "r1", company: "A", title: "PM", jdText: "fraud" }];

    expect(await s.submit(req, "fraud")).toBe("paid:batches/abc");
    expect(paidAi.created[0].model).toBe(GEMINI_NEON);
    expect(await s.collect("paid:batches/abc")).toMatchObject({ model: GEMINI_NEON, results: [{ roleId: "r1" }] });

    // Spend cap or empty prepay balance: the paid key refuses, the free tier takes it.
    paid.submit = async () => {
      throw new Error("402 PaymentRequired");
    };
    expect(await s.submit(req, "fraud")).toBe("batches/abc");
    expect(await s.collect("batches/abc")).toMatchObject({ model: GEMINI_HYDROGEN });
  });

  it("follows the AI provider setting: Claude only skips Gemini, Gemini only never reaches Claude", async () => {
    const claude = new MockScorer();
    const paid = new GeminiBatchScorer(fakeAi("JOB_STATE_SUCCEEDED", [], `models/${GEMINI_NEON}`).ai, [GEMINI_NEON], PAID_TAG);
    const free = new GeminiBatchScorer(fakeAi("JOB_STATE_SUCCEEDED").ai);
    let mode: "auto" | "gemini" | "claude" = "claude";
    const m = async () => mode;
    const s = new GeminiFirstScorer(paid, new GeminiFirstScorer(free, claude, undefined, m), isPaidBatch, m);
    const req = [{ roleId: "r1", company: "A", title: "PM", jdText: "fraud" }];

    expect(await s.submit(req, "fraud")).toBe("mock_batch_1");

    mode = "gemini";
    paid.submit = async () => {
      throw new Error("402 PaymentRequired");
    };
    expect(await s.submit(req, "fraud")).toBe("batches/abc"); // the free Gemini tier is still Gemini
    free.submit = async () => {
      throw new Error("429 RESOURCE_EXHAUSTED");
    };
    await expect(s.submit(req, "fraud")).rejects.toThrow(/Gemini only/);
    expect(claude.submitted).toHaveLength(1);
  });

  it("keeps Gemini only off Claude even when no Gemini key is set", async () => {
    const keys = [process.env.GEMINI_API_KEY, process.env.GEMINI_PAID_API_KEY];
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_PAID_API_KEY;
    try {
      const claude = new MockScorer();
      const req = [{ roleId: "r1", company: "A", title: "PM", jdText: "fraud" }];
      await expect(geminiFirstScorer(claude, async () => "gemini").submit(req, "m")).rejects.toThrow(/no Gemini key/);
      expect(await geminiFirstScorer(claude, async () => "auto").submit(req, "m")).toBe("mock_batch_1");
    } finally {
      if (keys[0]) process.env.GEMINI_API_KEY = keys[0];
      if (keys[1]) process.env.GEMINI_PAID_API_KEY = keys[1];
    }
  });
});
