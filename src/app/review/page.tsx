import Link from "next/link";
import { approveAction, clearQueueAction, skipAction } from "../actions";
import { ActionForm, PendingButton, TailorNowButton } from "../action-form";
import { GEO, RoleCard } from "../role-card";
import { ReviewKeys } from "./keys";
import { TopBar } from "../top-bar";
import { SCORE_PARTS } from "@/lib/discovery/scorer";
import { isUS } from "@/lib/rules";
import { reviewStore } from "@/lib/review/server";
import type { Item } from "@/lib/review/store";
import { busyLine, pendingTailoring, tailoringState, todayRuns, type TailorState } from "@/lib/runs";
import { getSupabase } from "@/lib/supabase";
import { MAX_ATTEMPTS } from "@/lib/tailoring/pipeline";
import { RefreshEvery } from "../refresh-every";

const pt = (d: Date) => d.toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });
/** A waiting role's tailoring status in words. */
function stateText(s: TailorState | undefined): { text: string; tone?: string; title?: string } {
  if (!s || s.status === "retired") return { text: "Not sent yet" };
  if (s.status === "pending") return { text: `Tailoring · sent ${pt(s.at)}`, tone: "teal" };
  if (s.status === "done") return { text: "Ready", tone: "good-ink" };
  const why = s.error ?? "no reason saved";
  return {
    text: `Try ${s.attempt} of ${MAX_ATTEMPTS} failed: ${why.length > 90 ? `${why.slice(0, 90)}…` : why}`,
    tone: "amber",
    title: why,
  };
}

const TABS = [
  ["all", "All"],
  ["us", "US"],
  ["other", "Other"],
] as const;
type Tab = (typeof TABS)[number][0];
const inTab = (i: Item, t: Tab) =>
  t === "all" || (t === "us") === !!(i.geography && isUS(i.geography));

