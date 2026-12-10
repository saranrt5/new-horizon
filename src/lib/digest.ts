import type { SupabaseClient } from "@supabase/supabase-js";
import { reviewStore } from "./review/server";
import { trackSummary } from "./tracking/loop-db";

export interface Digest {
  newRoles: Record<string, number>; // by source, last 24 hours
  review: number;
  submit: number;
  withMuse: number;
  handedBack: number;
  suggestions: number;
  followUps: number;
  rounds: { company: string; at: string }[];
}

const SOURCE: Record<string, string> = { hiringcafe: "HiringCafe uploads", muse: "Muse", greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", manual: "you" };

/** The morning digest, built from the database only (no AI, no scraping). Empty lines are left out. */
export function digestLines(d: Digest): string[] {
  const roles = Object.entries(d.newRoles).sort((a, b) => b[1] - a[1]);
  const total = roles.reduce((t, [, n]) => t + n, 0);
  return [
    total ? `New roles since yesterday: ${total} (${roles.map(([s, n]) => `${n} from ${SOURCE[s] ?? s}`).join(", ")}).` : "No new roles since yesterday.",
    d.review ? `Review: ${d.review} ready.` : "",
    d.submit || d.withMuse ? `Submit: ${d.submit} yours, ${d.withMuse} with Muse.` : "",
    d.handedBack ? `Muse handed back ${d.handedBack}: see Apply.` : "",
    d.suggestions ? `Mail to confirm on Track: ${d.suggestions}.` : "",
    d.followUps ? `Follow-ups due: ${d.followUps}.` : "",
    d.rounds.length
      ? `Interviews this week: ${d.rounds.map((r) => `${r.company} ${new Date(r.at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", hour: "numeric", minute: "2-digit" })}`).join("; ")}.`
      : "",
  ].filter(Boolean);
}

export async function loadDigest(db: SupabaseClient, now = new Date()): Promise<Digest> {
  const store = reviewStore();
  const [roles, queue, ready, track] = await Promise.all([
    db.from("roles").select("source").gte("created_at", new Date(now.getTime() - 864e5).toISOString()).limit(5000),
    store ? store.queue() : [],
    store ? store.readyToApply() : [],
    trackSummary(db, now),
  ]);
  if (roles.error) throw new Error(`read new roles: ${roles.error.message}`);
  const newRoles: Record<string, number> = {};
  for (const r of roles.data ?? []) newRoles[r.source as string] = (newRoles[r.source as string] ?? 0) + 1;
  return {
    newRoles,
    review: queue.filter((i) => i.resume).length,
    submit: ready.filter((i) => !i.handedToMuse).length,
    withMuse: ready.filter((i) => i.handedToMuse).length,
    handedBack: ready.filter((i) => i.blocker).length,
    ...track,
  };
}
