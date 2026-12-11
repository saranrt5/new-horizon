import { PROVIDER_NAME } from "@/lib/ai/keys";
import Link from "next/link";
import { TopBar } from "./top-bar";
import { Fragment } from "react";
import { hotTopics, runTopics, stuckTopic, trackTopics } from "@/lib/dashboard";
import { trackSummary } from "@/lib/tracking/loop-db";
import { digestLines } from "@/lib/digest";
import { reviewStore } from "@/lib/review/server";
import {
  pacificDay,
  busyLine,
  pendingTailoring,
  todayRuns,
  type RunCard,
  type RunRow,
  type RunStatus,
} from "@/lib/runs";
import { isUS } from "@/lib/rules";
import { GEOGRAPHIES } from "@/lib/domain";
import {
  dashboardOrder,
  WIDGETS,
  type WidgetKey,
} from "@/lib/dashboard-widgets";
import { monthSpendUsd, spendByProvider } from "@/lib/spend";
import { getSupabase } from "@/lib/supabase";
import { MAX_ATTEMPTS } from "@/lib/tailoring/pipeline";
import { SupabaseTailoringStore } from "@/lib/tailoring/store-supabase";
import { interviewBoard } from "@/lib/tracking/board";
import { trackingReport } from "@/lib/tracking/supabase";
import { InterviewBoard } from "./interview-board";
import { GEO } from "./role-card";
import { ActionForm, PendingButton, TailorNowButton } from "./action-form";
import { runNowAction } from "./actions";
import { RefreshEvery } from "./refresh-every";

export const dynamic = "force-dynamic";
// Run now (timeline) runs the tailoring job inside this page's function.
export const maxDuration = 60;

const TZ = "America/Los_Angeles";
const COLS = [
  "roles_found",
  "queued",
  "approved",
  "submitted",
  "confirmed",
  "interviews",
] as const;
const LABELS = [
  "Found",
  "Queued",
  "Approved",
  "Submitted",
  "Confirmed",
  "Interviews",
];
/** Status words for Needs attention rows: colour never carries the status alone. */
const TONE_WORD: Record<string, string> = { urgent: "Urgent", attention: "Needs you", ready: "Ready", good: "Done" };

const CHIP: Record<RunStatus, [string, string]> = {
  done: ["Done", "tone-good"],
  warn: ["Issues", "tone-attention"],
  failed: ["Failed", "tone-urgent"],
  running: ["Running", "tone-ready"],
  upcoming: ["Later", "tone-neutral"],
  missed: ["Missed", "tone-urgent"],
  unrecorded: ["No record", "tone-neutral"],
};

type Week = Record<string, string | number>;
const n = (w: Week | undefined, k: string) => Number(w?.[k] ?? 0);
const utcDay = (d: Date, offsetDays = 0) =>
  new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + offsetDays),
  )
    .toISOString()
    .slice(0, 10);
const shortDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });
const time = (d: Date) =>
  d.toLocaleTimeString("en-US", {
    timeZone: TZ,
    hour: "numeric",
    minute: "2-digit",
  });

