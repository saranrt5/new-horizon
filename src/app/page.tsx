import Link from "next/link";
import { hotTopics } from "@/lib/dashboard";
import { reviewStore } from "@/lib/review/server";
import { monthSpendUsd } from "@/lib/spend";
import { getSupabase } from "@/lib/supabase";
import { trackingReport } from "@/lib/tracking/supabase";
import { TopBar } from "./top-bar";

export const dynamic = "force-dynamic";

const TZ = "America/Los_Angeles";
const COLS = ["roles_found", "queued", "approved", "submitted", "confirmed", "interviews"] as const;
const LABELS = ["Found", "Queued", "Approved", "Submitted", "Confirmed", "Interviews"];
// The daily crons in vercel.json, in UTC hours.
const RUNS = [
  [10, "Find new roles"],
  [14, "Rank and build queue"],
  [15, "Tailor resumes"],
  [18, "Tailor the rest"],
] as const;

type Week = Record<string, string | number>;
const n = (w: Week | undefined, k: string) => Number(w?.[k] ?? 0);
const utcDay = (d: Date, offsetDays = 0) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + offsetDays)).toISOString().slice(0, 10);
const shortDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });

export default async function Today() {
  const store = reviewStore();
  const db = getSupabase();
  const now = new Date();
  const [queue, ready, report, spend, cap] = await Promise.all([
    store ? store.queue() : [],
    store ? store.readyToApply() : [],
    db ? trackingReport(db, 5) : null,
    db ? monthSpendUsd(db, now) : null,
    db
      ? db
          .from("app_settings")
          .select("monthly_spend_cap_usd")
          .single()
          .then((r) => Number(r.data?.monthly_spend_cap_usd ?? 90))
      : 90,
  ]);
  const topics = hotTopics(queue, ready, report?.overdue ?? [], spend, cap);
  // Fact checks happen inside review, so they are not counted twice.
  const waiting = topics.reduce((sum, t) => sum + (t.key === "facts" ? 0 : t.count), 0);
  const withMuse = ready.filter((i) => i.handedToMuse).length;

  // weekly_funnel has no row for a week without activity, so match rows to Mondays (UTC) instead of trusting position.
  const monday = utcDay(now, -((now.getUTCDay() + 6) % 7));
  const lastMonday = utcDay(new Date(monday), -7);
  const weeks = report?.weeks ?? [];
  const thisWeek = weeks.find((w) => String(w.week_start) === monday);
  const lastWeek = weeks.find((w) => String(w.week_start) === lastMonday);
  const table: Week[] = [thisWeek ?? { week_start: monday }, ...weeks.filter((w) => String(w.week_start) < monday)].slice(0, 4);
  const recent = weeks.filter((w) => String(w.week_start) >= utcDay(new Date(monday), -21));
  const sent4 = recent.reduce((s, w) => s + n(w, "submitted"), 0);
  const heard4 = recent.reduce((s, w) => s + n(w, "interviews"), 0);
  const delta = n(thisWeek, "interviews") - n(lastWeek, "interviews");

  const runAt = (utcHour: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), utcHour));
  const time = (d: Date) =>
    d.toLocaleTimeString("en-US", {
      timeZone: TZ,
      hour: "numeric",
      minute: "2-digit",
    });
  const next = RUNS.find(([h]) => runAt(h) > now);
  const spendPct = spend == null ? 0 : Math.min(100, (spend / cap) * 100);
  const found = Math.max(1, n(thisWeek, "roles_found"));

  return (
    <>
      <TopBar title={`Today · ${now.toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric" })}`}>
        <span className="next">
          Next run <b>{next ? time(runAt(next[0])) : "tomorrow"}</b> {next ? next[1].toLowerCase() : "find new roles"}
        </span>
        {spend != null ? (
          <>
            <span className="sep" aria-hidden="true" />
            <span>
              Spend <b>${spend.toFixed(2)}</b> / ${cap}
            </span>
          </>
        ) : null}
      </TopBar>

      <div className="page">
        {!store ? <p className="notice">Database not connected yet, so there is nothing to show.</p> : null}
        <div className="workspace">
          <div className="main">
            <section className="kpis" aria-label="This week in numbers">
              <article className="kpi">
                <h2>Interviews this week</h2>
                <strong>{n(thisWeek, "interviews")}</strong>
                <small className={delta > 0 ? "up" : undefined}>
                  {delta === 0 ? "Same as last week" : `${delta > 0 ? "+" : ""}${delta} vs last week`}
                </small>
              </article>
              <article className="kpi">
                <h2>Submitted this week</h2>
                <strong>{n(thisWeek, "submitted")}</strong>
                <small>{n(thisWeek, "confirmed")} receipts matched</small>
              </article>
              <article className="kpi">
                <h2>Interview rate, 4 weeks</h2>
                <strong>{sent4 ? `${((heard4 / sent4) * 100).toFixed(1)}%` : "–"}</strong>
                <small>{sent4 ? `${heard4} of ${sent4} submitted` : "Nothing submitted yet"}</small>
              </article>
              <article className="kpi">
                <h2>Waiting on you</h2>
                <strong>{waiting}</strong>
                <small>{topics.length === 1 ? "1 task" : `${topics.length} tasks`}</small>
              </article>
            </section>

            <section className="panel flush" aria-labelledby="needs">
              <div className="panel-head">
                <h2 id="needs">Needs you</h2>
                <span>{withMuse ? `Muse is working on ${withMuse}` : "Most urgent first"}</span>
              </div>
              <ul className="list stack">
                {topics.map((t) => (
                  <li key={t.key}>
                    <div className="what">
                      <i className={`dot ${t.tone}`} aria-label={t.tone} />
                      <div>
                        <b>{t.title}</b>
                        <span>{t.detail}</span>
                      </div>
                    </div>
                    <div className="end">
                      <span>{t.count}</span>
                      <Link className={`button${t.key === "review" ? " primary" : ""}`} href={t.href}>
                        {t.action}
                      </Link>
                    </div>
                  </li>
                ))}
                {topics.length === 0 ? (
                  <li>
                    <div className="what">
                      <i className="dot good" aria-hidden="true" />
                      <div>
                        <b>Nothing needs you right now</b>
                        <span>The next review queue is built at 6:00 AM Pacific.</span>
                      </div>
                    </div>
                  </li>
                ) : null}
              </ul>
            </section>

            <section className="panel flush" aria-labelledby="weeks">
              <div className="panel-head">
                <h2 id="weeks">Pipeline by week</h2>
                <Link href="/report">Open pipeline</Link>
              </div>
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th scope="col">Week of</th>
                      {LABELS.map((l) => (
                        <th key={l} scope="col">
                          {l}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.map((w) => {
                      const current = String(w.week_start) === monday;
                      return (
                        <tr key={String(w.week_start)} className={current ? "current" : undefined}>
                          <td>
                            {shortDay(String(w.week_start))}
                            {current ? " (this week)" : ""}
                          </td>
                          {COLS.map((k) => (
                            <td key={k} className={k === "interviews" ? "key" : undefined}>
                              {n(w, k)}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <aside className="rail" aria-label="This week, AI spend and today's runs">
            <section className="panel">
              <div className="panel-head">
                <h2>This week</h2>
                <span>Since {shortDay(monday)}</span>
              </div>
              <div className="funnel">
                {COLS.map((k, i) => (
                  <div key={k}>
                    <p>
                      <span>{LABELS[i]}</span>
                      <b className={k === "interviews" ? "key" : undefined}>{n(thisWeek, k)}</b>
                    </p>
                    <div className={`meter${i < 2 ? " muted-bar" : ""}`}>
                      <span style={{ width: `${(n(thisWeek, k) / found) * 100}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {spend != null ? (
              <section className="panel" id="spend">
                <div className="panel-head">
                  <h2>
                    AI spend,{" "}
                    {now.toLocaleDateString("en-US", {
                      timeZone: TZ,
                      month: "long",
                    })}
                  </h2>
                  <span>
                    {Math.round(spendPct)}% of ${cap} cap
                  </span>
                </div>
                <div className="metric">${spend.toFixed(2)}</div>
                <div className={`meter${spend >= cap * 0.8 ? " high" : ""}`}>
                  <span style={{ width: `${spendPct}%` }} />
                </div>
              </section>
            ) : null}

            <section className="panel flush">
              <div className="panel-head">
                <h2>Today&apos;s runs</h2>
                <span>Pacific</span>
              </div>
              <ul className="list">
                {RUNS.map(([h, label]) => {
                  const done = now >= runAt(h);
                  const isNext = next?.[0] === h;
                  return (
                    <li key={label} className={isNext ? "now" : undefined}>
                      <div className="what">
                        <i className={`dot${done ? " good" : isNext ? " ready" : ""}`} aria-hidden="true" />
                        <span style={{ fontSize: 13, color: "var(--ink)" }}>{label}</span>
                      </div>
                      <div className="end">
                        <span>{time(runAt(h))}</span>
                        {done ? <span className="done">done</span> : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          </aside>
        </div>
      </div>
    </>
  );
}
