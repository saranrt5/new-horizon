/**
 * Renders a validated TailoredOutput into the template layout: markdown (for
 * review, with or without source tags) and a PDF that must fit the template's
 * page limit (2 pages). Citations never appear in the PDF.
 */
import PDFDocument from "pdfkit";
import { createHash } from "node:crypto";
import type { Line, TailoredOutput } from "./schema";
import type { SourceBank } from "./sources";

const tag = (l: Line, withTags: boolean) => (withTags && l.cites.length ? ` {${l.cites.map((c) => c.ref).join(", ")}}` : "");

export function renderMarkdown(bank: SourceBank, o: TailoredOutput, withTags = true): string {
  const t = bank.template;
  const out: string[] = [`# ${t.name}`, `${o.tagline.text}${tag(o.tagline, withTags)}`, t.contactLine, ""];
  if (o.summary.length) out.push("## PROFESSIONAL SUMMARY", o.summary.map((l) => `${l.text}${tag(l, withTags)}`).join(" "), "");
  if (o.competencies.length) {
    out.push("## CORE COMPETENCIES");
    for (const g of o.competencies) out.push(`**${g.group}:** ${g.items.join(" | ")}${tag({ text: "", cites: g.cites }, withTags)}`);
    out.push("");
  }
  out.push("## PROFESSIONAL EXPERIENCE");
  for (const r of o.experience) {
    const bullets = r.subsections.flatMap((s) => s.bullets);
    if (r.compact) {
      const first = bullets[0];
      out.push(`- **${r.title} | ${r.employer}**, ${r.location}, ${r.dates}${first ? `: ${first.text}${tag(first, withTags)}` : ""}`);
      continue;
    }
    out.push(`### ${r.title} | ${r.employer} | ${r.location} | ${r.dates}`);
    if (r.scope.text.trim()) out.push(`${r.scope.text}${tag(r.scope, withTags)}`);
    for (const s of r.subsections) {
      if (s.heading) out.push(`#### ${s.heading}`);
      for (const b of s.bullets) out.push(`- ${b.text}${tag(b, withTags)}`);
    }
  }
  out.push("");
  const simple = (title: string, lines: Line[]) => {
    if (!lines.length) return;
    out.push(`## ${title}`, ...lines.map((l) => `- ${l.text}${tag(l, withTags)}`), "");
  };
  simple("INDEPENDENT PROJECTS", o.projects);
  simple("EDUCATION & CERTIFICATIONS", o.education);
  simple("TOOLS & TECHNOLOGIES", o.tools);
  return out.join("\n").trimEnd() + "\n";
}

export function whyCompanyText(o: TailoredOutput): string {
  return o.why_company.map((s) => s.text.trim()).join(" ");
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

export interface PdfResult {
  pdf: Buffer;
  pages: number;
  fontSize: number;
  sha256: string;
  fits: boolean;
}

const FONT = "Helvetica";
const BOLD = "Helvetica-Bold";
const ITALIC = "Helvetica-Oblique";
const INK = "#1a1a1a";
const RULE = "#9a9a9a";

/** Standard PDF fonts only cover Latin-1; map the few characters masters use outside it. */
const latin1 = (s: string) =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/[●•]/g, "-")
    .replace(/→/g, "->")
    .replace(/[^\x00-\xff]/g, "");

