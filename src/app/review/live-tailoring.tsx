"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { collectTailoringAction } from "../actions";

export interface Live {
  done: number;
  failed: number;
  total: number;
  saved: number;
  live: boolean;
  ended: boolean;
}

/**
 * Review, while resumes are out: every 20 seconds, ask the provider how far the batch is and save whatever has
 * finished, then refresh the page so new resumes show. One request at a time; stops when nothing is out.
 */
export function LiveTailoring({ initial, models }: { initial: Live; models: string }) {
  const router = useRouter();
  const [p, setP] = useState(initial);
  const [checked, setChecked] = useState<Date | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (busy.current || stop) return;
      busy.current = true;
      try {
        const r = await collectTailoringAction();
        if (!r || stop) return;
        setChecked(new Date());
        setP((x) => ({ ...x, done: r.pending ? r.done : x.total, failed: r.failed, total: r.total || x.total, saved: x.saved + r.saved }));
        if (r.saved || !r.pending) router.refresh();
      } catch {
        // A missed check is retried on the next tick.
      } finally {
        busy.current = false;
      }
    };
    const t = setInterval(tick, 20_000);
    void tick();
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [router]);
  const finished = p.done + p.failed;
  const pct = Math.round((100 * finished) / Math.max(p.total, 1));
  return (
    <span className="tailor-live" role="status" aria-live="polite">
      <span className="tailor-progress">
        <progress value={finished} max={Math.max(p.total, 1)} aria-label={`${finished} of ${p.total} resumes written`} />
        <b>{pct}%</b>
      </span>
      <span>
        {p.live ? `${finished} of ${p.total} written by ${models}` : `${p.saved} of ${p.total} saved`}
        {p.failed ? `, ${p.failed} failed` : ""}
        {p.live && finished < p.total ? " · resumes land together when the batch finishes" : ""}
        {p.live && finished >= p.total ? " · saving them now" : ""}
        {checked ? ` · checked ${checked.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" })}` : ""}
      </span>
    </span>
  );
}
