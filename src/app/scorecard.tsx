import {
  assessmentTotals,
  type Assessment,
  type KeywordStatus,
  type LayoutAudit,
} from "@/lib/tailoring/schema";

const KW: Record<KeywordStatus, string> = {
  demonstrated: "Shown",
  different_words: "Other words",
  in_notes: "In notes only",
  missing: "Missing",
};

/** The tailoring run's before/after review against a frozen scorecard (Saran's method, 12-04). */
export function Scorecard({
  a,
  questions,
  layout = null,
}: {
  a: Assessment;
  questions: string[];
  layout?: LayoutAudit | null;
}) {
  const t = assessmentTotals(a);
  const sign = t.change > 0 ? "+" : "";
  const weak = (k: KeywordStatus) => k === "missing" || k === "in_notes";
  const closed = a.keywords
    .filter((k) => weak(k.before) && !weak(k.after))
    .map((k) => k.term);
  const open = a.red_flags.filter((f) => f.status === "open");
  return (
    <>
      <div className="delta" aria-label="Scorecard summary">
        <span className="muted">Scorecard</span>
        <span className="big">
          {t.before} → {t.after}
          <small>
            {sign}
            {t.change}
          </small>
        </span>
        <span>{a.biggest_reason}</span>
        {closed.length ? (
          <div className="tags">
            <span className="muted">Gaps closed:</span>
            {closed.slice(0, 3).map((k) => (
              <span key={k} className="chip tone-ready">
                {k}
              </span>
            ))}
          </div>
        ) : null}
        {open.map((f) => (
          <span key={f.concern} className="amber">
            Red flag: {f.concern}. {f.resolution}
          </span>
        ))}
        <span className="muted">
          10-second skim: reads as qualified for {a.skim.qualified_for}.
        </span>
      </div>
      <details>
        <summary>
          Full scorecard <small>{a.criteria.length} criteria</small>
        </summary>
        <div className="inner">
          <p>
            <strong>Estimated résumé-to-role match:</strong> original {t.before}
            /100 | rewritten {t.after}/100 | change {sign}
            {t.change}. {a.biggest_reason}
          </p>
          <p className="muted">{a.hiring_goal}</p>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Criterion</th>
                  <th>Weight</th>
                  <th>Before</th>
                  <th>After</th>
                  <th>Evidence</th>
                </tr>
              </thead>
              <tbody>
                {a.criteria.map((c) => (
                  <tr key={c.name}>
                    <td>
                      {c.name}
                      {c.must_have ? " (must)" : ""}
                    </td>
                    <td>{c.weight}</td>
                    <td>{(c.weight * c.before) / 100}</td>
                    <td>{(c.weight * c.after) / 100}</td>
                    <td>
                      {c.after_evidence}
                      {c.new_from_notes ? " (new fact from notes)" : ""}
                      <br />
                      <span className="muted">Before: {c.before_evidence}</span>
                    </td>
                  </tr>
                ))}
                <tr>
                  <td>Recruiter readability</td>
                  <td>10</td>
                  <td>{a.readability.reduce((s, r) => s + r.before, 0)}</td>
                  <td>{a.readability.reduce((s, r) => s + r.after, 0)}</td>
                  <td>
                    {a.readability
                      .map((r) => `${r.check} ${r.before}→${r.after}`)
                      .join("; ")}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          {a.eligibility.length ? (
            <p className="muted">
              Eligibility not confirmed on the resume:{" "}
              {a.eligibility.join("; ")}
            </p>
          ) : null}

          <h3>Keywords</h3>
          <ul>
            {a.keywords.map((k) => (
              <li key={k.term}>
                <strong>{k.term}</strong> ({k.importance}): {KW[k.before]} →{" "}
                {KW[k.after]}. {k.evidence}
              </li>
            ))}
          </ul>
          {a.still_missing.length ? (
            <p className="muted">Still missing: {a.still_missing.join(", ")}</p>
          ) : null}

          <h3>Red flags</h3>
          <ol>
            {a.red_flags.map((f) => (
              <li key={f.concern}>
                <strong>{f.concern}</strong> [{f.status}]. {f.evidence}{" "}
                {f.why_it_matters} Fix: {f.resolution}
              </li>
            ))}
          </ol>
          {a.new_concerns.length ? (
            <p className="muted">
              New concerns from the rewrite: {a.new_concerns.join("; ")}
            </p>
          ) : null}

          <h3>Ten-second skim</h3>
          <p>
            Reads as qualified for: {a.skim.qualified_for}. Remembered:{" "}
            {a.skim.remembered.join("; ")}.
          </p>
          {questions.length ? (
            <>
              <h3>Questions that could raise it</h3>
              <ul>
                {questions.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
            </>
          ) : null}

          {a.content_plan?.length ? (
            <>
              <h3>Content improvement plan</h3>
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Area</th>
                      <th>Weak in the original</th>
                      <th>Changed</th>
                      <th>Would strengthen it</th>
                    </tr>
                  </thead>
                  <tbody>
                    {a.content_plan.map((c) => (
                      <tr key={c.area}>
                        <td>{c.area}</td>
                        <td>{c.weak_in_original}</td>
                        <td>{c.changed}</td>
                        <td>{c.would_strengthen}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}

          {layout ? (
            <>
              <h3>Layout and page count</h3>
              <ul>
                {layout.checks.map((c) => (
                  <li key={c.item} className={c.pass ? undefined : "amber"}>
                    {c.pass ? "Pass" : "Fail"}: {c.item}. <span className="muted">{c.note}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      </details>
    </>
  );
}
