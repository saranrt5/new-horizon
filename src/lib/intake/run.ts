import type { SupabaseClient } from "@supabase/supabase-js";
import { importFindRows, runScoreNow, type PipelineDeps } from "../discovery/pipeline";
import { parseExtract } from "./extract";
import { countOutcomes, describeIntake, recordIntake } from "./record";

export const MAX_EXTRACT_BYTES = 900_000; // Vercel's request limit is 4.5 MB; keep uploads well under one function's time.

/**
 * One upload, from the Inbox or from Muse: parse the extract, add each row by the usual rules, record the batch,
 * then send the new roles to the scorer right away. Scores are collected and queued by /api/cron/collect.
 */
export async function importExtract(deps: PipelineDeps, db: SupabaseClient, text: string, by: "user" | "muse", fileName: string | null) {
  if (!text.trim()) throw new Error("The extract is empty.");
  if (text.length > MAX_EXTRACT_BYTES) throw new Error("The extract is over 900 KB: split it.");
  const { format, rows: parsed } = parseExtract(text);
  if (!parsed.length) throw new Error(format === "csv" ? "No rows under the header." : "No job cards with an employer link were found.");
  const rows = await importFindRows(deps, parsed, by);
  const batchId = await recordIntake(db, { by, format, fileName, rows });
  const counts = countOutcomes(rows);
  // A failed send is not a failed upload: the roles are stored and the 2 AM run scores them.
  const scoring = counts.added ? await runScoreNow(deps).catch((e) => ({ batchId: null, roles: 0, note: `scoring waits: ${(e as Error).message}` })) : null;
  return { batchId, format, rows, counts, scoring, summary: describeIntake(rows) };
}
