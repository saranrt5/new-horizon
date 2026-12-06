/**
 * Grounding checks for one tailored resume. A resume with any error is not
 * stored or shown: the job is retried once with the errors in the prompt,
 * then left for the user as a failed role.
 *
 * Rules (approved 2026-12-01, see resume-sources in project memory):
 *  - every line cites master lines, and each quote is really in those lines;
 *  - no "upgrade" word the cited lines lack; names may come from any master line, a number from another line is flagged for the user, and one in no master fails;
 *  - the why-company answer and the scorecard never fail the resume (their problems are warnings; a bad answer is left out);
 *  - master 2 wording wins conflicts (settled conflicts listed below);
 *  - facts found only in master 1 are flagged for the user to confirm;
 *  - master 3 lines carry no numbers and umbrella "(A, B or C)" lines never
 *    claim just one item;
 *  - every role in master 2 appears, with title, employer and dates as written.
 */
import { resumeLines, type Assessment, type Cite, type TailoredOutput } from "./schema";
import { norm, parseRef, stripNotes, quoteIn, refInRole, resolveRef, roleSections, type Master, type SourceBank } from "./sources";

export interface Issue {
  code: string;
  path: string;
  message: string;
}

export interface Flag {
  path: string;
  text: string;
  reason: string;
}

export interface ValidationReport {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
  /** Lines the user must confirm at review (master-1-only facts). */
  flags: Flag[];
  wordCount: number;
  whyWordCount: number;
  /** The why-company answer failed its checks: save the resume without it. */
  dropWhy: boolean;
}

/** Words that change what a fact claims. Allowed only when the cited lines use them too. */
export const UPGRADE_TERMS = [
  "machine learning", "ML", "AI", "artificial intelligence", "LLM", "LLMs", "GenAI", "generative", "agentic",
  "real-time", "real time", "led", "managed", "director", "head of", "VP", "crypto", "blockchain",
  "million", "billion", "global", "worldwide", "patent", "founded", "co-founded", "PhD",
] as const;

/** Settled conflicts between masters (master 2 wins). */
export const CONFLICT_RULES: { id: string; pattern: RegExp; message: string }[] = [
  {
    id: "chargeback-not-ml",
    pattern: /chargeback[^.;|]*\b(ML|machine learning|model|models)\b|\b(ML|machine learning)\b[^.;|]*chargeback/i,
    message: "The 55% chargeback cut came from blocking orders that bypassed 3-D Secure (master 2), not ML fraud controls.",
  },
];

const words = (s: string) => (s.match(/\S+/g) ?? []).length;

export function numbersIn(s: string): string[] {
  return (norm(s).match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, "").replace(/\.0+$/, ""));
}

/** Acronyms and CamelCase names: SQL, PCI-DSS, CyberSource, OKRs, 3DS. */
export function namesIn(s: string): string[] {
  return (norm(s).match(/[0-9A-Za-z&]+/g) ?? []).filter((t) => (t.match(/[A-Z]/g) ?? []).length >= 2);
}

/**
 * Capitalised runs outside a sentence's first word ("Senior Manager", "Kubernetes", "Head of Growth"),
 * as in the resume-tailor skill's claim_check: each run must appear as written in the cited lines,
 * which catches unsourced tools and recombined titles. Single-letter words are ignored.
 * shortcut: a sentence's first word is skipped entirely, so a run starting there is checked without it.
 */
