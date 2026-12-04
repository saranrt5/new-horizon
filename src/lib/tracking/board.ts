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

/** Applications after Submit, one lane each. Rejected and withdrawn ones leave the board. */
export function toCards(rows: { id: string; status: string; updated_at: string; roles: { company: string; title: string } | null }[], now: Date): Card[] {
  return rows.flatMap((r) => {
    const lane = BOARD.find(([, , s]) => (s as readonly string[]).includes(r.status))?.[0];
    if (!lane) return [];
    const days = Math.floor((now.getTime() - new Date(r.updated_at).getTime()) / 864e5);
    return [{ id: r.id, company: r.roles?.company ?? "Unknown", title: r.roles?.title ?? "", status: r.status, lane, days }];
  });
}

export async function interviewBoard(db: SupabaseClient, now = new Date()): Promise<Card[]> {
  const { data, error } = await db
    .from("applications")
    .select("id, status, updated_at, roles(company, title)")
    .in("status", ["submitted", "confirmed", "interview", "offer"])
    .order("updated_at", { ascending: false });
  if (error) throw new Error(`read applications: ${error.message}`);
  return toCards(data as unknown as Parameters<typeof toCards>[0], now);
}
