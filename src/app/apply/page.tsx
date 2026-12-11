import Link from "next/link";
import { ResumePreview } from "../resume-preview";
import { assessmentTotals } from "@/lib/tailoring/schema";
import { handAllToMuseAction, handOffAction, submittedAction, takeBackAction } from "../actions";
import { CopyButton } from "../copy-button";
import { ActionForm, PendingButton } from "../action-form";
import { place, WhyCompany } from "../role-card";
import { TopBar } from "../top-bar";
import { reviewStore } from "@/lib/review/server";
import type { Item } from "@/lib/review/store";
import { getSupabase } from "@/lib/supabase";
import { recentSubmissions } from "@/lib/tracking/supabase";

export const dynamic = "force-dynamic";

/** The applicant tracking system, from the form's address. */
function ats(url: string | null): string | null {
  if (!url) return null;
  const host = new URL(url).hostname;
  for (const [k, name] of [["greenhouse", "Greenhouse"], ["lever", "Lever"], ["ashby", "Ashby"], ["workday", "Workday"], ["smartrecruiters", "SmartRecruiters"]])
    if (host.includes(k)) return name;
  return null;
}

function status(item: Item): [string, string] {
  if (item.filingAttempted) return ["attention", "Filing attempted · verify the employer receipt"];
  if (item.codeRequested) return ["attention", "Waiting for the email code"];
  if (item.emailCode) return ["ready", `Code ${item.emailCode}`];
  if (item.handedToMuse) return ["ready", "Muse is on it"];
  return ["good", item.openQuestions.length ? `Ready, ${item.openQuestions.length} for you` : "Ready"];
}

function Row({ item, selected }: { item: Item; selected: boolean }) {
  const [tone, text] = status(item);
  const a = ats(item.applyUrl);
  return (
    <div className={`row pick${selected ? " selected" : ""}`}>
      <Link className="who" href={`/apply?r=${item.roleId}`} scroll={false}>
        <b>
          {item.company} · {item.title} {a ? <code className="ats">{a}</code> : null}
        </b>
        <span>
          {place(item)} · <em className={`state ${tone}`}>{text}</em>
          {item.blocker ? <em className="state attention"> Muse handed back</em> : null}
        </span>
        {item.blocker ? <span className="amber">Muse: {item.blocker.reason}</span> : null}
      </Link>
      <div className="actions">
        {item.handedToMuse ? (
          <ActionForm action={takeBackAction}>
            <input type="hidden" name="applicationId" value={item.applicationId!} />
            <PendingButton label="Take back" busy="Taking back…" />
          </ActionForm>
        ) : (
          <>
            {item.applyUrl ? (
              <a className="button primary" href={item.applyUrl} target="_blank" rel="noreferrer">
                Open form
              </a>
            ) : null}
            <ActionForm action={handOffAction}>
              <input type="hidden" name="applicationId" value={item.applicationId!} />
              <PendingButton label="Send to Muse" busy="Sending…" title="Hand this application to Muse" />
            </ActionForm>
          </>
        )}
      </div>
    </div>
  );
}

/** Everything for one application in one place: the file, the why, the prefilled answers, and the submit button. */
function Cockpit({ item }: { item: Item }) {
  const a = ats(item.applyUrl);
  const r = item.resume;
  const totals = r?.assessment ? assessmentTotals(r.assessment) : null;
  return (
    <aside className="cockpit" aria-label={`${item.company}, ${item.title}`}>
      <ol className="steps" aria-label="Application progress">
        <li className="done"><span aria-label="Complete">✓</span><b>Review package</b></li>
        <li className="cur" aria-current="step"><span>2</span><b>{item.handedToMuse ? "With Muse" : "Open employer form"}</b></li>
        <li><span>3</span><b>Verify receipt</b></li>
      </ol>
      <div className="application-spread">
        {r && <ResumePreview resume={r} company={item.company} approved />}
        <section className="application-facts">
          <h2>{item.title}</h2>
          <p>{item.company}</p>
          {item.blocker ? (
            <p className="notice" role="note">
              <b>Muse stopped here:</b> {item.blocker.reason} Clear it, then submit yourself or hand it to Muse again.
            </p>
          ) : null}
          <p className="muted">{place(item)}{item.pay ? ` · ${item.pay}` : ""}</p>
          {item.fitScore != null && <span className="chip tone-ready">Fit {item.fitScore}</span>}
          <dl className="fact-list">
            <div><dt>Package</dt><dd>{r?.status === "approved" ? "Approved" : r?.status ?? "Unavailable"}</dd></div>
            <div><dt>Next action</dt><dd>{item.handedToMuse ? "With Muse" : "Yours"}</dd></div>
            {totals && <div><dt>Résumé score</dt><dd>{totals.before} → {totals.after}</dd></div>}
          </dl>
          {!item.handedToMuse && (
            <div className="cockpit-actions">
              {item.applyUrl ? <a className="button primary" href={item.applyUrl} target="_blank" rel="noreferrer">Open employer form</a> : null}
              {item.applicationId ? (
                <ActionForm action={handOffAction}>
                  <input type="hidden" name="applicationId" value={item.applicationId} />
                  <PendingButton label="Send to Muse" busy="Sending…" />
                </ActionForm>
              ) : null}
            </div>
          )}
        </section>
      </div>
      {r?.whyCompany ? (
        <div className="why-box">
          <div>
            <small>Why {item.company}</small>
            <CopyButton text={r.whyCompany} label="Copy draft" className="link-button" />
          </div>
          <p>{r.whyCompany}</p>
        </div>
      ) : r ? (
        <div className="why-box">
          <div>
            <small>Why {item.company}</small>
          </div>
          <WhyCompany item={item} />
        </div>
      ) : null}
      <div className="fields">
        <div className="fields-head">
          <small>Prefilled answers</small>
          <small>
            {item.answers.length} auto · <span className={item.openQuestions.length ? "amber" : undefined}>{item.openQuestions.length} for you</span>
          </small>
        </div>
        {item.openQuestions.map((q) => (
          <p key={q} className="open-q">
            {q}
          </p>
        ))}
        <div className="chips">
          {item.answers.map((x) => (
            <CopyButton key={x.key} text={x.answer} label={x.question} />
          ))}
        </div>
        <small className="muted">The extension fills these. Click one to copy it if a form asks in its own words.</small>
      </div>
      <p className="boundary">
        Open the employer form to autofill. To file this job with the approved PDF, choose Authorize filing in the Chrome extension. Unanswered questions, consent and CAPTCHA need your attention. If the outcome is uncertain, check the employer receipt before recording submission.
      </p>
      <div className="cockpit-foot">
        {item.handedToMuse ? (
          <ActionForm action={takeBackAction}>
            <input type="hidden" name="applicationId" value={item.applicationId!} />
            <PendingButton label="Take back from Muse" busy="Taking back…" />
          </ActionForm>
        ) : (
          <ActionForm action={handOffAction}>
            <input type="hidden" name="applicationId" value={item.applicationId!} />
            <PendingButton label="Send this role to Muse" busy="Sending…" />
          </ActionForm>
        )}
        <ActionForm action={submittedAction}>
          <input type="hidden" name="applicationId" value={item.applicationId!} />
          <PendingButton label={`I submitted on ${a ?? "the employer site"}`} busy="Saving…" className="button" />
        </ActionForm>
      </div>
      <small className="muted foot-note">Marking it submitted starts the 48-hour receipt watch; it shows as waiting until the receipt email is matched.</small>
    </aside>
  );
}

