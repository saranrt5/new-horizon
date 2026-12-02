import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "New Horizon",
  description: "Find, rank and tailor applications. You press Submit.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <main>
          <nav>
            <Link href="/">Home</Link>
            <Link href="/review">Review</Link>
            <Link href="/apply">Submit sitting</Link>
            <Link href="/resumes">Resumes</Link>
            <Link href="/report">Weekly report</Link>
          </nav>
          {children}
        </main>
      </body>
    </html>
  );
}