function draw(bank: SourceBank, o: TailoredOutput, size: number): Promise<{ pdf: Buffer; pages: number }> {
  return new Promise((resolve, reject) => {
    const margin = 40;
    const doc = new PDFDocument({ size: "LETTER", margin, bufferPages: true, info: { Title: `${bank.template.name} - Resume`, Author: bank.template.name } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("error", reject);
    doc.on("end", () => resolve({ pdf: Buffer.concat(chunks), pages: pageCount }));
    const width = doc.page.width - margin * 2;
    const gap = size * 0.35;
    doc.fillColor(INK);

    doc.font(BOLD).fontSize(size + 6).text(latin1(bank.template.name), { align: "center" });
    doc.font(FONT).fontSize(size).text(latin1(o.tagline.text), { align: "center" });
    doc.fontSize(size - 0.5).text(latin1(bank.template.contactLine), { align: "center" });

    const heading = (title: string) => {
      doc.moveDown(0.5);
      doc.font(BOLD).fontSize(size + 1).text(title.toUpperCase());
      const y = doc.y + 1;
      doc.moveTo(margin, y).lineTo(margin + width, y).lineWidth(0.5).strokeColor(RULE).stroke();
      doc.y = y + gap;
      doc.font(FONT).fontSize(size);
    };
    const bullet = (text: string, indent = 10) => {
      doc.font(FONT).fontSize(size).text(`-  ${latin1(text)}`, margin + indent, doc.y, { width: width - indent, indent: 0, paragraphGap: 1 });
      doc.x = margin;
    };

    if (o.summary.length) {
      heading("Professional Summary");
      doc.text(latin1(o.summary.map((l) => l.text).join(" ")), { align: "justify" });
    }
    if (o.competencies.length) {
      heading("Core Competencies");
      for (const g of o.competencies) {
        doc.font(BOLD).text(`${latin1(g.group)}: `, { continued: true }).font(FONT).text(latin1(g.items.join(" | ")), { paragraphGap: 1 });
      }
    }
    heading("Professional Experience");
    const compact = o.experience.filter((r) => r.compact);
    for (const r of o.experience.filter((x) => !x.compact)) {
      const y = doc.y;
      doc.font(BOLD).fontSize(size).text(latin1(`${r.title} | ${r.employer}`), margin, y, { width: width * 0.78 });
      const after = doc.y;
      doc.font(BOLD).text(latin1(r.dates), margin, y, { width, align: "right" });
      doc.y = Math.max(after, doc.y);
      doc.x = margin;
      doc.font(ITALIC).text(latin1(r.location));
      if (r.scope.text.trim()) doc.font(FONT).text(latin1(r.scope.text));
      for (const s of r.subsections) {
        if (s.heading) doc.font(BOLD).fontSize(size - 0.5).text(latin1(s.heading), { paragraphGap: 1 });
        for (const b of s.bullets) bullet(b.text);
      }
      doc.moveDown(0.3);
    }
    if (compact.length) {
      doc.font(BOLD).fontSize(size - 0.5).text("Earlier roles", { paragraphGap: 1 });
      for (const r of compact) {
        const first = r.subsections.flatMap((s) => s.bullets)[0];
        doc.font(BOLD).fontSize(size).text(latin1(`${r.title} | ${r.employer}`), margin + 10, doc.y, { continued: true, width: width - 10 });
        doc.font(FONT).text(latin1(`, ${r.location}, ${r.dates}${first ? `: ${first.text}` : ""}`), { paragraphGap: 1 });
        doc.x = margin;
      }
    }
    const simple = (title: string, lines: Line[]) => {
      if (!lines.length) return;
      heading(title);
      for (const l of lines) bullet(l.text, 0);
    };
    simple("Independent Projects", o.projects);
    simple("Education & Certifications", o.education);
    simple("Tools & Technologies", o.tools);

    const pageCount = doc.bufferedPageRange().count;
    doc.end();
  });
}

/** Renders at the template's size, stepping the font down until it fits the page limit. */
export async function renderPdf(bank: SourceBank, o: TailoredOutput): Promise<PdfResult> {
  let last: { pdf: Buffer; pages: number } | null = null;
  let size = 10;
  for (size of [10, 9.5, 9, 8.5]) {
    last = await draw(bank, o, size);
    if (last.pages <= bank.template.maxPages) break;
  }
  const { pdf, pages } = last!;
  return { pdf, pages, fontSize: size, sha256: createHash("sha256").update(pdf).digest("hex"), fits: pages <= bank.template.maxPages };
}