export function capitalRuns(s: string): string[] {
  const out: string[] = [];
  let run: string[] = [];
  let start = true;
  const flush = () => {
    while (run.length && /^(of|and|for|the|in|at)$/.test(run[run.length - 1])) run.pop();
    if (run.length) out.push(run.join(" "));
    run = [];
  };
  for (const tok of norm(s).match(/[A-Za-z0-9][A-Za-z0-9+#'-]*|[^\sA-Za-z0-9]/g) ?? []) {
    if (/^[0-9]/.test(tok)) {
      flush(); // "2M+" is a number, checked as one
      start = false;
      continue;
    }
    if (!/^[A-Za-z]/.test(tok)) {
      flush();
      start = /[.!?;:|]/.test(tok) || (start && /[-–•*(]/.test(tok));
      continue;
    }
    if (start) {
      start = false;
      continue;
    }
    if (/^[A-Z]/.test(tok) && tok.length > 1) run.push(tok);
    else if (run.length && /^(of|and|for|the|in|at)$/.test(tok)) run.push(tok);
    else flush();
  }
  flush();
  return out;
}

const runIn = (run: string, supLower: string): boolean => {
  const esc = run.toLowerCase().split(" ").map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s-]+");
  return new RegExp(`(^|[^a-z0-9])${esc}s?('s)?([^a-z0-9]|$)`).test(supLower) ||
    (/s$/i.test(run) && runIn(run.slice(0, -1), supLower));
};

const termIn = (term: string, s: string) => {
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const flags = /^[A-Z]{2,}s?$/.test(term) ? "" : "i"; // ML/AI only as capitals
  return new RegExp(`(^|[^A-Za-z])${esc}([^A-Za-z]|$)`, flags).test(s);
};

interface Resolved {
  cite: Cite;
  master: Master;
  text: string;
}

function checkCites(bank: SourceBank, path: string, cites: Cite[], errors: Issue[]): Resolved[] {
  const out: Resolved[] = [];
  cites.forEach((c, i) => {
    const r = resolveRef(bank, c.ref);
    if (!r) {
      errors.push({ code: "bad_ref", path: `${path}.cites[${i}]`, message: `"${c.ref}" is not a line in any master` });
      return;
    }
    if (norm(c.quote).length < 4 || !quoteIn(c.quote, r.text)) {
      errors.push({ code: "quote_not_in_master", path: `${path}.cites[${i}]`, message: `quote "${c.quote}" is not in ${c.ref}: "${r.text}"` });
      return;
    }
    out.push({ cite: c, master: r.master, text: r.text });
  });
  return out;
}

const STOP = new Set(
  "the and for with from into onto that this these those their them they then than over under across about after before while where which whose what when also only more most less such each every both other within without through using used into its it's was were been being have has had our your you are will can may per via all any one two own".split(" "),
);
const stem = (w: string) => w.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5);
const contentWords = (s: string) =>
  (norm(s).toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) ?? []).filter((w) => !STOP.has(w)).flatMap((w) => w.split("-")).filter((w) => w.length >= 4);

/** Share of a line's content words found (by stem) in its cited lines. */
export function supportRatio(text: string, support: string): number {
  const words = contentWords(text);
  if (words.length === 0) return 1;
  const have = new Set(contentWords(support).map(stem));
  return words.filter((w) => have.has(stem(w))).length / words.length;
}

/** Default share of a line's words its cited lines must back; Settings can move it (40-90%). Below it, a line says things its cited lines don't. */
export const MIN_SUPPORT = 0.6;

/**
 * Numbers and upgrade words in `text` must be present in `support`. Names (titles, employers,
 * places, tools) may come from any master line, since the model often cites a neighbouring line
 * (Saran, 2026-12-04: "Product Manager", "ASDA", "South Africa" failed only for that reason).
 */
/** Master text, split by whether a fact found only there needs the user's confirmation. */
interface Pool {
  solid: string;
  sole: string;
}

