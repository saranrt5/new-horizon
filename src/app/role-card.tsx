import type { Item } from "@/lib/review/store";

const GEO: Record<string, string> = {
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

/** One role: what the user needs to decide on the phone and to fill the form on the laptop. */
export function RoleCard({ item, children }: { item: Item; children?: React.ReactNode }) {
  const r = item.resume;
  const fit = item.fitScore == null ? "not scored" : item.fitScoreAfter == null ? `${item.fitScore}` : `${item.fitScore} → ${item.fitScoreAfter}`;
  return (
    <article className="card role">
      <h2>
        {item.company} · {item.title}
      </h2>
      <p className="muted">
        {item.geography ? GEO[item.geography] : "Unknown place"}
        {item.locationText ? ` (${item.locationText})` : ""} · {item.pay ?? "pay not posted"}
      </p>
      <p>
        <span className="tag">Fit {fit}</span> {item.carriedOver ? <span className="tag">carried over: last day</span> : null}{" "}
        {r && r.flags.length > 0 ? <span className="tag warn">{r.flags.length} fact(s) to confirm</span> : null}{" "}
        <a href={item.jdUrl} target="_blank" rel="noreferrer">Job post</a>
      </p>

      {!r ? (
        <p className="notice">Resume not ready yet (tailoring runs at 7 and 10 AM Pacific).</p>
      ) : (
        <>
          <p>
            Resume:{" "}
            {r.pdfUrl ? <a href={r.pdfUrl} target="_blank" rel="noreferrer">PDF</a> : "PDF"} ·{" "}
            {r.docxUrl ? <a href={r.docxUrl} target="_blank" rel="noreferrer">Word</a> : "Word"}{" "}
            <span className="muted">({r.fileName})</span>
          </p>
          {r.flags.length > 0 ? (
            <div className="notice warn">
              <strong>Only in master 1, confirm before approving:</strong>
              <ul>{r.flags.map((f) => <li key={f.path}>{f.text}</li>)}</ul>
            </div>
          ) : null}
          <details>
            <summary>Gaps ({r.gaps.length})</summary>
            {r.gaps.length ? <ul>{r.gaps.map((g) => <li key={g}>{g}</li>)}</ul> : <p className="muted">None: every ask is covered by a master.</p>}
          </details>
          <details>
            <summary>Why {item.company} (draft)</summary>
            <p className="why">{r.whyCompany || "No draft."}</p>
            <p className="muted">Rewrite the motivation sentences in your own words on the form.</p>
          </details>
        </>
      )}
      <details>
        <summary>Form answers ({item.answers.length})</summary>
        <dl className="answers">
          {item.answers.map((a) => (
            <div key={a.key}>
              <dt>{a.question}</dt>
              <dd>{a.answer}</dd>
            </div>
          ))}
        </dl>
        {item.openQuestions.length ? <p className="muted">Yours to answer: {item.openQuestions.join("; ")}</p> : null}
      </details>
      {children ? <div className="actions">{children}</div> : null}
    </article>
  );
}
