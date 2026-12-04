"use client";
import { useEffect } from "react";

/** A approves, S skips, P opens the PDF: clicks the element with that data-key, unless you are typing. */
export function ReviewKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || t.closest("input, textarea, select, [contenteditable]")) return;
      const b = document.querySelector<HTMLElement>(`[data-key="${e.key.toLowerCase()}"]`);
      if (b) {
        e.preventDefault();
        b.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
