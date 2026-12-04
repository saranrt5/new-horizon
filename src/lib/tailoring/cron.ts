import "server-only";
import { getSupabase } from "../supabase";
import type { TailorDeps } from "./pipeline";
import { SupabaseTailoringStore } from "./store-supabase";
import { aiProvider, geminiFirstTailorer } from "../gemini";
import { AnthropicBatchTailorer } from "./tailorer";

/** Production wiring. Null (and a 503) until Supabase exists. */
export function tailoringDeps(): TailorDeps | null {
  const db = getSupabase();
  if (!db) return null;
  const claude = process.env.ANTHROPIC_API_KEY ? new AnthropicBatchTailorer() : null;
  // Paid Neon, then Gemini free tier (Hydrogen, then Flash-Lite), then Claude once both refuse.
  // GEMINI_TAILORING=off sends new resumes to Claude; Gemini batches in flight are still collected.
  const sendToGemini = process.env.GEMINI_TAILORING !== "off";
  return {
    store: new SupabaseTailoringStore(db),
    tailorer: claude && geminiFirstTailorer(claude, sendToGemini, aiProvider(db)),
  };
}
