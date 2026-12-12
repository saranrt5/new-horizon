"use client";
import { useEffect, useState } from "react";
import { bulkApproveAction } from "../actions";
import { ActionForm, PendingButton } from "../action-form";

export const BULK_FORM = "bulk-approve";
const boxes = (sel = "") => [...document.querySelectorAll<HTMLInputElement>(`input[form="${BULK_FORM}"][name="pick"]${sel}`)];

/**
 * Bulk approve for the Review table. The row checkboxes live in the table and join this form with form="bulk-approve";
 * `rows` changes whenever the table does, so the count is taken again after an approve refreshes the page.
 */
export function BulkApprove({ ready, held, rows }: { ready: number; held: number; rows: string }) {
  const [picked, setPicked] = useState<number | null>(null);
  useEffect(() => {
    const count = () => setPicked(boxes(":checked").length);
    count();
    document.addEventListener("change", count);
    return () => document.removeEventListener("change", count);
  }, [rows]);
  const selectReady = () => {
    for (const b of boxes()) b.checked = b.dataset.ready === "1";
    setPicked(boxes(":checked").length);
  };
  return (
    <ActionForm action={bulkApproveAction} id={BULK_FORM} className="bulk-bar">
      <button type="button" className="button quiet" onClick={selectReady} disabled={!ready}>
        Select all ready ({ready})
      </button>
      <PendingButton
        label={picked == null ? "Approve selected" : `Approve selected (${picked})`}
        busy="Approving…"
        className="button primary"
        disabled={picked === 0}
      />
      {held ? (
        <span className="amber">
          {held} {held === 1 ? "needs" : "need"} your approval on {held === 1 ? "its" : "their"} own review screen
        </span>
      ) : null}
    </ActionForm>
  );
}
