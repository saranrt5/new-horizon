import { PdfPages } from "./pdf-pages";
import type { ResumeView } from "@/lib/review/store";

export function ResumePreview({ resume, company, approved = false }: { resume: ResumeView; company: string; approved?: boolean }) {
  return (
    <section className="document-pane" aria-label={approved ? "Approved résumé" : "Tailored résumé"}>
      <div className="document-head">
        <div>
          <h2>{approved ? "Approved résumé" : "Résumé"}</h2>
          <span>{resume.fileName}{resume.layout ? ` · ${resume.layout.pages} pages` : ""}</span>
        </div>
        <div className="actions">
          {resume.pdfUrl && <a className="button" href={resume.pdfUrl} target="_blank" rel="noreferrer" data-key="p">Open PDF</a>}
          {resume.docxUrl && <a className="button" href={resume.docxUrl} target="_blank" rel="noreferrer">Word file</a>}
        </div>
      </div>
      {resume.pdfUrl ? (
        <PdfPages key={resume.pdfUrl} url={resume.pdfUrl} company={company} />
      ) : (
        <p className="document-empty">PDF preview unavailable for this résumé.</p>
      )}
      {approved && resume.pdfSha256 && <small className="file-hash">Approved file · SHA-256 {resume.pdfSha256.slice(0, 16)}…</small>}
    </section>
  );
}
