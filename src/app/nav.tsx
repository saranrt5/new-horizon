"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

const LINKS = [
  { href: "/", label: "Today", icon: <><circle cx="12" cy="14" r="6" /><path d="M2 14h20" /></> },
  { href: "/review", label: "Review", icon: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h3" /></> },
  { href: "/apply", label: "Submit", icon: <path d="M4 12l5 5L20 6" /> },
  { href: "/report", label: "Pipeline", icon: <path d="M4 5h16M7 10h10M10 15h4M11 20h2" /> },
  { href: "/resumes", label: "Resumes", icon: <><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4" /></> },
  { href: "/runs", label: "Runs", icon: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></> },
  { href: "/settings", label: "Settings", icon: <><circle cx="12" cy="12" r="3" /><path d="M4 12h3M17 12h3M12 4v3M12 17v3" /></> },
];

/** Side menu on wide screens, bottom tab bar on phones (CSS decides). */
export function Nav({ counts }: { counts: Record<string, number> }) {
  const path = usePathname();
  const router = useRouter();
  // Keys 1-7 jump to a screen, in menu order (browsers keep Cmd+1-9 for their own tabs).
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
  return (
    <nav className="nav" aria-label="Main">
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} title={`${l.label} (press ${LINKS.indexOf(l) + 1})`} aria-current={path === l.href ? "page" : undefined}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">{l.icon}</svg>
          {l.label}
          {counts[l.href] ? <b className="count">{counts[l.href]}</b> : null}
        </Link>
      ))}
    </nav>
  );
}
