/**
 * Renders a validated TailoredOutput into the template layout: markdown (for
 * review, with or without source tags) and a PDF that must fit the template's
 * page limit (2 pages). Citations never appear in the PDF.
 */
import { AlignmentType, BorderStyle, Document, Packer, Paragraph, TabStopType, TextRun } from "docx";
import PDFDocument from "pdfkit";
import { createHash } from "node:crypto";
import type { Line, TailoredOutput } from "./schema";
import type { SourceBank } from "./sources";
import { cutBullets } from "./validate";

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
  if (withTags) out.push(...reviewNotes(bank, o));
  return out.join("\n").trimEnd() + "\n";
}

/** The skill's reply sections, for the review copy only (never in the PDF). */
function reviewNotes(bank: SourceBank, o: TailoredOutput): string[] {
  const list = (title: string, items: string[], none: string) => ["", `## ${title}`, ...(items.length ? items.map((i) => `- ${i}`) : [none])];
  return [
    "",
    "---",
    "",
    "## WHY THIS COMPANY (draft; sentences marked * are yours to rewrite)",
    o.why_company.map((s) => `${s.text.trim()}${s.motivation ? "*" : ""}`).join(" ") || "None drafted.",
    ...list("CUT (master 2 bullets not used)", cutBullets(bank, o), "Nothing cut."),
    ...list("NOT CLAIMED (the job asks, no master supports)", o.gaps, "Nothing."),
    ...list("WOULD BE STRONGER WITH", (o.questions ?? []).slice(0, 3), "Nothing to ask."),
  ];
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

// ---------------------------------------------------------------------------
// Word (.docx): the same content as the PDF, single column, for his own edits.
// shortcut: page count is enforced on the PDF only (no LibreOffice here); the .docx uses the PDF's font size.
// ---------------------------------------------------------------------------

export async function renderDocx(bank: SourceBank, o: TailoredOutput, fontSize = 10): Promise<Buffer> {
  const sz = Math.round(fontSize * 2); // docx sizes are half-points
  const run = (text: string, opts: { bold?: boolean; italics?: boolean; size?: number } = {}) =>
    new TextRun({ text, font: "Calibri", size: opts.size ?? sz, bold: opts.bold, italics: opts.italics });
  const para = (children: TextRun[], opts: { center?: boolean; bullet?: boolean } = {}) =>
    new Paragraph({
      children,
      alignment: opts.center ? AlignmentType.CENTER : undefined,
      bullet: opts.bullet ? { level: 0 } : undefined,
      spacing: { after: 40 },
    });
  const heading = (title: string) =>
    new Paragraph({
      children: [run(title.toUpperCase(), { bold: true, size: sz + 2 })],
      border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: "9A9A9A", space: 1 } },
      spacing: { before: 160, after: 60 },
    });
  const body: Paragraph[] = [
    para([run(bank.template.name, { bold: true, size: sz + 12 })], { center: true }),
    para([run(o.tagline.text)], { center: true }),
    para([run(bank.template.contactLine, { size: sz - 1 })], { center: true }),
  ];
  if (o.summary.length) body.push(heading("Professional Summary"), para([run(o.summary.map((l) => l.text).join(" "))]));
  if (o.competencies.length) {
    body.push(heading("Core Competencies"));
    for (const g of o.competencies) body.push(para([run(`${g.group}: `, { bold: true }), run(g.items.join(" | "))]));
  }
  body.push(heading("Professional Experience"));
  for (const r of o.experience.filter((x) => !x.compact)) {
    body.push(
      new Paragraph({
        children: [run(`${r.title} | ${r.employer}`, { bold: true }), run(`\t${r.dates}`, { bold: true })],
        tabStops: [{ type: TabStopType.RIGHT, position: 10800 }],
        spacing: { before: 80 },
      }),
      para([run(r.location, { italics: true })]),
    );
    if (r.scope.text.trim()) body.push(para([run(r.scope.text)]));
    for (const s of r.subsections) {
      if (s.heading) body.push(para([run(s.heading, { bold: true })]));
      for (const b of s.bullets) body.push(para([run(b.text)], { bullet: true }));
    }
  }
  for (const r of o.experience.filter((x) => x.compact)) {
    const first = r.subsections.flatMap((s) => s.bullets)[0];
    body.push(para([run(`${r.title} | ${r.employer}`, { bold: true }), run(`, ${r.location}, ${r.dates}${first ? `: ${first.text}` : ""}`)]));
  }
  const simple = (title: string, lines: Line[]) => {
    if (lines.length) body.push(heading(title), ...lines.map((l) => para([run(l.text)], { bullet: true })));
  };
  simple("Independent Projects", o.projects);
  simple("Education & Certifications", o.education);
  simple("Tools & Technologies", o.tools);
  const doc = new Document({
    creator: bank.template.name,
    title: `${bank.template.name} - Resume`,
    sections: [{ properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 720, bottom: 720, left: 720, right: 720 } } }, children: body }],
  });
  return Packer.toBuffer(doc);
}

/** Saran_Ravindranath_Resume.pdf -> Saran_Ravindranath_Resume.docx */
export const docxName = (pdfName: string) => pdfName.replace(/\.pdf$/i, ".docx");

