import "server-only";
import type { TextItem } from "pdfjs-dist/types/src/display/api";

/**
 * Library > Sources upload: a template or master file to the plain text tailoring cites by line number.
 * PDFs keep one output line per printed line; .txt and .md are read as they are.
 */
export const SOURCE_TYPES = [".pdf", ".txt", ".md"] as const;
export const MAX_SOURCE_BYTES = 5 * 1024 * 1024;

/** Role headers print the dates right after the employer; the master parser wants a 2-space gap before them. */
export function normaliseRoleLines(text: string): string {
  return text.replace(/^(\S.*?\s\|\s.+?)[ \t]+([A-Z][a-z]{2} \d{4} - (?:Present|[A-Z][a-z]{2} \d{4}))[ \t]*$/gm, "$1  $2");
}

async function pdfLines(bytes: Uint8Array): Promise<string[]> {
  // Run pdfjs's worker in this process: a bundled server can't load it from a file path.
  const g = globalThis as { pdfjsWorker?: unknown };
  g.pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await getDocument({ data: bytes, useSystemFonts: false }).promise;
  const out: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const items = (await (await doc.getPage(p)).getTextContent()).items.filter(
      (i): i is TextItem => "str" in i,
    );
    const rows: { y: number; parts: typeof items }[] = [];
    for (const it of items) {
      const y = Math.round(it.transform[5]);
      let row = rows.find((r) => Math.abs(r.y - y) <= 2);
      if (!row) rows.push((row = { y, parts: [] }));
      row.parts.push(it);
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.parts.sort((a, b) => a.transform[4] - b.transform[4]);
      let line = "";
      let end: number | null = null;
      for (const it of r.parts) {
        const x = it.transform[4];
        const size = Math.abs(it.transform[0]) || 10;
        if (end !== null) {
          const gap = x - end;
          if (gap > size * 1.2) line += "    ";
          else if (gap > size * 0.15 && !line.endsWith(" ") && !it.str.startsWith(" ")) line += " ";
        }
        line += it.str;
        end = x + it.width;
      }
      if (line.trim()) out.push(line.replace(/\s+$/, ""));
    }
  }
  await doc.cleanup();
  return out;
}

export async function extractSourceText(name: string, bytes: Uint8Array): Promise<string> {
  const ext = name.toLowerCase().slice(name.lastIndexOf("."));
  if (ext === ".pdf") return normaliseRoleLines((await pdfLines(bytes)).join("\n"));
  if (ext === ".txt" || ext === ".md") return normaliseRoleLines(new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/\r\n?/g, "\n"));
  throw new Error(`Upload a ${SOURCE_TYPES.join(", ")} file. Word files: save as PDF first.`);
}