/** Returns the names accepted only because a confirmation-needed master has them. */
function checkClaims(path: string, text: string, support: string, errors: Issue[], pool: Pool, factSupport = support): string[] {
  const needsConfirm: string[] = [];
  const supNums = new Set(numbersIn(factSupport)); // numbers and upgrade words never come from the job post
  // A number from another master line (the model cited a neighbour) goes to the user to confirm; one in no master fails.
  const poolNums = new Set(numbersIn(`${pool.solid}\n${pool.sole}`));
  for (const n of numbersIn(text)) {
    if (supNums.has(n)) continue;
    if (poolNums.has(n)) needsConfirm.push(n);
    else errors.push({ code: "number_not_in_source", path, message: `"${n}" does not appear in any master` });
  }
  const supLower = norm(support).toLowerCase();
  // Cited lines first, then any confirmed master, then a master whose sole facts need confirming.
  const place = (has: (hay: string) => boolean) =>
    has(supLower) || has(pool.solid) ? "ok" : has(pool.sole) ? "confirm" : "missing";
  for (const name of new Set(namesIn(text))) {
    const n = name.toLowerCase();
    const where = place((h) => h.includes(n) || (n.endsWith("s") && h.includes(n.slice(0, -1))));
    if (where === "confirm") needsConfirm.push(name);
    if (where === "missing") {
      errors.push({ code: "name_not_in_source", path, message: `"${name}" does not appear in the cited lines` });
    }
  }
  // Competency items are checked verbatim on their own, and group names may be shortened.
  for (const run of path.startsWith("competencies") ? [] : new Set(capitalRuns(text))) {
    // "Claude Code and the Anthropic API": separate names the cited lines both have (claim_check's separate_names).
    const parts = run.split(/ (?:of|and|for|the|in|at)(?: (?:of|and|for|the|in|at))* /);
    // "Product Manager at Walmart", "Tableau and Power BI": a list or placement of names that each exist.
    // "of"/"for" stay binding, so "Head of Growth" must still appear whole.
    const listed = run.split(/ (?:and|at|in)(?: the)? /);
    const found = (h: string) =>
      runIn(run, h) ||
      (parts.length > 1 && parts.every((p) => (p.includes(" ") || namesIn(p).length > 0) && runIn(p, h))) ||
      (listed.length > 1 && listed.every((p) => runIn(p, h)));
    const where = place(found);
    if (where === "confirm") needsConfirm.push(run);
    if (where === "missing") {
      errors.push({ code: "name_not_in_source", path, message: `"${run}" does not appear as written in the cited lines` });
    }
  }
  for (const t of UPGRADE_TERMS) {
    if (termIn(t, text) && !termIn(t, factSupport)) {
      errors.push({ code: "claim_upgrade", path, message: `"${t}" is not in the cited lines` });
    }
  }
  return needsConfirm;
}

/** "(account takeover, login/sign-up fraud, KYC or identity verification)" -> its items. */
export function umbrellas(line: string): string[][] {
  const out: string[][] = [];
  for (const m of line.matchAll(/\(([^()]*\bor\b[^()]*)\)/g)) {
    if (/\bQ\d+\b|do not|unconfirmed/i.test(m[1])) continue; // a note to the reader, not a fact
    const items = m[1].split(/,|\bor\b/).map((s) => s.trim()).filter((s) => s.length > 1);
    if (items.length > 1) out.push(items);
  }
  return out;
}

