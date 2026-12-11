import { addedLines } from "./diff";
import type { Item, ReviewStore } from "./store";

/** Most rows one bulk approve takes (the queue is capped at 200 too). */
export const MAX_PICKS = 200;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A ticked row: the role and the resume version the page showed. */
export interface Pick {
  roleId: string;
  resumeId: string;
}

/** Over the threshold: needs its own Approve on its review screen, never bulk approve. */
export const needsApproval = (added: number, max: number) => added > max;

/** Checkbox values "roleId:resumeId" from the Review table; throws on anything else. Duplicates collapse. */
export function parsePicks(values: FormDataEntryValue[], id: RegExp = UUID): Pick[] {
  if (!values.length) throw new Error("Select at least one resume to approve.");
  if (values.length > MAX_PICKS) throw new Error(`Approve at most ${MAX_PICKS} at a time.`);
  const picks = new Map<string, Pick>();
  for (const v of values) {
    const [roleId, resumeId, extra] = typeof v === "string" ? v.split(":") : [];
    if (!roleId || !resumeId || extra !== undefined || !id.test(roleId) || !id.test(resumeId))
      throw new Error("That selection is not valid. Reload Review and try again.");
    picks.set(roleId, { roleId, resumeId });
  }
  return [...picks.values()];
}

export interface BulkResult {
  approved: Item[];
  /** Over the threshold: left for an individual Approve. */
  held: { item: Item; added: number }[];
  /** No longer in the queue, or the resume changed since the page loaded. */
  stale: string[];
  failed: { item: Item; message: string }[];
}

/**
 * Approves the picked resumes through the same store call as the single Approve, re-reading the queue and the
 * added-line counts on the server: a pick is approved only if its resume is still the current draft and at or
 * under the threshold.
 */
export async function bulkApprove(store: ReviewStore, picks: Pick[], max: number): Promise<BulkResult> {
  const queue = new Map((await store.queue()).map((i) => [i.roleId, i]));
  const out: BulkResult = { approved: [], held: [], stale: [], failed: [] };
  const live: Item[] = [];
  for (const p of picks) {
    const i = queue.get(p.roleId);
    const r = i?.resume;
    if (i && r && r.id === p.resumeId && r.status === "draft" && r.pdfSha256) live.push(i);
    else out.stale.push(p.roleId);
  }
  const diffs = await store.diffs(live.map((i) => i.resume!.id));
  for (const i of live) {
    const r = i.resume!;
    const added = addedLines(diffs.get(r.id) ?? []);
    if (needsApproval(added, max)) {
      out.held.push({ item: i, added });
      continue;
    }
    try {
      await store.approve(i.roleId, r.id, r.pdfSha256!);
      out.approved.push(i);
    } catch (e) {
      out.failed.push({ item: i, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The toast after a bulk approve. */
export function bulkMessage(r: BulkResult): string {
  const parts = [
    r.approved.length ? `Approved ${r.approved.length}. ${r.approved.length === 1 ? "It's" : "They're"} in your Submit sitting.` : "Nothing approved.",
  ];
  if (r.held.length)
    parts.push(`${plural(r.held.length, "needs", "need")} your approval first: open ${r.held.length === 1 ? "it" : "each"} and read the added lines (${r.held.map((h) => h.item.company).join(", ")}).`);
  if (r.stale.length) parts.push(`${plural(r.stale.length, "changed", "changed")} since the page loaded; reload to see ${r.stale.length === 1 ? "it" : "them"}.`);
  if (r.failed.length) parts.push(`${plural(r.failed.length, "failed", "failed")}: ${r.failed[0].message}`);
  return parts.join(" ");
}
