"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { ThemeSwitch } from "./theme-switch";

// Lucide icons (calendar, inbox, clipboard-check, send, chart-column, chart-line, file-text, settings).
export const SCREENS = () => LINKS.map(({ href, label }) => ({ href, label }));
const LINKS = [
  { href: "/", label: "Today", icon: <><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01" /></> },
  { href: "/inbox", label: "Inbox", icon: <><path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></> },
  { href: "/review", label: "Review", icon: <><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="m9 14 2 2 4-4" /></> },
  { href: "/apply", label: "Apply", icon: <><path d="M14.5 21.7a.5.5 0 0 0 .9-.1L22 3.6a.5.5 0 0 0-.6-.6L3.4 9.6a.5.5 0 0 0-.1.9l7.5 3.1a2 2 0 0 1 1.1 1.1z" /><path d="m21.9 2.1-10.9 10.9" /></> },
  { href: "/track", label: "Track", icon: <><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M8 7v7M12 7v4M16 7v9" /></> },
  { href: "/insights", label: "Insights", icon: <><path d="M3 3v18h18" /><path d="m19 9-5 5-4-4-3 3" /></> },
  { href: "/resumes", label: "Library", icon: <><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z" /><path d="M14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8" /></> },
  { href: "/settings", label: "Settings", icon: <><path d="M12.2 2h-.4a2 2 0 0 0-2 2v.2a2 2 0 0 1-1 1.7l-.4.3a2 2 0 0 1-2 0l-.2-.1a2 2 0 0 0-2.7.7l-.2.4a2 2 0 0 0 .7 2.7l.2.1a2 2 0 0 1 1 1.7v.5a2 2 0 0 1-1 1.7l-.2.1a2 2 0 0 0-.7 2.7l.2.4a2 2 0 0 0 2.7.7l.2-.1a2 2 0 0 1 2 0l.4.3a2 2 0 0 1 1 1.7v.2a2 2 0 0 0 2 2h.4a2 2 0 0 0 2-2v-.2a2 2 0 0 1 1-1.7l.4-.3a2 2 0 0 1 2 0l.2.1a2 2 0 0 0 2.7-.7l.2-.4a2 2 0 0 0-.7-2.7l-.2-.1a2 2 0 0 1-1-1.7v-.5a2 2 0 0 1 1-1.7l.2-.1a2 2 0 0 0 .7-2.7l-.2-.4a2 2 0 0 0-2.7-.7l-.2.1a2 2 0 0 1-2 0l-.4-.3a2 2 0 0 1-1-1.7V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></> },
];

const TABS = 4;

/** Side menu on wide screens, bottom tab bar on phones (CSS decides). */
export function Nav({ counts }: { counts: Record<string, number> }) {
  const path = usePathname();
  const router = useRouter();
  // Keys 1-8 jump to a screen, in menu order (browsers keep Cmd+1-9 for their own tabs).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest("input, textarea, select, [contenteditable]");
      const l = e.metaKey || e.ctrlKey || e.altKey || typing ? undefined : LINKS[Number(e.key) - 1];
      if (!l) return;
      e.preventDefault();
      router.push(l.href);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);
  const link = (l: (typeof LINKS)[number], i: number) => (
    <Link key={l.href} href={l.href} className={i >= TABS ? "extra" : undefined} title={`${l.label} (press ${i + 1})`} aria-current={path === l.href ? "page" : undefined}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{l.icon}</svg>
      {l.label}
      {counts[l.href] ? (
        <b className="count" aria-label={`, ${counts[l.href]} waiting`}>
          {counts[l.href]}
        </b>
      ) : null}
      <kbd className="key" aria-hidden="true">{i + 1}</kbd>
    </Link>
  );
  const extras = LINKS.slice(TABS);
  const extraCount = extras.reduce((n, l) => n + (counts[l.href] ?? 0), 0);
  return (
    <nav className="nav" aria-label="Main">
      <span className="nav-label">Daily flow</span>
      {LINKS.slice(0, 5).map((l, i) => link(l, i))}
      <span className="nav-label">Workspace</span>
      {LINKS.slice(5).map((l, i) => link(l, 5 + i))}
      {/* Phones show the first four as tabs and the rest under More (CSS hides one or the other). */}
      <details className="more" key={path}>
        <summary aria-current={extras.some((l) => l.href === path) ? "page" : undefined}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /><circle cx="5" cy="12" r="1" />
          </svg>
          More
          {extraCount ? <b className="count" aria-label={`, ${extraCount} waiting`}>{extraCount}</b> : null}
        </summary>
        <div className="more-menu">
          {extras.map((l, i) => link(l, TABS + i))}
          <ThemeSwitch />
        </div>
      </details>
    </nav>
  );
}
