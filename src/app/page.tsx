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
        <div className="card"><h2>Review queue</h2><p className="muted">Up to 40 roles a weekday, US first. Coming in the review screen.</p></div>
        <div className="card"><h2>Resumes</h2><p className="muted">1 template and up to 3 masters. Every tailored resume is an extract.</p></div>
        <div className="card"><h2>Applications</h2><p className="muted">Tracked from ready to interview. Nothing here ever submits.</p></div>
      </div>
    </>
  );
}
