import "server-only";
import { getSupabase } from "../supabase";
import type { TailorDeps } from "./pipeline";
import { SupabaseTailoringStore } from "./store-supabase";
import { AnthropicBatchTailorer } from "./tailorer";

/** Production wiring. Null (and a 503) until Supabase exists. */
export function tailoringDeps(): TailorDeps | null {
  const db = getSupabase();
  if (!db) return null;
  return {
    store: new SupabaseTailoringStore(db),
    tailorer: process.env.ANTHROPIC_API_KEY ? new AnthropicBatchTailorer() : null,
  };
}
