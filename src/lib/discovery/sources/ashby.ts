// Ashby public Job Posting API (no key, read-only):
// GET https://api.ashbyhq.com/posting-api/job-board/{board}?includeCompensation=true
import type { FetchLike, Pay, PayPeriod, RawPosting } from "../types";
import { getJson } from "./http";

interface AshbyComp {
  compensationType?: string;
  interval?: string;
  currencyCode?: string;
  minValue?: number | null;
  maxValue?: number | null;
}
interface AshbyJob {
  id: string;
  title: string;
  location?: string;
  secondaryLocations?: { location?: string }[];
  isRemote?: boolean;
  isListed?: boolean;
  jobUrl: string;
  applyUrl?: string;
  descriptionPlain?: string;
  publishedAt?: string;
  address?: { postalAddress?: { addressCountry?: string } };
  compensation?: { summaryComponents?: AshbyComp[] };
}

export function ashbyUrl(board: string): string {
  return `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}?includeCompensation=true`;
}

function ashbyPay(c: AshbyJob["compensation"]): Pay | null {
  const salary = c?.summaryComponents?.find((x) => (x.compensationType ?? "").toLowerCase() === "salary");
  if (!salary || (salary.minValue == null && salary.maxValue == null)) return null;
  const i = (salary.interval ?? "").toLowerCase();
  const period: PayPeriod = i.includes("hour") ? "hour" : i.includes("month") ? "month" : "year";
  return {
    min: salary.minValue ?? null,
    max: salary.maxValue ?? salary.minValue ?? null,
    currency: salary.currencyCode?.toUpperCase() ?? null,
    period,
  };
}

export function parseAshby(company: string, body: { jobs?: AshbyJob[] }): RawPosting[] {
  return (body.jobs ?? [])
    .filter((j) => j.isListed !== false)
    .map((j) => {
      const locations = [j.location, ...(j.secondaryLocations ?? []).map((s) => s.location)]
        .filter((x): x is string => !!x && x.trim().length > 0);
      return {
        source: "ashby",
        externalId: j.id,
        company,
        title: j.title.trim(),
        locations: [...new Set(locations)],
        countryHint: j.address?.postalAddress?.addressCountry ?? null,
        remote: j.isRemote ?? null,
        jdUrl: j.jobUrl,
        applyUrl: j.applyUrl ?? j.jobUrl,
        jdText: (j.descriptionPlain ?? "").trim(),
        pay: ashbyPay(j.compensation),
        postedAt: j.publishedAt ?? null,
      };
    });
}

export async function fetchAshby(fetchFn: FetchLike, board: string, company: string): Promise<RawPosting[]> {
  return parseAshby(company, await getJson(fetchFn, ashbyUrl(board)));
}
