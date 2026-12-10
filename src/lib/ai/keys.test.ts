import { afterEach, describe, expect, it } from "vitest";
import { readStatus, testKey } from "./keys";

describe("key check", () => {
  const saved = process.env.OPENAI_API_KEY;
  afterEach(() => (saved ? (process.env.OPENAI_API_KEY = saved) : delete process.env.OPENAI_API_KEY));

  it("reads 401/403 as a bad key and 402/429 as quota", () => {
    expect([200, 401, 403, 402, 429, 500].map(readStatus)).toEqual(["works", "invalid", "invalid", "quota", "quota", "unreachable"]);
  });

  it("says missing without calling out, and sends the key only in a header", async () => {
    delete process.env.OPENAI_API_KEY;
    expect(await testKey("openai", async () => Response.json({}))).toBe("missing");
    process.env.OPENAI_API_KEY = "sk-test";
    let seen: RequestInit | undefined;
    let url = "";
    expect(await testKey("openai", async (u, init) => ((url = u), (seen = init), new Response("", { status: 429 })))).toBe("quota");
    expect(url).not.toContain("sk-test");
    expect((seen?.headers as Record<string, string>).authorization).toBe("Bearer sk-test");
  });
});
