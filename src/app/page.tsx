import Link from "next/link";
import { hotTopics } from "@/lib/dashboard";
import { reviewStore } from "@/lib/review/server";
import { monthSpendUsd } from "@/lib/spend";
import { getSupabase } from "@/lib/supabase";
import { recentActivity, trackingReport, type Activity, type Report } from "@/lib/tracking/supabase";
import { GEO } from "./role-card";

export const dynamic = "force-dynamic";

const TZ = "America/Los_Angeles";
const FUNNEL = [
  ["roles_found", "Found"],
  ["queued", "Queued"],
  ["approved", "Approved"],
  ["submitted", "Submitted"],
  ["confirmed", "Confirmed"],
  ["interviews", "Interviews"],
] as const;
// The daily crons in vercel.json, in UTC hours.
const RUNS = [
  [10, "Find new roles"],
  [14, "Rank roles, build the queue"],
  [15, "Tailor resumes"],
  [18, "Tailor the rest"],
] as const;

const ACTIVITY: Record<string, string> = {
  submitted: "submitted",
  confirmed: "receipt matched for",
  interview: "interview recorded for",
  offer: "offer recorded for",
  rejected: "rejection recorded for",
  ready_for_user: "approved",
};

function activityText(a: Activity) {
  const who = a.actor === "user" ? "You" : a.actor === "muse" ? "Muse" : "New Horizon";
  return `${who} ${ACTIVITY[a.toStatus] ?? a.toStatus.replace(/_/g, " ")} ${a.company}, ${a.title}`;
}

export default async function Today() {
  const store = reviewStore();
  const db = getSupabase();
  const now = new Date();
  const [queue, ready, report, spend, cap, activity] = await Promise.all([
    store ? store.queue() : [],
    store ? store.readyToApply() : [],
    db ? trackingReport(db, 1) : null,
    db ? monthSpendUsd(db, now) : null,
    db ? db.from("app_settings").select("monthly_spend_cap_usd").single().then((r) => Number(r.data?.monthly_spend_cap_usd ?? 90)) : 90,
    db ? recentActivity(db) : [],
  ]);
  const topics = hotTopics(queue, ready, report?.overdue ?? [], spend, cap);
  // weekly_funnel has no row for a week without activity: only use the row for this UTC Monday.
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7))).toISOString().slice(0, 10);
  const latest = (report as Report | null)?.weeks[0];
  const week = report ? (latest && String(latest.week_start) === monday ? latest : { ...Object.fromEntries(FUNNEL.map(([k]) => [k, 0])), week_start: monday }) : undefined;
  const runAt = (utcHour: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), utcHour));
  const withMuse = ready.filter((i) => i.handedToMuse).length;
  const regions = Object.entries(
    queue.reduce<Record<string, number>>((acc, i) => {
      const k = i.geography ? GEO[i.geography] : "Unknown";
      acc[k] = (acc[k] ?? 0) + 1;
      return acc;
    }, {}),
  );
  const maxFunnel = week ? Math.max(1, Number(week.roles_found)) : 1;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="muted">{now.toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric" })}</p>
          <h1>{topics.length ? `${topics.length} ${topics.length === 1 ? "thing needs" : "things need"} you today` : "Nothing needs you right now"}</h1>
        </div>
        {week ? (
          <div className="panel" style={{ padding: "12px 18px", gap: 0 }}>
            <strong style={{ fontSize: 22 }}>
              {String(week.interviews)} {Number(week.interviews) === 1 ? "interview" : "interviews"}
            </strong>
            <span className="muted" style={{ fontSize: 13 }}>this week</span>
          </div>
        ) : null}
      </header>

      {!store ? <p className="notice">Database not connected yet, so there is nothing to show.</p> : null}

      <div className="cols">
        <section className="main" aria-labelledby="needs">
          <h2 id="needs">Needs you</h2>
          {topics.map((t) => (
            <article key={t.key} className="hot">
              <span className={`count tone-${t.tone}`}>{t.count}</span>
              <div className="body">
                <h3>{t.title}</h3>
                <p>{t.detail}</p>
              </div>
              <Link className={`button${t.tone === "ready" && t.key === "review" ? " primary" : ""}`} href={t.href}>
                {t.action}
              </Link>
            </article>
          ))}
          {topics.length === 0 ? (
            <div className="hot all-clear">
              <span className="count tone-good">0</span>
              <p>
                You are clear. {withMuse ? `Muse is working on ${withMuse}. ` : ""}The next review queue is built at 6 AM Pacific on weekdays.
              </p>
            </div>
          ) : null}
          {withMuse && topics.length ? (
            <p className="muted" style={{ fontSize: 14 }}>
              Muse is working on {withMuse} you handed off. Anything it can&apos;t finish comes back to <Link href="/apply">Submit</Link>.
            </p>
          ) : null}

          {activity.length ? (
            <section className="panel" aria-labelledby="recent" style={{ marginTop: 12 }}>
              <h2 id="recent">Recent activity</h2>
              <div>
                {activity.map((a, n) => (
                  <div key={n} className="list-row">
                    <span>{activityText(a)}</span>
                    <span className="muted">{new Date(a.at).toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric" })}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </section>

        <aside className="aside" aria-label="This week">
          {week ? (
            <section className="panel">
              <div className="panel-head">
                <h2>This week</h2>
                <Link href="/report">Pipeline</Link>
              </div>
              {FUNNEL.map(([k, label]) => (
                <div key={k} className={`funnel-row${k === "interviews" ? " key" : ""}`}>
                  <span>{label}</span>
                  <span className="meter">
                    <span style={{ width: `${Math.max(2, (Number(week[k]) / maxFunnel) * 100)}%` }} />
                  </span>
                  <b>{String(week[k])}</b>
                </div>
              ))}
            </section>
          ) : null}

          {spend != null ? (
            <section className="panel" id="spend">
              <div className="panel-head">
                <h2>AI spend this month</h2>
                <span className="muted">cap ${cap}</span>
              </div>
              <strong style={{ fontSize: 28 }}>${spend.toFixed(2)}</strong>
              <div className={`meter spend${spend >= cap * 0.8 ? " high" : ""}`}>
                <span style={{ width: `${Math.min(100, (spend / cap) * 100)}%` }} />
              </div>
              <p className="muted" style={{ fontSize: 13 }}>Scoring and tailoring stop at the cap.</p>
            </section>
          ) : null}

          <section className="panel">
            <h2>Today&apos;s runs</h2>
            <div>
              {RUNS.map(([h, label]) => (
                <div key={label} className="list-row">
                  <span>{label}</span>
                  <span className={`chip ${now >= runAt(h) ? "tone-good" : "tone-neutral"}`}>
                    {runAt(h).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric" })}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {regions.length ? (
            <section className="panel">
              <h2>To review, by region</h2>
              <div>
                {regions.map(([name, n]) => (
                  <div key={name} className="list-row">
                    <span>{name}</span>
                    <b>{n}</b>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </aside>
      </div>
    </>
  );
}
