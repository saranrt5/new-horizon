import type { Geography } from "../domain";
import { isUS, passesFitLine } from "../rules";
import { geographyRank } from "./classify";

export interface QueueSettings {
  /** Hard cap on roles shown per weekday (max 40). */
  dailyReviewLimit: number;
  /** US roles per weekday (all three US geographies together). */
  usDailyRoles: number;
  /** Roles per weekday for EACH other geography. */
  nonUsDailyRolesPerGeo: number;
  /** Other geographies need a fit score above this (default 65). */
  nonUsMinFitScore: number;
}

export const DEFAULT_QUEUE_SETTINGS: QueueSettings = {
  dailyReviewLimit: 40,
  usDailyRoles: 20,
  nonUsDailyRolesPerGeo: 15,
  nonUsMinFitScore: 65,
};

export interface RankCandidate {
  roleId: string;
  geography: Geography;
  score: number;
  /** A HiringCafe find: shown before every other role that passes the fit line. */
  priority?: boolean;
}

export interface QueueInput {
  /** Scored roles not shown yet. */
  fresh: RankCandidate[];
  /** Shown on the previous weekday and not reviewed: they get one more day. */
  unreviewedYesterday: RankCandidate[];
  /** Already carried over once and still not reviewed: dropped. */
  unreviewedCarried: string[];
  /**
   * Shown but still without a resume, so they could not be reviewed: they stay in the queue, outside the
   * daily cap, and keep their status (a day without a resume doesn't count toward carry-over).
   * shortcut: a role that never gets a resume stays until it is skipped; add an age limit if they pile up.
   */
  waitingForResume: { roleId: string; carried: boolean }[];
}

export interface QueueEntry {
  roleId: string;
  rank: number;
  carriedOver: boolean;
}

export interface QueueOutput {
  queue: QueueEntry[];
  dropped: string[];
}

/** Within a group: HiringCafe finds first, then carried-over roles, then higher score, then geography order. */
function byPriority(a: RankCandidate & { carried: boolean }, b: RankCandidate & { carried: boolean }) {
  return (
    Number(!!b.priority) - Number(!!a.priority) ||
    Number(b.carried) - Number(a.carried) ||
    b.score - a.score ||
    geographyRank(a.geography) - geographyRank(b.geography) ||
    a.roleId.localeCompare(b.roleId)
  );
}

/**
 * Builds one weekday's review queue (approved plan v2 and geography map):
 * - US (Bay Area, Silicon Valley, rest of USA): up to 20, every fit score qualifies.
 * - Each other geography: up to 15, fit score above 65 only.
 * - Hard cap 40 per day, HiringCafe finds first, then US, then by score.
 * - A role not reviewed on its day carries over one day, then drops.
 * - A role still waiting for its resume keeps its place after those, outside the caps.
 */
export function selectDailyQueue(input: QueueInput, s: QueueSettings = DEFAULT_QUEUE_SETTINGS): QueueOutput {
  const limit = Math.min(Math.max(s.dailyReviewLimit, 0), 40);
  const pool = [
    ...input.unreviewedYesterday.map((c) => ({ ...c, carried: true })),
    ...input.fresh.map((c) => ({ ...c, carried: false })),
  ].filter((c) => passesFitLine(c.geography, c.score, s.nonUsMinFitScore));

  // Per-group caps.
  const groups = new Map<string, typeof pool>();
  for (const c of pool) {
    const key = isUS(c.geography) ? "us" : c.geography;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const capped: typeof pool = [];
  for (const [key, members] of groups) {
    const cap = key === "us" ? s.usDailyRoles : s.nonUsDailyRolesPerGeo;
    capped.push(...members.sort(byPriority).slice(0, Math.max(cap, 0)));
  }

  // Daily cap: HiringCafe finds first, then US, then carried, then score.
  const ordered = capped.sort(
    (a, b) => Number(!!b.priority) - Number(!!a.priority) || Number(isUS(b.geography)) - Number(isUS(a.geography)) || byPriority(a, b),
  );
  const chosen = ordered.slice(0, limit);
  const chosenIds = new Set(chosen.map((c) => c.roleId));

  const dropped = [
    ...input.unreviewedCarried,
    ...input.unreviewedYesterday.map((c) => c.roleId).filter((id) => !chosenIds.has(id)),
  ];
  return {
    queue: [...chosen, ...input.waitingForResume].map((c, i) => ({ roleId: c.roleId, rank: i + 1, carriedOver: c.carried })),
    dropped,
  };
}

/** Weekday check in the user's time zone (Pacific). */
export function pacificDate(now: Date): { date: string; weekday: boolean } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const weekday = !["Sat", "Sun"].includes(get("weekday"));
  return { date: `${get("year")}-${get("month")}-${get("day")}`, weekday };
}
