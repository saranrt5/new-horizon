import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { AnthropicBatchScorer, costUsd, estimateBatchCost, MockScorer, SCORER_MODEL, toScore } from "./scorer";

describe("toScore", () => {
  it("clamps each part to the rubric and sums them", () => {
    expect(toScore({ required: 60, responsibilities: 12, domain: -3, level: 14.6, top_misses: ["a", "b", "c", "d"] })).toEqual({
      score: 50 + 12 + 0 + 15,
      breakdown: { required: 50, responsibilities: 12, domain: 0, level: 15 },
      topMisses: ["a", "b", "c"],
    });
  });
});

describe("cost", () => {
  it("prices Sonnet 5.5 batch calls at half the list price", () => {
    const u = { inputTokens: 1_000_000, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 100_000 };
    expect(costUsd("claude-sonnet-5-5", u, false)).toBe(3);
    expect(costUsd("claude-sonnet-5-5", u, true)).toBe(1.5);
  });
  it("estimates a 60-role day well under a dollar", () => {
    const reqs = Array.from({ length: 60 }, (_, i) => ({ roleId: `r${i}`, company: "A", title: "Senior PM", jdText: "x".repeat(6000) }));
    const est = estimateBatchCost(reqs, "m".repeat(36000));
    expect(est).toBeGreaterThan(0.3);
    expect(est).toBeLessThan(1);
  });
});

function fakeClient(results: unknown[], status = "ended") {
  const created: unknown[] = [];
  const client = {
    messages: {
      batches: {
        create: async (body: unknown) => {
          created.push(body);
          return { id: "msgbatch_1" };
        },
        retrieve: async () => ({ processing_status: status }),
        results: async () =>
          (async function* () {
            yield* results;
          })(),
      },
    },
  };
  return { client: client as unknown as Anthropic, created };
}

describe("AnthropicBatchScorer", () => {
  it("sends one Sonnet request per role with the masters cached and a JSON schema", async () => {
    const { client, created } = fakeClient([]);
    const scorer = new AnthropicBatchScorer(client);
    const id = await scorer.submit([{ roleId: "role-1", company: "Acme", title: "Senior PM", jdText: "Fraud" }], "MASTERS");
    expect(id).toBe("msgbatch_1");
    const body = created[0] as { requests: { custom_id: string; params: Record<string, unknown> }[] };
    const p = body.requests[0].params as {
      model: string;
      system: { text: string; cache_control?: unknown }[];
      output_config: { format: { type: string } };
      messages: { content: string }[];
    };
    expect(body.requests[0].custom_id).toBe("role-1");
    expect(p.model).toBe(SCORER_MODEL);
    expect(p.model).toBe("claude-sonnet-5-5");
    expect(p.system[1].text).toContain("MASTERS");
    expect(p.system[1].cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
    expect(p.output_config.format.type).toBe("json_schema");
    expect(p.messages[0].content).toContain("Fraud");
  });

  it("reports a running batch as pending", async () => {
    const { client } = fakeClient([], "in_progress");
    expect(await new AnthropicBatchScorer(client).collect("msgbatch_1")).toEqual({ status: "pending" });
  });

  it("parses results, prices them, and lists failures for a retry", async () => {
    const ok = {
      custom_id: "role-1",
      result: {
        type: "succeeded",
        message: {
          stop_reason: "end_turn",
          content: [{ type: "text", text: JSON.stringify({ required: 40, responsibilities: 15, domain: 10, level: 12, top_misses: ["crypto"] }) }],
          usage: { input_tokens: 1500, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 9000 },
        },
      },
    };
    const bad = { custom_id: "role-2", result: { type: "errored", error: { type: "api_error" } } };
    const refused = {
      custom_id: "role-3",
      result: { type: "succeeded", message: { stop_reason: "refusal", content: [], usage: { input_tokens: 1, output_tokens: 0 } } },
    };
    const { client } = fakeClient([ok, bad, refused]);
    const res = await new AnthropicBatchScorer(client).collect("msgbatch_1");
    expect(res.status).toBe("done");
    if (res.status !== "done") return;
    expect(res.results).toHaveLength(1);
    expect(res.results[0]).toMatchObject({ roleId: "role-1", score: 77, topMisses: ["crypto"] });
    expect(res.results[0].costUsd).toBeCloseTo((1500 * 2 + 9000 * 0.1 + 200 * 10) / 1e6 / 2, 6);
    expect(res.failedRoleIds).toEqual(["role-2", "role-3"]);
  });
});

describe("MockScorer", () => {
  it("is deterministic", async () => {
    const s = new MockScorer();
    const req = [{ roleId: "a", company: "A", title: "Senior PM", jdText: "fraud risk payments" }];
    const r1 = await s.collect(await s.submit(req, "fraud risk"));
    const r2 = await s.collect(await s.submit(req, "fraud risk"));
    expect(r1).toEqual(r2);
  });
});
