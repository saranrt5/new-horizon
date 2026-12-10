/**
 * Insights without I/O: which kinds of application get replies. A reply is an interview or an offer, ever
 * (a rejection after an interview still counts). Missing labels show as "unknown", never dropped.
 */
export interface AppFact {
  fit: number | null;
  source: string | null;
  ats: string | null;
  region: string | null;
  model: string | null;
  submittedBy: string | null;
  responded: boolean;
}

/** Below this many applications a rate is noise: shown as "too few". */
export const MIN_N = 10;

export interface Rate {
  key: string;
  n: number;
  replies: number;
  pct: number | null;
}

export const rate = (key: string, xs: AppFact[]): Rate => {
  const replies = xs.filter((x) => x.responded).length;
  return { key, n: xs.length, replies, pct: xs.length >= MIN_N ? (100 * replies) / xs.length : null };
};

export const BANDS = [
  [0, "Under 60"],
  [60, "60-69"],
  [70, "70-79"],
  [80, "80-89"],
  [90, "90+"],
] as const;
export function fitBand(score: number | null): string {
  if (score == null) return "unknown";
  return [...BANDS].reverse().find(([lo]) => score >= lo)![1];
}

export const DIMENSIONS = {
  fit: ["Fit score", (a: AppFact) => fitBand(a.fit)],
  source: ["Source", (a: AppFact) => a.source],
  ats: ["Form (ATS)", (a: AppFact) => a.ats],
  region: ["Region", (a: AppFact) => a.region],
  model: ["Resume model", (a: AppFact) => a.model],
  submittedBy: ["Submitted by", (a: AppFact) => (a.submittedBy === "muse" ? "Muse" : a.submittedBy === "user" ? "You" : a.submittedBy)],
} as const satisfies Record<string, readonly [string, (a: AppFact) => string | null]>;

export function attribution(apps: AppFact[], by: (a: AppFact) => string | null): Rate[] {
  const groups = new Map<string, AppFact[]>();
  for (const a of apps) {
    const k = by(a) || "unknown";
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  return [...groups].map(([k, xs]) => rate(k, xs)).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
}

/**
 * Suggests a higher fit floor when the bands under it reply at less than half the overall rate.
 * Needs 30 applications and MIN_N in every band it judges; never suggests lowering the floor.
 */
export function recommendFloor(apps: AppFact[], current: number): { floor: number; why: string } | null {
  const scored = apps.filter((a) => a.fit != null);
  if (scored.length < 30) return null;
  const overall = rate("all", scored);
  if (!overall.replies) return null;
  const overallPct = (100 * overall.replies) / overall.n;
  let floor = current;
  const weak: string[] = [];
  for (const [lo, label] of BANDS) {
    if (lo < current) continue;
    const band = rate(label, scored.filter((a) => fitBand(a.fit) === label));
    if (band.pct == null || band.pct >= overallPct / 2) break;
    floor = lo === 90 ? 90 : BANDS[BANDS.findIndex(([l]) => l === lo) + 1][0];
    weak.push(`${label}: ${band.replies} of ${band.n}`);
  }
  if (floor <= current) return null;
  return { floor, why: `Replies overall: ${overall.replies} of ${overall.n} (${overallPct.toFixed(0)}%). Weaker bands: ${weak.join("; ")}.` };
}
