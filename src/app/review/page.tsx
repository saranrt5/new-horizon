import Link from "next/link";
import { firstDraftAction, approveAction, clearQueueAction, retailorAction, skipAction, stopTailoringAction, tailorRoleAction } from "../actions";
import { addedLines, summarize, type DiffRow } from "@/lib/review/diff";
import { needsApproval } from "@/lib/review/approval";
import { approvalMax, DEFAULT_APPROVAL_MAX } from "@/lib/settings";
import { BULK_FORM, BulkApprove } from "./bulk-approve";
import { ActionForm, PendingButton, TailorNowButton } from "../action-form";
import { ResumePreview } from "../resume-preview";
import { GEO, RoleCard, RoleSummary } from "../role-card";
import { ReviewKeys } from "./keys";
import { TopBar } from "../top-bar";
import { SCORE_PARTS } from "@/lib/discovery/scorer";
import { isUS } from "@/lib/rules";
import { reviewStore } from "@/lib/review/server";
import type { Item } from "@/lib/review/store";
import { liveTailoringProgress, modelName, modelWords, pendingTailoring, tailoringState, todayRuns, type TailorState } from "@/lib/runs";
import { tailoringDeps } from "@/lib/tailoring/cron";
import { LiveTailoring } from "./live-tailoring";
import { getSupabase } from "@/lib/supabase";
import { MAX_ATTEMPTS } from "@/lib/tailoring/pipeline";

