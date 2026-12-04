import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { reviewStore } from "@/lib/review/server";
import { Nav } from "./nav";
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

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" />
      </head>
      <body>
        <div className="shell">
          <aside className="side">
            <Link href="/" className="brand">
              <i aria-hidden="true" />
              New Horizon
            </Link>
            <Nav counts={await counts()} />
            <div className="side-foot">
              <b>Senior PM search</b>
              <span className="muted">US first, then 9 more regions</span>
            </div>
          </aside>
          <main className="content">{children}</main>
        </div>
        <Toaster />
      </body>
    </html>
  );
}
