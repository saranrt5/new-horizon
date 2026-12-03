import "server-only";
import { getSupabase } from "../supabase";
import type { PipelineDeps } from "./pipeline";
import { GeminiBatchScorer, GeminiFirstScorer } from "../gemini";
import { AnthropicBatchScorer } from "./scorer";
import { SupabaseStore } from "./store-supabase";

/**
 * Vercel Cron calls these routes with `Authorization: Bearer $CRON_SECRET`.
 * Returns a Response to send back when the request must stop here.
 */
export function guardCron(req: Request): Response | null {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  return null;
}

/** Production wiring. Null (and a 503) until Supabase exists. */
export function productionDeps(): PipelineDeps | null {
  const db = getSupabase();
  if (!db) return null;
  const claude = process.env.ANTHROPIC_API_KEY ? new AnthropicBatchScorer() : null;
  return {
    store: new SupabaseStore(db),
    // Gemini credits first, Claude once Gemini refuses (both keys needed to switch).
    scorer: claude && process.env.GEMINI_API_KEY ? new GeminiFirstScorer(new GeminiBatchScorer(), claude) : claude,
    fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }),
    jobBankCsvUrl: process.env.JOB_BANK_CSV_URL || null,
  };
}
