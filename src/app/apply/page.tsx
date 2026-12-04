import { handAllToMuseAction, handOffAction, submittedAction } from "../actions";
import { place } from "../role-card";
import { PendingButton } from "../pending-button";
import { TopBar } from "../top-bar";
import { reviewStore } from "@/lib/review/server";
import type { Item } from "@/lib/review/store";
import { getSupabase } from "@/lib/supabase";
import { recentSubmissions } from "@/lib/tracking/supabase";

export const dynamic = "force-dynamic";

function Row({ item, mine }: { item: Item; mine: boolean }) {
  const status = item.codeRequested
    ? ["tone-attention", "Waiting for the email code"]
    : item.emailCode
      ? ["tone-ready", `Code ${item.emailCode}`]
      : mine
        ? ["tone-ready", item.openQuestions.length ? `Ready, ${item.openQuestions.length} question for you` : "Ready"]
        : ["tone-neutral", "Muse is on it"];
  return (
    <div className="row">
      <div className="who">
        <b>
          {item.company}, {item.title}
        </b>
        <span>{place(item)}</span>
        {item.resume ? (
          <span>
            Resume:{" "}
            {item.resume.pdfUrl ? (
              <a href={item.resume.pdfUrl} target="_blank" rel="noreferrer">
                PDF
              </a>
            ) : (
              "PDF"
            )}{" "}
            ·{" "}
            {item.resume.docxUrl ? (
              <a href={item.resume.docxUrl} target="_blank" rel="noreferrer">
                Word
              </a>
            ) : (
              "Word"
            )}
          </span>
        ) : null}
        <details>
          <summary>Why {item.company} and form answers</summary>
          {item.resume?.whyCompany ? <p className="why">{item.resume.whyCompany}</p> : null}
          <dl className="answers" style={{ marginTop: 8 }}>
            {item.answers.map((a) => (
              <div key={a.key}>
                <dt>{a.question}</dt>
                <dd>{a.answer}</dd>
              </div>
            ))}
          </dl>
          {item.openQuestions.length ? <p className="muted">Yours to answer: {item.openQuestions.join("; ")}</p> : null}
        </details>
      </div>
      <span className={`chip ${status[0]}`}>{status[1]}</span>
      <div className="actions">
        {item.applyUrl ? (
          <a className="button primary" href={item.applyUrl} target="_blank" rel="noreferrer">
            Open form
          </a>
        ) : null}
        <form action={submittedAction}>
          <input type="hidden" name="applicationId" value={item.applicationId!} />
          <button type="submit">I pressed Submit</button>
        </form>
        {mine ? (
          <form action={handOffAction}>
            <input type="hidden" name="applicationId" value={item.applicationId!} />
            <button type="submit">Hand to Muse</button>
          </form>
        ) : null}
      </div>
    </div>
  );
}

export default async function ApplyPage() {
  const store = reviewStore();
  if (!store)
    return (
      <div className="page">
        <p className="notice">Database not connected yet, so there is nothing to submit.</p>
      </div>
    );
  const db = getSupabase();
  const [ready, recent] = await Promise.all([store.readyToApply(), db ? recentSubmissions(db) : []]);
  const mine = ready.filter((i) => !i.handedToMuse);
  const muse = ready.filter((i) => i.handedToMuse);
  return (
    <>
      <TopBar title="Submit sitting">
        <span>
          <b>{mine.length}</b> yours · <b>{muse.length}</b> with Muse
        </span>
      </TopBar>
      <div className="page">
        <p className="lead">
          On your laptop: open each form and let the extension fill it. Check it, clear any CAPTCHA and press Submit on their site, then mark it here.
          Or hand it to Muse. Muse never solves a CAPTCHA; if one stops it, press Submit yourself.
        </p>

        <section className="panel flush" aria-labelledby="mine">
          <div className="panel-head">
            <h2 id="mine">
              Yours to submit <span className="muted">{mine.length}</span>
            </h2>
            {mine.length > 1 ? (
              <form action={handAllToMuseAction}>
                <PendingButton label={`Hand all ${mine.length} to Muse`} busy="Handing off…" />
              </form>
            ) : null}
          </div>
          {mine.map((i) => (
            <Row key={i.roleId} item={i} mine />
          ))}
          {mine.length === 0 ? (
            <p className="row muted" style={{ borderTop: 0 }}>
              Nothing waiting. Approve resumes in Review first.
            </p>
          ) : null}
        </section>

        {muse.length ? (
          <section className="panel flush" aria-labelledby="muse">
            <div className="panel-head">
              <h2 id="muse">
                With Muse <span className="muted">{muse.length}</span>
              </h2>
              <span>Still here means not submitted yet</span>
            </div>
            {muse.map((i) => (
              <Row key={i.roleId} item={i} mine={false} />
            ))}
          </section>
        ) : null}

        {recent.length ? (
          <section className="panel flush" aria-labelledby="sent">
            <div className="panel-head">
              <h2 id="sent">
                Submitted, last 3 days <span className="muted">{recent.length}</span>
              </h2>
              <span>Receipts are matched from your mailbox</span>
            </div>
            {recent.map((r, n) => (
              <div key={n} className="row">
                <div className="who">
                  <b>
                    {r.company}, {r.title}
                  </b>
                  <span>
                    Submitted by {r.submittedBy === "muse" ? "Muse" : "you"},{" "}
                    {new Date(r.submittedAt).toLocaleDateString("en-US", {
                      timeZone: "America/Los_Angeles",
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                    })}
                  </span>
                </div>
                <span className={`chip ${r.confirmedAt ? "tone-good" : "tone-neutral"}`}>
                  {r.confirmedAt ? "Receipt matched" : "Waiting for receipt"}
                </span>
              </div>
            ))}
          </section>
        ) : null}
      </div>
    </>
  );
}
