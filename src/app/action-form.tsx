"use client";
import { createContext, useContext, useEffect, useState, useTransition } from "react";
import { tailorNowAction, unskipAction, type ActionResult } from "./actions";

type Toast = ActionResult & { id: number };
const EVENT = "nh-toast";
const toast = (t: ActionResult) => window.dispatchEvent(new CustomEvent<ActionResult>(EVENT, { detail: t }));

const Pending = createContext(false);

/**
 * A form for one server action: its PendingButton shows a spinner while it runs, and the result shows as a toast.
 * The toast is raised here, before React swaps in the refreshed page, so it survives the form unmounting (Review moves to the next role).
 * It submits through onSubmit, not the action prop, so React doesn't reset the inputs: a failed Settings save keeps your edits.
 */
export function ActionForm({
  action,
  children,
  className,
  id,
}: {
  action: (fd: FormData) => Promise<ActionResult>;
  children: React.ReactNode;
  className?: string;
  /** Lets inputs elsewhere on the page join this form with form="id" (the Review table's checkboxes). */
  id?: string;
}) {
  const [pending, start] = useTransition();
  return (
    <form
      id={id}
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
            toast({
              ok: false,
              message: "No answer from the server. It may have hit the 60-second limit: check Run history in Settings before pressing again.",
            });
          }
        });
      }}
    >
      <Pending.Provider value={pending}>{children}</Pending.Provider>
    </form>
  );
}

/** The submit button of an ActionForm: disabled with a spinner and a busy label while the action runs, so it can't fire twice. */
export function PendingButton({
  label,
  busy = "Running…",
  className = "button",
  ...rest
}: {
  label: string;
  busy?: string;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const pending = useContext(Pending);
  return (
    <button {...rest} type="submit" className={className} disabled={pending || rest.disabled} aria-busy={pending}>
      {pending ? <i className="spinner" aria-hidden="true" /> : null}
      {pending ? busy : label}
    </button>
  );
}

const POLL_MS = 30_000;
const MAX_POLLS = 60; // 30 minutes; after that the scheduled runs collect the rest.

/**
 * One press tailors end to end: sends what needs a resume, then checks every 30 seconds while this page stays open
 * and collects the batch when it's done. All of it stays one line in Run history; one toast at the end.
 */
export function TailorNowButton({ label, className = "button", children }: { label: string; className?: string; children?: React.ReactNode }) {
  const [wait, setWait] = useState<{
    id: string;
    pending: number;
    polls: number;
  } | null>(null);
  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(async () => {
      const fd = new FormData();
      fd.set("runId", wait.id);
      const r = await tailorNowAction(fd).catch(() => null);
      if (r?.ok && r.tailorRun && wait.polls < MAX_POLLS) return setWait({ ...r.tailorRun, polls: wait.polls + 1 });
      setWait(null);
      toast(
        !r
          ? {
              ok: false,
              message: "Lost touch with the server while waiting. The next scheduled run collects the resumes.",
            }
          : r.ok && r.tailorRun
            ? {
                ok: true,
                message: `${r.message}. Stopped waiting after 30 minutes; the next scheduled run collects the rest.`,
              }
            : r,
      );
    }, POLL_MS);
    return () => clearTimeout(t);
  }, [wait]);
  return (
    <ActionForm
      action={async () => {
        const r = await tailorNowAction();
        if (!r.ok || !r.tailorRun) return r;
        setWait({ ...r.tailorRun, polls: 0 });
        return {
          ...r,
          message: `${r.message}. Keep this page open: it collects the resumes when they're done.`,
        };
      }}
    >
      {wait ? (
        <button type="button" className={className} disabled aria-busy="true">
          <i className="spinner" aria-hidden="true" />
          Tailoring {wait.pending === 1 ? "1 batch" : `${wait.pending} batches`}…
        </button>
      ) : (
        <PendingButton label={label} busy="Tailoring…" className={className} />
      )}
      {children}
    </ActionForm>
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
      // An undo stays a little longer so it can be reached (U on Review).
      if (t.ok) setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), t.undo ? 8000 : 5000);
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
          {t.undo ? (
            <button
              type="button"
              className="undo"
              data-key="u"
              onClick={async () => {
                setList((l) => l.filter((x) => x.id !== t.id));
                const fd = new FormData();
                fd.set("roleId", t.undo!.roleId);
                toast(await unskipAction(fd));
              }}
            >
              Undo
            </button>
          ) : null}
          <button type="button" aria-label="Dismiss" onClick={() => setList((l) => l.filter((x) => x.id !== t.id))}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
