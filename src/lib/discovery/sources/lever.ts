// Lever public Postings API (no key, read-only):
// GET https://api.lever.co/v0/postings/{site}?mode=json
import type { FetchLike, Pay, PayPeriod, RawPosting } from "../types";
import { getJson } from "./http";

interface LeverPosting {
  id: string;
  text: string;
  hostedUrl: string;
  applyUrl?: string;
  createdAt?: number;
  country?: string | null;
  workplaceType?: string;
  categories?: { location?: string; allLocations?: string[] };
  descriptionPlain?: string;
  lists?: { text?: string; content?: string }[];
  additionalPlain?: string;
  salaryRange?: { min?: number; max?: number; currency?: string; interval?: string } | null;
}

export function leverUrl(site: string): string {
  return `https://api.lever.co/v0/postings/${encodeURIComponent(site)}?mode=json`;
}

function leverPay(s: LeverPosting["salaryRange"]): Pay | null {
  if (!s || (s.min == null && s.max == null)) return null;
  const interval = (s.interval ?? "").toLowerCase();
  const period: PayPeriod = interval.includes("hour") ? "hour" : interval.includes("month") ? "month" : "year";
  return { min: s.min ?? null, max: s.max ?? s.min ?? null, currency: s.currency?.toUpperCase() ?? null, period };
}

const stripTags = (html: string) => html.replace(/<li[^>]*>/gi, "\n- ").replace(/<[^>]+>/g, "").trim();

export function parseLever(company: string, body: LeverPosting[]): RawPosting[] {
  return body.map((p) => {
    const locations = [p.categories?.location, ...(p.categories?.allLocations ?? [])]
      .filter((x): x is string => !!x && x.trim().length > 0);
    const lists = (p.lists ?? []).map((l) => `${l.text ?? ""}\n${stripTags(l.content ?? "")}`).join("\n");
    return {
      source: "lever",
      externalId: p.id,
      company,
      title: p.text.trim(),
      locations: [...new Set(locations)],
      countryHint: p.country ?? null,
      remote: p.workplaceType ? p.workplaceType === "remote" : null,
      jdUrl: p.hostedUrl,
      applyUrl: p.applyUrl ?? p.hostedUrl,
      jdText: [p.descriptionPlain, lists, p.additionalPlain].filter(Boolean).join("\n").trim(),
      pay: leverPay(p.salaryRange),
      postedAt: p.createdAt ? new Date(p.createdAt).toISOString() : null,
    };
  });
}

export async function fetchLever(fetchFn: FetchLike, site: string, company: string): Promise<RawPosting[]> {
  return parseLever(company, await getJson(fetchFn, leverUrl(site)));
}
