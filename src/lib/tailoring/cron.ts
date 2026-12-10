import "server-only";
import { getSupabase } from "../supabase";
import type { TailorDeps } from "./pipeline";
import { SupabaseTailoringStore } from "./store-supabase";
import { aiProvider, geminiFirstTailorer, type AiProvider } from "../gemini";
import { AnthropicBatchTailorer } from "./tailorer";
import { runTailorSubmit } from "./pipeline";
import { logRun } from "../runs";

/** Production wiring. Null (and a 503) until Supabase exists. */
/** `provider` pins one provider for this call (Tailor again with a chosen model) instead of reading Settings. */
export function tailoringDeps(provider?: AiProvider): TailorDeps | null {
  const db = getSupabase();
  if (!db) return null;
  const claude = process.env.ANTHROPIC_API_KEY ? new AnthropicBatchTailorer() : null;
  // Paid Neon, then Gemini free tier (Hydrogen, then Flash-Lite), then Claude once both refuse.
  // GEMINI_TAILORING=off sends new resumes to Claude; Gemini batches in flight are still collected.
  const sendToGemini = process.env.GEMINI_TAILORING !== "off";
  return {
    store: new SupabaseTailoringStore(db),
    tailorer: claude && geminiFirstTailorer(claude, provider === "gemini" || sendToGemini, provider ? async () => provider : aiProvider(db, "tailor")),
  };
}

/** Sends today's queued roles for tailoring right away (after rank or from Run now); the next tailor run or Run now collects them. */
export async function submitTailoringNow() {
  const deps = tailoringDeps();
  const db = getSupabase();
  if (!deps || !db) return null;
  return logRun(db, "tailor", async () => ({ submitted: await runTailorSubmit(deps) }));
}
