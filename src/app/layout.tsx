import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Nav } from "./nav";
import "./globals.css";

export const metadata: Metadata = {
  title: "New Horizon",
  description: "Find, rank and tailor applications. You approve every resume; you or Muse press Submit.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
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
            <Nav />
            <div className="side-foot">
              <b>Senior PM search</b>
              <span className="muted">US first, then 9 more regions</span>
            </div>
          </aside>
          <main className="content">{children}</main>
        </div>
      </body>
    </html>
  );
}
