/**
 * Renders a validated TailoredOutput into the template layout: markdown (for
 * review, with or without source tags) and a PDF drawn to the 3B layout spec of
 * prompt v2, aiming at 2.5 pages. Citations never appear in the PDF.
 */
import { AlignmentType, BorderStyle, Document, Packer, Paragraph, TabStopType, TextRun } from "docx";
import PDFDocument from "pdfkit";
import { createHash } from "node:crypto";
import type { LayoutAudit, Line, TailoredOutput } from "./schema";
import type { SourceBank } from "./sources";
import { cutBullets } from "./validate";

const tag = (l: Line, withTags: boolean) => (withTags && l.cites.length ? ` {${l.cites.map((c) => c.ref).join(", ")}}` : "");

export function renderMarkdown(bank: SourceBank, o: TailoredOutput, withTags = true): string {
  const t = bank.template;
  const out: string[] = [`# ${t.name}`, `${o.tagline.text}${tag(o.tagline, withTags)}`, t.contactLine, ""];
  if (o.summary.length) out.push("## SUMMARY", o.summary.map((l) => `${l.text}${tag(l, withTags)}`).join(" "), "");
  if (o.competencies.length) {
    out.push("## CORE SKILLS");
    for (const g of o.competencies) out.push(`**${g.group}:** ${g.items.join(" | ")}${tag({ text: "", cites: g.cites }, withTags)}`);
    for (const l of o.tools) out.push(`**Tools:** ${l.text}${tag(l, withTags)}`);
    out.push("");
  }
  out.push("## EXPERIENCE");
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
  simple("PROJECTS", o.projects);
  simple("EDUCATION & CERTIFICATIONS", o.education);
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
  /** At most 3 pages; a longer resume is sent back to be cut. */
  fits: boolean;
  /** Section H. */
  layout: LayoutAudit;
}

/** 3B spec in points: 0.6" top/bottom, 0.65" left/right, body 10 pt (never shrunk to fit). */
const MARGIN_Y = 43.2;
const MARGIN_X = 46.8;
const BODY = 10;

const FONT = "Helvetica";
const BOLD = "Helvetica-Bold";
const INK = "#1a1a1a";
const RULE = "#9a9a9a";

/** Standard PDF fonts only cover Latin-1; map the few characters masters use outside it. */
const latin1 = (s: string) =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/—/g, "-")
    .replace(/[●•]/g, "-")
    .replace(/→/g, "->")
    .replace(/[^\x00-\xff–]/g, ""); // the en dash is in WinAnsi, so standard fonts draw it

/** One date format on the resume (Saran, 2026-12-06): "Mar 2021 – Present". Masters write "Mar 2021 - Present". */
export const fmtDates = (d: string) => d.replace(/\s*[-–—]\s*/g, " – ");

