"use client";
import { useEffect, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";

/** Paint the approved file locally, including on browsers without an embedded PDF viewer. */
export function PdfPages({ url, company }: { url: string; company: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [message, setMessage] = useState("Loading résumé…");
  const [pageText, setPageText] = useState("");

  useEffect(() => {
    let active = true;
    let loading: PDFDocumentLoadingTask | undefined;
    async function load() {
      const { getDocument, GlobalWorkerOptions } = await import("pdfjs-dist");
      if (!active) return;
      GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
      loading = getDocument({ url, useSystemFonts: true });
      const document = await loading.promise;
      if (active) setPdf(document);
    }
    load().catch(() => {
      if (active) setMessage("The preview could not load. Use Open PDF to read the file.");
    });
    return () => {
      active = false;
      if (loading) void loading.destroy();
    };
  }, [url]);

  useEffect(() => {
    if (!pdf || !canvas.current) return;
    const target = canvas.current;
    let active = true;
    let rendering: RenderTask | undefined;
    async function paint(document: PDFDocumentProxy) {
      const page = await document.getPage(pageNumber);
      if (!active) return;
      const viewport = page.getViewport({ scale: 1.75 });
      // Paint offscreen so rapid page changes never draw competing tasks onto the same canvas.
      const buffer = window.document.createElement("canvas");
      buffer.width = Math.ceil(viewport.width);
      buffer.height = Math.ceil(viewport.height);
      rendering = page.render({ canvas: buffer, viewport });
      await rendering.promise;
      if (!active) return;
      target.width = buffer.width;
      target.height = buffer.height;
      target.getContext("2d")?.drawImage(buffer, 0, 0);
      setMessage("");
      const content = await page.getTextContent();
      if (active) setPageText(content.items.map(item => "str" in item ? item.str : "").join(" "));
    }
    paint(pdf).catch(() => {
      if (active) setMessage("The page could not be displayed. Use Open PDF to read the file.");
    });
    return () => { active = false; rendering?.cancel(); };
  }, [pdf, pageNumber]);

  function goTo(page: number) {
    setMessage("Loading page…");
    setPageText("");
    setPageNumber(page);
  }

  return (
    <div className="pdf-pages">
      {message && <p className="notice" role="status">{message}</p>}
      <div className="pdf-sheet" hidden={!!message} tabIndex={0} role="region" aria-label="Document preview">
        <canvas ref={canvas} role="img" aria-label={`Résumé for ${company}, page ${pageNumber}`} />
      </div>
      {pageText && <details><summary>Read page text</summary><p>{pageText}</p></details>}
      {pdf && pdf.numPages > 1 && <nav className="pdf-pager" aria-label="Résumé pages">
        <button type="button" className="button" disabled={pageNumber === 1} onClick={() => goTo(pageNumber - 1)}>Previous page</button>
        <span aria-live="polite">{pageNumber} of {pdf.numPages}</span>
        <button type="button" className="button" disabled={pageNumber === pdf.numPages} onClick={() => goTo(pageNumber + 1)}>Next page</button>
      </nav>}
    </div>
  );
}
