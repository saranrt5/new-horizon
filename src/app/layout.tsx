import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { reviewStore } from "@/lib/review/server";
import { monthSpendUsd } from "@/lib/spend";
import { busyLine, pendingTailoring } from "@/lib/runs";
import { getSupabase } from "@/lib/supabase";
import { CommandPalette } from "./command-palette";
import { Nav } from "./nav";
import { NotOnToday } from "./not-on-today";
import { RefreshEvery } from "./refresh-every";
import { ActionForm, PendingButton, Toaster } from "./action-form";
import { pauseAction } from "./actions";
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
    return { "/review": queue.filter((i) => i.resume).length, "/apply": ready.filter((i) => !i.handedToMuse).length };
  } catch {
    return {};
  }
}

/** Month-to-date AI spend against the cap, for the sidebar meter. A failed read hides the meter. */
async function spend(): Promise<{ used: number; cap: number; paused: boolean } | null> {
  const db = getSupabase();
  if (!db) return null;
  try {
    const [used, cap] = await Promise.all([
      monthSpendUsd(db, new Date()),
      db.from("app_settings").select("monthly_spend_cap_usd, paused").single().then((r) => r.data),
    ]);
    return { used, cap: Number(cap?.monthly_spend_cap_usd ?? 90), paused: !!cap?.paused };
  } catch {
    return null;
  }
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const db = getSupabase();
  const [navCounts, ai, busy] = await Promise.all([counts(), spend(), db ? pendingTailoring(db).catch(() => null) : null]);
  return (
    <html lang="en">
      <head>
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" />
      </head>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <div className="shell">
          <aside className="side">
            <Link href="/" className="brand">
              {/* eslint-disable-next-line @next/next/no-img-element -- a static file; plain img skips the optimizer behind the password check. */}
              <img src="/logo.png" alt="New Horizon, job application automation" width={184} height={59} />
            </Link>
            <Nav counts={navCounts} />
            <CommandPalette />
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
            {ai ? (
              <ActionForm action={pauseAction} className="side-pause">
                <input type="hidden" name="paused" value={ai.paused ? "0" : "1"} />
                <PendingButton label={ai.paused ? "Resume schedule" : "Pause schedule"} busy={ai.paused ? "Resuming…" : "Pausing…"} />
              </ActionForm>
            ) : null}
          </aside>
          <main className="content" id="main" tabIndex={-1}>
            {busy ? (
              <NotOnToday>
                <p className="busy-banner" role="status">
                  <i className="spinner" aria-hidden="true" />
                  {busyLine(busy)}
                  <Link href="/settings#runs">View</Link>
                  {/* shortcut: only refreshes while the banner shows; a batch a cron sends appears on the next full load. */}
                  <RefreshEvery ms={60_000} />
                </p>
              </NotOnToday>
            ) : null}
            {children}
          </main>
        </div>
        <Toaster />
      </body>
    </html>
  );
}
