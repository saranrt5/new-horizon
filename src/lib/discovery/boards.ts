import type { Ats } from "./types";

export interface Board {
  ats: Ats;
  /** Board token / site name in the ATS's public API. */
  token: string;
  company: string;
}

/**
 * Company job boards polled every day. Only public ATS job feeds (Greenhouse,
 * Lever, Ashby) are read automatically; LinkedIn, Indeed, Naukri, Work at a
 * Startup and the regional boards stay with the user (approved filing policy).
 *
 * Starter list, weighted to fintech, payments, risk and AI (where the user's
 * masters fit best). A wrong or retired token only logs an error for that
 * board; it never stops the run. Add companies here (or, later, from the app).
 * The first five were used in the pilot.
 */
export const BOARDS: Board[] = [
  { ats: "greenhouse", token: "coinbase", company: "Coinbase" },
  { ats: "greenhouse", token: "affirm", company: "Affirm" },
  { ats: "greenhouse", token: "stripe", company: "Stripe" },
  { ats: "greenhouse", token: "databricks", company: "Databricks" },
  { ats: "lever", token: "tala", company: "Tala" },
  { ats: "greenhouse", token: "robinhood", company: "Robinhood" },
  { ats: "greenhouse", token: "brex", company: "Brex" },
  { ats: "greenhouse", token: "chime", company: "Chime" },
  { ats: "greenhouse", token: "sofi", company: "SoFi" },
  { ats: "greenhouse", token: "marqeta", company: "Marqeta" },
  { ats: "greenhouse", token: "gusto", company: "Gusto" },
  { ats: "greenhouse", token: "airbnb", company: "Airbnb" },
  { ats: "greenhouse", token: "lyft", company: "Lyft" },
  { ats: "greenhouse", token: "figma", company: "Figma" },
  { ats: "greenhouse", token: "anthropic", company: "Anthropic" },
  { ats: "greenhouse", token: "instacart", company: "Instacart" },
  { ats: "greenhouse", token: "pinterest", company: "Pinterest" },
  { ats: "greenhouse", token: "dropbox", company: "Dropbox" },
  { ats: "lever", token: "plaid", company: "Plaid" },
  { ats: "lever", token: "razorpay", company: "Razorpay" },
  { ats: "ashby", token: "ramp", company: "Ramp" },
  { ats: "ashby", token: "openai", company: "OpenAI" },
  { ats: "ashby", token: "mercury", company: "Mercury" },
  { ats: "ashby", token: "notion", company: "Notion" },
];

/**
 * Reads the board behind an employer's job link: job-boards.greenhouse.io/{token}/jobs/{id},
 * jobs.lever.co/{site}/{id}, jobs.ashbyhq.com/{board}/{id}. Null for any other site.
 * shortcut: career pages on the company's own domain (?gh_jid=, Workday) are not read; Muse can add those with the JD text.
 */
export function boardFromUrl(url: string): (Board & { jobId: string }) | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const [token, a, b] = u.pathname.split("/").filter(Boolean);
  const host = u.hostname.toLowerCase();
  let ats: Board["ats"] | null = null;
  let jobId: string | undefined;
  if (/^(job-boards|boards)\.(eu\.)?greenhouse\.io$/.test(host) && a === "jobs") [ats, jobId] = ["greenhouse", b];
  else if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") [ats, jobId] = ["lever", a];
  else if (host === "jobs.ashbyhq.com") [ats, jobId] = ["ashby", a];
  if (!ats || !token || !jobId) return null;
  const known = BOARDS.find((x) => x.ats === ats && x.token.toLowerCase() === token.toLowerCase());
  return { ats, token: known?.token ?? token, company: known?.company ?? token.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()), jobId };
}

/** The fixed list plus boards learned from HiringCafe finds, once each. */
export function mergeBoards(base: Board[], learned: Board[]): Board[] {
  const seen = new Set(base.map((b) => `${b.ats}:${b.token.toLowerCase()}`));
  const out = [...base];
  for (const b of learned) {
    const k = `${b.ats}:${b.token.toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(b);
  }
  return out;
}
