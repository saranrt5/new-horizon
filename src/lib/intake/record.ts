import type { SupabaseClient } from "@supabase/supabase-js";
import type { IntakeRowResult } from "../discovery/pipeline";
import type { ExtractFormat } from "./extract";

export type Outcome = IntakeRowResult["outcome"];
export const OUTCOMES: Outcome[] = ["added", "already_had", "filtered", "needs_info"];

export function countOutcomes(rows: IntakeRowResult[]): Record<Outcome, number> {
  return Object.fromEntries(OUTCOMES.map((o) => [o, rows.filter((r) => r.outcome === o).length])) as Record<Outcome, number>;
}

/** Stores one upload and its per-row results for the Inbox. Returns the batch id. */
export async function recordIntake(
  db: SupabaseClient,
  b: { by: "user" | "muse"; format: ExtractFormat; fileName: string | null; rows: IntakeRowResult[] },
): Promise<string> {
  const { data, error } = await db
    .from("intake_batches")
    .insert({ uploaded_by: b.by, format: b.format, file_name: b.fileName?.slice(0, 200) ?? null, counts: countOutcomes(b.rows) })
    .select("id")
    .single();
  if (error) throw new Error(`record upload: ${error.message}`);
  for (let i = 0; i < b.rows.length; i += 200) {
    const part = b.rows.slice(i, i + 200).map((r, j) => ({ batch_id: data.id, position: i + j + 1, ...r }));
    const res = await db.from("intake_rows").insert(part);
    if (res.error) throw new Error(`record upload rows: ${res.error.message}`);
  }
  return data.id as string;
}

/** One-line summary of an upload, for the toast, Telegram and Muse. */
export function describeIntake(rows: IntakeRowResult[]): string {
  const c = countOutcomes(rows);
  return `${rows.length} rows: ${c.added} added, ${c.already_had} already had, ${c.filtered} filtered, ${c.needs_info} need info.`;
}
