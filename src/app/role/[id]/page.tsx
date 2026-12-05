import { SCORE_PARTS } from "@/lib/discovery/scorer";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSupabase } from "@/lib/supabase";
import { loadRoleHistory, roleTimeline } from "@/lib/timeline";
import { GEO } from "../../role-card";
import { TopBar } from "../../top-bar";
import { ActionForm, PendingButton, TailorNowButton } from "../../action-form";
import { skipAction } from "../../actions";

export const maxDuration = 60;

export const dynamic = "force-dynamic";

const TZ = "America/Los_Angeles";
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
// The scorer's four parts and their maximums (src/lib/discovery/scorer.ts).
const STAGE: Record<string, string> = { new: "Waiting to be scored", filtered: "Filtered out", queued: "Queued", carried_over: "Last day in queue", skipped: "Skipped", dropped: "Dropped", closed: "Closed" };

/** One role's whole story: every step with its time and who did it, and what happens next. */
export default async function RolePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = getSupabase();
  if (!db || !/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [{ data: role }, history] = await Promise.all([
    db.from("roles").select("company, title, geography, location_text, pay_min, pay_max, pay_currency, jd_url, status").eq("id", id).maybeSingle(),
    loadRoleHistory(db, id),
  ]);
  if (!role || !history) notFound();
  const steps = roleTimeline(history);
  const score = history.scores.filter((s) => s.stage === "pre_tailor").at(-1);
  const pay = role.pay_min ? `${role.pay_currency ?? ""} ${Math.round(role.pay_min / 1000)}K–${Math.round((role.pay_max ?? role.pay_min) / 1000)}K`.trim() : "pay not posted";
  const reviewable = role.status === "queued" || role.status === "carried_over";
  const hasResume = history.jobs.some((j) => j.status === "done");

  return (
    <>
      <TopBar title={`${role.company} · ${role.title}`}>
        <Link href="/report">Back to Pipeline</Link>
      </TopBar>
      <div className="page">
        <section className="panel role-head">
          <div>
            <span className="muted">{role.company}</span>
            <h2>{role.title}</h2>
            <p className="muted">
              {role.geography ? GEO[role.geography] : "Unknown place"}
              {role.location_text ? ` (${role.location_text})` : ""} · {pay}
            </p>
            <div className="tags">
              {score ? <span className="chip tone-ready">Fit {score.score}</span> : null}
              <span className="chip tone-neutral">{STAGE[role.status] ?? role.status}</span>
            </div>
          </div>
          <div className="actions">
            <a className="button" href={role.jd_url} target="_blank" rel="noreferrer">
              Job post
            </a>
            {reviewable && hasResume ? (
              <Link className="button primary" href="/review">
                Review now
              </Link>
            ) : null}
            {reviewable && !hasResume ? (
              <>
                {/* Sends every queued role without a resume, not just this one; failed tries are kept and shown below. */}
                <TailorNowButton label="Tailor now" className="button primary" />
                <ActionForm action={skipAction}>
                  <input type="hidden" name="roleId" value={id} />
                  <PendingButton label="Skip this role" busy="Skipping…" />
                </ActionForm>
              </>
            ) : null}
          </div>
        </section>
        <div className="workspace">
          <section className="panel main" aria-labelledby="tl">
            <div className="panel-head">
              <h2 id="tl">Timeline</h2>
              <span>Pacific</span>
            </div>
            <ol className="vt">
              {steps.map((s, i) => (
                <li key={i} className={s.tone}>
                  <b>{s.title}</b>
                  <small>{[s.at && s.tone !== "next" ? when(s.at) : null, s.detail || null].filter(Boolean).join(" · ")}</small>
                  {s.error ? <span className="err">{s.error}</span> : null}
                </li>
              ))}
            </ol>
          </section>
          <aside className="rail">
            <section className="panel">
              <div className="panel-head">
                <h2>Fit reasons</h2>
                <span>{score ? `${score.score} of 100` : "Not scored yet"}</span>
              </div>
              {score?.breakdown ? (
                <dl className="kv">
                  {SCORE_PARTS.map(([k, label, max]) => (
                    <div key={k} style={{ display: "contents" }}>
                      <dt>{label}</dt>
                      <dd>
                        {score.breakdown?.[k] ?? 0} / {max}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {score?.top_misses?.length ? (
                <>
                  <p className="muted" style={{ marginTop: 12 }}>
                    Gaps the scorer found:
                  </p>
                  <ul className="misses">
                    {score.top_misses.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                </>
              ) : null}
            </section>
          </aside>
        </div>
      </div>
    </>
  );
}
