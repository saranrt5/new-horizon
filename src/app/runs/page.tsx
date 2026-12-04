import { describe, isCutOff, type RunRow } from "@/lib/runs";
import { getSupabase } from "@/lib/supabase";
import { runNowAction } from "../actions";
import { ActionForm, PendingButton, TailorNowButton } from "../action-form";
import { TopBar } from "../top-bar";

export const dynamic = "force-dynamic";
// Retry now runs the tailoring job inside this page's function.
export const maxDuration = 60;

const NAME = { discover: "Find new roles", rank: "Rank and queue", tailor: "Tailor resumes" } as const;
const RUN_NOW = [
  ["discover", "Find new roles", "Reads the job boards and sends new roles for scoring"],
  ["rank", "Rank and queue", "Collects finished scores, builds today's queue, starts tailoring"],
  ["tailor", "Tailor resumes", "Sends roles that need a resume, then collects them here when the batch is done"],
] as const;
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Every scheduled run of the last 14 days, what it did, and the error when it failed. */
export default async function RunsPage() {
  const db = getSupabase();
  const now = new Date();
  const since = new Date(now.getTime() - 14 * 86_400_000).toISOString();
  const rows: RunRow[] = db
    ? ((await db.from("run_log").select("job, started_at, finished_at, ok, summary, error").gte("started_at", since).order("started_at", { ascending: false }))
        .data ?? [])
    : [];
  return (
    <>
      <TopBar title="Runs" />
      <div className="page">
        <p className="lead">Every run in the last 14 days, Pacific time. A failed run shows the error it hit.</p>
        <section className="panel">
          <div className="panel-head">
            <h2>Run now</h2>
            <span>Each takes up to a minute</span>
          </div>
          <div className="run-now">
            {RUN_NOW.map(([job, label, note]) =>
              job === "tailor" ? (
                <TailorNowButton key={job} label={label}>
                  <small className="muted">{note}</small>
                </TailorNowButton>
              ) : (
                <ActionForm key={job} action={runNowAction}>
                  <input type="hidden" name="job" value={job} />
                  <PendingButton label={label} />
                  <small className="muted">{note}</small>
                </ActionForm>
              ),
            )}
          </div>
        </section>
        <section className="panel flush">
          <div className="panel-head">
            <h2>Run history</h2>
            <span>{rows.length === 1 ? "1 run" : `${rows.length} runs`}</span>
          </div>
          {rows.length ? (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Started</th>
                    <th scope="col">Run</th>
                    <th scope="col">Result</th>
                    <th scope="col">What happened</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const d = r.ok ? describe(r.job, r.summary) : null;
                    const cut = isCutOff(r, now);
                    const [label, tone] =
                      cut || r.ok === false ? ["Failed", "tone-urgent"] : r.ok === null ? ["Running", "tone-ready"] : d?.warn ? ["Issues", "tone-attention"] : ["Done", "tone-good"];
                    return (
                      <tr key={r.started_at + r.job}>
                        <td>{when(r.started_at)}</td>
                        <td>{NAME[r.job] ?? r.job}</td>
                        <td>
                          <span className={`chip ${tone}`}>{label}</span>
                        </td>
                        <td className="wrap">{cut ? <span className="err">Cut off before it recorded a result</span> : r.ok === false ? <span className="err">{r.error}</span> : d?.detail}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted" style={{ padding: 16 }}>
              No runs recorded yet. Runs are recorded from this release on; the next one is at 2:00 AM Pacific.
            </p>
          )}
        </section>
      </div>
    </>
  );
}
