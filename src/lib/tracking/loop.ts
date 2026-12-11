/**
 * The interview loop, without I/O: when a follow-up is due, what an offer is worth, which emails look like an
 * interview, offer or rejection (suggestions Saran confirms; nothing changes status on its own), and STAR lines
 * found in the live masters.
 */
import { companyName, has, OUTCOME, words, type Mail } from "./match";

export const FOLLOW_UP_AFTER_DAYS = 5;
export const FOLLOW_UP_GAP_DAYS = 7;

/** Submitted (or receipt confirmed) 5+ days ago, still no reply, and no follow-up sent in the last 7 days. */
export function followUpDue(a: { status: string; submittedAt: string | null; lastFollowUpAt: string | null }, now: Date): boolean {
  if (!["submitted", "confirmed"].includes(a.status) || !a.submittedAt) return false;
  const days = (iso: string) => (now.getTime() - Date.parse(iso)) / 864e5;
  if (days(a.submittedAt) < FOLLOW_UP_AFTER_DAYS) return false;
  return !a.lastFollowUpAt || days(a.lastFollowUpAt) >= FOLLOW_UP_GAP_DAYS;
}

/**
 * Applications handed to Muse and not submitted yet (status ready_for_user, muse_handoff_at set), oldest handoff
 * first. Track shows them before its lanes, which only start at Submit.
 */
export function withMuse<T extends { handedToMuse: boolean; museHandoffAt?: string | null }>(items: T[]): T[] {
  return items.filter((i) => i.handedToMuse).sort((a, b) => (a.museHandoffAt ?? "").localeCompare(b.museHandoffAt ?? ""));
}

export interface Offer {
  base: number;
  bonusPct: number;
  equityTotal: number;
  vestYears: number;
  signOn: number;
  currency: string;
}

/** Bonus = base x pct; equity a year = grant / vesting years; steady = base + bonus + equity a year; year 1 adds the sign-on. */
export function comp(o: Offer) {
  const bonus = Math.round((o.base * o.bonusPct) / 100);
  const equityPerYear = o.vestYears > 0 ? Math.round(o.equityTotal / o.vestYears) : 0;
  const steady = o.base + bonus + equityPerYear;
  return { bonus, equityPerYear, steady, yearOne: steady + o.signOn };
}

export type SuggestionKind = "interview" | "offer" | "rejection";
const OFFER = /\b(offer letter|pleased to (offer|extend)|extend(ing)? (you )?an offer|formal offer)\b/i;
// Scheduling words only: "next steps" and "move forward" alone are not an interview (Front Runner flipped on those).
const INTERVIEW = /\b(interview|phone screen|schedule (a|an|your|some) (call|chat|time|conversation)|your availability|meet (with )?the (team|hiring manager)|calendly\.com|goodtime\.io)\b/i;

export function classifyMail(m: Pick<Mail, "subject" | "snippet">): SuggestionKind | null {
  const t = `${m.subject} ${m.snippet}`;
  if (OUTCOME.test(t)) return "rejection";
  if (OFFER.test(t)) return "offer";
  if (INTERVIEW.test(t)) return "interview";
  return null;
}

export interface OpenApp {
  applicationId: string;
  company: string;
  title: string;
  status: string;
  submittedAt: string;
}
export interface Suggestion {
  applicationId: string;
  mailId: string;
  kind: SuggestionKind;
  subject: string;
  snippet: string;
  at: string;
}

/** Each email after the submit that names exactly one open application's company (its title breaks ties). */
export function suggestOutcomes(apps: OpenApp[], mails: Mail[]): Suggestion[] {
  const out: Suggestion[] = [];
  for (const m of mails) {
    const kind = classifyMail(m);
    if (!kind || !m.id || !m.date) continue;
    const text = words(`${m.from} ${m.subject} ${m.snippet}`);
    const candidates = apps.filter((a) => m.date >= Date.parse(a.submittedAt) && has(text, companyName(a.company)));
    const exact = candidates.filter((a) => has(words(`${m.subject} ${m.snippet}`), words(a.title)));
    const pick = exact.length ? exact : candidates;
    if (pick.length !== 1) continue;
    // Already there: an interview email for an application already interviewing says nothing new.
    if ((kind === "interview" && pick[0].status === "interview") || (kind === "offer" && pick[0].status === "offer")) continue;
    out.push({ applicationId: pick[0].applicationId, mailId: m.id, kind, subject: m.subject, snippet: m.snippet, at: new Date(m.date).toISOString() });
  }
  return out;
}

export interface MasterLine {
  ref: string;
  text: string;
}

/** Lines of the masters that read like a result (a verb and a number), filtered by any query words, best first. */
export function starLines(masters: { slot: number; content_text: string | null }[], query: string, limit = 25): MasterLine[] {
  const q = words(query).split(" ").filter((w) => w.length > 2);
  const lines = masters.flatMap((m) =>
    (m.content_text ?? "").split("\n").map((text, i) => ({ ref: `M${m.slot}:${i + 1}`, text: text.replace(/^[-•*\s]+/, "").trim() })),
  );
  return lines
    .filter((l) => l.text.length > 40 && /\d/.test(l.text))
    .map((l) => ({ l, hits: q.filter((w) => words(l.text).includes(w)).length }))
    .filter((x) => !q.length || x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, limit)
    .map((x) => x.l);
}