export default async function ApplyPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  const store = reviewStore();
  if (!store)
    return (
      <>
        <TopBar title="Apply" />
        <div className="page"><p className="notice">Database not connected yet, so there is nothing to submit.</p></div>
      </>
    );
  const db = getSupabase();
  const [ready, recent, { r }] = await Promise.all([store.readyToApply(), db ? recentSubmissions(db) : [], searchParams]);
  const mine = ready.filter((i) => !i.handedToMuse);
  const muse = ready.filter((i) => i.handedToMuse);
  const picked = ready.find((i) => i.roleId === r) ?? mine[0] ?? muse[0];
  return (
    <>
      <TopBar title="Apply">
        <span>
          <b>{mine.length}</b> yours · <b>{muse.length}</b> with Muse
        </span>
        {mine.length ? (
          <ActionForm action={handAllToMuseAction}>
            <PendingButton label={mine.length === 1 ? "Send it to Muse" : `Send all ${mine.length} to Muse`} busy="Sending…" className="button primary" />
          </ActionForm>
        ) : null}
      </TopBar>
      <div className="page">
        <div className="apply-workspace">
          {picked ? <Cockpit item={picked} /> : null}
          <div className="main">
            <section className="panel flush" aria-labelledby="mine">
              <div className="panel-head">
                <h2 id="mine">Yours to submit ({mine.length})</h2>
                {mine.length ? (
                  <ActionForm action={handAllToMuseAction}>
                    <PendingButton label={mine.length === 1 ? "Send it to Muse" : `Send all ${mine.length} to Muse`} busy="Sending…" className="button primary" />
                  </ActionForm>
                ) : (
                  <span>Select a row to open it</span>
                )}
              </div>
              {mine.map((i) => (
                <Row key={i.roleId} item={i} selected={i === picked} />
              ))}
              {mine.length === 0 ? (
                <p className="row muted">
                  Nothing waiting. Approve resumes in <Link href="/review">Review</Link> first.
                </p>
              ) : null}
            </section>

            {muse.length ? (
              <section className="panel flush" aria-labelledby="muse">
                <div className="panel-head">
                  <h2 id="muse">With Muse ({muse.length})</h2>
                  <span>Still here means not submitted yet</span>
                </div>
                {muse.map((i) => (
                  <Row key={i.roleId} item={i} selected={i === picked} />
                ))}
              </section>
            ) : null}

            {recent.length ? (
              <section className="panel flush" aria-labelledby="sent">
                <div className="panel-head">
                  <h2 id="sent">Submitted, last 3 days ({recent.length})</h2>
                  <span>Receipts are matched from your mailbox</span>
                </div>
                {recent.map((x, n) => (
                  <div key={n} className="row">
                    <div className="who">
                      <span>
                        <b>{x.company}</b> · {x.title} · Submitted by {x.submittedBy === "muse" ? "Muse" : "you"},{" "}
                        {new Date(x.submittedAt).toLocaleString("en-US", {
                          timeZone: "America/Los_Angeles",
                          weekday: "short",
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                    <em className={`state ${x.confirmedAt ? "good" : "neutral"}`}>{x.confirmedAt ? "Receipt matched" : "Waiting for receipt"}</em>
                  </div>
                ))}
              </section>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}
