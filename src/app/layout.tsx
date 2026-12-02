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
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;500;600;700&display=swap" />
      </head>
      <body>
        <div className="shell">
          <aside className="side">
            <Link href="/" className="brand">
              <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
                <circle cx="14" cy="18" r="8" fill="none" stroke="var(--accent)" strokeWidth="2.5" />
                <path d="M2 18h24" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
              </svg>
              New Horizon
            </Link>
            <Nav />
          </aside>
          <main className="content">{children}</main>
        </div>
      </body>
    </html>
  );
}
