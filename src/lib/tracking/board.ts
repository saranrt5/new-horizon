import type { SupabaseClient } from "@supabase/supabase-js";

export const BOARD = [
  ["waiting", "Waiting for a reply", ["submitted", "confirmed"]],
  ["interview", "Interviewing", ["interview"]],
  ["offer", "Offer", ["offer"]],
] as const;
export type Lane = (typeof BOARD)[number][0];
export interface Card {
  id: string;
  company: string;
  title: string;
  status: string;
  lane: Lane;
  days: number; // days since the status last changed
}
export const STALE_DAYS = 7;

export interface Row {
  id: string;
  status: string;
  updated_at: string;
  submitted_at: string | null;
  confirmed_at: string | null;
  roles: { company: string; title: string } | null;
  application_events: { to_status: string; created_at: string }[] | null;
}

/** When the application entered its current status: the latest event into it, not the row's last edit (notes touch the row). */
function stageStart(r: Row): string {
  const moves = (r.application_events ?? []).filter((e) => e.to_status === r.status).map((e) => e.created_at).sort();
  return moves.at(-1) ?? (r.status === "confirmed" ? r.confirmed_at : r.status === "submitted" ? r.submitted_at : null) ?? r.updated_at;
}

/** Applications after Submit, one lane each. Rejected and withdrawn ones leave the board. */
export function toCards(rows: Row[], now: Date): Card[] {
  return rows.flatMap((r) => {
    const lane = BOARD.find(([, , s]) => (s as readonly string[]).includes(r.status))?.[0];
    if (!lane) return [];
    const days = Math.floor((now.getTime() - new Date(stageStart(r)).getTime()) / 864e5);
    return [{ id: r.id, company: r.roles?.company ?? "Unknown", title: r.roles?.title ?? "", status: r.status, lane, days }];
  });
}

export async function interviewBoard(db: SupabaseClient, now = new Date()): Promise<Card[]> {
  const { data, error } = await db
    .from("applications")
    .select("id, status, updated_at, submitted_at, confirmed_at, roles(company, title), application_events(to_status, created_at)")
    .in("status", ["submitted", "confirmed", "interview", "offer"])
    .order("updated_at", { ascending: false });
  if (error) throw new Error(`read applications: ${error.message}`);
  return toCards(data as unknown as Row[], now);
}
