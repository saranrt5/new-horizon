import { assessmentTotals } from "@/lib/tailoring/schema";
import type { Item } from "@/lib/review/store";
import { Scorecard } from "./scorecard";

export const GEO: Record<string, string> = {
  bay_area: "Bay Area",
  silicon_valley: "Silicon Valley",
  usa: "USA",
  canada: "Canada",
  bengaluru: "Bengaluru",
  chennai: "Chennai",
  hyderabad: "Hyderabad",
  singapore: "Singapore",
  dubai: "Dubai",
  abu_dhabi: "Abu Dhabi",
};

export const place = (item: Item) =>
  `${item.geography ? GEO[item.geography] : "Unknown place"}${item.locationText ? ` (${item.locationText})` : ""}`;

/** One role, phone first: the decision up top, details folded, the action bar (children) pinned at the bottom. */
export function RoleCard({ item, children, hideResume }: { item: Item; children?: React.ReactNode; hideResume?: boolean }) {
  const r = item.resume;
  return (
    <article className="panel role">
      {!hideResume && <RoleSummary item={item} />}

      {r && r.flags.length > 0 ? (
        <div className="flag">
          <strong>Confirm: only in master 1, or a number from a line the resume didn&apos;t cite. Keep it only if it&apos;s true for this role:</strong>
          <ul>
            {r.flags.map((f) => (
              <li key={f.path}>{f.text}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {!r ? (
        <p className="notice" style={{ margin: "0 16px 16px" }}>
          Resume not ready yet. Tailor now on Review sends it, or the next tailoring run does.
        </p>
      ) : (
        <>
          <details open hidden={hideResume}>
            <summary>
              Resume <small>{r.layout ? `${r.layout.pages} pages` : "2 pages"}</small>
            </summary>
            <div className="inner">
              <div className="actions">
                {r.pdfUrl ? (
                  <a className="button" href={r.pdfUrl} target="_blank" rel="noreferrer">
                    Open the PDF
                  </a>
                ) : null}
                {r.docxUrl ? (
                  <a className="button" href={r.docxUrl} target="_blank" rel="noreferrer">
                    Word file
                  </a>
                ) : null}
              </div>
              <span className="muted">{r.fileName}</span>
            </div>
          </details>
          {r.assessment ? <Scorecard a={r.assessment} questions={r.questions ?? []} layout={r.layout ?? null} /> : null}
          <details>
            <summary>
              Gaps <small>{r.gaps.length}</small>
            </summary>
            <div className="inner">
              {r.gaps.length ? (
                <ul>
                  {r.gaps.map((g) => (
                    <li key={g}>{g}</li>
                  ))}
                </ul>
              ) : (
                <p className="muted">None: every ask is covered by a master.</p>
              )}
            </div>
          </details>
          <details>
            <summary>
              Why {item.company} <small>draft</small>
            </summary>
            <div className="inner">
              <p className="why">{r.whyCompany || "No draft."}</p>
              <p className="muted">Rewrite the motivation sentences in your own words on the form.</p>
            </div>
          </details>
        </>
      )}
      <details>
        <summary>
          Form answers <small>{item.answers.length} filled{item.openQuestions.length ? `, ${item.openQuestions.length} yours` : ""}</small>
        </summary>
        <div className="inner">
          <dl className="answers">
            {item.answers.map((a) => (
              <div key={a.key}>
                <dt>{a.question}</dt>
                <dd>{a.answer}</dd>
              </div>
            ))}
          </dl>
          {item.openQuestions.length ? <p className="muted">Yours to answer: {item.openQuestions.join("; ")}</p> : null}
        </div>
      </details>
      {children ? <div className="decide">{children}</div> : null}
    </article>
  );
}

export function RoleSummary({ item }: { item: Item }) {
  const r = item.resume;
  const totals = r?.assessment ? assessmentTotals(r.assessment) : null;
  const fit = item.fitScore ?? "not scored";
  return (
    <div className="role-summary">
        <h2>{item.title}</h2>
        <span>{item.company}</span>
        <p>
          {place(item)} · {item.pay ?? "pay not posted"}
        </p>
        <div className="tags">
          <span className="chip tone-ready">Fit {fit}</span>
          {r?.assessment && <span className="chip tone-ready">Résumé score {totals?.before} → {totals?.after}</span>}
          {item.carriedOver ? <span className="chip tone-attention">Last day: drops tonight</span> : null}
          {r && r.flags.length > 0 ? <span className="chip tone-attention">{r.flags.length} to confirm</span> : null}
          <a href={item.jdUrl} target="_blank" rel="noreferrer">
            Job post
          </a>
          <a href={`/role/${item.roleId}`}>Timeline</a>
        </div>
      </div>
  );
}
