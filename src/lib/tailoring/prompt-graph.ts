/**
 * The tailoring prompt as an outline (a small graph): one node per markdown heading, edges for parent/child and for
 * cross-references ("see 3C", "the 3B spec"). Compiled once when the prompt is saved and stored with it; tailoring
 * reads the stored text and never re-parses. Compiling saves tokens three ways:
 *  - sections Saran switches off are left out (the outline warns which other sections still refer to them),
 *  - emphasis markers and repeated whitespace are dropped (no change in meaning),
 *  - the result is byte-identical run to run, so every provider serves it from its prompt cache.
 * The reply format (TAILOR_SHAPE) is not part of it: the app's parser and fact check depend on it.
 */
import { createHash } from "node:crypto";
import { estimateTokens } from "../discovery/scorer";
import { RULES, TAILOR_PROMPT_VERSION } from "./prompt";

/** The built-in prompt, with its two plain-text section titles made headings so the outline can find them. */
export const DEFAULT_PROMPT = RULES.replace(/^Hard rules$/m, "## Hard rules").replace(/^How to answer the brief in this app$/m, "## How to answer the brief in this app");
export const MAX_PROMPT_CHARS = 60_000;

export interface PromptSection {
  id: string; // "s3": stable for one body
  title: string;
  level: number;
  parent: string | null;
  /** Short code a section is cited by, e.g. "3B". */
  key: string | null;
  tokens: number;
  /** Sections whose text cites this one (by key). */
  refsFrom: string[];
  included: boolean;
}

export interface CompiledPrompt {
  text: string;
  hash: string;
  version: string;
  rawTokens: number;
  tokens: number;
  sections: PromptSection[];
}

const HEADING = /^(#{1,4})\s+(.+?)\s*$/;
const KEY = /^(\d+[A-Z]?)\./; // "3B. Borders…" -> 3B, "1. Build…" -> 1

interface Block {
  section: PromptSection;
  lines: string[];
}

function outline(body: string): { preamble: string[]; blocks: Block[] } {
  const preamble: string[] = [];
  const blocks: Block[] = [];
  const stack: PromptSection[] = [];
  for (const line of body.replace(/\r\n?/g, "\n").split("\n")) {
    const h = HEADING.exec(line);
    if (!h) {
      (blocks.at(-1)?.lines ?? preamble).push(line);
      continue;
    }
    const level = h[1].length;
    const title = h[2].replace(/\*\*/g, "");
    while (stack.length && stack.at(-1)!.level >= level) stack.pop();
    const section: PromptSection = { id: `s${blocks.length + 1}`, title, level, parent: stack.at(-1)?.id ?? null, key: KEY.exec(title)?.[1] ?? null, tokens: 0, refsFrom: [], included: true };
    stack.push(section);
    blocks.push({ section, lines: [line] });
  }
  return { preamble, blocks };
}

/** Same meaning, fewer tokens: no bold/italic markers, single spaces, no trailing spaces, at most one blank line. */
export function compact(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:]|$)/gm, "$1$2")
    .replace(/[ \t]+/g, " ")
    .replace(/ +$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Builds the outline and the text to send. `excluded` holds section titles (titles survive edits better than ids). */
export function compilePrompt(body: string, excluded: string[] = []): CompiledPrompt {
  const { preamble, blocks } = outline(body);
  const off = new Set(excluded);
  // A section is left out when it or any parent is switched off.
  const byId = new Map(blocks.map((b) => [b.section.id, b.section]));
  for (const b of blocks) {
    let s: PromptSection | undefined = b.section;
    while (s) {
      if (off.has(s.title)) b.section.included = false;
      s = s.parent ? byId.get(s.parent) : undefined;
    }
    b.section.tokens = estimateTokens(compact(b.lines.join("\n")));
  }
  for (const target of blocks.filter((b) => b.section.key && /[A-Z]/.test(b.section.key))) {
    const cite = new RegExp(`\\b${target.section.key}\\b`);
    for (const from of blocks) {
      if (from !== target && from.section.parent !== target.section.id && cite.test(from.lines.slice(1).join("\n"))) target.section.refsFrom.push(from.section.id);
    }
  }
  const text = compact([...preamble, ...blocks.filter((b) => b.section.included).flatMap((b) => b.lines)].join("\n"));
  const hash = createHash("sha256").update(text).digest("hex");
  const builtIn = body === DEFAULT_PROMPT && excluded.length === 0;
  return {
    text,
    hash,
    version: builtIn ? TAILOR_PROMPT_VERSION : `tailor-v5.1-custom-${hash.slice(0, 10)}`,
    rawTokens: estimateTokens(body),
    tokens: estimateTokens(text),
    sections: blocks.map((b) => b.section),
  };
}

let builtIn: CompiledPrompt | null = null;
/** The built-in prompt, compiled once per process. */
export const defaultPrompt = () => (builtIn ??= compilePrompt(DEFAULT_PROMPT));

/** Sections to switch off on save: only those shown with a box that was unticked. A heading added or renamed in the text has no box yet, so it is sent. */
export function excludedSections(titles: string[], shown: Set<string>, send: Set<string>): string[] {
  return titles.filter((t) => shown.has(t) && !send.has(t)).slice(0, 100);
}
