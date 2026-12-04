import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { reviewStore } from "@/lib/review/server";
import { monthSpendUsd } from "@/lib/spend";
import { getSupabase } from "@/lib/supabase";
import { Nav } from "./nav";
import { RefreshEvery } from "./refresh-every";
import { Toaster } from "./action-form";
import "./globals.css";

export const metadata: Metadata = {
  title: "New Horizon",
  description: "Find, rank and tailor applications. You approve every resume; you or Muse press Submit.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

/** Nav counts: roles to review and applications for your submit sitting. A failed read shows no counts, never an error page. */
async function counts(): Promise<Record<string, number>> {
  const store = reviewStore();
  if (!store) return {};
  try {
    const [queue, ready] = await Promise.all([store.queue(), store.readyToApply()]);
    return { "/review": queue.length, "/apply": ready.filter((i) => !i.handedToMuse).length };
  } catch {
    return {};
  }
}

/** Month-to-date AI spend against the cap, for the sidebar meter. A failed read hides the meter. */
async function spend(): Promise<{ used: number; cap: number } | null> {
  const db = getSupabase();
  if (!db) return null;
  try {
    const [used, cap] = await Promise.all([
      monthSpendUsd(db, new Date()),
      db.from("app_settings").select("monthly_spend_cap_usd").single().then((r) => Number(r.data?.monthly_spend_cap_usd ?? 90)),
    ]);
    return { used, cap };
  } catch {
    return null;
  }
}

/** Resumes sent for tailoring and not collected yet, for a banner on every page. A failed read hides it. */
async function tailoring(): Promise<{ count: number; since: Date } | null> {
  const db = getSupabase();
  if (!db) return null;
  const { data, error } = await db.from("tailoring_jobs").select("created_at").eq("status", "pending").order("created_at");
  if (error || !data?.length) return null;
  return { count: data.length, since: new Date(data[0].created_at) };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [navCounts, ai, busy] = await Promise.all([counts(), spend(), tailoring().catch(() => null)]);
  return (
    <html lang="en">
      <head>
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" />
      </head>
      <body>
        <div className="shell">
          <aside className="side">
            <Link href="/" className="brand">
              <i aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="9" />
                  <path d="m15.5 8.5-2 5-5 2 2-5z" />
                </svg>
              </i>
              <span>
                New Horizon
                <small>PM search · US first</small>
              </span>
            </Link>
            <Nav counts={navCounts} />
            {ai ? (
              <Link href="/report#spend" className="side-foot">
                <span className="row">
                  <span className="muted">AI spend</span>
                  <b className="num">
                    ${ai.used.toFixed(2)} of ${ai.cap}
                  </b>
                </span>
                <span className="meter" aria-hidden="true">
                  <span style={{ width: `${Math.min(100, (100 * ai.used) / ai.cap)}%` }} />
                </span>
              </Link>
            ) : null}
          </aside>
          <main className="content">
            {busy ? (
              <p className="busy-banner" role="status">
                <i className="spinner" aria-hidden="true" />
                Tailoring {busy.count === 1 ? "1 resume" : `${busy.count} resumes`} · sent{" "}
                {busy.since.toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" })} · collected by the
                next tailoring run
                <Link href="/runs">View</Link>
                {/* shortcut: only refreshes while the banner shows; a batch a cron sends appears on the next full load. */}
                <RefreshEvery ms={60_000} />
              </p>
            ) : null}
            {children}
          </main>
        </div>
        <Toaster />
      </body>
    </html>
  );
}