const busyDeps = () => tailoringDeps();
const pt = (d: Date) => d.toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });
/** A waiting role's tailoring status in words. */
function stateText(s: TailorState | undefined): { text: string; tone?: string; title?: string } {
  if (!s || s.status === "retired") return { text: "Not sent yet" };
  if (s.status === "pending") return { text: `Tailoring on ${s.model ? modelName(s.model) : "the AI"} · sent ${pt(s.at)}`, tone: "teal" };
  if (s.status === "done") return { text: `Ready${s.model ? ` · ${modelName(s.model)}` : ""}`, tone: "good-ink" };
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

// "Added": no close counterpart in the cited master line; these count toward the approval threshold.
const DIFF_WORD = { exact: ["Same wording", "good"], tightened: ["Tightened", "neutral"], reframed: ["Added line", "attention"] } as const;

function Diff({ rows }: { rows: DiffRow[] }) {
  const sum = summarize(rows);
  return (
    <section className="panel" aria-labelledby="diff">
      <div className="panel-head">
        <h2 id="diff">Lines against your masters</h2>
        <span>
          {sum.exact} same · {sum.tightened} tightened · {sum.reframed} added
          {sum.unbacked ? <b className="amber"> · {sum.unbacked} with a number not in the source</b> : null}
        </span>
      </div>
      {rows.length === 0 ? <p className="muted">No cited lines saved for this resume.</p> : null}
      {rows.map((r) => (
        <div key={`${r.section}-${r.position}`} className={r.status === "reframed" ? "diff-row added" : "diff-row"}>
          <em className={`state ${r.unbackedNumbers.length ? "attention" : DIFF_WORD[r.status][1]}`}>
            {r.unbackedNumbers.length ? "Check number" : DIFF_WORD[r.status][0]}
          </em>
          <span>
            {r.text}
            {r.unbackedNumbers.length ? <b className="amber"> ({r.unbackedNumbers.join(", ")} not in the source)</b> : null}
          </span>
          <span className="src">
            {r.master}: {r.source}
          </span>
        </div>
      ))}
    </section>
  );
}

export const dynamic = "force-dynamic";
// Tailor now runs the tailoring job inside this page's function.
export const maxDuration = 300; // saving a finished batch renders every PDF

/** One role at a time: approve or skip, and the next one loads. */
export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; i?: string }>;
}) {
  const store = reviewStore();
  if (!store)
    return (
      <>
        <TopBar title="Review" />
        <div className="page"><p className="notice">
          Database not connected yet, so there is nothing to review.
        </p></div>
      </>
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
  const tDeps = busyDeps();
  const [busy, states] = db
    ? await Promise.all([
        pendingTailoring(db).catch(() => null),
        tailoringState(db, queue.map((i) => i.roleId)).catch(() => new Map<string, TailorState>()),
      ])
    : [null, new Map<string, TailorState>()];
  const live = busy && db && tDeps ? await liveTailoringProgress(tDeps, db).catch(() => null) : null;
  // Schedule only: the next tailor cron still ahead today.
  const nextTailor = todayRuns([], new Date()).find((c) => c.job === "tailor" && c.status === "upcoming");
  const r = item?.resume;
  // Every decidable resume's lines: the table shows each one's added-line count, the open one shows its diff.
  const [diffs, max] = await Promise.all([
    store.diffs(decidable.map((i) => i.resume!.id)).catch(() => new Map<string, DiffRow[]>()),
    approvalMax(db).catch(() => DEFAULT_APPROVAL_MAX),
  ]);
  const added = (i: Item) => addedLines(diffs.get(i.resume?.id ?? "") ?? []);
  const approvable = (i: Item) => i.resume?.status === "draft" && !!i.resume.pdfSha256;
  const readyCount = decidable.filter((i) => approvable(i) && !needsApproval(added(i), max)).length;
  const heldCount = decidable.filter((i) => approvable(i) && needsApproval(added(i), max)).length;
  const diff = r ? (diffs.get(r.id) ?? []) : [];
  const over = item && r ? needsApproval(added(item), max) : false;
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
          <Link href="/apply">{ready.length} approved in Apply</Link>
        ) : null}
      </TopBar>
      <div className="page">
        {waiting.length ? (
          <div className="strip">
            <b>
              {waiting.length} {waiting.length === 1 ? "role is" : "roles are"}{" "}
              waiting for {waiting.length === 1 ? "its resume" : "resumes"}
            </b>
            {busy ? (
              <>
                <i className="spinner" aria-hidden="true" />
                {live ? <LiveTailoring initial={live} models={modelWords(busy.models).replace(/^ on /, "") || "the AI"} /> : null}
                <ActionForm action={stopTailoringAction}>
                  <PendingButton label="Stop tailoring" busy="Stopping…" className="button danger" />
                </ActionForm>
              </>
            ) : (
              <>
                <span>
                  Next automatic try {nextTailor ? pt(nextTailor.at) : "tomorrow 7:00 AM"} Pacific
                </span>
                <TailorNowButton label={`Tailor all ${waiting.length}`} />
              </>
            )}
            <Link href="/#timeline">See today&apos;s runs</Link>
          </div>
        ) : null}
        {queue.length ? (
          <section className="panel flush" aria-labelledby="waiting-h">
            <div className="panel-head">
              <h2 id="waiting-h">Roles in review · {queue.length}</h2>
              <span className="muted">
                {decidable.length} with a resume · {waiting.length} waiting
              </span>
            </div>
            {readyCount + heldCount ? (
              <BulkApprove ready={readyCount} held={heldCount} rows={decidable.map((i) => i.resume!.id).join()} />
            ) : null}
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col" className="pick-cell">
                      <span className="sr-only">Select</span>
                    </th>
                    <th scope="col">Company</th>
                    <th scope="col">Role</th>
                    <th scope="col">Region</th>
                    <th scope="col">Fit</th>
                    <th scope="col">Resume</th>
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {queue.map((i) => {
                    const n = decidable.indexOf(i) + 1;
                    const done = states.get(i.roleId);
                    const n_ = i.resume ? added(i) : 0;
                    const held = needsApproval(n_, max);
                    const st = !i.resume
                      ? stateText(done)
                      : held
                        ? { text: `Needs your approval: ${n_} added lines`, tone: "amber", title: `Over the limit of ${max} in Settings: approve it on its own review screen after reading the added lines.` }
                        : { text: `Ready to approve${done?.status === "done" && done.model ? ` · ${modelName(done.model)}` : ""}`, tone: "good-ink", title: undefined };
                    const sending = !i.resume && states.get(i.roleId)?.status === "pending";
                    return (
                      <tr key={i.roleId} aria-current={i === item ? "true" : undefined}>
                        <td className="pick-cell">
                          {approvable(i) ? (
                            <input
                              type="checkbox"
                              name="pick"
                              form={BULK_FORM}
                              value={`${i.roleId}:${i.resume!.id}`}
                              data-ready={held ? "0" : "1"}
                              aria-label={`Select ${i.company}, ${i.title}${held ? ` (needs your approval: ${n_} added lines)` : ""}`}
                            />
                          ) : null}
                        </td>
                        <td>{i.company}</td>
                        <td>
                          <Link href={`/role/${i.roleId}`}>{i.title}</Link>
                          {i.carriedOver ? <span className="chip tone-attention"> carried over</span> : null}
                        </td>
                        <td>{GEO[i.geography ?? ""] ?? "Unknown"}</td>
                        <td>{i.fitScore ?? "–"}</td>
                        <td className={st.tone} title={st.title}>
                          {st.text}
                        </td>
                        <td className="row-actions">
                          {i.resume ? (
                            <Link className="button" href={`${at_(n)}#${held ? "diff" : "resume"}`}>
                              {held ? "Review lines" : "Preview"}
                            </Link>
                          ) : sending ? null : (
                            <ActionForm action={tailorRoleAction}>
                              <input type="hidden" name="roleId" value={i.roleId} />
                              <PendingButton label="Tailor" busy="Sending…" />
                            </ActionForm>
                          )}
                          <a href={i.jdUrl} target="_blank" rel="noreferrer">
                            Job post
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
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
        {decidable.length ? (
          <div
            className="segments"
            role="progressbar"
            aria-label="Position in the review queue"
            aria-valuemin={0}
            aria-valuemax={decidable.length}
            aria-valuenow={pos}
          >
            {decidable.map((i, index) => (
              <i
                key={i.roleId}
                className={i === item ? "cur" : index < pos - 1 ? "ready" : undefined}
              />
            ))}
          </div>
        ) : null}
        {item && r ? (
          <div className="review-grid" id="resume">
            <section className="panel review-summary"><RoleSummary item={item} /></section>
            <ResumePreview resume={r} company={item.company} />
            <div className="review-evidence">
              <RoleCard key={item.roleId} item={item} hideResume />
              <Trace item={item} />
              <Diff rows={diff} />
              <ReviewKeys />
            </div>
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
              {r.status === "draft" ? (
                <ActionForm action={retailorAction} className="inline-form">
                  <input type="hidden" name="roleId" value={item.roleId} />
                  <label>
                    <span className="sr-only">Model for the new draft</span>
                    <select name="provider" defaultValue="auto">
                      <option value="auto">Usual order</option>
                      <option value="claude">Claude</option>
                      <option value="openai">OpenAI</option>
                      <option value="gemini">Gemini</option>
                    </select>
                  </label>
                  <PendingButton label="Tailor again" busy="Sending…" className="quiet" data-key="t" />
                </ActionForm>
              ) : null}
              <span className="keys muted">
                <kbd>←</kbd> <kbd>→</kbd> or <kbd>J</kbd> <kbd>K</kbd> move · <kbd>A</kbd> approve · <kbd>S</kbd> skip ·{" "}
                <kbd>U</kbd> undo skip · <kbd>T</kbd> tailor again · <kbd>P</kbd> PDF
              </span>
              {over ? (
                <a href="#diff" className="amber">
                  Needs your approval: {added(item)} added lines (over {max}). Read the lines marked Added line before approving.
                </a>
              ) : null}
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
              : <>Nothing to review. Send roles from the <Link href="/inbox">Inbox</Link>, or wait for the 6:00 AM Pacific queue.</>}
          </p>
        )}
        {db && !all.length && !(await db.from("tailored_resumes").select("id").eq("prompt_version","tailor-v5.1-prompt-v2").limit(1)).data?.length && (
          <ActionForm action={firstDraftAction}><PendingButton label="Tailor first v2 résumé" busy="Requesting draft…" /></ActionForm>
        )}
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
