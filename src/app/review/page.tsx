import Link from "next/link";
import { approveAction, skipAction } from "../actions";
import { RoleCard } from "../role-card";
import { ReviewKeys } from "./keys";
import { TopBar } from "../top-bar";
import { reviewStore } from "@/lib/review/server";

export const dynamic = "force-dynamic";

/** One role at a time: approve or skip, and the next one loads. */
export default async function ReviewPage() {
  const store = reviewStore();
  if (!store)
    return (
      <div className="page">
        <p className="notice">Database not connected yet, so there is nothing to review.</p>
      </div>
    );
  const [queue, ready] = await Promise.all([store.queue(), store.readyToApply()]);
  // Roles still being tailored wait behind the ones you can decide now.
  // Only roles with a resume can be decided; the rest wait for the next tailoring run.
  const item = queue.find((i) => i.resume);
  const waiting = queue.filter((i) => !i.resume);
  const r = item?.resume;
  return (
    <>
      <TopBar title="Review">
        {queue.length ? (
          <span>
            <b>{queue.length}</b> left, about {queue.length * 5} min
          </span>
        ) : null}
        {ready.length ? <Link href="/apply">{ready.length} approved, waiting in Submit</Link> : null}
      </TopBar>
      <div className="page">
        {queue.length ? (
          <div className="segments" role="progressbar" aria-label="Roles left to review" aria-valuemin={0} aria-valuemax={queue.length} aria-valuenow={queue.length}>
            {queue.map((i) => (
              <i key={i.roleId} className={i === item ? "cur" : i.resume ? "ready" : undefined} />
            ))}
          </div>
        ) : null}
        {waiting.length ? (
          <p className="strip">
            <b>
              {waiting.length} {waiting.length === 1 ? "role is" : "roles are"} waiting for {waiting.length === 1 ? "its resume" : "resumes"}
            </b>
            <span>Tailoring runs at 7 and 10 AM Pacific</span>
            <Link href="/#timeline">See today&apos;s runs</Link>
          </p>
        ) : null}
        {item && r ? (
          <div className="review-grid">
            <section className="pdf" aria-label="Tailored resume">
              <div className="pdf-tools">
                <span className="muted">{r.fileName} · 2 pages</span>
                <span className="actions">
                  {r.pdfUrl ? (
                    <a className="button" href={r.pdfUrl} target="_blank" rel="noreferrer">
                      Open PDF
                    </a>
                  ) : null}
                  {r.docxUrl ? (
                    <a className="button" href={r.docxUrl} target="_blank" rel="noreferrer">
                      Word file
                    </a>
                  ) : null}
                </span>
              </div>
              {r.pdfUrl ? (
                <iframe src={`${r.pdfUrl}#view=FitH`} title={`Resume for ${item.company}`} />
              ) : (
                <p className="notice">No PDF preview in sample mode.</p>
              )}
            </section>
            <div className="sticky">
              <RoleCard key={item.roleId} item={item} hideResume>
                <form action={skipAction}>
                  <input type="hidden" name="roleId" value={item.roleId} />
                  <button type="submit" data-key="s">
                    Skip
                  </button>
                </form>
                {r.status === "draft" && r.pdfSha256 ? (
                  <form action={approveAction}>
                    <input type="hidden" name="roleId" value={item.roleId} />
                    <input type="hidden" name="resumeId" value={r.id} />
                    <input type="hidden" name="pdfSha256" value={r.pdfSha256} />
                    <button type="submit" className="primary" data-key="a">
                      Approve resume
                    </button>
                  </form>
                ) : null}
              </RoleCard>
              <p className="keys muted">
                <kbd>A</kbd> approve · <kbd>S</kbd> skip
              </p>
              <ReviewKeys />
            </div>
          </div>
        ) : (
          <p className="notice">
            {waiting.length
              ? "Nothing to decide yet: every queued role is still waiting for its resume."
              : "Nothing to review. The next queue is built at 6:00 AM Pacific."}
          </p>
        )}
      </div>
    </>
  );
}
