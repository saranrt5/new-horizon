import { GEOGRAPHIES, type Geography, type RoleFamily } from "../domain";
import type { Pay, PayPeriod } from "./types";

// ---------------------------------------------------------------------------
// Title -> one of the 7 target role families (or null).
// ---------------------------------------------------------------------------

const TITLE_EXCLUDE =
  /\b(intern|internship|associate|director|vice president|vp|head of|apprentice)\b/i;

/** Map a job title to a target role family, or null when it is not one of the 7. */
export function roleFamilyForTitle(rawTitle: string): RoleFamily | null {
  const t = rawTitle.toLowerCase().replace(/[–—]/g, "-").replace(/\s+/g, " ");
  if (TITLE_EXCLUDE.test(t)) return null;

  const tpm = /\btechnical program manager\b|\btpm\b/.test(t);
  if (tpm) return "technical_program_manager";

  if (/\bprogram manager\b/.test(t)) {
    if (/\blead\b/.test(t)) return "lead_program_manager";
    if (/\b(senior|sr\.?|staff|principal)\b/.test(t)) return "senior_program_manager";
    return null; // plain "Program Manager" is below the target level
  }

  const pm = /\bproduct manager\b/.test(t) || /\bproduct lead\b/.test(t);
  if (!pm) return null;
  if (/\bgroup product manager\b/.test(t)) return null;
  if (/\bprincipal\b/.test(t)) return "principal_pm";
  if (/\bstaff\b/.test(t)) return "staff_pm";
  if (/\blead\b/.test(t)) return "lead_pm";
  if (/\b(senior|sr\.?)\b/.test(t)) return "senior_pm";
  return null; // plain "Product Manager" is below the target level
}

// ---------------------------------------------------------------------------
// Location -> one of the 10 geographies (or null when out of scope).
// ---------------------------------------------------------------------------

const BAY_AREA = [
  "san francisco", "oakland", "berkeley", "emeryville", "alameda", "walnut creek",
  "south san francisco", "bay area", "sf bay", "pleasanton", "san ramon", "fremont",
];
const SILICON_VALLEY = [
  "san jose", "palo alto", "mountain view", "sunnyvale", "menlo park", "santa clara",
  "cupertino", "redwood city", "san mateo", "foster city", "milpitas", "los gatos",
  "burlingame", "san carlos", "belmont", "silicon valley", "los altos",
];
const US_STATES = new Set(
  ("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY " +
    "NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC").split(" "),
);
const CA_PROVINCES = new Set("ON BC QC AB MB SK NS NB NL PE YT NT NU".split(" "));
const US_WORDS = [
  "united states", "usa", "u.s.", "us-remote", "remote us", "us remote", "remote - us", "remote, us",
  "new york", "seattle", "austin", "boston", "chicago", "denver", "los angeles", "atlanta",
  "washington, d", "miami", "portland", "salt lake", "phoenix", "dallas", "north america", "americas",
];
const CANADA_WORDS = ["canada", "toronto", "vancouver", "montreal", "montréal", "ottawa", "calgary", "waterloo", "edmonton"];

function matchesAny(text: string, words: string[]): boolean {
  return words.some((w) => text.includes(w));
}

/** Classify one location string. */
export function geographyForLocation(location: string, countryHint?: string | null): Geography | null {
  const l = ` ${location.toLowerCase()} `;
  if (/bengaluru|bangalore/.test(l)) return "bengaluru";
  if (l.includes("chennai")) return "chennai";
  if (l.includes("hyderabad")) return "hyderabad";
  if (l.includes("singapore")) return "singapore";
  if (l.includes("abu dhabi")) return "abu_dhabi";
  if (l.includes("dubai")) return "dubai";
  if (matchesAny(l, BAY_AREA)) return "bay_area";
  if (matchesAny(l, SILICON_VALLEY)) return "silicon_valley";
  if (matchesAny(l, CANADA_WORDS)) return "canada";

  // "City, ST" style codes: Canadian provinces first (ON, BC...), then US states.
  for (const m of location.matchAll(/,\s*([A-Z]{2})\b/g)) {
    if (CA_PROVINCES.has(m[1])) return "canada";
    if (US_STATES.has(m[1])) return "usa";
  }
  if (matchesAny(l, US_WORDS) || /\bus\b/.test(l)) return "usa";

  const hint = (countryHint ?? "").toLowerCase();
  if (hint === "us" || hint === "usa" || hint === "united states") return "usa";
  if (hint === "ca" || hint === "canada") return "canada";
  if (hint === "sg" || hint === "singapore") return "singapore";
  return null; // includes a bare "Remote" with no country: too ambiguous to rank
}

const GEO_ORDER = new Map(GEOGRAPHIES.map((g, i) => [g, i]));
export function geographyRank(geo: Geography): number {
  return GEO_ORDER.get(geo) ?? GEOGRAPHIES.length;
}

/** Scoring order: roles added by hand (Muse or the user) first, then geography order, then newest first. */
export function scoringOrder(
  a: { geography: Geography; discovered_at: string; added_by: string },
  b: { geography: Geography; discovered_at: string; added_by: string },
): number {
  return (
    Number(a.added_by === "app") - Number(b.added_by === "app") ||
    geographyRank(a.geography) - geographyRank(b.geography) ||
    b.discovered_at.localeCompare(a.discovered_at) // newest first: fresh postings get more replies
  );
}

/** Best geography across all of a posting's locations (approved geography order). */
export function bestGeography(
  locations: string[],
  countryHint?: string | null,
): { geography: Geography; location: string } | null {
  let best: { geography: Geography; location: string } | null = null;
  for (const loc of locations) {
    const g = geographyForLocation(loc, countryHint);
    if (g && (!best || geographyRank(g) < geographyRank(best.geography))) best = { geography: g, location: loc };
  }
  return best;
}

