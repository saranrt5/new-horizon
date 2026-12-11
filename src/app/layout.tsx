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
import { THEME_SCRIPT, ThemeSwitch } from "./theme-switch";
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
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Sets data-theme before paint so dark mode never flashes light; static string, no user input. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap"
        />
      </head>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <div className="shell">
          <aside className="side">
            <Link href="/" className="brand">
              <span className="brand-mark" aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 3v3M4.2 8.2l2.1 2.1M19.8 8.2l-2.1 2.1M2 17h2M20 17h2M7 17a5 5 0 0 1 10 0M2 21h20" />
                </svg>
              </span>
              <span className="brand-text">
                <b>New Horizon</b>
                <small>Job &amp; CV Workspace</small>
              </span>
            </Link>
            <Link href="/inbox" className="side-add">
              <span aria-hidden="true">+</span> Add role or extract
            </Link>
            <Nav counts={navCounts} />
            <ThemeSwitch />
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
