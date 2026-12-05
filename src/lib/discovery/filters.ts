import type { Geography } from "../domain";
import {
  annualize,
  bestGeography,
  DEFAULT_CURRENCY,
  noSponsorshipNote,
  parsePayFromText,
  roleFamilyForTitle,
} from "./classify";
import type { Ats, Candidate, Pay, RawPosting, SkipReason } from "./types";

/**
 * Annual pay floors in local currency (approved geography map, 2026-12-01):
 * US $200K (low end of the $200-215K floor), Canada read as CA$200K,
 * geographies 5-10 at the Levels.fyi senior PM city median.
 */
export const PAY_FLOORS: Record<Geography, { currency: string; annual: number }> = {
  bay_area: { currency: "USD", annual: 200_000 },
  silicon_valley: { currency: "USD", annual: 200_000 },
  usa: { currency: "USD", annual: 200_000 },
  canada: { currency: "CAD", annual: 200_000 },
  bengaluru: { currency: "INR", annual: 6_480_000 },
  chennai: { currency: "INR", annual: 4_620_000 },
  hyderabad: { currency: "INR", annual: 5_400_000 },
  singapore: { currency: "SGD", annual: 195_000 },
  dubai: { currency: "AED", annual: 504_000 },
  abu_dhabi: { currency: "AED", annual: 414_000 },
};

/** The user is an Indian national: no sponsorship needed for India roles. */
const NEEDS_SPONSORSHIP: Record<Geography, boolean> = {
  bay_area: true, silicon_valley: true, usa: true, canada: true,
  bengaluru: false, chennai: false, hyderabad: false,
  singapore: true, dubai: true, abu_dhabi: true,
};

export type PayCheck = "meets_floor" | "below_floor" | "unknown";

/**
 * A posting meets the floor when the top of its posted range reaches it
 * (postings show base pay, the floors are total comp, so this is the lenient
 * reading). No pay posted, or pay in another currency, is "unknown" and passes.
 */
export function checkPay(pay: Pay | null, geography: Geography): PayCheck {
  if (!pay || pay.max == null) return "unknown";
  const floor = PAY_FLOORS[geography];
  if ((pay.currency ?? DEFAULT_CURRENCY[geography]) !== floor.currency) return "unknown";
  return annualize(pay.max, pay.period) >= floor.annual ? "meets_floor" : "below_floor";
}

export type Classified = { kind: "candidate"; candidate: Candidate } | { kind: "skip"; reason: SkipReason };

/** Title and geography decide whether a posting is kept at all; pay and sponsorship mark it filtered. */
export function classifyPosting(p: RawPosting): Classified {
  const roleFamily = roleFamilyForTitle(p.title);
  if (!roleFamily) return { kind: "skip", reason: "title_not_target" };
  const geo = bestGeography(p.locations, p.countryHint);
  if (!geo) return { kind: "skip", reason: "geography_out_of_scope" };

  const pay = p.pay ?? parsePayFromText(p.jdText, geo.geography);
  const payCheck = checkPay(pay, geo.geography);
  const sponsorshipNote = noSponsorshipNote(p.jdText);

  let filterReason: Candidate["filterReason"] = null;
  if (payCheck === "below_floor") filterReason = "pay_below_floor";
  else if (sponsorshipNote && NEEDS_SPONSORSHIP[geo.geography]) filterReason = "no_sponsorship";

  const ats: Ats | null = p.source === "job_bank" || p.source === "hiringcafe" ? null : p.source;
  return {
    kind: "candidate",
    candidate: {
      ...p,
      roleFamily,
      geography: geo.geography,
      locationText: p.locations.join(" | "),
      ats,
      pay,
      payUnknown: payCheck === "unknown",
      sponsorshipNote,
      filterReason,
    },
  };
}

/** Normalised key for spotting the same role posted twice (different sources or URLs). */
export function dedupeKey(c: Pick<Candidate, "company" | "title" | "geography">): string {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return `${norm(c.company)}|${norm(c.title)}|${c.geography}`;
}

export function dedupe(cands: Candidate[]): Candidate[] {
  const seenUrl = new Set<string>();
  const seenKey = new Set<string>();
  const out: Candidate[] = [];
  for (const c of cands) {
    const key = dedupeKey(c);
    if (seenUrl.has(c.jdUrl) || seenKey.has(key)) continue;
    seenUrl.add(c.jdUrl);
    seenKey.add(key);
    out.push(c);
  }
  return out;
}
