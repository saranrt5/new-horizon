/**
 * Live model lists for Settings > AI models, from each provider whose key is set in Vercel env. Read once an hour per
 * server instance; a provider that fails (or has no key) is shown as unavailable with the reason, and is asked again sooner.
 * Keys never leave the server.
 */
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { hasPrice } from "../discovery/scorer";
import { PROVIDERS, type Provider } from "./keys";

export interface ListedModel {
  id: string;
  name: string;
  /** False: not in the price table, so the cap check charges it at the provider's dearest known price. */
  priced: boolean;
}
export interface ModelList {
  provider: Provider;
  models: ListedModel[];
  /** Why the list is unavailable (no key, or the provider's answer). */
  error?: string;
}

const listed = (id: string, name: string): ListedModel => ({ id, name, priced: hasPrice(id) });

/** Claude models only (the list can hold others in future). */
export const anthropicModels = (items: { id: string; display_name?: string }[]) =>
  items.filter((m) => m.id.startsWith("claude-")).map((m) => listed(m.id, m.display_name || m.id));

/** Gemini text models that write replies (generateContent), not image, speech, live or embedding ones. */
export const geminiModels = (items: { name?: string; displayName?: string; supportedActions?: string[] }[]) =>
  items
    .filter((m) => m.name && m.supportedActions?.includes("generateContent") && /gemini/.test(m.name) && !/image|tts|audio|live|embedding/i.test(m.name))
    .map((m) => listed(m.name!.replace(/^models\//, ""), m.displayName || m.name!.replace(/^models\//, "")))
    .sort((a, b) => a.id.localeCompare(b.id));

/** OpenAI chat models (gpt-*, o-series), not audio, realtime, image, search, embedding or moderation ones. */
export const openaiModels = (items: { id: string }[]) =>
  items
    .filter((m) => /^(gpt-|o\d|chatgpt-)/.test(m.id) && !/audio|realtime|transcribe|tts|image|search|embedding|moderation|instruct/.test(m.id))
    .map((m) => listed(m.id, m.id))
    .sort((a, b) => a.id.localeCompare(b.id));

const KEY: Record<Provider, () => string | undefined> = {
  claude: () => process.env.ANTHROPIC_API_KEY,
  gemini: () => process.env.GEMINI_API_KEY || process.env.GEMINI_PAID_API_KEY,
  openai: () => process.env.OPENAI_API_KEY,
};
const NO_KEY: Record<Provider, string> = { claude: "ANTHROPIC_API_KEY", gemini: "GEMINI_API_KEY", openai: "OPENAI_API_KEY" };

async function fetchList(p: Provider): Promise<ModelList> {
  const key = KEY[p]();
  if (!key) return { provider: p, models: [], error: `No key set (${NO_KEY[p]} in Vercel)` };
  try {
    if (p === "claude") {
      const items: { id: string; display_name?: string }[] = [];
      for await (const m of new Anthropic({ apiKey: key, timeout: 10_000 }).models.list({ limit: 100 })) items.push(m);
      return { provider: p, models: anthropicModels(items) };
    }
    if (p === "gemini") {
      const items: { name?: string; displayName?: string; supportedActions?: string[] }[] = [];
      for await (const m of await new GoogleGenAI({ apiKey: key }).models.list({ config: { pageSize: 100 } })) items.push(m);
      return { provider: p, models: geminiModels(items) };
    }
    // No OpenAI SDK in this app: its plain models endpoint, like the rest of src/lib/openai.ts.
    const res = await fetch("https://api.openai.com/v1/models", { headers: { authorization: `Bearer ${key}` }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`OpenAI answered ${res.status}`);
    return { provider: p, models: openaiModels(((await res.json()) as { data: { id: string }[] }).data ?? []) };
  } catch (e) {
    return { provider: p, models: [], error: `Could not load the model list: ${((e as Error).message || "no answer").slice(0, 120)}` };
  }
}

const HOUR = 3_600_000;
let cache: { until: number; lists: ModelList[] } | null = null;

/** Every provider's list, cached an hour (5 minutes while one of them failed). */
export async function modelLists(): Promise<ModelList[]> {
  if (cache && Date.now() < cache.until) return cache.lists;
  const lists = await Promise.all(PROVIDERS.map(fetchList));
  cache = { until: Date.now() + (lists.some((l) => l.error) ? 5 * 60_000 : HOUR), lists };
  return lists;
}

/** Display names by model id, for labels such as "Tailoring on Claude Opus 5.5". Empty when the lists can't be read. */
export async function modelNames(): Promise<Map<string, string>> {
  const lists = await modelLists().catch(() => [] as ModelList[]);
  return new Map(lists.flatMap((l) => l.models.map((m) => [m.id, m.name] as const)));
}