function draw(bank: SourceBank, o: TailoredOutput, size: number): Promise<{ pdf: Buffer; pages: number; fill: number }> {
  return new Promise((resolve, reject) => {
    const margin = MARGIN_X;
    const doc = new PDFDocument({
      size: "LETTER",
      margins: { top: MARGIN_Y, bottom: MARGIN_Y, left: MARGIN_X, right: MARGIN_X },
      bufferPages: true,
      info: { Title: `${bank.template.name} - Resume`, Author: bank.template.name },
    });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("error", reject);
    doc.on("end", () => resolve({ pdf: Buffer.concat(chunks), pages: pageCount, fill }));
    const width = doc.page.width - margin * 2;
    const bottom = doc.page.height - MARGIN_Y;
    const gap = 3;
    const rule = (y: number, w = 0.5, color = RULE) => doc.moveTo(margin, y).lineTo(margin + width, y).lineWidth(w).strokeColor(color).stroke();
    /** Start a new page unless `h` points fit, so no heading, role header or bullet is split or stranded. */
    const keep = (h: number) => {
      if (doc.y + h > bottom) doc.addPage();
    };
    const lineH = () => doc.currentLineHeight(true);
    doc.fillColor(INK);

    // Name 18 pt bold, headline 11 pt, contact 9.5 pt; one 1 pt rule under the block.
    doc.font(BOLD).fontSize(18).text(latin1(bank.template.name).toUpperCase(), { align: "center", characterSpacing: 1 });
    doc.font(FONT).fontSize(11).text(latin1(o.tagline.text), { align: "center" });
    doc.fontSize(9.5).fillColor("#444444").text(latin1(bank.template.contactLine), { align: "center" }).fillColor(INK);
    rule(doc.y + 4, 1, INK);
    doc.y += 6;

    // Bullet text starts 0.17" in, a hanging indent so wrapped lines align with the text.
    const HANG = 12;
    const bulletH = (text: string, indent = 0) => doc.font(FONT).fontSize(size).heightOfString(latin1(text), { width: width - indent - HANG });
    /** Height of a role's header, scope, first subheading and first bullet, so they never split from each other or from a section heading. */
    const roleH = (r: TailoredOutput["experience"][number]) => {
      const first = r.subsections[0];
      const b = first?.bullets[0];
      return (
        lineH() * (first?.heading ? 3 : 2) +
        (r.scope.text.trim() ? doc.heightOfString(latin1(r.scope.text), { width }) : 0) +
        (b ? bulletH(b.text, 4) : 0) +
        6
      );
    };
    /** `next` is the height of the block that must stay with the heading. */
    const heading = (title: string, next = lineH() * 2) => {
      doc.y += 7; // 6-8 pt before each section heading
      doc.font(BOLD).fontSize(11);
      keep(lineH() + gap + 2 + next);
      doc.text(title.toUpperCase(), margin, doc.y, { characterSpacing: 0.5 });
      const y = doc.y + 1;
      rule(y, 0.6, INK);
      doc.y = y + gap;
      doc.font(FONT).fontSize(size);
    };
    const bullet = (text: string, indent = 0) => {
      doc.font(FONT).fontSize(size);
      const x = margin + indent + HANG;
      const w = width - indent - HANG;
      const t = latin1(text);
      keep(bulletH(text, indent));
      const y = doc.y;
      doc.text("\u2022", margin + indent + 2, y, { lineBreak: false });
      doc.text(t, x, y, { width: w, paragraphGap: 2.5 });
      doc.x = margin;
    };

    if (o.summary.length) {
      heading("Summary");
      doc.text(latin1(o.summary.map((l) => l.text).join(" ")), margin, doc.y, { width, lineGap: 0.5 });
    }
    const skills = [...o.competencies.map((g) => [g.group, g.items.join(" | ")]), ...o.tools.map((l) => ["Tools", l.text])];
    if (skills.length) {
      heading("Core Skills");
      for (const [label, text] of skills) {
        doc.font(BOLD).text(`${latin1(label)}: `, margin, doc.y, { continued: true, width }).font(FONT).text(latin1(text), { paragraphGap: 2.5 });
      }
    }
    const full = o.experience.filter((x) => !x.compact);
    const compact = o.experience.filter((r) => r.compact);
    heading("Experience", full[0] ? roleH(full[0]) : lineH() * 2);
    // Every role: title bold | employer on one line, dates right-aligned on it, location on the line below.
    for (const r of full) {
      keep(roleH(r));
      doc.font(BOLD).fontSize(size);
      const y = doc.y;
      const datesW = doc.widthOfString(latin1(fmtDates(r.dates))) + 12;
      doc.text(latin1(r.title), margin, y, { width: width - datesW, continued: true }).font(FONT).text(latin1(` | ${r.employer}`));
      const after = doc.y;
      doc.font(BOLD).text(latin1(fmtDates(r.dates)), margin, y, { width, align: "right" });
      doc.y = Math.max(after, doc.y);
      doc.font(FONT).fillColor("#444444").text(latin1(r.location), margin, doc.y).fillColor(INK);
      if (r.scope.text.trim()) doc.font(FONT).text(latin1(r.scope.text), margin, doc.y, { width, paragraphGap: 2.5 });
      for (const s of r.subsections) {
        if (s.heading) {
          keep(lineH() + 2 + (s.bullets[0] ? bulletH(s.bullets[0].text, 4) : 0));
          doc.font(BOLD).fontSize(size - 0.5);
          doc.text(latin1(s.heading), margin, doc.y + 2, { paragraphGap: 1 });
        }
        for (const b of s.bullets) bullet(b.text, 4);
      }
      doc.y += 5; // 4-6 pt between roles
    }
    if (compact.length) {
      for (const r of compact) {
        const first = r.subsections.flatMap((s) => s.bullets)[0];
        const head = latin1(r.title);
        const rest = latin1(` | ${r.employer}, ${r.location}, ${fmtDates(r.dates)}${first ? `: ${first.text}` : ""}`);
        doc.font(FONT).fontSize(size);
        keep(doc.heightOfString(head + rest, { width: width - HANG }));
        const y = doc.y;
        doc.text("\u2022", margin + 2, y, { lineBreak: false });
        doc.font(BOLD).text(head, margin + HANG, y, { continued: true, width: width - HANG });
        doc.font(FONT).text(rest, { paragraphGap: 2.5 });
        doc.x = margin;
      }
    }
    const simple = (title: string, lines: Line[]) => {
      if (!lines.length) return;
      heading(title, bulletH(lines[0].text));
      for (const l of lines) bullet(l.text);
    };
    simple("Projects", o.projects);
    simple("Education & Certifications", o.education);

    const pageCount = doc.bufferedPageRange().count;
    const fill = Math.min(1, Math.max(0, (doc.y - MARGIN_Y) / (bottom - MARGIN_Y)));
    doc.end();
  });
}

