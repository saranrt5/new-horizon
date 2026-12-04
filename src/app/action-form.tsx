"use client";
import { createContext, useContext, useEffect, useState, useTransition } from "react";
import type { ActionResult } from "./actions";

type Toast = ActionResult & { id: number };
const EVENT = "nh-toast";
const toast = (t: ActionResult) => window.dispatchEvent(new CustomEvent<ActionResult>(EVENT, { detail: t }));

const Pending = createContext(false);

/**
 * A form for one server action: its PendingButton shows a spinner while it runs, and the result shows as a toast.
 * The toast is raised here, before React swaps in the refreshed page, so it survives the form unmounting (Review moves to the next role).
 * It submits through onSubmit, not the action prop, so React doesn't reset the inputs: a failed Settings save keeps your edits.
 */
export function ActionForm({ action, children, className }: { action: (fd: FormData) => Promise<ActionResult>; children: React.ReactNode; className?: string }) {
  const [pending, start] = useTransition();
  return (
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        if (pending) return;
        const fd = new FormData(e.currentTarget);
        start(async () => {
          try {
            toast(await action(fd));
          } catch {
            // Network drop or the function's 60-second limit: the action never answered.
            toast({ ok: false, message: "No answer from the server. It may have hit the 60-second limit: check Runs before pressing again." });
          }
        });
      }}
    >
      <Pending.Provider value={pending}>{children}</Pending.Provider>
    </form>
  );
}

/** The submit button of an ActionForm: disabled with a spinner and a busy label while the action runs, so it can't fire twice. */
export function PendingButton({ label, busy = "Running…", className = "button", ...rest }: { label: string; busy?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const pending = useContext(Pending);
  return (
    <button {...rest} type="submit" className={className} disabled={pending} aria-busy={pending}>
      {pending ? <i className="spinner" aria-hidden="true" /> : null}
      {pending ? busy : label}
    </button>
  );
}

/** Mounted once in the layout: shows each result for a few seconds (errors stay until closed). */
export function Toaster() {
  const [list, setList] = useState<Toast[]>([]);
  useEffect(() => {
    let id = 0;
    const on = (e: Event) => {
      const t = { ...(e as CustomEvent<ActionResult>).detail, id: ++id };
      setList((l) => [...l.slice(-2), t]);
      if (t.ok) setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), 5000);
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.ok ? "good" : "bad"}`}>
          <i aria-hidden="true">{t.ok ? "✓" : "!"}</i>
          <span>{t.message}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setList((l) => l.filter((x) => x.id !== t.id))}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
