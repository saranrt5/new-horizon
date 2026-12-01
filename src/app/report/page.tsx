import { getSupabase } from "@/lib/supabase";
import { trackingReport } from "@/lib/tracking/supabase";

export const dynamic = "force-dynamic";

const COLS = [
  ["roles_found", "Found"],
  ["queued", "Queued"],
  ["approved", "Approved"],
  ["submitted", "Submitted"],
  ["confirmed", "Confirmed"],
  ["interviews", "Interviews"],
  ["offers", "Offers"],
  ["rejections", "Rejections"],
] as const;

export default async function ReportPage() {
  const db = getSupabase();
  if (!db) return <p className="notice">Database not connected yet (Supabase project not created).</p>;
  const { weeks, overdue } = await trackingReport(db);
  return (
    <>
      <h1>Weekly report</h1>
      <p className="muted">From roles found to interviews, by week (Monday start, UTC). Interviews per week is the number that counts.</p>
      <div className="funnel">
        <table>
          <thead>
            <tr>
              <th scope="col">Week of</th>
              {COLS.map(([, label]) => <th key={label} scope="col">{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={String(w.week_start)}>
                <td>{String(w.week_start)}</td>
                {COLS.map(([key]) => <td key={key}>{String(w[key])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {weeks.length === 0 ? <p className="notice">No activity yet.</p> : null}
      <h2>No receipt after 48 hours</h2>
      {overdue.length === 0 ? (
        <p className="muted">Every submission from more than 48 hours ago has a matched receipt email.</p>
      ) : (
        <>
          <p className="notice warn">
            No confirmation email matched these. Check the inbox and the employer&apos;s site; the application may not have gone through.
          </p>
          <ul>
            {overdue.map((o) => (
              <li key={o.application_id}>
                {o.company}: {o.title} (submitted {new Date(o.submitted_at).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles" })})
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
