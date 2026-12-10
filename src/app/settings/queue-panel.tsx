import type { SupabaseClient } from "@supabase/supabase-js";
import { ActionForm, PendingButton } from "../action-form";
import { clearCacheAction, clearQueueAction } from "../actions";
import { queueParts } from "@/lib/review/queue";

/** Settings > Queue and cache: empty chosen parts of the queue, or reload everything on a fresh prompt cache. */
export function QueuePanel({ waiting, ready, running }: { waiting: number; ready: number; running: number }) {
  return (
    <section className="panel" aria-labelledby="queue">
      <div className="panel-head">
        <h2 id="queue">Queue and cache</h2>
        <span>
          {waiting} waiting · {ready} ready to review · {running} in a running batch
        </span>
      </div>
      <ActionForm action={clearQueueAction} className="settings-form">
        <input type="hidden" name="parts" value="1" />
        <fieldset>
          <legend>
            <b>Clear the queue</b> <span className="muted">Roles are dropped, never deleted. Approved roles and applications are never touched.</span>
          </legend>
          <label className="check">
            <input type="checkbox" name="waiting" defaultChecked />
            <span>
              <b>Waiting roles ({waiting})</b> <span className="muted">Queued, no resume yet</span>
            </span>
          </label>
          <label className="check">
            <input type="checkbox" name="ready" defaultChecked />
            <span>
              <b>Ready to review ({ready})</b> <span className="muted">A tailored resume you haven&apos;t approved; it becomes Skipped</span>
            </span>
          </label>
          <label className="check">
            <input type="checkbox" name="batches" defaultChecked />
            <span>
              <b>In a running batch ({running})</b>{" "}
              <span className="muted">
                The AI provider can&apos;t cancel a batch already sent, so it still finishes and its cost still counts toward the cap; the
                resumes are never shown
              </span>
            </span>
          </label>
        </fieldset>
        <label>
          <span>Type CLEAR to confirm (can&apos;t be undone)</span>
          <input name="confirm" autoComplete="off" placeholder="CLEAR" required />
        </label>
        <PendingButton label="Clear the queue" busy="Clearing…" className="button danger" />
      </ActionForm>
      <ActionForm action={clearCacheAction} className="settings-form">
        <p className="muted">
          <b>Clear cache</b> reloads every screen from the database and starts the next tailoring run on a fresh prompt cache: the first
          resume pays full price for the prompt, then it&apos;s cached again. Your saved prompt text doesn&apos;t change.
        </p>
        <PendingButton label="Clear cache" busy="Clearing…" />
      </ActionForm>
    </section>
  );
}

/** Counts for the panel, from the same split the clear action uses. */
export async function queueCounts(db: SupabaseClient) {
  const p = await queueParts(db);
  return { waiting: p.waiting.length, ready: p.ready.length, running: p.batches.length };
}
