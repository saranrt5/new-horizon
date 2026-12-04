import { monthSpendUsd } from "@/lib/spend";
import { getSupabase } from "@/lib/supabase";
import { interviewBoard } from "@/lib/tracking/board";
import { trackingReport } from "@/lib/tracking/supabase";
import { InterviewBoard } from "../interview-board";
import Link from "next/link";
import { TopBar } from "../top-bar";

export const dynamic = "force-dynamic";

const COLS = [
  ["roles_found", "Found"],
  ["queued", "Queued"],
  ["approved", "Approved"],
  ["submitted", "Submitted"],
  ["confirmed", "Confirmed"],
  ["interviews", "Interviews"],
  ["offers", "Offers"],
  ["rejections", "Rejections"],
] as const;

/** Interviews a week the search aims for (placeholder until Saran sets one). */
const TARGET = 3;

const day = (d: string, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) =>
  new Date(d).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });

export default async function PipelinePage() {
  const db = getSupabase();
  if (!db)
    return (
      <div className="page">
        <p className="notice">Database not connected yet, so there is nothing to report.</p>
      </div>
    );
  const [{ weeks, overdue }, spend, { data: recent }, board] = await Promise.all([
    trackingReport(db),
    monthSpendUsd(db, new Date()),
    db.from("roles").select("id, company, title, status, created_at").order("created_at", { ascending: false }).limit(25),
    interviewBoard(db).catch(() => []),
  ]);
  const oldestFirst = [...weeks].reverse();
  const top = Math.max(1, ...weeks.map((w) => Number(w.interviews)));
  return (
    <>
      <TopBar title="Pipeline">
        <span>
          Spend <b>${spend.toFixed(2)}</b> this month
        </span>
      </TopBar>
      <div className="page">
        <p className="lead">From roles found to interviews, by week (Monday start). Interviews per week is the number that counts.</p>

        <InterviewBoard cards={board} />

        {weeks.length ? (
          <section className="panel flush" aria-labelledby="weeks">
            <div className="panel-head">
              <h2 id="weeks">Interviews per week</h2>
              <span>
                Last {weeks.length} weeks · target {TARGET} a week, teal bars reached it
              </span>
            </div>
            <div className="bars">
              {oldestFirst.map((w) => (
                <div key={String(w.week_start)} className={Number(w.interviews) >= TARGET ? "met" : undefined}>
                  <b>{String(w.interviews)}</b>
                  <span style={{ height: `${(Number(w.interviews) / top) * 100}%` }} />
                  <small>{day(String(w.week_start))}</small>
                </div>
              ))}
            </div>
            <div className="table-wrap" style={{ borderTop: "1px solid var(--border)" }}>
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Week of</th>
                    {COLS.map(([, label]) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {weeks.map((w) => (
                    <tr key={String(w.week_start)}>
                      <td>{day(String(w.week_start), { month: "short", day: "numeric", year: "numeric" })}</td>
                      {COLS.map(([key]) => (
                        <td key={key} className={key === "interviews" ? "key" : undefined}>
                          {String(w[key])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
          <p className="notice">No activity yet.</p>
        )}

        <section className="panel flush" aria-labelledby="recent">
          <div className="panel-head">
            <h2 id="recent">Latest roles</h2>
            <span>Open one to see its full timeline</span>
          </div>
          {recent?.length ? (
            <ul className="list">
              {recent.map((r) => (
                <li key={r.id} className="list-row">
                  <Link href={`/role/${r.id}`}>
                    {r.company}, {r.title}
                  </Link>
                  <span className="muted">
                    {r.status.replace("_", " ")} · {day(r.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted" style={{ padding: 16 }}>
              No roles found yet.
            </p>
          )}
        </section>

        <div className="grid">
          <section className="panel" id="receipts" aria-labelledby="receipts-h">
            <h2 id="receipts-h">No receipt after 48 hours</h2>
            {overdue.length === 0 ? (
              <p className="muted">Every submission older than 48 hours has a matched receipt email.</p>
            ) : (
              <>
                <p className="notice warn">
                  No confirmation email matched these. Check your inbox and the employer&apos;s site; the application may not have gone through.
                </p>
                <div>
                  {overdue.map((o) => (
                    <div key={o.application_id} className="list-row">
                      <span>
                        {o.company}, {o.title}
                      </span>
                      <span className="muted">
                        {new Date(o.submitted_at).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" })}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>

          <section className="panel" id="spend" aria-labelledby="spend-h">
            <h2 id="spend-h">AI spend this month</h2>
            <div className="metric">${spend.toFixed(2)}</div>
            <p className="muted">Recorded usage plus batches sent and not yet collected. Scoring and tailoring stop at the monthly cap.</p>
          </section>
        </div>
      </div>
    </>
  );
}
