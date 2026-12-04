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
  /** Up to 5 short questions whose answers would make the resume stronger ("Would be stronger with"). */
  questions?: string[];
  why_company: WhySentence[];
}

const cites = {
  type: "array",
  description: "Master lines this text is drawn from. At least one.",
  items: {
    type: "object",
    properties: {
      ref: { type: "string", description: 'e.g. "M2:50-51" or "M3:3.4"' },
      quote: {
        type: "string",
        description: "Words copied exactly from the cited line(s), 4+ words.",
      },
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
    tagline: {
      ...line,
      description:
        "Up to 5 items separated by ' | ', from master taglines or competencies.",
    },
    summary: {
      type: "array",
      description: "3-5 sentences, one per entry.",
      items: line,
    },
    competencies: {
      type: "array",
      description: "3-5 groups, most relevant first.",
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
          scope: {
            ...line,
            description:
              "One-line scope under the header; empty text and no cites to omit.",
          },
          subsections: {
            type: "array",
            items: {
              type: "object",
              properties: {
                heading: {
                  type: "string",
                  description:
                    "Copied as written from a subsection heading in this job's master lines, or empty.",
                },
                bullets: { type: "array", items: line },
              },
              required: ["heading", "bullets"],
              additionalProperties: false,
            },
          },
          compact: { type: "boolean" },
        },
        required: [
          "title",
          "employer",
          "location",
          "dates",
          "header_ref",
          "scope",
          "subsections",
          "compact",
        ],
        additionalProperties: false,
      },
    },
    projects: { type: "array", items: line },
    education: { type: "array", items: line },
    tools: { type: "array", items: line },
    gaps: {
      type: "array",
      description:
        "What the job asks for that no master supports (Not claimed).",
      items: { type: "string" },
    },
    questions: {
      type: "array",
      description:
        "Up to 5 short questions to the person whose answers would strengthen this resume: a missing number, a tool they may have used.",
      items: { type: "string" },
    },
    why_company: {
      type: "array",
      description:
        "'Why this company' answer, 120-180 words, one sentence per entry.",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          jd_quotes: { type: "array", items: { type: "string" } },
          cites,
          motivation: {
            type: "boolean",
            description:
              "True for a sentence about why he wants to join; he edits these.",
          },
        },
        required: ["text", "jd_quotes", "cites", "motivation"],
        additionalProperties: false,
      },
    },
  },
  required: [
    "tagline",
    "summary",
    "competencies",
    "experience",
    "projects",
    "education",
    "tools",
    "gaps",
    "questions",
    "why_company",
  ],
  additionalProperties: false,
} as const;

/** Light shape check for parsed JSON (the API enforces the schema; mocks and imports don't). */
export function isTailoredOutput(x: unknown): x is TailoredOutput {
  return (
    !!(x as { tagline?: unknown } | null)?.tagline && matches(TAILOR_SCHEMA, x)
  );
}

type Node = {
  type?: string;
  properties?: { readonly [k: string]: Node };
  required?: readonly string[];
  items?: Node;
};

/** Checks type, required keys and nested shapes against the schema. The model no longer gets it as a hard format, so the reply must be checked here. */
function matches(schema: Node, x: unknown): boolean {
  switch (schema.type) {
    case "string":
      return typeof x === "string";
    case "boolean":
      return typeof x === "boolean";
    case "number":
    case "integer":
      return typeof x === "number";
    case "array":
      return (
        Array.isArray(x) &&
        (!schema.items || x.every((v) => matches(schema.items!, v)))
      );
    case "object": {
      if (!x || typeof x !== "object" || Array.isArray(x)) return false;
      const o = x as Record<string, unknown>;
      return (
        (schema.required ?? []).every((k) => k in o) &&
        Object.entries(schema.properties ?? {}).every(
          ([k, s]) => !(k in o) || matches(s, o[k]),
        )
      );
    }
    default:
      return true;
  }
}

/** Every resume line with a path, in reading order (why_company excluded). */
export function resumeLines(
  o: TailoredOutput,
): { path: string; section: string; line: Line }[] {
  const out: { path: string; section: string; line: Line }[] = [];
  out.push({ path: "tagline", section: "tagline", line: o.tagline });
  o.summary.forEach((l, i) =>
    out.push({ path: `summary[${i}]`, section: "summary", line: l }),
  );
  o.competencies.forEach((g, i) =>
    out.push({
      path: `competencies[${i}]`,
      section: "competencies",
      line: { text: `${g.group}: ${g.items.join(" | ")}`, cites: g.cites },
    }),
  );
  o.experience.forEach((r, i) => {
    if (r.scope.text.trim())
      out.push({
        path: `experience[${i}].scope`,
        section: "experience",
        line: r.scope,
      });
    r.subsections.forEach((s, j) =>
      s.bullets.forEach((b, k) =>
        out.push({
          path: `experience[${i}].subsections[${j}].bullets[${k}]`,
          section: "experience",
          line: b,
        }),
      ),
    );
  });
  o.projects.forEach((l, i) =>
    out.push({ path: `projects[${i}]`, section: "projects", line: l }),
  );
  o.education.forEach((l, i) =>
    out.push({ path: `education[${i}]`, section: "education", line: l }),
  );
  o.tools.forEach((l, i) =>
    out.push({ path: `tools[${i}]`, section: "tools", line: l }),
  );
  return out;
}

/** The schema is too big for Claude's grammar compiler and Gemini batch ignores it, so the prompt carries it and isTailoredOutput checks the reply. */
export const TAILOR_SHAPE = `Reply with only one JSON object (no prose, no code fence) that matches this JSON Schema:\n${JSON.stringify(TAILOR_SCHEMA)}`;

/** Parses a JSON reply, tolerating a ```json fence around it. Throws on bad JSON. */
export function parseJsonReply(text: string): unknown {
  return JSON.parse(
    text
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, ""),
  );
}
