// Greenhouse public Job Board API (no key, read-only, published for job boards):
// GET https://boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true
import { htmlToText } from "../classify";
import type { FetchLike, RawPosting } from "../types";
import { getJson } from "./http";

interface GhJob {
  id: number;
  title: string;
  absolute_url: string;
  updated_at?: string;
  first_published?: string;
  content?: string;
  location?: { name?: string };
  offices?: { name?: string; location?: string | null }[];
}

export function greenhouseUrl(token: string): string {
  return `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=true`;
}

export function parseGreenhouse(company: string, body: { jobs?: GhJob[] }): RawPosting[] {
  return (body.jobs ?? []).map((j) => {
    const locations = [j.location?.name, ...(j.offices ?? []).map((o) => o.location ?? o.name)]
      .filter((x): x is string => !!x && x.trim().length > 0);
    return {
      source: "greenhouse",
      externalId: String(j.id),
      company,
      title: j.title.trim(),
      locations: [...new Set(locations)],
      jdUrl: j.absolute_url,
      applyUrl: j.absolute_url,
      jdText: htmlToText(j.content ?? ""),
      postedAt: j.first_published ?? j.updated_at ?? null,
    };
  });
}

export async function fetchGreenhouse(fetchFn: FetchLike, token: string, company: string): Promise<RawPosting[]> {
  return parseGreenhouse(company, await getJson(fetchFn, greenhouseUrl(token)));
}
