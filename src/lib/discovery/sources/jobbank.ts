// Canada Job Bank open data (Open Government Licence - Canada): monthly CSV of
// postings at open.canada.ca, dataset ea639e28-c0fc-48bf-b5dd-b8899bd43072.
// The monthly file URL changes, so it is passed in (JOB_BANK_CSV_URL).
//
// Column names are matched loosely (case, spacing, English/French variants)
// because the published headers have changed between months. Rows with no
// title or no job URL are ignored. Verify the mapping on the first real file.
import type { FetchLike, Pay, RawPosting } from "../types";
import { getText } from "./http";

/** Minimal RFC 4180 CSV parser (quoted fields, doubled quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.length > 0)) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.length > 0)) rows.push(row);
  return rows;
}

const COLUMNS: Record<string, string[]> = {
  id: ["job posting id", "posting id", "job id", "id"],
  title: ["job title", "title", "job title (en)"],
  company: ["employer name", "employer", "business operating name", "company"],
  city: ["city", "work location city", "location city"],
  province: ["province/territory", "province", "province territory", "work location province"],
  url: ["job posting url", "url", "job url", "link"],
  salaryMin: ["salary minimum", "minimum salary", "salary min", "wage min", "minimum wage"],
  salaryMax: ["salary maximum", "maximum salary", "salary max", "wage max", "maximum wage"],
  salaryPer: ["salary per", "wage per", "salary period", "pay period"],
  description: ["job description", "description", "duties"],
  posted: ["date posted", "posting date", "first posting date"],
};

function columnIndex(header: string[]): Record<string, number> {
  const norm = header.map((h) => h.toLowerCase().replace(/[_\s]+/g, " ").trim());
  const out: Record<string, number> = {};
  for (const [key, names] of Object.entries(COLUMNS)) {
    const i = norm.findIndex((h) => names.includes(h));
    if (i >= 0) out[key] = i;
  }
  return out;
}

export function parseJobBankCsv(text: string): RawPosting[] {
  const [header, ...rows] = parseCsv(text);
  if (!header) return [];
  const col = columnIndex(header);
  const get = (r: string[], k: string) => (col[k] == null ? "" : (r[col[k]] ?? "").trim());
  const out: RawPosting[] = [];
  for (const r of rows) {
    const title = get(r, "title");
    const url = get(r, "url");
    if (!title || !url) continue;
    const min = Number(get(r, "salaryMin").replace(/[^0-9.]/g, "")) || null;
    const max = Number(get(r, "salaryMax").replace(/[^0-9.]/g, "")) || min;
    const per = get(r, "salaryPer").toLowerCase();
    const pay: Pay | null = max
      ? { min, max, currency: "CAD", period: per.includes("hour") ? "hour" : per.includes("month") ? "month" : "year" }
      : null;
    const city = get(r, "city");
    const province = get(r, "province");
    out.push({
      source: "job_bank",
      externalId: get(r, "id") || url,
      company: get(r, "company") || "Unknown employer",
      title,
      locations: [[city, province, "Canada"].filter(Boolean).join(", ")],
      countryHint: "CA",
      jdUrl: url,
      applyUrl: url,
      jdText: get(r, "description"),
      pay,
      postedAt: get(r, "posted") || null,
    });
  }
  return out;
}

export async function fetchJobBank(fetchFn: FetchLike, csvUrl: string): Promise<RawPosting[]> {
  return parseJobBankCsv(await getText(fetchFn, csvUrl));
}