export function validateOutput(bank: SourceBank, o: TailoredOutput, jdText: string, minSupport = MIN_SUPPORT): ValidationReport {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const flags: Flag[] = [];
  let wordCount = 0;
  // Notes like "(Q13; do not name chatbot, agent or RAG)" are stripped so they never vouch for a name.
  const textOf = (sole: boolean) =>
    bank.masters.filter((m) => m.flagSoleFacts === sole).map((m) => m.lines.map(stripNotes).join("\n")).join("\n");
  const solidText = textOf(false);
  const soleText = textOf(true);
  const pool: Pool = { solid: norm(solidText).toLowerCase(), sole: norm(soleText).toLowerCase() };

  for (const { path, line } of resumeLines(o)) {
    wordCount += words(line.text);
    if (!line.text.trim()) {
      errors.push({ code: "empty_line", path, message: "empty line" });
      continue;
    }
    if (line.cites.length === 0) {
      errors.push({ code: "no_citation", path, message: `no master line cited for "${line.text}"` });
      continue;
    }
    const resolved = checkCites(bank, path, line.cites, errors);
    if (resolved.length !== line.cites.length) continue;
    const cited = resolved.map((r) => r.text).join(" \n ");
    // The headline names the target role family in the posting's words (Saran, 2026-12-06).
    const isTagline = path === "tagline";
    const support = isTagline ? `${cited} \n ${jdText}` : cited;
    if (isTagline && !bank.roles.some((r) => norm(line.text).toLowerCase().startsWith(norm(r.title).toLowerCase()))) {
      errors.push({ code: "tagline_title", path, message: `the headline starts with his own title from a master role header (e.g. "${bank.roles[0]?.title}"), then the target role family in the posting's words` });
    }
    const borrowed = checkClaims(path, line.text, support, errors, pool, cited);
    // Competency lines are "group: items": items are checked verbatim below, and the group name may come from another master line.
    const isGroup = path.startsWith("competencies");
    const ratio = supportRatio(line.text, isGroup ? `${support}\n${solidText}` : support);
    if (isGroup && ratio < minSupport && supportRatio(line.text, `${support}\n${solidText}\n${soleText}`) >= minSupport) {
      borrowed.push("its group name"); // backed only once master 1 is counted
    } else if (ratio < minSupport) {
      errors.push({
        code: "claim_not_supported",
        path,
        message: `only ${Math.round(ratio * 100)}% of the words in "${line.text}" are backed by the cited lines; say only what they say`,
      });
    }

    for (const rule of CONFLICT_RULES) {
      if (rule.pattern.test(norm(line.text))) errors.push({ code: `conflict:${rule.id}`, path, message: rule.message });
    }
    for (const r of resolved.filter((x) => x.master.noNumbers)) {
      for (const items of umbrellas(r.text)) {
        const named = items.filter((it) => norm(line.text).toLowerCase().includes(it.toLowerCase()));
        if (named.length > 0 && named.length < items.length) {
          errors.push({
            code: "umbrella_narrowed",
            path,
            message: `${r.cite.ref} is an umbrella fact (${items.join(", ")}); keep all items, never claim only ${named.join(", ")}`,
          });
        }
      }
    }
    // Master-1-only facts: every citation comes from a flag-sole master, or a number is backed only by one.
    const solid = resolved.filter((r) => !r.master.flagSoleFacts).map((r) => r.text).join(" ");
    const soleNums = numbersIn(line.text).filter((n) => !numbersIn(solid).includes(n));
    if (resolved.every((r) => r.master.flagSoleFacts)) {
      flags.push({ path, text: line.text, reason: `only in ${resolved[0].master.id}: confirm before using` });
    } else if (soleNums.length > 0 || borrowed.length > 0) {
      flags.push({ path, text: line.text, reason: `${[...soleNums, ...borrowed].join(", ")}: not in the cited lines, or only in a master that needs confirmation` });
    }
  }

  // Competency items are listed words, so each must appear in its cited lines as written.
  o.competencies.forEach((g, i) => {
    const support = g.cites.map((c) => resolveRef(bank, c.ref)?.text ?? "").join(" \n ");
    g.items.forEach((item, j) => {
      if (quoteIn(item, support) || quoteIn(item, solidText)) return;
      if (quoteIn(item, soleText)) {
        flags.push({ path: `competencies[${i}].items[${j}]`, text: item, reason: `"${item}" found only in a master that needs confirmation` });
      } else {
        errors.push({ code: "item_not_in_source", path: `competencies[${i}].items[${j}]`, message: `"${item}" is not in the cited lines` });
      }
    });
  });

  // Roles: exactly as in the preferred master, and none dropped.
  o.experience.forEach((role, i) => {
    const path = `experience[${i}]`;
    wordCount += words(`${role.title} ${role.employer} ${role.location} ${role.dates}`);
    const known = bank.roles.find((r) => norm(r.employer) === norm(role.employer) && norm(r.title) === norm(role.title));
    if (!known) {
      errors.push({ code: "unknown_role", path, message: `"${role.title} | ${role.employer}" is not a role in ${bank.preferred.id}` });
      return;
    }
    for (const [field, want] of [["dates", known.dates], ["location", known.location]] as const) {
      const same = (a: string) => norm(a).replace(/\s*[-–—]\s*/g, " - "); // the renderer sets the dash style
      if (same(role[field]) !== same(want)) {
        errors.push({ code: "role_header_changed", path: `${path}.${field}`, message: `${field} must be "${want}" (${known.ref})` });
      }
    }
    // Subsection headings are copied from a heading in this job's lines (no cites, so nothing else grounds them).
    const jobText = bank.masters
      .flatMap((m) => roleSections(m).filter((x) => norm(x.dates) === norm(known.dates)).map((x) => m.lines.slice(x.from - 1, x.to).join("\n")))
      .join("\n");
    role.subsections.forEach((s, j) => {
      if (s.heading.trim() && !quoteIn(s.heading, jobText)) {
        errors.push({ code: "heading_not_in_source", path: `${path}.subsections[${j}].heading`, message: `"${s.heading}" is not a heading in ${known.employer}'s lines of any master; copy one as written or leave it empty` });
      }
    });
    // Every fact under a job must come from that job's lines (confirmed id-cited facts: current job only).
    const lines = [{ p: `${path}.scope`, l: role.scope }, ...role.subsections.flatMap((s, j) => s.bullets.map((b, k) => ({ p: `${path}.subsections[${j}].bullets[${k}]`, l: b })))];
    for (const { p, l } of lines) {
      for (const c of l.cites) {
        const inside = refInRole(bank, c.ref, known.dates);
        if (inside === false) {
          errors.push({ code: "wrong_employer", path: p, message: `${c.ref} is not part of ${known.employer} (${known.dates}) in its master` });
        } else if (inside === null && parseRef(c.ref) && !/Present/.test(known.dates)) {
          errors.push({ code: "wrong_employer", path: p, message: `${c.ref} is a confirmed fact placed under the current job only` });
        }
      }
    }
    if (role.subsections.every((s) => s.bullets.length === 0) && !role.scope.text.trim()) {
      warnings.push({ code: "empty_role", path, message: `${role.employer} has no lines` });
    }
  });
  for (const r of bank.roles) {
    if (!o.experience.some((e) => norm(e.employer) === norm(r.employer))) {
      errors.push({ code: "role_dropped", path: "experience", message: `missing role: ${r.title} | ${r.employer} (${r.ref}); never drop an employer` });
    }
  }

  // "Why this company": each sentence grounded in the job post or the masters.
  let whyWordCount = 0;
  // The answer isn't on the PDF: its problems leave the answer out instead of failing the resume.
  const whyErrors: Issue[] = [];
  const whyFlags: Flag[] = [];
  o.why_company.forEach((s, i) => {
    const path = `why_company[${i}]`;
    whyWordCount += words(s.text);
    if (s.jd_quotes.length + s.cites.length === 0) {
      whyErrors.push({ code: "why_ungrounded", path, message: "sentence quotes neither the job post nor a master" });
      return;
    }
    const resolved = checkCites(bank, path, s.cites, whyErrors);
    s.jd_quotes.forEach((q, j) => {
      if (norm(q).length < 4 || !quoteIn(q, jdText)) {
        whyErrors.push({ code: "quote_not_in_jd", path: `${path}.jd_quotes[${j}]`, message: `"${q}" is not in the job description` });
      }
    });
    // The job post is support here: naming the employer and its products is the point of this answer.
    const borrowed = checkClaims(path, s.text, [jdText, ...resolved.map((r) => r.text)].join(" \n "), whyErrors, pool);
    if (borrowed.length > 0) whyFlags.push({ path, text: s.text, reason: `${borrowed.join(", ")} found only in a master that needs confirmation` });
  });

  const dropWhy = whyErrors.length > 0;
  if (dropWhy) warnings.push(...whyErrors.map((e) => ({ ...e, message: `${e.message} (why-company answer left out)` })));
  else flags.push(...whyFlags);

  if (wordCount > 1450) warnings.push({ code: "long", path: "", message: `${wordCount} words; 2.5 pages fit about 1,150-1,350` });
  if (wordCount < 1000) warnings.push({ code: "short", path: "", message: `${wordCount} words; 2.5 pages fit about 1,150-1,350` });
  if (o.why_company.length > 0 && (whyWordCount < 100 || whyWordCount > 200)) {
    warnings.push({ code: "why_length", path: "why_company", message: `${whyWordCount} words; aim for 120-180` });
  }
  // The scorecard is notes about the resume, not the resume: its arithmetic never blocks one.
  if (o.assessment) warnings.push(...checkAssessment(o.assessment));
  if (o.summary.length < 2) warnings.push({ code: "short_summary", path: "summary", message: "summary under 2 sentences" });

  return { ok: errors.length === 0, errors, warnings, flags, wordCount, whyWordCount, dropWhy };
}

