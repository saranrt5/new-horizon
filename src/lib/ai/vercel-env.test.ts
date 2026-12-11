import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { keyLooksValid, saveEnvToVercel } from "./vercel-env";

describe("keyLooksValid", () => {
  it("wants the provider's prefix and no spaces", () => {
    expect(keyLooksValid("claude", "sk-ant-api03-" + "a".repeat(30))).toBe(true);
    expect(keyLooksValid("claude", "sk-" + "a".repeat(30))).toBe(false);
    expect(keyLooksValid("openai", "sk-proj-" + "a".repeat(30))).toBe(true);
    expect(keyLooksValid("gemini", "AIza" + "a".repeat(35))).toBe(true);
    expect(keyLooksValid("gemini", "AIza bad key with spaces")).toBe(false);
  });
});

describe("saveEnvToVercel", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("upserts a sensitive variable, then redeploys the running deployment", async () => {
    vi.stubEnv("VERCEL_API_TOKEN", "tok");
    vi.stubEnv("VERCEL_PROJECT_ID", "prj_1");
    vi.stubEnv("VERCEL_DEPLOYMENT_ID", "dpl_1");
    vi.stubEnv("VERCEL_TEAM_ID", "team_1");
    const calls: [string, RequestInit][] = [];
    const f = async (url: string, init?: RequestInit) => (calls.push([url, init!]), new Response("{}", { status: 200 }));
    expect(await saveEnvToVercel("ANTHROPIC_API_KEY", "sk-ant-x", f)).toEqual({ redeployed: true });
    expect(calls[0][0]).toBe("https://api.vercel.com/v10/projects/prj_1/env?teamId=team_1&upsert=true");
    expect(JSON.parse(String(calls[0][1].body))).toMatchObject({ key: "ANTHROPIC_API_KEY", type: "sensitive", target: ["production", "preview"] });
    expect(JSON.parse(String(calls[1][1].body))).toMatchObject({ deploymentId: "dpl_1", target: "production" });
  });
  it("refuses without a token, and never echoes Vercel's error body", async () => {
    vi.stubEnv("VERCEL_API_TOKEN", "");
    await expect(saveEnvToVercel("K", "v")).rejects.toThrow(/VERCEL_API_TOKEN/);
    vi.stubEnv("VERCEL_API_TOKEN", "tok");
    vi.stubEnv("VERCEL_PROJECT_ID", "prj_1");
    const f = async () => new Response('{"echo":"sk-ant-secret"}', { status: 403 });
    await expect(saveEnvToVercel("K", "sk-ant-secret", f)).rejects.toThrow(/HTTP 403/);
    await expect(saveEnvToVercel("K", "sk-ant-secret", f)).rejects.not.toThrow(/secret/);
  });
});