/** How the job post maps onto the resume: score by part, what the masters miss, and facts to confirm. */
function Trace({ item }: { item: Item }) {
  const b = item.breakdown;
  const flags = item.resume?.flags ?? [];
  return (
    <section className="panel trace" aria-labelledby="trace">
      <div className="panel-head">
        <h2 id="trace">Job post → resume</h2>
        <span className="teal">
          {item.fitScore == null
            ? "Not scored"
            : item.fitScoreAfter == null
              ? `Fit ${item.fitScore}`
              : `Fit ${item.fitScore} → ${item.fitScoreAfter}`}
        </span>
      </div>
      {b ? (
        SCORE_PARTS.map(([k, label, max]) => (
          <div key={k} className="bar-row">
            <span>{label}</span>
            <b>
              {b[k]}/{max}
            </b>
            <i style={{ width: `${(100 * b[k]) / max}%` }} />
          </div>
        ))
      ) : (
        <p className="muted">No score breakdown saved for this role.</p>
      )}
      {item.topMisses.length ? (
        <>
          <h3>Top gaps in the job post ({item.topMisses.length})</h3>
          <ul className="misses">
            {item.topMisses.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </>
      ) : null}
      <dl className="kv">
        <dt>Grounding check</dt>
        <dd className={flags.length ? "amber" : "good-ink"}>
          {flags.length ? "Needs review" : "Every line from a master"}
        </dd>
        <dt>Master 1 only lines</dt>
        <dd>{flags.length}</dd>
      </dl>
    </section>
  );
}

export const dynamic = "force-dynamic";
// Tailor now runs the tailoring job inside this page's function.
export const maxDuration = 60;

/** One role at a time: approve or skip, and the next one loads. */
export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; i?: string }>;
}) {
  const store = reviewStore();
  if (!store)
    return (
      <div className="page">
        <p className="notice">
          Database not connected yet, so there is nothing to review.
        </p>
      </div>
    );
  const [all, ready, { tab: t, i: at }] = await Promise.all([
    store.queue(),
    store.readyToApply(),
    searchParams,
  ]);
  const tab: Tab = TABS.some(([k]) => k === t) ? (t as Tab) : "all";
  const queue = all.filter((i) => inTab(i, tab));
  // Roles still being tailored wait behind the ones you can decide now.
  // Only roles with a resume can be decided; the rest wait for the next tailoring run.
  const decidable = queue.filter((i) => i.resume);
  // ?i= is a 1-based position; after Approve or Skip the same position shows the next role.
  const pos = Math.min(
    Math.max(Number(at) || 1, 1),
    Math.max(decidable.length, 1),
  );
  const item = decidable[pos - 1];
  const at_ = (n: number) =>
    `/review?${tab === "all" ? "" : `tab=${tab}&`}i=${n}`;
  const waiting = queue.filter((i) => !i.resume);
  const db = getSupabase();
  const [busy, states] = db
    ? await Promise.all([
        pendingTailoring(db).catch(() => null),
        tailoringState(db, waiting.map((i) => i.roleId)).catch(() => new Map<string, TailorState>()),
      ])
    : [null, new Map<string, TailorState>()];
  // Schedule only: the next tailor cron still ahead today.
  const nextTailor = todayRuns([], new Date()).find((c) => c.job === "tailor" && c.status === "upcoming");
  const r = item?.resume;
  return (
    <>
      <TopBar title="Review">
        {item ? (
          <span className="pager">
            <Link
              className="button"
              href={at_(pos - 1)}
              aria-disabled={pos <= 1}
              data-key="arrowleft"
              aria-label="Previous role"
            >
              ‹
            </Link>
            <b>
              {pos} of {decidable.length}
            </b>
            <Link
              className="button"
              href={at_(pos + 1)}
              aria-disabled={pos >= decidable.length}
              data-key="arrowright"
              aria-label="Next role"
            >
              ›
            </Link>
            <span className="muted">about {decidable.length * 5} min</span>
          </span>
        ) : null}
        {ready.length ? (
          <Link href="/apply">{ready.length} approved, waiting in Submit</Link>
        ) : null}
      </TopBar>
      <div className="page">
        <nav className="tabs" aria-label="Region">
          {TABS.map(([k, label]) => (
            <Link
              key={k}
              href={k === "all" ? "/review" : `/review?tab=${k}`}
              aria-current={k === tab ? "page" : undefined}
            >
              {label} ({all.filter((i) => inTab(i, k)).length})
            </Link>
          ))}
        </nav>
        {queue.length ? (
          <div
            className="segments"
            role="progressbar"
            aria-label="Roles left to review"
            aria-valuemin={0}
            aria-valuemax={queue.length}
            aria-valuenow={queue.length}
          >
            {queue.map((i) => (
              <i
                key={i.roleId}
                className={i === item ? "cur" : i.resume ? "ready" : undefined}
              />
            ))}
          </div>
        ) : null}
        {waiting.length ? (
          <div className="strip">
            <b>
              {waiting.length} {waiting.length === 1 ? "role is" : "roles are"}{" "}
              waiting for {waiting.length === 1 ? "its resume" : "resumes"}
            </b>
            {busy ? (
              <>
                <span role="status">
                  <i className="spinner" aria-hidden="true" /> {busyLine(busy)}
                </span>
                <TailorNowButton label="Collect now" />
                <RefreshEvery ms={60_000} />
              </>
            ) : (
              <>
                <span>
                  Next automatic try {nextTailor ? pt(nextTailor.at) : "tomorrow 7:00 AM"} Pacific
                </span>
                <TailorNowButton label="Tailor now" />
              </>
            )}
            <Link href="/#timeline">See today&apos;s runs</Link>
          </div>
        ) : null}
        {item && r ? (
          <div className="review-grid">
            <div className="sticky">
              <RoleCard key={item.roleId} item={item} hideResume />
              <Trace item={item} />
              <ReviewKeys />
            </div>
            <section className="pdf" aria-label="Tailored resume">
              <div className="pdf-tools">
                <span className="muted">{r.fileName} · {r.layout ? `${r.layout.pages} pages` : "2 pages"}</span>
                <span className="actions">
                  {r.pdfUrl ? (
                    <a
                      className="button"
                      href={r.pdfUrl}
                      target="_blank"
                      rel="noreferrer"
                      data-key="p"
                    >
                      Open PDF
                    </a>
                  ) : null}
                  {r.docxUrl ? (
                    <a
                      className="button"
                      href={r.docxUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Word file
                    </a>
                  ) : null}
                </span>
              </div>
              {r.pdfUrl ? (
                <iframe
                  src={`${r.pdfUrl}#view=FitH`}
                  title={`Resume for ${item.company}`}
                />
              ) : (
                <p className="notice">No PDF preview in sample mode.</p>
              )}
            </section>
            <div className="decide action-bar">
              <ActionForm action={skipAction}>
                <input type="hidden" name="roleId" value={item.roleId} />
                <PendingButton
                  label="Skip role"
                  busy="Skipping…"
                  className="quiet"
                  data-key="s"
                />
              </ActionForm>
              <span className="keys muted">
                <kbd>←</kbd> <kbd>→</kbd> move · <kbd>A</kbd> approve ·{" "}
                <kbd>S</kbd> skip · <kbd>P</kbd> PDF · Approval prepares this role only
              </span>
              {r.status === "draft" && r.pdfSha256 ? (
                <ActionForm action={approveAction}>
                  <input type="hidden" name="roleId" value={item.roleId} />
                  <input type="hidden" name="resumeId" value={r.id} />
                  <input type="hidden" name="pdfSha256" value={r.pdfSha256} />
                  <PendingButton
                    label="Approve resume"
                    busy="Approving…"
                    className="primary"
                    data-key="a"
                  />
                </ActionForm>
              ) : null}
            </div>
          </div>
        ) : (
          <p className="notice">
            {waiting.length
              ? "Nothing to decide yet: every queued role is still waiting for its resume."
              : "Nothing to review. The next queue is built at 6:00 AM Pacific."}
          </p>
        )}
        {waiting.length ? (
          <section className="panel flush" aria-labelledby="waiting-h">
            <div className="panel-head">
              <h2 id="waiting-h">Waiting for a resume · {waiting.length}</h2>
              <span className="muted">Open a role to tailor or skip it on its own</span>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Company</th>
                    <th scope="col">Role</th>
                    <th scope="col">Region</th>
                    <th scope="col">Fit</th>
                    <th scope="col">Status</th>
                    <th scope="col">Job post</th>
                  </tr>
                </thead>
                <tbody>
                  {waiting.map((i) => (
                    <tr key={i.roleId}>
                      <td>{i.company}</td>
                      <td>
                        <Link href={`/role/${i.roleId}`}>{i.title}</Link>
                        {i.carriedOver ? <span className="chip tone-attention"> carried over</span> : null}
                      </td>
                      <td>{GEO[i.geography ?? ""] ?? "Unknown"}</td>
                      <td>{i.fitScore ?? "–"}</td>
                      {(() => {
                        const st = stateText(states.get(i.roleId));
                        return (
                          <td className={st.tone} title={st.title}>
                            {st.text}
                          </td>
                        );
                      })()}
                      <td>
                        <a href={i.jdUrl} target="_blank" rel="noreferrer">
                          Open
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
        {queue.length ? (
          <details className="panel danger">
            <summary>Clear the queue</summary>
            <p>
              Drops every queued or carried-over role you have not approved ({all.length}{" "}
              {all.length === 1 ? "role" : "roles"}), removes their failed tailoring tries, and marks their draft
              resumes Skipped. Approved roles, applications, interviews, scores and run history stay. The next queue is
              built at 6:00 AM Pacific.
            </p>
            <ActionForm action={clearQueueAction} className="actions">
              <input name="confirm" placeholder="Type CLEAR" aria-label="Type CLEAR to confirm" autoComplete="off" />
              <PendingButton label="Clear the queue" busy="Clearing…" className="button danger" />
            </ActionForm>
          </details>
        ) : null}
      </div>
    </>
  );
}