const CREDITS = [0, 25, 50, 75, 100];

/** The scorecard's arithmetic: 5-8 criteria worth 90 points, allowed credit steps, five readability checks of 0-2. */
export function checkAssessment(a: Assessment): Issue[] {
  const out: Issue[] = [];
  const bad = (path: string, message: string) => out.push({ code: "scorecard", path: `assessment.${path}`, message });
  if (a.criteria.length < 5 || a.criteria.length > 8) bad("criteria", `${a.criteria.length} criteria; use 5-8`);
  const total = a.criteria.reduce((s, c) => s + c.weight, 0);
  if (total !== 90) bad("criteria", `weights sum to ${total}; they must sum to 90 (readability holds the other 10)`);
  a.criteria.forEach((c, i) => {
    if (!(Number.isInteger(c.weight) && c.weight >= 1)) bad(`criteria[${i}].weight`, `weight ${c.weight}; each weight is a whole number of at least 1`);
    for (const k of ["before", "after"] as const) if (!CREDITS.includes(c[k])) bad(`criteria[${i}].${k}`, `${c[k]} is not 0, 25, 50, 75 or 100`);
  });
  if (a.readability.length !== 5) bad("readability", `${a.readability.length} readability checks; use exactly 5`);
  if (a.content_plan && a.content_plan.length !== 7) bad("content_plan", `${a.content_plan.length} rows; use one per 3A area (7)`);
  a.readability.forEach((r, i) => {
    for (const k of ["before", "after"] as const) if (!(Number.isInteger(r[k]) && r[k] >= 0 && r[k] <= 2)) bad(`readability[${i}].${k}`, `${r[k]} is not 0, 1 or 2`);
  });
  return out;
}

