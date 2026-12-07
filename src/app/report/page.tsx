import { ActionForm, PendingButton } from "../action-form";
import { matchReceiptAction } from "../actions";
import { monthSpendUsd } from "@/lib/spend";
import { getSupabase } from "@/lib/supabase";
import { interviewBoard } from "@/lib/tracking/board";
import { interviewsSince, trackingReport } from "@/lib/tracking/supabase";
import { loadTargetRates, TARGETS, type Rate } from "@/lib/tracking/targets";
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

const pct = (r: Rate) => (r.total ? `${Math.round((100 * r.hits) / r.total)}%` : "–");

const day = (d: string, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) =>
  new Date(d).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });

export default async function PipelinePage({ searchParams }: { searchParams: Promise<{ iv?: string }> }) {
  const { iv } = await searchParams;
  const db = getSupabase();
  if (!db)
    return (
      <>
        <TopBar title="Outcomes" />
        <div className="page"><p className="notice">Database not connected yet, so there is nothing to report.</p></div>
      </>
    );
  const [{ weeks, overdue }, spend, { data: recent }, board, settings, rates] = await Promise.all([
    trackingReport(db),
    monthSpendUsd(db, new Date()),
    db.from("roles").select("id, company, title, status, created_at").order("created_at", { ascending: false }).limit(25),
    interviewBoard(db).catch(() => []),
    db.from("app_settings").select("weekly_interview_target").single(),
    loadTargetRates(db).catch(() => null),
  ]);
  const oldestFirst = [...weeks].reverse();
  const top = Math.max(1, ...weeks.map((w) => Number(w.interviews)));
  const now = new Date();
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7))).toISOString().slice(0, 10);
  const interviews = iv ? await interviewsSince(db, `${monday}T00:00:00Z`) : null;
  const thisWeek = Number(weeks.find((w) => String(w.week_start) === monday)?.interviews ?? 0);
  // The view skips empty weeks, so take the last four calendar weeks by date, not the last four rows.
  const since = new Date(Date.parse(monday) - 21 * 86_400_000).toISOString().slice(0, 10);
  const last4 = weeks.filter((w) => String(w.week_start) >= since);
  const sum = (k: string) => last4.reduce((t, w) => t + Number(w[k] ?? 0), 0);
  const [iv4, confirmed4] = [sum("interviews"), sum("confirmed")];
  return (
    <>
      <TopBar title="Outcomes">
        <span>
          Spend <b>${spend.toFixed(2)}</b> this month
        </span>
      </TopBar>
      <div className="page outcomes-page">
        <section className="kpis three" aria-label="Interviews at a glance">
          <Link className="kpi link" href={iv ? "/report" : "/report?iv=week#iv"} aria-expanded={!!iv}>
            <h2>Interviews this week</h2>
            <strong>{thisWeek} / {settings.data?.weekly_interview_target ?? 3}</strong>
            <small>Weekly target · Monday start · {iv ? "Hide details" : "Show details"}</small>
          </Link>
          <div className="kpi">
            <h2>Interviews / receipts, 4 weeks</h2>
            <strong>
              {iv4} / {confirmed4}
            </strong>
            <small>Interviews and matched receipts in the same 4 weeks; not the same applications</small>
          </div>
          <div className="kpi">
            <h2>Needs verification</h2>
            <strong>{overdue.length}</strong>
            <small>{overdue.length ? "No receipt after 48 hours" : "Every receipt matched"}</small>
          </div>
        </section>

        {rates ? (
          <section className="kpis three" aria-label="Targets since the start">
            {(
              [
                ["Fact check passed first try", rates.firstTryPass, TARGETS.firstTryPass, "first tries"],
                ["Approved as first drafted", rates.approvedFirstDraft, TARGETS.approvedFirstDraft, "approved; edits made outside the app aren't seen"],
                ["Applications to interview", rates.applyToInterview, TARGETS.applyToInterview, "sent applications"],
              ] as const
            ).map(([label, rate, target, of]) => (
              <div className="kpi" key={label}>
                <h2>{label}</h2>
                <strong>
                  {pct(rate)} <small>target {Math.round(target * 100)}%</small>
                </strong>
                <small>
                  {rate.hits} of {rate.total} {of}
                </small>
              </div>
            ))}
          </section>
        ) : null}

        <details className="panel">
          <summary>Match a Gmail receipt</summary>
          <p>If the extension is offline, enter one receipt from your job-search mailbox.</p>
          <ActionForm action={matchReceiptAction} className="settings-form">
            <label>Gmail message link<input type="url" name="link" required /></label>
            <label>Received time with time zone<input name="received" placeholder="2026-12-06 01:19 UTC" required /></label>
            <label>Email subject<input name="subject" maxLength={300} required /></label>
            <label>Receipt excerpt with employer and role<textarea name="excerpt" maxLength={500} required /></label>
            <PendingButton label="Match receipt" busy="Checking receipt…" />
          </ActionForm>
        </details>

        {interviews ? (
          <section className="panel flush" id="iv" aria-labelledby="iv-h">
            <div className="panel-head">
              <h2 id="iv-h">Interviews this week · {interviews.length}</h2>
              <span className="muted">Since Monday {day(monday)}</span>
            </div>
            {interviews.length ? (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th scope="col">Role</th>
                      <th scope="col">Job post</th>
                      <th scope="col">Resume sent</th>
                      <th scope="col">Interview logged</th>
                      <th scope="col">Emails and updates</th>
                    </tr>
                  </thead>
                  <tbody>
                    {interviews.map((r) => (
                      <tr key={r.applicationId}>
                        <td>
                          <Link href={`/role/${r.roleId}`}>{r.company} · {r.title}</Link>
                        </td>
                        <td>
                          <a href={r.jdUrl} target="_blank" rel="noreferrer">Open</a>
                        </td>
                        <td>{r.resumePdf ? <a href={r.resumePdf} target="_blank" rel="noreferrer">PDF</a> : "–"}</td>
                        <td>{day(r.at, { weekday: "short", month: "short", day: "numeric" })}</td>
                        <td className="wrap">
                          <details>
                            <summary>{r.events.length} {r.events.length === 1 ? "update" : "updates"}</summary>
                            <ol className="trail">
                              {r.events.map((e, n) => (
                                <li key={n}>
                                  <b>{day(e.at)}</b> {e.to} <span className="muted">by {e.actor}</span>
                                  {e.note ? <div>{e.note}</div> : null}
                                </li>
                              ))}
                            </ol>
                            {r.receiptMailId ? (
                              <a href={`https://mail.google.com/mail/u/0/#all/${r.receiptMailId}`} target="_blank" rel="noreferrer">
                                Open the receipt email in Gmail
                              </a>
                            ) : (
                              <span className="muted">No receipt email matched.</span>
                            )}
                          </details>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="row muted">No interviews logged since Monday. An interview counts once its status is set to Interview.</p>
            )}
          </section>
        ) : null}

        {overdue.length ? (
          <section className="panel attention" id="receipts" aria-labelledby="receipts-h">
            <div className="panel-head">
              <h2 id="receipts-h">
                Needs verification · {overdue.length} {overdue.length === 1 ? "receipt" : "receipts"} missing
              </h2>
              <span>Not counted as confirmed</span>
            </div>
            <p className="muted">
              No confirmation email matched these after 48 hours. Check your inbox and the employer&apos;s site; the application may not have gone
              through.
            </p>
            <div>
              {overdue.map((o) => (
                <div key={o.application_id} className="list-row">
                  <span>
                    {o.company}, {o.title}
                  </span>
                  <span className="muted">
                    Submitted{" "}
                    {new Date(o.submitted_at).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric" })}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <InterviewBoard cards={board} />

        {weeks.length ? (
          <section className="panel flush" aria-labelledby="weeks">
            <div className="panel-head">
              <h2 id="weeks">Interviews per week</h2>
              <span>
                Last {weeks.length} weeks, Monday start
              </span>
            </div>
            <div className="bars">
              {oldestFirst.map((w) => (
                <div key={String(w.week_start)}>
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
