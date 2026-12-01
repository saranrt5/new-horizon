import { getSupabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export default function Home() {
  const connected = getSupabase() !== null;
  return (
    <>
      <h1>New Horizon</h1>
      <p className="muted">Discover, rank and tailor roles. You review and press Submit on every application.</p>
      <div className="notice">
        Database: {connected ? "connected" : "not connected yet (Supabase project not created)"}
      </div>
      <div className="grid">
        <div className="card"><h2><a href="/review">Review queue</a></h2><p className="muted">Up to 40 roles a weekday, US first. Approve or skip each resume.</p></div>
        <div className="card"><h2>Resumes</h2><p className="muted">1 template and up to 3 masters. Every tailored resume is an extract.</p></div>
        <div className="card"><h2><a href="/apply">Submit sitting</a></h2><p className="muted">Approved roles with form answers. You press Submit; nothing here ever submits.</p></div>
      </div>
    </>
  );
}
