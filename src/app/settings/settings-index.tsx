"use client";
import { useEffect, useState } from "react";

/** In-page index: sticky beside the groups on wide screens, a scrolling strip on phones. Marks the group in view. */
export function SettingsIndex({ items }: { items: [string, string][] }) {
  const [on, setOn] = useState(items[0][0]);
  useEffect(() => {
    // The current group is the last one whose top has scrolled past the sticky header.
    const pick = () => {
      let cur = items[0][0];
      for (const [id] of items) if ((document.getElementById(`g-${id}`)?.getBoundingClientRect().top ?? 1e9) < 140) cur = id;
      setOn(cur);
    };
    pick();
    const t = setTimeout(pick, 150); // after the browser jumps to a #hash on load
    window.addEventListener("scroll", pick, { passive: true });
    window.addEventListener("hashchange", pick);
    return () => {
      clearTimeout(t);
      window.removeEventListener("scroll", pick);
      window.removeEventListener("hashchange", pick);
    };
  }, [items]);
  return (
    <nav className="settings-index" aria-label="Settings sections">
      {items.map(([id, label]) => (
        <a key={id} href={`#${id}`} aria-current={on === id ? "true" : undefined}>
          {label}
        </a>
      ))}
    </nav>
  );
}
