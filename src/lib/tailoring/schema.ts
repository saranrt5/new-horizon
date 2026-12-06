/**
 * What the model returns for one role. Every resume line carries `cites`:
 * references to master lines plus a verbatim quote from them. The JSON schema
 * is sent as the structured-output format, so a reply that omits citations
 * cannot be produced; validate.ts then checks that each citation is real.
 */

export interface Cite {
  /** "M2:50-51" (line or line range) or "M3:3.4" (line id). */
  ref: string;
  /** Words copied exactly from the cited line(s). */
  quote: string;
}

export interface Line {
  text: string;
  cites: Cite[];
}

export interface CompetencyGroup {
  group: string;
  /** Each item must appear in the cited lines. */
  items: string[];
  cites: Cite[];
}

export interface Subsection {
  /** e.g. "ASDA Payments & Fraud"; empty for bullets directly under the role. */
  heading: string;
  bullets: Line[];
}

export interface Role {
  /** Exactly as in the preferred master's role header. */
  title: string;
  employer: string;
  location: string;
  dates: string;
  /** Reference to that header, e.g. "M2:36-37". */
  header_ref: string;
  /** Optional one-line scope under the header (empty text to omit). */
  scope: Line;
  subsections: Subsection[];
  /** Older roles: render as one line ("title, employer, dates: first bullet"). */
  compact: boolean;
}

export interface WhySentence {
  text: string;
  /** Words copied exactly from the job description. */
  jd_quotes: string[];
  cites: Cite[];
  /** A sentence about why he would want to join: his to rewrite in his own words before sending. */
  motivation: boolean;
}

export interface TailoredOutput {
  tagline: Line;
  summary: Line[];
  competencies: CompetencyGroup[];
  experience: Role[];
  projects: Line[];
  education: Line[];
  tools: Line[];
  /** Job asks that no master supports. Never written into the resume. */
  gaps: string[];
  /** Up to 3 precise questions, each tied to a remaining gap ("Would be stronger with"). */
  questions?: string[];
  why_company: WhySentence[];
  /** Before/after review against a frozen scorecard. Optional: older resumes and mocks have none. */
  assessment?: Assessment;
  /** Section H, added by the app after it renders the PDF (the model never writes it). */
  layout?: LayoutAudit;
}

/** Section H: the rendered PDF checked against the 3B layout spec and the 2.5-page target. */
export interface LayoutAudit {
  /** e.g. 2.5 = two full pages and page 3 half full. */
  pages: number;
  /** How full the last page is, 0-1. */
  lastPageFill: number;
  checks: { item: string; pass: boolean; note: string }[];
}

/** Section G: one row per content-strengthening area (3A). */
export interface ContentPlanRow {
  area: string;
  weak_in_original: string;
  changed: string;
  would_strengthen: string;
}

/** Share of a criterion's weight earned: 0 none, 25 named only, 50 adjacent example, 75 direct at scope, 100 full. */
export type Credit = 0 | 25 | 50 | 75 | 100;

export interface Criterion {
  name: string;
  /** Points out of 90; all criteria sum to 90. */
  weight: number;
  must_have: boolean;
  before: Credit;
  before_evidence: string;
  after: Credit;
  after_evidence: string;
  /** The after score rests on a fact from a supplementary master, not better writing. */
  new_from_notes: boolean;
}

export interface ReadabilityCheck {
  check: string;
  /** 0-2 each; five checks make the 10 readability points. */
  before: number;
  after: number;
}

export type KeywordStatus = "demonstrated" | "different_words" | "in_notes" | "missing";

export interface Keyword {
  term: string;
  importance: string;
  before: KeywordStatus;
  after: KeywordStatus;
  evidence: string;
}

export interface RedFlag {
  concern: string;
  evidence: string;
  why_it_matters: string;
  resolution: string;
  status: "resolved" | "reduced" | "open";
}

export interface Assessment {
  /** One sentence: what this PM is hired to do, for whom, at what scope and level. */
  hiring_goal: string;
  /** Explicit eligibility requirements the resume leaves unconfirmed. */
  eligibility: string[];
  criteria: Criterion[];
  readability: ReadabilityCheck[];
  keywords: Keyword[];
  still_missing: string[];
  red_flags: RedFlag[];
  new_concerns: string[];
  biggest_reason: string;
  skim: { qualified_for: string; remembered: string[] };
  /** Section G (prompt v2). Optional: resumes before v2 have none. */
  content_plan?: ContentPlanRow[];
}

