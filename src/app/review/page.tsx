import { approveAction, skipAction } from "../actions";
import { RoleCard } from "../role-card";
import { reviewStore } from "@/lib/review/server";

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  const store = reviewStore();
  if (!store) return <p className="notice">Database not connected yet (Supabase project not created).</p>;
  const [queue, ready] = await Promise.all([store.queue(), store.readyToApply()]);
  return (
    <>
      <h1>Review</h1>
      <p className="muted">
        {queue.length} to review · {ready.length} approved and waiting for your <a href="/apply">Submit sitting</a>. US first, then fit
        score. A role you leave carries over one day, then drops.
      </p>
      {queue.map((item) => (
        <RoleCard key={item.roleId} item={item}>
          {item.resume?.status === "draft" && item.resume.pdfSha256 ? (
            <form action={approveAction}>
              <input type="hidden" name="roleId" value={item.roleId} />
              <input type="hidden" name="resumeId" value={item.resume.id} />
              <input type="hidden" name="pdfSha256" value={item.resume.pdfSha256} />
              <button type="submit" className="primary">Approve resume</button>
            </form>
          ) : null}
          <form action={skipAction}>
            <input type="hidden" name="roleId" value={item.roleId} />
            <button type="submit">Skip role</button>
          </form>
        </RoleCard>
      ))}
      {queue.length === 0 ? <p className="notice">Nothing to review. The next queue is built at 6 AM Pacific on weekdays.</p> : null}
    </>
  );
}
