/**
 * Reads a pilot-format tailored resume (markdown with "{M2:50-51, M3.4}" tags
 * at the end of each line) into a TailoredOutput, so the pilot resumes can be
 * run through the same grounding checks. Pilot tags carry no quotes, so each
 * citation's quote is filled with the cited line text itself.
 */
import type { Cite, Line, Role, TailoredOutput } from "./schema";
import { resolveRef, type SourceBank } from "./sources";

const TAG = /\s*\{([^{}]*)\}\s*$/;

export function normaliseRef(raw: string): string {
  const r = raw.trim().replace(/^(M[12])-only:/, "$1:");
  const m3 = r.match(/^M3[.:](?:3\.)?(\d+)$/); // "M3.4", "M3:4", "M3:3.4"
  if (m3) return `M3:3.${m3[1]}`;
  return r;
}

function splitTag(bank: SourceBank, s: string): Line {
  const m = s.match(TAG);
  const text = (m ? s.slice(0, m.index) : s).trim();
  const cites: Cite[] = m
    ? m[1]
        .split(",")
        .map((x) => normaliseRef(x))
        .filter(Boolean)
        .map((ref) => ({ ref, quote: resolveRef(bank, ref)?.text ?? "" }))
    : [];
  return { text, cites };
}

const empty = (): Line => ({ text: "", cites: [] });

export function importPilotMarkdown(bank: SourceBank, md: string): TailoredOutput {
  const out: TailoredOutput = {
    tagline: empty(), summary: [], competencies: [], experience: [], projects: [], education: [], tools: [], gaps: [], why_company: [],
  };
  const lines = md.split(/\r?\n/);
  let section = "";
  let role: Role | null = null;
  let notes = false;
  lines.forEach((raw, i) => {
    const l = raw.trim();
    if (!l) return;
    if (l === "---") {
      notes = true;
      return;
    }
    if (notes) {
      const g = l.match(/^- Gaps[^:]*:\s*(.+)$/i);
      if (g && !/count/i.test(l)) {
        out.gaps = g[1].split(/;\s*(?:\(\d+\)\s*)?|\(\d+\)\s*/).map((x) => x.trim()).filter(Boolean);
      }
      return;
    }
    if (i === 1) {
      out.tagline = splitTag(bank, l);
      return;
    }
    if (l.startsWith("# ")) return;
    if (l.startsWith("## ")) {
      section = l.slice(3).toUpperCase();
      return;
    }
    if (section.startsWith("PROFESSIONAL SUMMARY")) out.summary.push(splitTag(bank, l));
    else if (section.startsWith("CORE COMPETENCIES")) {
      const line = splitTag(bank, l);
      const m = line.text.match(/^\*\*(.+?):\*\*\s*(.+)$/);
      if (m) out.competencies.push({ group: m[1], items: m[2].split("|").map((x) => x.trim()), cites: line.cites });
    } else if (section.startsWith("PROFESSIONAL EXPERIENCE")) {
      if (l.startsWith("### ")) {
        const [title = "", employer = "", location = "", dates = ""] = l.slice(4).split("|").map((x) => x.trim());
        role = { title, employer, location, dates, header_ref: "", scope: empty(), subsections: [{ heading: "", bullets: [] }], compact: false };
        out.experience.push(role);
      } else if (role && l.startsWith("#### ")) {
        role.subsections.push({ heading: l.slice(5).trim(), bullets: [] });
      } else if (role && l.startsWith("- ")) {
        role.subsections[role.subsections.length - 1].bullets.push(splitTag(bank, l.slice(2)));
      } else if (role) {
        role.scope = splitTag(bank, l);
      }
    } else {
      const line = splitTag(bank, l.replace(/^- /, ""));
      if (section.startsWith("EDUCATION")) out.education.push(line);
      else if (section.startsWith("TOOLS")) out.tools.push(line);
      else if (section.startsWith("INDEPENDENT")) out.projects.push(line);
    }
  });
  for (const r of out.experience) r.subsections = r.subsections.filter((s) => s.bullets.length > 0);
  return out;
}
