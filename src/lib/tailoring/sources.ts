/**
 * The source bank: the resume template plus up to three master resumes, as
 * numbered lines. Tailoring may only quote from these lines, and every line of
 * a tailored resume cites the lines it came from (e.g. "M2:50-51", "M3:3.4").
 *
 * Master text is the plain text extracted from each master (PDF -> text keeps
 * the PDF's line wrapping, so one bullet can span two lines: cite a range).
 */

export type MasterId = `M${1 | 2 | 3}`;

export interface MasterInput {
  slot: 1 | 2 | 3;
  label?: string | null;
  text: string;
  /** Lower wins when masters disagree (approved rule: master 2 = 1). */
  precedence: number;
  /** Facts found only in this master are flagged for the user to confirm (master 1). */
  flagSoleFacts?: boolean;
  /** Lines from this master never carry numbers (master 3: confirmed facts, no numbers). */
  noNumbers?: boolean;
}

export interface Master extends Required<Omit<MasterInput, "label">> {
  id: MasterId;
  label: string | null;
  /** 1-based line number -> raw line. */
  lines: string[];
  /** Line ids like "3.4" -> line text (masters written as "3.4 Some fact."). */
  ids: Map<string, string>;
}

export interface RoleHeader {
  title: string;
  employer: string;
  dates: string;
  location: string;
  /** e.g. "M2:36-37" */
  ref: string;
}

export interface Template {
  name: string;
  contactLine: string;
  /** Section order of the rendered resume. */
  sections: readonly string[];
  maxPages: number;
  fileName: string;
}

export interface SourceBank {
  masters: Master[];
  /** The master whose wording wins conflicts (lowest precedence). */
  preferred: Master;
  template: Template;
  /** Every role in the preferred master, in order. Each must appear in a tailored resume. */
  roles: RoleHeader[];
}

/** Uploaded files always use this generic name (Saran, 2026-12-01): never the company name. */
export const RESUME_FILE_NAME = "Saran_Ravindranath_Resume.pdf";

export const SECTIONS = [
  "Professional Summary",
  "Core Competencies",
  "Professional Experience",
  "Independent Projects",
  "Education & Certifications",
  "Tools & Technologies",
] as const;

