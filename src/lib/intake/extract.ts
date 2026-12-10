import { parseCsv } from "../discovery/sources/jobbank";

/**
 * A HiringCafe extract that Saran or Muse uploads: a CSV export or a markdown page of job cards.
 * The app never reads hiringcafe.com itself (personal-use terms); it reads what the user hands it.
 */
export interface ExtractRow {
  url: string;
  company: string;
  title: string;
  locations: string[];
  jdText: string;
  /** Pay as written ("$240k - $290k", "45-60 LPA"); added to the job text so the pay floor can read it. */
  pay: string;
}

export type ExtractFormat = "csv" | "markdown";

const ALIASES: Record<keyof ExtractRow, string[]> = {
  url: ["url", "job url", "job link", "link", "apply url", "apply link", "application url", "job posting url", "posting url", "jd url", "role url"],
  company: ["company", "company name", "employer", "organization", "org"],
  title: ["title", "job title", "position", "role", "job", "role title"],
  locations: ["location", "locations", "job location", "city", "workplace", "location text", "work location"],
  jdText: ["description", "job description", "jd", "jd text", "details", "summary"],
  pay: ["pay", "salary", "comp", "compensation", "comp range", "pay range", "salary range"],
};

const norm = (h: string) => h.toLowerCase().replace(/[_\s]+/g, " ").trim();
const LINK = /https?:\/\/[^\s)<>"\]]+/gi;
const ATS = /(greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|workable\.com|smartrecruiters\.com)/i;

/** CSV when the first line has a link column (or any comma-separated header with a known column); markdown otherwise. */
export function detectFormat(text: string): ExtractFormat {
  const first = parseCsv(text.split(/\r?\n/, 1)[0] ?? "")[0] ?? [];
  const cols = first.map(norm);
  return cols.some((c) => ALIASES.url.includes(c)) || (cols.length > 1 && cols.some((c) => ALIASES.title.includes(c))) ? "csv" : "markdown";
}

export function parseExtract(text: string): { format: ExtractFormat; rows: ExtractRow[] } {
  const clean = text.replace(/^﻿/, "");
  const format = detectFormat(clean);
  return { format, rows: format === "csv" ? parseCsvExtract(clean) : parseMarkdownExtract(clean) };
}

export function parseCsvExtract(text: string): ExtractRow[] {
  const [header, ...rows] = parseCsv(text);
  const cols = (header ?? []).map(norm);
  const at = Object.fromEntries(Object.entries(ALIASES).map(([k, names]) => [k, cols.findIndex((h) => names.includes(h))])) as Record<keyof ExtractRow, number>;
  if (at.url < 0) throw new Error(`No job link column. Name one column "url" (also read: ${ALIASES.url.slice(1, 5).join(", ")}).`);
  const get = (r: string[], k: keyof ExtractRow) => (at[k] >= 0 ? (r[at[k]] ?? "").trim() : "");
  return rows
    .filter((r) => r.some((c) => c.trim()))
    .map((r) => ({
      url: get(r, "url"),
      company: get(r, "company"),
      title: get(r, "title"),
      locations: get(r, "locations").split(/\s*[;|]\s*/).filter(Boolean),
      jdText: get(r, "jdText"),
      pay: get(r, "pay"),
    }));
}

/**
 * Markdown job cards: one card per heading, `---` or blank-line block that holds a link.
 * Title and company come from "Title at Company", "Company - Title", "**Company**" lines or the heading;
 * "Location:" and pay lines are picked out; the rest is the description.
 */
export function parseMarkdownExtract(text: string): ExtractRow[] {
  const blocks = text
    .split(/\n(?=#{1,4}\s)|\n\s*(?:-{3,}|\*{3,})\s*\n|\n\s*\n(?=\s*(?:#{1,4}\s|\*\*|\[))/)
    .map((b) => b.trim())
    .filter(Boolean);
  const rows: ExtractRow[] = [];
  const seen = new Set<string>();
  for (const block of blocks) {
    const links = [...block.matchAll(LINK)].map((m) => m[0].replace(/[.,;]+$/, ""));
    const url = links.find((l) => ATS.test(l)) ?? links.find((l) => !/hiring\.cafe/i.test(l)) ?? "";
    if (!url) continue;
    const key = url.toLowerCase().replace(/\/+$/, "");
    if (seen.has(key)) continue;
    seen.add(key);

    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    const plain = (l: string) => l.replace(/^#{1,4}\s*|^[-*]\s+/, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\*\*|__|`/g, "").trim();
    let title = "";
    let company = "";
    const head = plain(lines[0] ?? "");
    const at = head.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
    const dash = head.match(/^(.+?)\s+[-–|]\s+(.+)$/);
    if (at) [title, company] = [at[1], at[2]];
    else if (dash) [company, title] = [dash[1], dash[2]];
    else title = head;
    const field = (name: RegExp) => lines.map(plain).find((l) => name.test(l))?.replace(name, "").replace(/^[:\s]+/, "").trim() ?? "";
    company ||= field(/^company\b/i) || companyFromUrl(url);
    title = field(/^(?:title|role)\b/i) || title;
    const location = field(/^(?:location|locations|where)\b/i);
    const pay = field(/^(?:pay|salary|comp(?:ensation)?)\b/i) || (lines.map(plain).find((l) => /(?:\$|₹|AED|SGD|S\$|CA\$|\bLPA\b)\s?\d/i.test(l)) ?? "");
    const jdText = lines
      .slice(1)
      .map(plain)
      .filter((l) => !/^(?:company|title|role|location|locations|where|pay|salary|comp(?:ensation)?)\b/i.test(l) && !/https?:\/\//i.test(l))
      .join("\n");
    rows.push({ url, company: company.trim(), title: title.trim(), locations: location ? location.split(/\s*[;|]\s*/) : [], jdText, pay });
  }
  return rows;
}

/** boards.greenhouse.io/acme/jobs/1 -> "Acme"; jobs.lever.co/acme-pay/… -> "Acme Pay". */
function companyFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const seg = ATS.test(u.hostname) ? u.pathname.split("/").filter(Boolean)[0] : u.hostname.replace(/^(www|jobs|careers)\./, "").split(".")[0];
    return (seg ?? "").replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  } catch {
    return "";
  }
}
