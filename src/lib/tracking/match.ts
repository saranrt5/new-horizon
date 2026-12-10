/** A submitted application still waiting for the employer's receipt email. */
export interface Pending {
  applicationId: string;
  company: string;
  title: string;
  submittedAt: string; // ISO
}

/** Headers of one email, as the extension reads them (Gmail, read-only). */
export interface Mail {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  date: number; // ms since epoch (Gmail internalDate)
}

export interface Match {
  applicationId: string;
  mailId: string;
  at: string; // ISO, when the receipt arrived
  subject: string;
}

const RECEIPT =
  /thanks?( you)? for (applying|your (application|interest))|application (has been |was )?(received|submitted)|received your application|your application (to|for|with)|we('ve| have) received|application confirmation/i;
// A rejection also proves receipt, but it is an outcome: leave it to the user or Muse.
export const OUTCOME = /unable to (proceed|move forward)|unfortunately|not (to )?(move|moving) forward|other candidates|decided to pursue|no longer (being )?considered/i;
const SLACK_MS = 10 * 60 * 1000; // clocks and "mark submitted" can lag the real Submit

export const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const companyName = (c: string) => words(c).replace(/\b(inc|llc|ltd|corp|corporation|co|plc|gmbh|technologies|labs)\b/g, "").trim();
export const has = (text: string, phrase: string) => phrase !== "" && ` ${text} `.includes(` ${phrase} `);

/**
 * Matches receipt emails to submitted applications: the email came after the
 * submission, names the company and reads like a receipt (not a rejection).
 * Each email confirms at most one application. Two open applications at the
 * same company: the one whose title the email names wins. Ambiguous receipts stay pending.
 */
export function matchConfirmations(pending: Pending[], mails: Mail[]): Match[] {
  const used = new Set<string>();
  const out: Match[] = [];
  const receipts = mails
    .filter((m) => RECEIPT.test(`${m.subject} ${m.snippet}`) && !OUTCOME.test(`${m.subject} ${m.snippet}`))
    .sort((a, b) => a.date - b.date);
  const text = (m: Mail) => words(`${m.subject} ${m.snippet}`);
  const matchedApps = new Set<string>();
  for (const m of receipts) {
    if (used.has(m.id) || !Number.isFinite(m.date)) continue;
    const candidates = pending.filter((p) => m.date >= Date.parse(p.submittedAt) - SLACK_MS &&
      has(words(`${m.from} ${m.subject} ${m.snippet}`), companyName(p.company)));
    const exact = candidates.filter((p) => has(text(m), words(p.title)));
    const choices = exact.length ? exact : candidates;
    if (choices.length !== 1 || matchedApps.has(choices[0].applicationId)) continue;
    const p = choices[0];
    used.add(m.id);
    matchedApps.add(p.applicationId);
    out.push({ applicationId: p.applicationId, mailId: m.id, at: new Date(m.date).toISOString(), subject: m.subject });
  }
  return out;
}
