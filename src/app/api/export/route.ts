import { getSupabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Everything Saran owns, behind the app password (middleware). Emailed codes are left out.
const TABLES = [
  "app_settings", "resume_sources", "roles", "scores", "tailored_resumes", "tailored_bullets", "applications",
  "application_events", "answer_bank", "interview_rounds", "offers", "follow_ups", "email_suggestions",
  "intake_batches", "intake_rows", "tailor_instructions", "tailoring_jobs", "ai_usage", "discovery_runs", "run_log", "notifications",
] as const;
const OMIT: Record<string, string[]> = { applications: ["email_code"] };
const PAGE = 1000;
// Primary key of each table: pages ordered by it never skip or repeat a row. Default "id".
const KEY: Record<string, string[]> = { offers: ["application_id"], intake_rows: ["batch_id", "position"], notifications: ["key"] };

/** Settings > Export: every table, every row (read in pages, never truncated), as one JSON download. */
export async function GET() {
  const db = getSupabase();
  if (!db) return Response.json({ error: "Database is not configured" }, { status: 503 });
  const out: Record<string, unknown[]> = {};
  for (const t of TABLES) {
    const rows: Record<string, unknown>[] = [];
    for (let from = 0; ; from += PAGE) {
      let q = db.from(t).select("*");
      for (const k of KEY[t] ?? ["id"]) q = q.order(k, { ascending: true });
      const { data, error } = await q.range(from, from + PAGE - 1);
      if (error) return Response.json({ error: `Export stopped at ${t}. Nothing was downloaded.` }, { status: 500 });
      rows.push(...(data ?? []));
      if (!data || data.length < PAGE) break;
    }
    out[t] = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !(OMIT[t] ?? []).includes(k))));
  }
  const day = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify({ exported_at: new Date().toISOString(), tables: out }), {
    headers: { "content-type": "application/json", "content-disposition": `attachment; filename="new-horizon-${day}.json"`, "cache-control": "no-store" },
  });
}