export default async function Today() {
  const store = reviewStore();
  const db = getSupabase();
  const now = new Date();
  const dayStart = new Date(pacificDay(now)).toISOString();
  const [
    queue,
    ready,
    report,
    spend,
    settings,
    runRows,
    gemini,
    firstRun,
    stuck,
    board,
    busy,
    tailoredToday,
    track,
    fresh,
  ] = await Promise.all([
    store ? store.queue() : [],
    store ? store.readyToApply() : [],
    db ? trackingReport(db, 4) : null,
    db ? monthSpendUsd(db, now) : null,
    db
      ? db
          .from("app_settings")
          .select("*")
          .single()
          .then((r) => (r.data ?? {}) as Record<string, unknown>)
      : ({} as Record<string, unknown>),
    // run_log arrives with this release's migration; until it runs, the timeline shows the schedule only.
    db
      ? db
          .from("run_log")
          .select("job, started_at, finished_at, ok, summary, error")
          .gte("started_at", dayStart)
          .then((r) => (r.data ?? []) as RunRow[])
      : [],
    db ? spendByProvider(db, now).catch(() => ({}) as Record<string, number>) : ({} as Record<string, number>),
    db
      ? db
          .from("run_log")
          .select("started_at")
          .order("started_at")
          .limit(1)
          .then((r) => (r.data?.[0] ? new Date(r.data[0].started_at) : null))
      : null,
    db
      ? new SupabaseTailoringStore(db).stuckRoles(MAX_ATTEMPTS).catch(() => [])
      : [],
    db ? interviewBoard(db).catch(() => []) : [],
    db ? pendingTailoring(db).catch(() => null) : null,
    // Resumes saved today (Pacific). dayStart is midnight UTC, the evening before, so filter by Pacific day too.
    db
      ? db
          .from("tailored_resumes")
          .select("created_at")
          .gte("created_at", dayStart)
          .then(
            (r) =>
              (r.data ?? []).filter(
                (x) => pacificDay(new Date(x.created_at)) === pacificDay(now),
              ).length,
          )
      : 0,
    db ? trackSummary(db, now).catch(() => null) : null,
    db
      ? db
          .from("roles")
          .select("source")
          .gte("created_at", new Date(now.getTime() - 864e5).toISOString())
          .limit(5000)
          .then((r) => (r.data ?? []) as { source: string }[])
      : [],
  ]);
  const cap = Number(settings.monthly_spend_cap_usd ?? 90);
  const cards = todayRuns(runRows, now, firstRun);
  const topics = [
    ...runTopics(cards, new Set(busy?.roles ?? [])),
    // Nothing tailoring: every queued role without a resume needs a press, not only those that used both tries.
    ...(busy ? stuckTopic(stuck) : stuckTopic(queue.filter((i) => !i.resume), stuck.length)),
    ...hotTopics(queue, ready, report?.overdue ?? [], spend, cap),
    ...(track ? trackTopics(track) : []),
  ];
  const mine = ready.filter((i) => !i.handedToMuse).length;
  const withMuse = ready.length - mine;
  const next = cards.find((c) => c.status === "upcoming");
  // The hero carries review and submit; the list below holds everything else.
  const decidable = queue.filter((i) => i.resume);
  const attention = topics.filter((t) => t.key !== "review" && t.key !== "submit");
  const nextMove = [
    decidable.length
      ? `${decidable.length === 1 ? "One role is" : `${decidable.length} roles are`} ready for review`
      : queue.length
        ? `${queue.length === 1 ? "One role is" : `${queue.length} roles are`} waiting for a resume`
        : "No roles to review right now",
    mine
      ? `${mine === 1 ? "one approved application is" : `${mine} approved applications are`} waiting in your application sitting`
      : withMuse
        ? `Muse holds ${withMuse === 1 ? "one application" : `${withMuse} applications`}`
        : "",
  ]
    .filter(Boolean)
    .join(", and ") + ".";

  const monday = utcDay(now, -((now.getUTCDay() + 6) % 7));
  const weeks = report?.weeks ?? [];
  const thisWeek = weeks.find((w) => String(w.week_start) === monday);
  const table: Week[] = [
    thisWeek ?? { week_start: monday },
    ...weeks.filter((w) => String(w.week_start) < monday),
  ].slice(0, 4);
  const lastWeek = weeks.find(
    (w) => String(w.week_start) === utcDay(new Date(monday), -7),
  );
  const iv = n(thisWeek, "interviews") - n(lastWeek, "interviews");
  // Response rate over the 4 weeks on screen: interviews per application sent.
  const sent4 = table.reduce((t, w) => t + n(w, "submitted"), 0);
  const iv4 = table.reduce((t, w) => t + n(w, "interviews") + n(w, "offers"), 0);
  const conf4 = table.reduce((t, w) => t + n(w, "confirmed"), 0);
  const waiting = topics.reduce((t, x) => t + x.count, 0);
  const limit = (k: string) => Number(settings[k] ?? 0);
  const limits: [string, number, number][] = [
    ["Review queue", queue.length, limit("daily_review_limit")],
    [
      "US roles queued",
      queue.filter((i) => i.geography && isUS(i.geography)).length,
      limit("us_daily_roles"),
    ],
    ["Resumes made today", tailoredToday, limit("daily_review_limit")],
  ];
  const spendPct = spend == null ? 0 : Math.min(100, (spend / cap) * 100);

  // Queue by region: every region with a role in today's queue.
  const regions = new Map<
    string,
    { queued: number; fit: number; ready: number }
  >();
  for (const i of queue) {
    const r = regions.get(i.geography ?? "") ?? { queued: 0, fit: 0, ready: 0 };
    r.queued += 1;
    r.fit += i.fitScore ?? 0;
    if (i.resume) r.ready += 1;
    regions.set(i.geography ?? "", r);
  }
  const sitting: RunCard = {
    at: now,
    label: "Your submit sitting",
    status: "upcoming",
    detail: withMuse
      ? `${mine} yours · ${withMuse} with Muse`
      : mine
        ? `${mine} ready to submit`
        : "Nothing ready yet",
  };
  const shown = cards;
  const nowAt = shown.findIndex((c) => c.at > now);
  const running = cards.filter((c) => c.status === "running");
  const telegram = settings.telegram_chat_id
    ? "Telegram connected"
    : "Telegram not linked";

  const widgets: Record<WidgetKey, React.ReactNode> = {
    interviews: <InterviewBoard cards={board} />,
    kpis: (
      <>
        <section className="kpis" aria-label="This week at a glance">
          <div className="kpi">
            <h2>Interviews this week</h2>
            <strong>{n(thisWeek, "interviews")}</strong>
            <small className={iv > 0 ? "up" : undefined}>
              {iv === 0
                ? "Same as last week"
                : `${iv > 0 ? "+" : ""}${iv} vs last week`}
            </small>
          </div>
          <div className="kpi">
            <h2>Submitted this week</h2>
            <strong>{n(thisWeek, "submitted")}</strong>
            <small>
              {n(thisWeek, "confirmed")} receipts matched{sent4 ? ` · ${Math.round((100 * conf4) / sent4)}% in 4 weeks` : ""}
            </small>
          </div>
          <div className="kpi">
            <h2>Response rate, 4 weeks</h2>
            <strong>
              {sent4 >= 10 ? `${((100 * iv4) / sent4).toFixed(1)}%` : "–"}
            </strong>
            <small>
              {sent4 >= 10 ? `${iv4} replies of ${sent4} sent` : `Shown from 10 sent (${sent4} so far)`}
            </small>
          </div>
          <div className="kpi">
            <h2>Waiting on you</h2>
            <strong>{waiting}</strong>
            <small>
              {topics.length === 1 ? "1 task" : `${topics.length} tasks`}
            </small>
          </div>
        </section>
      </>
    ),
    timeline: (
      <>
        <section className="panel" id="timeline" aria-labelledby="timeline-h">
          <div className="panel-head">
            <h2 id="timeline-h">Run health</h2>
            <span>
              Pacific · from real run results ·{" "}
              <Link href="/settings#runs">All runs</Link>
            </span>
          </div>
          {/* Scrolls on narrow screens, so it takes focus for keyboard scrolling (WCAG scrollable-region-focusable). */}
          <ol className="runs" tabIndex={0} aria-labelledby="timeline-h">
            {[...shown, sitting].map((c, i) => (
              <Fragment key={`${c.label}-${c.at.getTime()}`}>
                {i === (nowAt === -1 ? shown.length : nowAt) ? (
                  <li className="now-mark" aria-label={`Now, ${time(now)}`}>
                    <span>Now {time(now)}</span>
                  </li>
                ) : null}
                <li className={`run ${c.status}`}>
                  <p>
                    <span>
                      {c === sitting ? "You" : time(c.at)}
                    </span>
                    <span
                      className={`chip ${c === sitting ? (mine ? "tone-ready" : "tone-neutral") : CHIP[c.status][1]}`}
                    >
                      {c === sitting
                        ? mine
                          ? "Ready"
                          : "Waiting"
                        : CHIP[c.status][0]}
                    </span>
                  </p>
                  <b>
                    {c.label}
                  </b>
                  <small>
                    {c.detail}
                  </small>
                  {c.error ? <small className="err">{c.error}</small> : null}
                  {/* The latest failed or missed run of each job can be run again right here. It stays put while its press runs. */}
                  {c.job && c === cards.filter((x) => x.job === c.job && (x.status === "failed" || x.status === "missed")).at(-1) ? (
                    c.job === "tailor" ? (
                      <TailorNowButton label="Run now" />
                    ) : (
                      <ActionForm action={runNowAction}>
                        <input type="hidden" name="job" value={c.job} />
                        <PendingButton label="Run now" />
                      </ActionForm>
                    )
                  ) : null}
                </li>
              </Fragment>
            ))}
          </ol>
        </section>
      </>
    ),
    funnel: (
      <>
        <section className="stages" aria-label="This week in numbers">
          {COLS.map((k, i) => (
            <Fragment key={k}>
              {i ? (
                <span className="chev" aria-hidden="true">
                  ›
                </span>
              ) : null}
              <div className={`stage${n(thisWeek, k) ? "" : " zero"}`}>
                <small>{LABELS[i]}</small>
                <strong>{n(thisWeek, k)}</strong>
              </div>
            </Fragment>
          ))}
        </section>
      </>
    ),
    regions: (
      <>
        <section className="panel flush" aria-labelledby="regions">
          <div className="panel-head">
            <h2 id="regions">Queue by region</h2>
            <span>
              {regions.size
                ? `${GEOGRAPHIES.length - regions.size} regions with no roles today`
                : "No roles queued today"}
            </span>
          </div>
          {regions.size ? (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Region</th>
                    <th scope="col">Queued</th>
                    <th scope="col">Avg fit</th>
                    <th scope="col">Resumes ready</th>
                  </tr>
                </thead>
                <tbody>
                  {[...regions].map(([g, r]) => (
                    <tr key={g}>
                      <td>{GEO[g] ?? "Unknown"}</td>
                      <td>{r.queued}</td>
                      <td>{Math.round(r.fit / r.queued)}</td>
                      <td>{r.ready}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      </>
    ),
    spend: (
      <>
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
                {spendPct < 1 && spend > 0 ? "<1" : Math.round(spendPct)}% of $
                {cap}
              </span>
            </div>
            <div className="metric">${spend.toFixed(2)}</div>
            <p className="muted">Claude, OpenAI and paid Gemini, counted toward the ${cap} cap</p>
            <div className={`meter${spend >= cap * 0.8 ? " high" : ""}`}>
              <span style={{ width: `${spendPct}%` }} />
              <i className="mark" style={{ left: "80%" }} aria-hidden="true" />
            </div>
            <p className="marks">
              <span>Alert at ${Math.round(cap * 0.8)}</span>
              <span className="urgent-ink">Hard stop ${cap}</span>
            </p>
            <dl className="kv">
              {(["claude", "openai", "gemini"] as const).map((p) => (
                <Fragment key={p}>
                  <dt>{PROVIDER_NAME[p]}, collected</dt>
                  <dd>${(gemini[p] ?? 0).toFixed(2)}</dd>
                </Fragment>
              ))}
              <dt>Incl. batches still running</dt>
              <dd>${spend.toFixed(2)}</dd>
            </dl>
            <h3>Daily limits</h3>
            {limits.map(([label, used, max]) => (
              <div key={label} className="bar-row">
                <span>{label}</span>
                <b>
                  {used}/{max}
                </b>
                <i
                  style={{
                    width: `${max ? Math.min(100, (100 * used) / max) : 0}%`,
                  }}
                />
              </div>
            ))}
          </section>
        ) : null}
      </>
    ),
    weekly: (
      <>
        <section className="panel flush">
          <div className="panel-head">
            <h2>Pipeline by week</h2>
            <Link href="/track">Open Track</Link>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Week of</th>
                  <th scope="col">Found</th>
                  <th scope="col">Sent</th>
                  <th scope="col">Interviews</th>
                </tr>
              </thead>
              <tbody>
                {table.map((w) => (
                  <tr
                    key={String(w.week_start)}
                    className={
                      String(w.week_start) === monday ? "current" : undefined
                    }
                  >
                    <td>{shortDay(String(w.week_start))}</td>
                    <td>{n(w, "roles_found")}</td>
                    <td>{n(w, "submitted")}</td>
                    <td className="key">{n(w, "interviews")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </>
    ),
    alerts: (
      <>
        <section className="panel">
          <div className="panel-head">
            <h2>Alerts</h2>
            <span
              className={`chip ${settings.telegram_chat_id ? "tone-good" : "tone-neutral"}`}
            >
              {telegram}
            </span>
          </div>
          <p className="muted">
            @taarssbot · quiet 10 PM to 6 AM · email codes always send
          </p>
        </section>
      </>
    ),
  };
  const slot = (col: "main" | "rail") =>
    dashboardOrder(settings)
      .filter((k) => WIDGETS[k][1] === col)
      .map((k) => <Fragment key={k}>{widgets[k]}</Fragment>);

  return (
    <>
      <TopBar title="Today" />
      <div className="page today-page">
        {!store ? (
          <p className="notice">
            Database not connected yet, so there is nothing to show.
          </p>
        ) : null}
        <header className="hero">
          <div className="hero-top">
            <span>
              {now.toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", month: "short", day: "numeric" })} PT · Next run{" "}
              {next ? `${time(next.at)}, ${next.label.toLowerCase()}` : "2:00 AM, find new roles"}
            </span>
            <span className="pill">Interviews this week · {n(thisWeek, "interviews")}</span>
          </div>
          <h2>Your next move</h2>
          <p>{nextMove}</p>
          <p className="muted">
            {digestLines({
              newRoles: fresh.reduce<Record<string, number>>((m, r) => ((m[r.source] = (m[r.source] ?? 0) + 1), m), {}),
              review: 0, submit: 0, withMuse: 0, handedBack: 0, suggestions: 0, followUps: 0, rounds: [],
            })[0]}
          </p>
          <div className="hero-actions">
              {decidable.length ? (
                <Link className="button primary" href="/review">
                  Review {decidable.length === 1 ? "1 ready role" : `${decidable.length} ready roles`} →
                </Link>
              ) : null}
              {mine ? (
                <Link className="button" href="/apply">
                  Continue application sitting · {mine}
                </Link>
              ) : null}
              <Link className={decidable.length || mine ? "text-link" : "button primary"} href="/inbox">
                Upload a HiringCafe extract
              </Link>
            </div>
        </header>
        <div className="workspace">
          <div className="main">
            {busy || running.length ? (
            <section className="panel" aria-labelledby="now-h">
              <div className="panel-head">
                <h2 id="now-h">Happening now</h2>
                <span>
                  {busy || running.length ? (
                    <Link href="/settings#runs">View runs</Link>
                  ) : (
                    time(now)
                  )}
                </span>
              </div>
              <ul className="happening" role="status">
                {busy ? (
                  <li>
                    <i className="spinner" aria-hidden="true" />
                    <span>
                      {busyLine(busy, now)}
                    </span>
                    <TailorNowButton label="Collect now" />
                  </li>
                ) : null}
                {running.map((c) => (
                  <li key={c.at.getTime()}>
                    <i className="spinner" aria-hidden="true" />
                    <span>
                      {c.label} · started {time(c.startedAt ?? c.at)}
                    </span>
                  </li>
                ))}
              </ul>
              {/* Keeps the widget current while work is in flight. */}
              <RefreshEvery ms={60_000} />
            </section>
            ) : null}

            <section className="panel flush" aria-labelledby="needs">
              <div className="panel-head">
                <h2 id="needs">Needs attention</h2>
                <span>
                  Pinned ·{" "}
                  {attention.length === 1 ? "1 item" : `${attention.length} items`} ·
                  most urgent first
                </span>
              </div>
              <ul className="list stack">
                {attention.map((t) => (
                  <li key={t.key}>
                    <div className="what">
                      <span className={`chip tone-${TONE_WORD[t.tone] ? t.tone : "neutral"}`}>{TONE_WORD[t.tone] ?? "Waiting"}</span>
                      <div>
                        <b>{t.title}</b>
                        <span>{t.detail}</span>
                      </div>
                    </div>
                    <div className="end">
                      {t.count > 1 ? <span>{t.count}</span> : null}
                      <Link
                        className={`button${t.key === "review" ? " primary" : ""}`}
                        href={t.href}
                      >
                        {t.action}
                      </Link>
                      {t.retry ? (
                        // Never starts paid work from here: Review shows the roles, and Tailor there sends them.
                        <Link className="button" href="/review">
                          Retry in Review
                        </Link>
                      ) : null}
                    </div>
                  </li>
                ))}
                {attention.length === 0 ? (
                  <li>
                    <div className="what">
                      <span className="chip tone-good">Clear</span>
                      <div>
                        <b>Nothing else needs you</b>
                        <span>
                          The next review queue is built at 6:00 AM Pacific.
                        </span>
                      </div>
                    </div>
                  </li>
                ) : null}
              </ul>
            </section>

            {decidable.length ? (
              <section className="panel flush" aria-labelledby="ready-h">
                <div className="panel-head">
                  <h2 id="ready-h">
                    Showing {Math.min(3, decidable.length)} of {decidable.length} ready{" "}
                    {decidable.length === 1 ? "role" : "roles"}
                  </h2>
                  <span>US first, then fit</span>
                </div>
                <ul className="list stack">
                  {decidable.slice(0, 3).map((r, i) => (
                    <li key={r.roleId}>
                      <div className="what">
                        <div>
                          <b>
                            {r.company} · {r.title}
                          </b>
                          <span>{[r.locationText ?? GEO[r.geography ?? ""], r.pay ?? "Pay not posted"].filter(Boolean).join(" · ")}</span>
                        </div>
                      </div>
                      <div className="end">
                        {r.fitScore != null ? <span className="num">Fit {r.fitScore}</span> : null}
                        <Link className="button" href={`/review?i=${i + 1}`}>
                          Review
                        </Link>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {slot("main")}
          </div>

          <aside
            className="rail"
            aria-label="Weekly trend, AI spend and alerts"
          >
            {slot("rail")}
          </aside>
        </div>
      </div>
    </>
  );
}