const cites = {
  type: "array",
  description: "Master lines this text is drawn from. At least one.",
  items: {
    type: "object",
    properties: {
      ref: { type: "string", description: 'e.g. "M2:50-51" or "M3:3.4"' },
      quote: { type: "string", description: "Words copied exactly from the cited line(s), 4+ words." },
    },
    required: ["ref", "quote"],
    additionalProperties: false,
  },
} as const;

const line = {
  type: "object",
  properties: { text: { type: "string" }, cites },
  required: ["text", "cites"],
  additionalProperties: false,
} as const;

export const TAILOR_SCHEMA = {
  type: "object",
  properties: {
    tagline: { ...line, description: "Headline under the name: his own title from a master role header, then the target role family in the posting's words, e.g. 'Senior Product Manager, Payments Platform'." },
    summary: { type: "array", description: "3-5 sentences, one per entry.", items: line },
    competencies: {
      type: "array",
      description: "2-3 groups, most relevant first (Core Skills is 3-4 lines with tools).",
      items: {
        type: "object",
        properties: {
          group: { type: "string" },
          items: { type: "array", items: { type: "string" } },
          cites,
        },
        required: ["group", "items", "cites"],
        additionalProperties: false,
      },
    },
    experience: {
      type: "array",
      description: "Every role in the preferred master, newest first.",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          employer: { type: "string" },
          location: { type: "string" },
          dates: { type: "string" },
          header_ref: { type: "string" },
          scope: { ...line, description: "One-line scope under the header; empty text and no cites to omit." },
          subsections: {
            type: "array",
            items: {
              type: "object",
              properties: { heading: { type: "string", description: "Copied as written from a subsection heading in this job's master lines, or empty." }, bullets: { type: "array", items: line } },
              required: ["heading", "bullets"],
              additionalProperties: false,
            },
          },
          compact: { type: "boolean" },
        },
        required: ["title", "employer", "location", "dates", "header_ref", "scope", "subsections", "compact"],
        additionalProperties: false,
      },
    },
    projects: { type: "array", items: line },
    education: { type: "array", items: line },
    tools: { type: "array", description: "At most 1 line; shown as the last Core Skills line.", items: line },
    gaps: { type: "array", description: "What the job asks for that no master supports (Not claimed).", items: { type: "string" } },
    questions: {
      type: "array",
      description: "Up to 3 precise questions to the person, each naming the remaining gap it would close.",
      items: { type: "string" },
    },
    assessment: {
      type: "object",
      description: "Scorecard review: original (preferred master alone) vs this rewrite.",
      properties: {
        hiring_goal: { type: "string" },
        eligibility: { type: "array", items: { type: "string" } },
        criteria: {
          type: "array",
          description: "5-8 criteria from the job post; weights sum to 90.",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              weight: { type: "integer" },
              must_have: { type: "boolean" },
              before: { type: "integer", enum: [0, 25, 50, 75, 100] },
              before_evidence: { type: "string" },
              after: { type: "integer", enum: [0, 25, 50, 75, 100] },
              after_evidence: { type: "string" },
              new_from_notes: { type: "boolean" },
            },
            required: ["name", "weight", "must_have", "before", "before_evidence", "after", "after_evidence", "new_from_notes"],
            additionalProperties: false,
          },
        },
        readability: {
          type: "array",
          description: "Exactly 5 checks, 0-2 points each, before and after.",
          items: {
            type: "object",
            properties: { check: { type: "string" }, before: { type: "integer" }, after: { type: "integer" } },
            required: ["check", "before", "after"],
            additionalProperties: false,
          },
        },
        keywords: {
          type: "array",
          description: "Up to 5 most important posting terms.",
          items: {
            type: "object",
            properties: {
              term: { type: "string" },
              importance: { type: "string" },
              before: { type: "string", enum: ["demonstrated", "different_words", "in_notes", "missing"] },
              after: { type: "string", enum: ["demonstrated", "different_words", "in_notes", "missing"] },
              evidence: { type: "string" },
            },
            required: ["term", "importance", "before", "after", "evidence"],
            additionalProperties: false,
          },
        },
        still_missing: { type: "array", items: { type: "string" } },
        red_flags: {
          type: "array",
          description: "Up to 3, most serious first.",
          items: {
            type: "object",
            properties: {
              concern: { type: "string" },
              evidence: { type: "string" },
              why_it_matters: { type: "string" },
              resolution: { type: "string" },
              status: { type: "string", enum: ["resolved", "reduced", "open"] },
            },
            required: ["concern", "evidence", "why_it_matters", "resolution", "status"],
            additionalProperties: false,
          },
        },
        new_concerns: { type: "array", items: { type: "string" } },
        biggest_reason: { type: "string" },
        content_plan: {
          type: "array",
          description: "Section G: exactly 7 rows, one per 3A area in order.",
          items: {
            type: "object",
            properties: {
              area: { type: "string" },
              weak_in_original: { type: "string" },
              changed: { type: "string" },
              would_strengthen: { type: "string" },
            },
            required: ["area", "weak_in_original", "changed", "would_strengthen"],
            additionalProperties: false,
          },
        },
        skim: {
          type: "object",
          properties: { qualified_for: { type: "string" }, remembered: { type: "array", items: { type: "string" } } },
          required: ["qualified_for", "remembered"],
          additionalProperties: false,
        },
      },
      required: ["hiring_goal", "eligibility", "criteria", "readability", "keywords", "still_missing", "red_flags", "new_concerns", "biggest_reason", "skim"],
      additionalProperties: false,
    },
    why_company: {
      type: "array",
      description: "'Why this company' answer, 120-180 words, one sentence per entry.",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          jd_quotes: { type: "array", items: { type: "string" } },
          cites,
          motivation: { type: "boolean", description: "True for a sentence about why he wants to join; he edits these." },
        },
        required: ["text", "jd_quotes", "cites", "motivation"],
        additionalProperties: false,
      },
    },
  },
  required: ["tagline", "summary", "competencies", "experience", "projects", "education", "tools", "gaps", "questions", "why_company"],
  additionalProperties: false,
} as const;

