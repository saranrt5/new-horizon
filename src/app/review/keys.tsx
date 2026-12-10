"use client";
import { useEffect } from "react";

/** Same keys as the buttons' data-key: A approve, S skip, U undo the skip, T tailor again, P PDF, ← → or J K move. Not while typing. */
const ALIAS: Record<string, string> = { j: "arrowright", k: "arrowleft" };
export function ReviewKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || t.closest("input, textarea, select, [contenteditable]")) return;
      const key = e.key.toLowerCase();
      const b = document.querySelector<HTMLElement>(`[data-key="${ALIAS[key] ?? key}"]`);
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
