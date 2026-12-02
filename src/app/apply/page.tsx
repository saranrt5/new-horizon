import { handOffAction, submittedAction } from "../actions";
import { RoleCard } from "../role-card";
import { reviewStore } from "@/lib/review/server";

export const dynamic = "force-dynamic";

export default async function ApplyPage() {
  const store = reviewStore();
  if (!store) return <p className="notice">Database not connected yet (Supabase project not created).</p>;
  const ready = await store.readyToApply();
  return (
    <>
      <h1>Submit sitting</h1>
      <p className="muted">
        {ready.length} approved {ready.length === 1 ? "role" : "roles"}. On your laptop: open each form, let the extension fill it, check
        it, clear any CAPTCHA and press Submit yourself, then mark it here. Or hand it off and Muse submits it; anything Muse can&apos;t
        finish (a CAPTCHA) stays here for you. Nothing in this app submits.
      </p>
      {ready.map((item) => (
        <RoleCard key={item.roleId} item={item}>
          {item.applyUrl ? (
            <a className="button primary" href={item.applyUrl} target="_blank" rel="noreferrer">Open application form</a>
          ) : null}
          <form action={submittedAction}>
            <input type="hidden" name="applicationId" value={item.applicationId!} />
            <button type="submit">I pressed Submit on their site</button>
          </form>
          {item.handedToMuse ? (
            <span className="muted">Handed off to Muse</span>
          ) : (
            <form action={handOffAction}>
              <input type="hidden" name="applicationId" value={item.applicationId!} />
              <button type="submit">Hand off to Muse</button>
            </form>
          )}
        </RoleCard>
      ))}
      {ready.length === 0 ? <p className="notice">Nothing waiting. Approve resumes on the <a href="/review">Review</a> screen first.</p> : null}
    </>
  );
}