/**
 * Experience bullets of the preferred master that no line of `o` cites: the skill's "Cut" list,
 * so nothing is cut silently. A bullet starts with a bullet mark; indented lines below it are its wrap.
 */
export function cutBullets(bank: SourceBank, o: TailoredOutput): string[] {
  const m = bank.preferred;
  const cited = new Set<number>();
  for (const { line } of resumeLines(o)) {
    for (const c of line.cites) {
      const p = parseRef(c.ref);
      if (p?.master !== m.id || p.loc.includes(".")) continue;
      const [a, b = a] = p.loc.split("-").map(Number);
      for (let n = a; n <= b; n++) cited.add(n);
    }
  }
  const out: string[] = [];
  for (const s of roleSections(m)) {
    let cur: { lines: number[]; text: string[] } | null = null;
    const push = () => {
      if (cur && !cur.lines.some((n) => cited.has(n))) out.push(norm(cur.text.join(" ")));
      cur = null;
    };
    for (let n = s.from + 1; n <= s.to; n++) {
      const l = m.lines[n - 1];
      if (/^\s*[•●*-]\s/.test(l)) {
        push();
        cur = { lines: [n], text: [l.replace(/^\s*[•●*-]\s*/, "")] };
      } else if (cur && /^\s{2,}\S/.test(l)) {
        cur.lines.push(n);
        cur.text.push(l.trim());
      } else push();
    }
    push();
  }
  return out;
}

