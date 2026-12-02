import { monthSpendUsd } from "@/lib/spend";
import { getSupabase } from "@/lib/supabase";
import { trackingReport } from "@/lib/tracking/supabase";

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

const day = (d: string, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) =>
  new Date(d).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });

export default async function PipelinePage() {
  const db = getSupabase();
  if (!db) return <p className="notice">Database not connected yet, so there is nothing to report.</p>;
  const [{ weeks, overdue }, spend] = await Promise.all([trackingReport(db), monthSpendUsd(db, new Date())]);
  const oldestFirst = [...weeks].reverse();
  const top = Math.max(1, ...weeks.map((w) => Number(w.interviews)));
  return (
    <>
      <header className="page-head">
        <div>
          <h1>Pipeline</h1>
          <p className="sub">From roles found to interviews, by week (Monday start). Interviews per week is the number that counts.</p>
        </div>
      </header>

      {weeks.length ? (
        <section className="panel" aria-labelledby="weeks">
          <h2 id="weeks">Interviews per week</h2>
          <div className="bars">
            {oldestFirst.map((w) => (
              <div key={String(w.week_start)}>
                <b>{String(w.interviews)}</b>
                <span style={{ height: `${(Number(w.interviews) / top) * 100}%` }} />
                <small>{day(String(w.week_start))}</small>
              </div>
            ))}
          </div>
          <div className="table-wrap">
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
                      <td key={key} style={key === "interviews" ? { fontWeight: 700 } : undefined}>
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

      <div className="grid">
        <section className="panel" id="receipts" aria-labelledby="receipts-h">
          <h2 id="receipts-h">No receipt after 48 hours</h2>
          {overdue.length === 0 ? (
            <p className="muted">Every submission older than 48 hours has a matched receipt email.</p>
          ) : (
            <>
              <p className="notice warn">No confirmation email matched these. Check your inbox and the employer&apos;s site; the application may not have gone through.</p>
              <div>
                {overdue.map((o) => (
                  <div key={o.application_id} className="list-row">
                    <span>
                      {o.company}, {o.title}
                    </span>
                    <span className="muted">{new Date(o.submitted_at).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" })}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>

        <section className="panel" id="spend" aria-labelledby="spend-h">
          <h2 id="spend-h">AI spend this month</h2>
          <strong style={{ fontSize: 28 }}>${spend.toFixed(2)}</strong>
          <p className="muted" style={{ fontSize: 14 }}>
            Recorded usage plus batches sent and not yet collected. Scoring and tailoring stop at the monthly cap.
          </p>
        </section>
      </div>
    </>
  );
}
