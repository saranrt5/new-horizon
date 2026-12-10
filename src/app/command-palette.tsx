"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { SCREENS } from "./nav";

// Places Saran jumps to most, beyond the screens themselves.
const SHORTCUTS = [
  { href: "/inbox", label: "Upload a HiringCafe extract" },
  { href: "/review", label: "Review the next role" },
  { href: "/apply", label: "Submit sitting" },
  { href: "/track", label: "Follow-ups and mail to confirm" },
  { href: "/report", label: "Weekly numbers" },
  { href: "/runs", label: "Run history" },
  { href: "/settings#provider", label: "AI models, keys and routing" },
  { href: "/settings#schedule", label: "Schedule and pause" },
];

/** Cmd+K (Ctrl+K): type to find a screen or shortcut, arrows to move, Enter to go. */
export function CommandPalette() {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const items = useMemo(() => {
    const all = [...SCREENS().map((s) => ({ ...s, label: `Go to ${s.label}` })), ...SHORTCUTS];
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter((i) => words.every((w) => i.label.toLowerCase().includes(w)));
  }, [q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setQ("");
        setAt(0);
        ref.current?.showModal();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (href: string) => {
    ref.current?.close();
    router.push(href);
  };

  return (
    <dialog ref={ref} className="palette" aria-label="Go to">
      <input
        autoFocus
        value={q}
        placeholder="Go to…"
        aria-label="Find a screen or shortcut"
        aria-controls="palette-list"
        aria-activedescendant={items[at] ? `palette-${at}` : undefined}
        onChange={(e) => {
          setQ(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setAt((a) => (e.key === "ArrowDown" ? Math.min(a + 1, items.length - 1) : Math.max(a - 1, 0)));
          }
          if (e.key === "Enter" && items[at]) go(items[at].href);
        }}
      />
      <ul id="palette-list" role="listbox">
        {items.map((i, n) => (
          <li key={i.href + i.label} id={`palette-${n}`} role="option" aria-selected={n === at} onMouseEnter={() => setAt(n)} onClick={() => go(i.href)}>
            {i.label}
          </li>
        ))}
        {items.length === 0 ? <li className="muted">Nothing matches.</li> : null}
      </ul>
    </dialog>
  );
}