/** Renders at the spec's 10 pt body (3C: hit 2.5 pages by selection, never by shrinking type) and audits the result (section H). */
export async function renderPdf(bank: SourceBank, o: TailoredOutput): Promise<PdfResult> {
  const { pdf, pages, fill } = await draw(bank, o, BODY);
  return { pdf, pages, fontSize: BODY, sha256: createHash("sha256").update(pdf).digest("hex"), fits: pages <= bank.template.maxPages, layout: layoutAudit(pages, fill) };
}

/** Section H. Everything but the page count is fixed by draw(); the notes say how. */
export function layoutAudit(pages: number, fill: number): LayoutAudit {
  const pct = Math.round(fill * 100);
  const onTarget = pages === 3 && fill >= 0.4 && fill <= 0.6;
  const fixed = (item: string, note: string) => ({ item, pass: true, note });
  return {
    pages: Number((pages - 1 + fill).toFixed(2)),
    lastPageFill: Number(fill.toFixed(2)),
    checks: [
      fixed("Single column, no tables, text boxes, graphics, icons, headers/footers or shading", "drawn as plain text lines"),
      fixed("Headings", "SUMMARY, CORE SKILLS, EXPERIENCE, PROJECTS, EDUCATION & CERTIFICATIONS; bold 11 pt, ALL CAPS, letter-spaced"),
      fixed("US Letter portrait; margins 0.6\" top/bottom, 0.65\" left/right", "set on every page"),
      fixed("Rules: 1 pt under the header, 0.6 pt under each section heading, full width, same color", "no page border, boxes, vertical or double rules"),
      fixed("Font: one family, Helvetica (Saran, 2026-12-06)", "PDF and Word file both use Helvetica"),
      fixed("Sizes: name 18 pt bold, headline 11 pt, body 10 pt, contact 9.5 pt", "no italics, no underlining"),
      fixed("Spacing: 7 pt before headings, 2.5 pt after bullets, 5 pt between roles; 0.17\" hanging bullet indent", "line spacing 1.0"),
      fixed("Role headers: title bold | employer, dates right-aligned, location below", "same pattern for every full role; dates in one format, e.g. Mar 2021 – Present"),
      fixed("Contact line: city/state, phone, email, LinkedIn on one line", "from the template"),
      fixed("Selectable-text PDF named Saran_Ravindranath_Resume.pdf", "text PDF, not a scan"),
      {
        item: "2.5 pages (page 3 filled 40-60%)",
        pass: onTarget,
        note: `${pages} page${pages === 1 ? "" : "s"}, last page ends at ~${pct}%${onTarget ? "" : pages > 3 || (pages === 3 && fill > 0.6) ? ": over target; cut per 3C" : ": under target; expand per 3C from supported facts"}`,
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Word (.docx): the same content as the PDF, single column, for his own edits.
// shortcut: page count is measured on the PDF only (no LibreOffice here); the .docx uses the same spec and Helvetica.
// ---------------------------------------------------------------------------

export async function renderDocx(bank: SourceBank, o: TailoredOutput, fontSize = 10): Promise<Buffer> {
  const sz = Math.round(fontSize * 2); // docx sizes are half-points
  const run = (text: string, opts: { bold?: boolean; size?: number } = {}) =>
    new TextRun({ text, font: FONT, size: opts.size ?? sz, bold: opts.bold });
  const para = (children: TextRun[], opts: { center?: boolean; bullet?: boolean } = {}) =>
    new Paragraph({
      children,
      alignment: opts.center ? AlignmentType.CENTER : undefined,
      bullet: opts.bullet ? { level: 0 } : undefined,
      spacing: { after: 50, line: 240 },
      indent: opts.bullet ? { left: 240, hanging: 240 } : undefined,
      keepLines: true,
    });
  const heading = (title: string) =>
    new Paragraph({
      children: [new TextRun({ text: title.toUpperCase(), font: FONT, size: 22, bold: true, characterSpacing: 10 })],
      border: { bottom: { style: BorderStyle.SINGLE, size: 5, color: "1A1A1A", space: 1 } },
      spacing: { before: 140, after: 60 },
      keepNext: true,
    });
  const body: Paragraph[] = [
    para([run(bank.template.name.toUpperCase(), { bold: true, size: 36 })], { center: true }),
    para([run(o.tagline.text, { size: 22 })], { center: true }),
    new Paragraph({
      children: [run(bank.template.contactLine, { size: 19 })],
      alignment: AlignmentType.CENTER,
      border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: "1A1A1A", space: 4 } },
      spacing: { after: 60 },
    }),
  ];
  if (o.summary.length) body.push(heading("Summary"), para([run(o.summary.map((l) => l.text).join(" "))]));
  const skills = [...o.competencies.map((g) => [g.group, g.items.join(" | ")]), ...o.tools.map((l) => ["Tools", l.text])];
  if (skills.length) {
    body.push(heading("Core Skills"));
    for (const [label, text] of skills) body.push(para([run(`${label}: `, { bold: true }), run(text)]));
  }
  body.push(heading("Experience"));
  for (const r of o.experience.filter((x) => !x.compact)) {
    body.push(
      new Paragraph({
        children: [run(r.title, { bold: true }), run(` | ${r.employer}`), run(`\t${fmtDates(r.dates)}`, { bold: true })],
        tabStops: [{ type: TabStopType.RIGHT, position: 10368 }],
        spacing: { before: 100 },
        keepNext: true,
      }),
      new Paragraph({ children: [run(r.location)], spacing: { after: 40 }, keepNext: true }),
    );
    if (r.scope.text.trim()) body.push(para([run(r.scope.text)]));
    for (const s of r.subsections) {
      if (s.heading) body.push(para([run(s.heading, { bold: true })]));
      for (const b of s.bullets) body.push(para([run(b.text)], { bullet: true }));
    }
  }
  for (const r of o.experience.filter((x) => x.compact)) {
    const first = r.subsections.flatMap((s) => s.bullets)[0];
    body.push(para([run(r.title, { bold: true }), run(` | ${r.employer}, ${r.location}, ${fmtDates(r.dates)}${first ? `: ${first.text}` : ""}`)]));
  }
  const simple = (title: string, lines: Line[]) => {
    if (lines.length) body.push(heading(title), ...lines.map((l) => para([run(l.text)], { bullet: true })));
  };
  simple("Projects", o.projects);
  simple("Education & Certifications", o.education);
  const doc = new Document({
    creator: bank.template.name,
    title: `${bank.template.name} - Resume`,
    sections: [{ properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 864, bottom: 864, left: 936, right: 936 } } }, children: body }],
  });
  return Packer.toBuffer(doc);
}

/** Saran_Ravindranath_Resume.pdf -> Saran_Ravindranath_Resume.docx */
export const docxName = (pdfName: string) => pdfName.replace(/\.pdf$/i, ".docx");

