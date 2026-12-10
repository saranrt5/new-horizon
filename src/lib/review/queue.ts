import type { SupabaseClient } from "@supabase/supabase-js";

export type QueuePart = "waiting" | "ready" | "batches";
export const QUEUE_PARTS: QueuePart[] = ["waiting", "ready", "batches"];

/**
 * Queued or carried-over roles you have not approved, split three ways: a running tailoring batch wins over a
 * draft resume, a draft over nothing (waiting). Approved roles (with an application) are left out.
 */
export async function queueParts(db: SupabaseClient): Promise<Record<QueuePart, string[]>> {
  const { data: roles, error } = await db.from("roles").select("id").in("status", ["queued", "carried_over"]);
  if (error) throw new Error(`read queue: ${error.message}`);
  const ids = (roles ?? []).map((r) => r.id as string);
  if (!ids.length) return { waiting: [], ready: [], batches: [] };
  const [apps, pending, drafts] = await Promise.all([
    db.from("applications").select("role_id").in("role_id", ids),
    db.from("tailoring_jobs").select("role_id").in("role_id", ids).eq("status", "pending"),
    db.from("tailored_resumes").select("role_id").in("role_id", ids).eq("status", "draft"),
  ]);
  for (const [what, r] of [["applications", apps], ["running jobs", pending], ["draft resumes", drafts]] as const)
    if (r.error) throw new Error(`read ${what}: ${r.error.message}`);
  const set = (r: { data: { role_id: string }[] | null }) => new Set((r.data ?? []).map((x) => x.role_id));
  return splitQueue(ids, set(apps), set(pending), set(drafts));
}

export function splitQueue(ids: string[], approved: Set<string>, running: Set<string>, ready: Set<string>): Record<QueuePart, string[]> {
  const out: Record<QueuePart, string[]> = { waiting: [], ready: [], batches: [] };
  for (const id of ids) if (!approved.has(id)) out[running.has(id) ? "batches" : ready.has(id) ? "ready" : "waiting"].push(id);
  return out;
}