// ---------------------------------------------------------------------------
// Pay: parse ranges out of free text when a source has no structured pay.
// ---------------------------------------------------------------------------

export const DEFAULT_CURRENCY: Record<Geography, string> = {
  bay_area: "USD", silicon_valley: "USD", usa: "USD", canada: "CAD",
  bengaluru: "INR", chennai: "INR", hyderabad: "INR",
  singapore: "SGD", dubai: "AED", abu_dhabi: "AED",
};

const CURRENCY_CODES = ["USD", "CAD", "INR", "SGD", "AED"];

function toNumber(raw: string, suffix: string | undefined): number {
  const n = Number(raw.replace(/,/g, ""));
  const s = (suffix ?? "").toLowerCase();
  if (s === "k") return n * 1_000;
  if (s === "m") return n * 1_000_000;
  if (s === "lpa" || s === "lakh" || s === "lakhs" || s === "l") return n * 100_000;
  if (s === "cr" || s === "crore") return n * 10_000_000;
  return n;
}

/**
 * Find the first pay range in text, e.g. "$207,000 - $244,000 USD",
 * "CA$188K–CA$283K", "₹45 - 60 LPA", "AED 40,000 per month".
 */
export function parsePayFromText(text: string, geography: Geography): Pay | null {
  const flat = text.replace(/&nbsp;| /g, " ").replace(/[–—]/g, "-");
  const cur = String.raw`(CA\$|C\$|US\$|S\$|SGD|CAD|USD|INR|AED|Rs\.?|₹|\$)?`;
  const num = String.raw`(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|m|lpa|lakhs?|l|cr|crore)?\b`;
  const re = new RegExp(`${cur}\\s?${num}\\s*(?:-|to)\\s*${cur}\\s?${num}\\s*(USD|CAD|INR|SGD|AED)?`, "i");
  const m = flat.match(re);
  if (!m) return null;
  const [, cur1, n1, s1, cur2, n2, s2, code] = m;
  const symbol = (code ?? cur1 ?? cur2 ?? "").toUpperCase();
  const isIndianUnit = /lpa|lakh|cr/i.test(`${s1 ?? ""}${s2 ?? ""}`);
  if (!symbol && !isIndianUnit) return null; // bare numbers ("2 - 4 years") are not pay

  const min = toNumber(n1, s1 ?? s2);
  const max = toNumber(n2, s2 ?? s1);
  if (!(min > 0 && max >= min)) return null;

  let currency: string;
  if (CURRENCY_CODES.includes(symbol)) currency = symbol;
  else if (symbol === "CA$" || symbol === "C$") currency = "CAD";
  else if (symbol === "S$") currency = "SGD";
  else if (symbol === "US$") currency = "USD";
  else if (symbol === "₹" || symbol.startsWith("RS") || isIndianUnit) currency = "INR";
  else currency = DEFAULT_CURRENCY[geography]; // bare "$"

  const after = flat.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 30).toLowerCase();
  let period: PayPeriod = "year";
  if (/^\s*(\/|per|a|an)?\s*(hour|hr)\b/.test(after)) period = "hour";
  else if (/^\s*(\/|per|a)?\s*(month|mo)\b/.test(after)) period = "month";
  else if (max < 1_000) period = "hour";
  return { min, max, currency, period };
}

export function annualize(amount: number, period: PayPeriod): number {
  if (period === "month") return amount * 12;
  if (period === "hour") return amount * 2_080;
  return amount;
}

// ---------------------------------------------------------------------------
// Sponsorship: the user needs visa sponsorship outside India.
// ---------------------------------------------------------------------------

const NO_SPONSORSHIP: RegExp[] = [
  /\b(not|unable to|cannot|can't|won't|will not|do not|does not|don't)\s+(be able to\s+)?(offer|provide|sponsor|support)\w*[^.]{0,60}\b(visa|sponsorship|work authori[sz]ation|work permit)/i,
  /\bwithout\s+(the\s+need\s+for\s+)?(current\s+or\s+future\s+|any\s+)?(employer\s+|visa\s+|immigration\s+)?sponsorship/i,
  /\bno\s+(visa\s+|immigration\s+)?sponsorship\b/i,
  /\bsponsorship\s+(is\s+)?(not\s+available|unavailable)/i,
  /\b(u\.?s\.?\s+citizenship\s+(is\s+)?required|must\s+be\s+a\s+u\.?s\.?\s+citizen|active\s+(security\s+)?clearance|security\s+clearance\s+(is\s+)?required)/i,
];

/** Returns the sentence that rules out sponsorship, or null when none does. */
export function noSponsorshipNote(jdText: string): string | null {
  for (const re of NO_SPONSORSHIP) {
    const m = jdText.match(re);
    if (m) {
      const start = Math.max(0, jdText.lastIndexOf(".", m.index ?? 0) + 1);
      const endDot = jdText.indexOf(".", (m.index ?? 0) + m[0].length);
      const end = endDot === -1 ? Math.min(jdText.length, start + 240) : endDot + 1;
      return jdText.slice(start, end).trim().slice(0, 240);
    }
  }
  return null;
}

/** HTML (often entity-escaped, as Greenhouse returns it) to plain text. */
export function htmlToText(html: string): string {
  const decoded = html
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
  return decoded
    .replace(/<(br|\/p|\/li|\/h\d|\/div)[^>]*>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&mdash;|&ndash;|&#8212;|&#8211;/g, "-")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}