/** Whitespace-normalised text, with PDF hyphen wraps ("in-\n store") joined. */
export function norm(s: string): string {
  return s
    .replace(/[​­]/g, "")
    .replace(/[●•]/g, " ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

const ID_LINE = /^(\d+\.\d+)\s+(.+)$/;
const ROLE_LINE = /^(\S.*?)\s+\|\s+(.+?)\s{2,}([A-Z][a-z]{2} \d{4} - (?:Present|[A-Z][a-z]{2} \d{4}))\s*$/;

/** "(Q5)" / "(Q13; do not name ...)" are notes about the answer, not part of the fact. */
export const stripNotes = (l: string) => l.replace(/\s*\(Q\d+\b[^)]*\)/g, "").trim();

export function parseMaster(input: MasterInput): Master {
  const lines = input.text.replace(/\r\n?/g, "\n").replace(/\f/g, "").split("\n");
  const ids = new Map<string, string>();
  for (const l of lines) {
    const m = l.trim().match(ID_LINE);
    if (m) ids.set(m[1], stripNotes(m[2]));
  }
  return {
    id: `M${input.slot}` as MasterId,
    slot: input.slot,
    label: input.label ?? null,
    text: input.text,
    precedence: input.precedence,
    flagSoleFacts: input.flagSoleFacts ?? false,
    noNumbers: input.noNumbers ?? false,
    lines,
    ids,
  };
}

/** Role headers ("Title | Employer      Mon YYYY - Mon YYYY", location on the next line). */
export function parseRoles(m: Master): RoleHeader[] {
  const out: RoleHeader[] = [];
  m.lines.forEach((line, i) => {
    const r = line.match(ROLE_LINE);
    if (!r) return;
    const next = (m.lines[i + 1] ?? "").trim();
    out.push({ title: r[1].trim(), employer: r[2].trim(), dates: r[3], location: next, ref: `${m.id}:${i + 1}-${i + 2}` });
  });
  return out;
}

/** The template sets layout only. Name = first non-empty line; contact = first line with an email. */
export function parseTemplate(text: string): Template {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const name = lines[0] ?? "";
  const contactLine = lines.find((l) => /@/.test(l)) ?? "";
  if (!name || !contactLine) throw new Error("template needs a name line and a contact line with an email");
  return { name: norm(name), contactLine: norm(contactLine), sections: SECTIONS, maxPages: 3, fileName: RESUME_FILE_NAME };
}

/** Product jobs lead with the master whose current title is a product title; program/TPM jobs with the program one (Saran, 2026-12-11). */
export type Track = "product" | "program";
export const trackFor = (jobTitle: string): Track => (/program|\btpm\b/i.test(jobTitle) && !/product/i.test(jobTitle) ? "program" : "product");
const TRACK_TITLE: Record<Track, RegExp> = { product: /product/i, program: /program/i };

/** The slot that leads a job on this track: first master (by precedence) whose newest role header matches, else the precedence winner. */
export function leadSlot(masters: MasterInput[], track: Track): number | undefined {
  const parsed = masters.map(parseMaster).sort((a, b) => a.precedence - b.precedence);
  return parsed.find((m) => TRACK_TITLE[track].test(parseRoles(m)[0]?.title ?? ""))?.slot ?? parsed[0]?.slot;
}

/**
 * `lead`: the slot whose role headers become the resume's jobs and whose wording wins. Default: lowest precedence.
 * The lead master is his own resume, so its numbers are his to use even when the slot is normally "no numbers".
 */
export function buildBank(templateText: string, masters: MasterInput[], lead?: number): SourceBank {
  if (masters.length === 0) throw new Error("at least one master resume is needed");
  if (masters.length > 3) throw new Error("no more than 3 master resumes");
  const parsed = masters.map(parseMaster).sort((a, b) => a.precedence - b.precedence);
  const preferred = parsed.find((m) => m.slot === lead) ?? parsed[0];
  preferred.noNumbers = false;
  return { masters: [preferred, ...parsed.filter((m) => m !== preferred)], preferred, template: parseTemplate(templateText), roles: parseRoles(preferred) };
}

/** Collect: rebuild the bank the job was sent with, from the jobs the model wrote (each lead has its own role headers). */
export function bankForOutput(templateText: string, masters: MasterInput[], firstRole?: { title: string; employer: string }): SourceBank {
  for (const m of masters) {
    const b = buildBank(templateText, masters, m.slot);
    if (firstRole && b.roles.some((r) => norm(r.title) === norm(firstRole.title) && norm(r.employer) === norm(firstRole.employer))) return b;
  }
  return buildBank(templateText, masters);
}

// ---------------------------------------------------------------------------
// Citations
// ---------------------------------------------------------------------------

export interface ParsedRef {
  master: MasterId;
  /** "50", "50-51" or "3.4" */
  loc: string;
}

const REF = /^(M[123]):(\d+(?:-\d+)?|\d+\.\d+)$/;

export function parseRef(ref: string): ParsedRef | null {
  const m = ref.replace(/\s+/g, "").match(REF);
  return m ? { master: m[1] as MasterId, loc: m[2] } : null;
}

/** Most lines a single citation may span (a bullet wraps over 2-3 PDF lines; a summary over ~10). */
export const MAX_RANGE = 12;

/** The normalised text a reference points at, or null if it points nowhere. */
export function resolveRef(bank: SourceBank, ref: string): { master: Master; text: string } | null {
  const p = parseRef(ref);
  if (!p) return null;
  const master = bank.masters.find((m) => m.id === p.master);
  if (!master) return null;
  if (/^\d+\.\d+$/.test(p.loc)) {
    const t = master.ids.get(p.loc);
    return t ? { master, text: norm(t) } : null;
  }
  const [a, b = a] = p.loc.split("-").map(Number);
  if (a < 1 || b < a || b > master.lines.length || b - a + 1 > MAX_RANGE) return null;
  const text = norm(master.lines.slice(a - 1, b).join("\n"));
  return text ? { master, text } : null;
}

/** True when `quote` appears in `source` (both normalised; hyphen wraps tolerated). */
export function quoteIn(quote: string, source: string): boolean {
  const q = norm(quote).toLowerCase();
  if (q.length === 0) return false;
  const s = norm(source).toLowerCase();
  return s.includes(q) || s.replace(/- /g, "-").includes(q) || s.replace(/- /g, "").includes(q);
}

/** Masters as numbered lines for the prompt (the model cites these numbers). */
export function bankForPrompt(bank: SourceBank): string {
  return bank.masters
    .map((m) => {
      const role =
        m === bank.preferred
          ? "preferred wording: wins when masters disagree"
          : m.flagSoleFacts
            ? "long form: facts found only here are flagged for confirmation"
            : m.noNumbers
              ? "confirmed facts: never add numbers, vendors or team sizes; cite by line id"
              : "additional master";
      const body = m.lines.map((l, i) => `${String(i + 1).padStart(4)}\t${l}`).join("\n");
      return `=== ${m.id}${m.label ? ` (${m.label})` : ""}: ${role} ===\n${body}`;
    })
    .join("\n\n");
}

// ---------------------------------------------------------------------------
// Role sections: which lines of a master belong to which job
// ---------------------------------------------------------------------------

const DATE_RANGE = /([A-Z][a-z]{2} \d{4} - (?:Present|[A-Z][a-z]{2} \d{4}))\s*$/;
const SECTION_HEADING = /^[A-Z][A-Z &]{5,}$/;

export interface Section {
  dates: string;
  /** 1-based, inclusive. */
  from: number;
  to: number;
}

/**
 * Each job's lines in a line-numbered master, found by its date range: a role
 * header either ends with the dates ("Title | Employer   Sep 2021 - Present")
 * or sits on the line above them ("Location | Sep 2021 - Present").
 */
export function roleSections(m: Master): Section[] {
  const starts: { dates: string; header: number }[] = [];
  m.lines.forEach((l, i) => {
    const d = l.trim().match(DATE_RANGE);
    if (!d || !/\|/.test(l)) return;
    const n = i + 1;
    starts.push({ dates: d[1], header: ROLE_LINE.test(l) ? n : n - 1 });
  });
  return starts.map((s, i) => {
    let to = (starts[i + 1]?.header ?? m.lines.length + 1) - 1;
    if (i === starts.length - 1) {
      for (let n = s.header + 1; n <= m.lines.length; n++) {
        if (SECTION_HEADING.test(m.lines[n - 1].trim())) {
          to = n - 1;
          break;
        }
      }
    }
    return { dates: s.dates, from: s.header, to };
  });
}

/** True when `ref` (a line or range) lies inside the section of the job with these dates. */
export function refInRole(bank: SourceBank, ref: string, dates: string): boolean | null {
  const p = parseRef(ref);
  if (!p) return null;
  const m = bank.masters.find((x) => x.id === p.master);
  if (!m) return null;
  if (/^\d+\.\d+$/.test(p.loc)) return null; // id-cited lines carry no job; caller decides
  const [a, b = a] = p.loc.split("-").map(Number);
  const s = roleSections(m).find((x) => norm(x.dates) === norm(dates));
  if (!s) return false;
  return a >= s.from && b <= s.to;
}
