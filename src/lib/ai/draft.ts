import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MODELS } from "../domain";
import { costUsd, estimateTokens, type Usage } from "../discovery/scorer";
import { AI_PROVIDERS, GEMINI_HYDROGEN, GEMINI_NEON, geminiUsage, isRequestError, type AiProvider } from "../gemini";
import { openaiModel, openaiUsage, ProviderError } from "../openai";
import { monthSpendUsd } from "../spend";
import { keyName, type Provider } from "./keys";

/**
 * One live call for short writing (follow-up, thank-you, prep brief, re-tailor notes), routed by Settings > AI models
 * > Drafts. Checked against the monthly cap first and recorded in ai_usage. When every provider fails it throws:
 * nothing is ever made up in its place.
 */
export interface DraftAsk {
  purpose: "email" | "research" | "other";
  system: string;
  user: string;
  roleId?: string | null;
  maxTokens?: number;
}

type Call = (a: DraftAsk) => Promise<{ text: string; model: string; usage: Usage }>;

const CALLS: Record<Provider, Call> = {
  async claude(a) {
    const model = MODELS.otherGeos;
    const msg = await new Anthropic().messages.create({ model, max_tokens: a.maxTokens ?? 1500, system: a.system, messages: [{ role: "user", content: a.user }] });
    const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
    return { text, model, usage: { inputTokens: msg.usage.input_tokens, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: msg.usage.output_tokens } };
  },
  async openai(a) {
    const model = openaiModel();
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ model, max_completion_tokens: a.maxTokens ?? 1500, messages: [{ role: "system", content: a.system }, { role: "user", content: a.user }] }),
      cache: "no-store",
    });
    if (!res.ok) throw new ProviderError(`OpenAI answered ${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
    const j = (await res.json()) as { choices: { message: { content: string | null } }[]; usage: Parameters<typeof openaiUsage>[0] };
    return { text: j.choices[0]?.message.content ?? "", model, usage: openaiUsage(j.usage) };
  },
  async gemini(a) {
    const paid = !!process.env.GEMINI_PAID_API_KEY;
    const model = paid ? GEMINI_NEON : GEMINI_HYDROGEN;
    const ai = new GoogleGenAI({ apiKey: paid ? process.env.GEMINI_PAID_API_KEY : process.env.GEMINI_API_KEY });
    const r = await ai.models.generateContent({ model, contents: a.user, config: { systemInstruction: a.system, maxOutputTokens: a.maxTokens ?? 1500 } });
    return { text: r.text ?? "", model, usage: geminiUsage(r) };
  },
};

/** Order for a setting: one provider, or auto = Claude, OpenAI, Gemini; only providers with a key. */
export function draftOrder(setting: AiProvider): Provider[] {
  const order: Provider[] = setting === "auto" ? ["claude", "openai", "gemini"] : [setting];
  return order.filter((p) => keyName(p));
}

export async function draft(db: SupabaseClient, a: DraftAsk): Promise<{ text: string; model: string; costUsd: number }> {
  const { data: s } = await db.from("app_settings").select("*").single();
  const setting: AiProvider = AI_PROVIDERS.includes(s?.draft_provider) ? s!.draft_provider : "auto";
  const order = draftOrder(setting);
  if (!order.length) throw new Error(setting === "auto" ? "No AI key is set." : `Drafts are set to ${setting}, which has no key.`);
  // Worst case at the most expensive model used here, so a draft can never push spend past the cap.
  const worst = costUsd("claude-sonnet-5-5", { inputTokens: estimateTokens(a.system + a.user), cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: a.maxTokens ?? 1500 }, false);
  const cap = Number(s?.monthly_spend_cap_usd ?? 90);
  if ((await monthSpendUsd(db, new Date())) + worst > cap) throw new Error(`The monthly AI cap ($${cap}) is reached, so no draft was written.`);
  let last: unknown;
  for (const p of order) {
    try {
      const r = await CALLS[p](a);
      if (!r.text.trim()) throw new Error(`${p} returned an empty reply`);
      const cost = costUsd(r.model, r.usage, false);
      await db.from("ai_usage").insert({
        purpose: a.purpose,
        model: r.model,
        input_tokens: r.usage.inputTokens,
        cache_read_tokens: r.usage.cacheReadTokens,
        output_tokens: r.usage.outputTokens,
        cost_usd: cost,
        role_id: a.roleId ?? null,
      });
      return { text: r.text.trim(), model: r.model, costUsd: cost };
    } catch (e) {
      last = e;
      if (isRequestError(e)) break;
    }
  }
  throw new Error(`The AI could not write this (${(last as Error)?.message ?? "no reply"}). Nothing was filled in for you.`);
}
