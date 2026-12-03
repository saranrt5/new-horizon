import "server-only";
import { getSupabase } from "../supabase";
import type { TailorDeps } from "./pipeline";
import { SupabaseTailoringStore } from "./store-supabase";
import { GEMINI_MODEL, GeminiBatchTailorer, GeminiFirstTailorer } from "../gemini";
import { AnthropicBatchTailorer } from "./tailorer";

/** Production wiring. Null (and a 503) until Supabase exists. */
export function tailoringDeps(): TailorDeps | null {
  const db = getSupabase();
  if (!db) return null;
  const claude = process.env.ANTHROPIC_API_KEY ? new AnthropicBatchTailorer() : null;
  // Gemini credits first, Claude once Gemini refuses. GEMINI_TAILORING=off keeps resumes on Claude.
  const gemini = process.env.GEMINI_API_KEY && process.env.GEMINI_TAILORING !== "off";
  return {
    store: new SupabaseTailoringStore(db),
    // Neon, then Flash (if Neon refuses, e.g. no batch support), then Claude.
    tailorer: claude && gemini ? new GeminiFirstTailorer(new GeminiBatchTailorer(), new GeminiFirstTailorer(new GeminiBatchTailorer(undefined, GEMINI_MODEL), claude)) : claude,
  };
}
