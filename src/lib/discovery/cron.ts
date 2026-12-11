import "server-only";
import { getSupabase } from "../supabase";
import type { PipelineDeps } from "./pipeline";
import { aiProvider, geminiFirstScorer } from "../gemini";
import { AnthropicBatchScorer } from "./scorer";
import { SupabaseStore } from "./store-supabase";

/**
 * Vercel Cron calls these routes with `Authorization: Bearer $CRON_SECRET`.
 * Returns a Response to send back when the request must stop here.
 */
export async function guardCron(req: Request, opts: { allowPaused?: boolean } = {}): Promise<Response | null> {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  // Settings > Schedule > Pause: every scheduled run answers "paused" and does nothing (the collector only fetches what was already paid for).
  if (opts.allowPaused) return null;
  const db = getSupabase();
  const { data } = db ? await db.from("app_settings").select("paused").maybeSingle() : { data: null };
  if (data?.paused) return Response.json({ paused: true });
  return null;
}

/** Production wiring. Null (and a 503) until Supabase exists. */
export function productionDeps(): PipelineDeps | null {
  const db = getSupabase();
  if (!db) return null;
  const claude = process.env.ANTHROPIC_API_KEY ? new AnthropicBatchScorer() : null;
  return {
    store: new SupabaseStore(db),
    // Paid Neon, then Gemini free tier, then Claude once both refuse.
    scorer: claude && geminiFirstScorer(claude, aiProvider(db, "score")),
    fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }),
    jobBankCsvUrl: process.env.JOB_BANK_CSV_URL || null,
  };
}
