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
const OUTCOME = /unfortunately|not (to )?(move|moving) forward|other candidates|decided to pursue|no longer (being )?considered/i;
const SLACK_MS = 10 * 60 * 1000; // clocks and "mark submitted" can lag the real Submit

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const companyName = (c: string) => words(c).replace(/\b(inc|llc|ltd|corp|corporation|co|plc|gmbh|technologies|labs)\b/g, "").trim();
const has = (text: string, phrase: string) => phrase !== "" && ` ${text} `.includes(` ${phrase} `);

/**
 * Matches receipt emails to submitted applications: the email came after the
 * submission, names the company and reads like a receipt (not a rejection).
 * Each email confirms at most one application. Two open applications at the
 * same company: the one whose title the email names wins, else the earliest.
 */
export function matchConfirmations(pending: Pending[], mails: Mail[]): Match[] {
  const used = new Set<string>();
  const out: Match[] = [];
  const receipts = mails
    .filter((m) => RECEIPT.test(`${m.subject} ${m.snippet}`) && !OUTCOME.test(`${m.subject} ${m.snippet}`))
    .sort((a, b) => a.date - b.date);
  const text = (m: Mail) => words(`${m.subject} ${m.snippet}`);
  const named = (p: Pending) => receipts.some((m) => has(text(m), words(p.title)));
  const order = [...pending].sort((a, b) => Number(named(b)) - Number(named(a)) || a.submittedAt.localeCompare(b.submittedAt));
  for (const p of order) {
    const name = companyName(p.company);
    const after = Date.parse(p.submittedAt) - SLACK_MS;
    const candidates = receipts.filter((m) => !used.has(m.id) && m.date >= after && has(words(`${m.from} ${m.subject} ${m.snippet}`), name));
    const m = candidates.find((c) => has(text(c), words(p.title))) ?? candidates[0];
    if (!m) continue;
    used.add(m.id);
    out.push({ applicationId: p.applicationId, mailId: m.id, at: new Date(m.date).toISOString(), subject: m.subject });
  }
  return out;
}
