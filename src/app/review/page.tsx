import Link from "next/link";
import { approveAction, skipAction } from "../actions";
import { RoleCard } from "../role-card";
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
  const item = queue.find((i) => i.resume) ?? queue[0];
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
        <p className="lead">US first, then fit score. A role you leave carries over one day, then drops.</p>
        {item ? (
          <div style={{ maxWidth: 720, display: "flex", flexDirection: "column", gap: 12 }}>
            <div
              className="progress"
              role="progressbar"
              aria-label="Roles left to review"
              aria-valuemin={0}
              aria-valuemax={queue.length}
              aria-valuenow={1}
            >
              <span style={{ width: `${100 / queue.length}%` }} />
            </div>
            <RoleCard key={item.roleId} item={item}>
              <form action={skipAction}>
                <input type="hidden" name="roleId" value={item.roleId} />
                <button type="submit">Skip role</button>
              </form>
              {item.resume?.status === "draft" && item.resume.pdfSha256 ? (
                <form action={approveAction}>
                  <input type="hidden" name="roleId" value={item.roleId} />
                  <input type="hidden" name="resumeId" value={item.resume.id} />
                  <input type="hidden" name="pdfSha256" value={item.resume.pdfSha256} />
                  <button type="submit" className="primary">
                    Approve resume
                  </button>
                </form>
              ) : null}
            </RoleCard>
          </div>
        ) : (
          <p className="notice">Nothing to review. The next queue is built at 6:00 AM Pacific.</p>
        )}
      </div>
    </>
  );
}
