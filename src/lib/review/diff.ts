/**
 * How far each tailored line moved from the master line it cites (pure, no I/O):
 * exact (88%+ of its words are in the source), tightened (55%+), reframed (less). Every number in the line must
 * appear in the source as written (no substring matches: "15%" is not backed by "150%").
 */
export type DiffStatus = "exact" | "tightened" | "reframed";

export interface DiffInput {
  section: string;
  position: number;
  text: string;
  source: string;
  master: string;
}

export interface DiffRow extends DiffInput {
  status: DiffStatus;
  overlapPct: number;
  numbers: string[];
  unbackedNumbers: string[];
}

const NUMBER = /[$£€₹]?\d+(?:[.,]\d+)*(?:\s?(?:%|k|m|b|x|\+|lpa|cr))?/gi;
const norm = (t: string) => t.toLowerCase().replace(/,/g, "").replace(/\s+/g, "");
export const numbersIn = (t: string) => [...new Set((t.match(NUMBER) ?? []).map((m) => m.trim()))];
const words = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 3));

export function diffLine(b: DiffInput): DiffRow {
  const mine = words(b.text);
  const theirs = words(b.source);
  const shared = [...mine].filter((w) => theirs.has(w)).length;
  const overlapPct = mine.size ? Math.round((100 * shared) / mine.size) : 0;
  const status: DiffStatus = overlapPct >= 88 ? "exact" : overlapPct >= 55 ? "tightened" : "reframed";
  const sourceNumbers = new Set(numbersIn(b.source).map(norm));
  const numbers = numbersIn(b.text);
  return { ...b, status, overlapPct, numbers, unbackedNumbers: numbers.filter((n) => !sourceNumbers.has(norm(n))) };
}

/** The cited lines of a master: "50", "50-51" or "M2:50-51" pick those lines (1-based); anything else uses the quoted excerpt. */
export function sourceLines(contentText: string | null | undefined, ref: string, excerpt: string): string {
  const m = /(\d+)(?:\s*-\s*(\d+))?$/.exec(ref.trim());
  if (!contentText || !m) return excerpt;
  const lines = contentText.split("\n");
  const from = Number(m[1]);
  const to = Math.max(from, Number(m[2] ?? m[1]));
  const picked = lines.slice(from - 1, to).join(" ").trim();
  return picked || excerpt;
}

export function summarize(rows: DiffRow[]) {
  const count = (s: DiffStatus) => rows.filter((r) => r.status === s).length;
  return { exact: count("exact"), tightened: count("tightened"), reframed: count("reframed"), unbacked: rows.filter((r) => r.unbackedNumbers.length).length };
}

/** Lines added relative to the masters: no close counterpart in the master line they cite (under 55% of words shared). */
export const addedLines = (rows: DiffRow[]) => rows.filter((r) => r.status === "reframed").length;
