import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { guardCron } from "@/lib/discovery/cron";
import { GEMINI_NEON } from "@/lib/gemini";
import { getSupabase } from "@/lib/supabase";
import { jobMessage, RULES, systemBlocks } from "@/lib/tailoring/prompt";
import { TAILOR_SCHEMA } from "@/lib/tailoring/schema";
import { bankForPrompt, buildBank } from "@/lib/tailoring/sources";
import { SupabaseTailoringStore } from "@/lib/tailoring/store-supabase";
import { MAX_OUTPUT_TOKENS } from "@/lib/tailoring/tailorer";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** A request still running after this long passed validation: abort it, so the probe costs almost nothing. */
const WAIT_MS = 20_000;

/**
 * shortcut: one-off diagnosis of why every tailoring request is rejected (12-03); delete once fixed.
 * Sends one real tailoring request per variant to Claude and Gemini Neon, synchronously, and
 * reports each provider's own error text, or "accepted" when the request was still running.
 */
export async function GET(req: Request) {
  const stop = guardCron(req);
  if (stop) return stop;
  const db = getSupabase();
  if (!db) return Response.json({ error: "Supabase is not configured" }, { status: 503 });
  const sources = await new SupabaseTailoringStore(db).getSources();
  if (!sources) return Response.json({ error: "no sources" }, { status: 503 });
  const bank = buildBank(sources.templateText, sources.masters);
  const role = (await db.from("roles").select("id, company, title, jd_text").eq("status", "queued").limit(1).single()).data;
  if (!role) return Response.json({ error: "no queued role" }, { status: 503 });
  const user = jobMessage({ roleId: role.id, company: role.company, title: role.title, jdText: role.jd_text ?? "" });

  const run = async (fn: (signal: AbortSignal) => Promise<unknown>) => {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), WAIT_MS);
    try {
      await fn(ac.signal);
      return "accepted (finished)";
    } catch (e) {
      return ac.signal.aborted ? "accepted (still running at 20s)" : String((e as Error).message).slice(0, 800);
    } finally {
      clearTimeout(t);
    }
  };

  const claude = new Anthropic();
  const base = { model: "claude-sonnet-5-5", max_tokens: MAX_OUTPUT_TOKENS, system: systemBlocks(bank), messages: [{ role: "user" as const, content: user }] };
  const schema = { type: "json_schema" as const, schema: TAILOR_SCHEMA };
  const gemini = new GoogleGenAI({ apiKey: process.env.GEMINI_PAID_API_KEY });
  const system = { parts: [{ text: `${RULES}\n\nMaster resumes, numbered by line (the only evidence):\n\n${bankForPrompt(bank)}` }] };
  const g = (signal: AbortSignal, config: object) =>
    gemini.models.generateContent({ model: GEMINI_NEON, contents: [{ role: "user", parts: [{ text: user }] }], config: { systemInstruction: system, maxOutputTokens: MAX_OUTPUT_TOKENS, abortSignal: signal, ...config } });

  const probes: Record<string, (s: AbortSignal) => Promise<unknown>> = {
    claude_as_sent: (signal) => claude.messages.create({ ...base, thinking: { type: "adaptive" }, output_config: { effort: "medium", format: schema } }, { signal, maxRetries: 0 }),
    claude_no_schema: (signal) => claude.messages.create({ ...base, thinking: { type: "adaptive" }, output_config: { effort: "medium" } }, { signal, maxRetries: 0 }),
    claude_thinking_off: (signal) => claude.messages.create({ ...base, thinking: { type: "between_tools" }, output_config: { effort: "medium", format: schema } }, { signal, maxRetries: 0 }),
    neon_as_sent: (signal) => g(signal, { responseMimeType: "application/json", responseJsonSchema: TAILOR_SCHEMA, thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } }),
    neon_no_schema: (signal) => g(signal, { responseMimeType: "application/json", thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } }),
    neon_no_thinking_level: (signal) => g(signal, { responseMimeType: "application/json", responseJsonSchema: TAILOR_SCHEMA }),
  };
  const out = Object.fromEntries(await Promise.all(Object.entries(probes).map(async ([k, fn]) => [k, await run(fn)])));
  return Response.json(out);
}