/** Light shape check for parsed JSON (the API enforces the schema; mocks and imports don't). */
export function isTailoredOutput(x: unknown): x is TailoredOutput {
  return !!(x as { tagline?: unknown } | null)?.tagline && matches(TAILOR_SCHEMA, x);
}

type Node = { type?: string; properties?: { readonly [k: string]: Node }; required?: readonly string[]; items?: Node };

/** Checks types, required keys and nested shapes against the schema: the model no longer gets it as a hard format. */
function matches(schema: Node, x: unknown): boolean {
  if (schema.type === "string") return typeof x === "string";
  if (schema.type === "boolean") return typeof x === "boolean";
  if (schema.type === "integer") return Number.isInteger(x);
  if (schema.type === "array") return Array.isArray(x) && (!schema.items || x.every((v) => matches(schema.items!, v)));
  if (schema.type !== "object") return true;
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const o = x as Record<string, unknown>;
  return (schema.required ?? []).every((k) => k in o) && Object.entries(schema.properties ?? {}).every(([k, s]) => !(k in o) || matches(s, o[k]));
}

/** Scores out of 100: criteria weight x credit, plus readability points. Computed here, never trusted from the model. */
export function assessmentTotals(a: Assessment): { before: number; after: number; change: number } {
  const sum = (k: "before" | "after") =>
    a.criteria.reduce((s, c) => s + (c.weight * c[k]) / 100, 0) + a.readability.reduce((s, r) => s + r[k], 0);
  const before = Math.round(sum("before"));
  const after = Math.round(sum("after"));
  return { before, after, change: after - before };
}

/** Every resume line with a path, in reading order (why_company excluded). */
export function resumeLines(o: TailoredOutput): { path: string; section: string; line: Line }[] {
  const out: { path: string; section: string; line: Line }[] = [];
  out.push({ path: "tagline", section: "tagline", line: o.tagline });
  o.summary.forEach((l, i) => out.push({ path: `summary[${i}]`, section: "summary", line: l }));
  o.competencies.forEach((g, i) =>
    out.push({ path: `competencies[${i}]`, section: "competencies", line: { text: `${g.group}: ${g.items.join(" | ")}`, cites: g.cites } }),
  );
  o.experience.forEach((r, i) => {
    if (r.scope.text.trim()) out.push({ path: `experience[${i}].scope`, section: "experience", line: r.scope });
    r.subsections.forEach((s, j) =>
      s.bullets.forEach((b, k) =>
        out.push({ path: `experience[${i}].subsections[${j}].bullets[${k}]`, section: "experience", line: b }),
      ),
    );
  });
  o.projects.forEach((l, i) => out.push({ path: `projects[${i}]`, section: "projects", line: l }));
  o.education.forEach((l, i) => out.push({ path: `education[${i}]`, section: "education", line: l }));
  o.tools.forEach((l, i) => out.push({ path: `tools[${i}]`, section: "tools", line: l }));
  return out;
}

/** The schema is too big for Claude's grammar compiler and Gemini batch ignores it, so the prompt carries it and isTailoredOutput checks the reply. */
export const TAILOR_SHAPE = `Reply with only one JSON object (no prose, no code fence) that matches this JSON Schema:\n${JSON.stringify(TAILOR_SCHEMA)}`;

/** Parses a JSON reply, tolerating a ```json fence around it. Throws on bad JSON. */
export function parseJsonReply(text: string): unknown {
  return JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
}
