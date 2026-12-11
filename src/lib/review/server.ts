import "server-only";
import { getSupabase } from "../supabase";
import { MemoryReviewStore, sampleDiffs, sampleItems } from "./store-memory";
import type { ReviewStore } from "./store";
import { SupabaseReviewStore } from "./store-supabase";

let sample: MemoryReviewStore | undefined;

/**
 * Supabase when configured. Without it, REVIEW_SAMPLE_DATA=1 serves made-up
 * roles (kept in memory until restart) so the screens can be tried; otherwise null.
 */
export function reviewStore(): ReviewStore | null {
  const db = getSupabase();
  if (db) return new SupabaseReviewStore(db);
  if (process.env.REVIEW_SAMPLE_DATA === "1") return (sample ??= new MemoryReviewStore(sampleItems(), sampleDiffs()));
  return null;
}
