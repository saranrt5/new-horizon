import { assessmentTotals, type Assessment, type KeywordStatus } from "@/lib/tailoring/schema";

const KW: Record<KeywordStatus, string> = { demonstrated: "Shown", different_words: "Other words", in_notes: "In notes only", missing: "Missing" };

/** The tailoring run's before/after review against a frozen scorecard (Saran's method, 12-04). */
export function Scorecard({ a, questions }: { a: Assessment; questions: string[] }) {
  const t = assessmentTotals(a);
  const sign = t.change > 0 ? "+" : "";
  return (
    <details>
      <summary>
        Scorecard <small>{t.before} → {t.after} ({sign}{t.change})</small>
      </summary>
      <div className="inner">
        <p>
          <strong>Estimated résumé-to-role match:</strong> original {t.before}/100 | rewritten {t.after}/100 | change {sign}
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
                <td>{a.readability.map((r) => `${r.check} ${r.before}→${r.after}`).join("; ")}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {a.eligibility.length ? <p className="muted">Eligibility not confirmed on the resume: {a.eligibility.join("; ")}</p> : null}

        <h3>Keywords</h3>
        <ul>
          {a.keywords.map((k) => (
            <li key={k.term}>
              <strong>{k.term}</strong> ({k.importance}): {KW[k.before]} → {KW[k.after]}. {k.evidence}
            </li>
          ))}
        </ul>
        {a.still_missing.length ? <p className="muted">Still missing: {a.still_missing.join(", ")}</p> : null}

        <h3>Red flags</h3>
        <ol>
          {a.red_flags.map((f) => (
            <li key={f.concern}>
              <strong>{f.concern}</strong> [{f.status}]. {f.evidence} {f.why_it_matters} Fix: {f.resolution}
            </li>
          ))}
        </ol>
        {a.new_concerns.length ? <p className="muted">New concerns from the rewrite: {a.new_concerns.join("; ")}</p> : null}

        <h3>Ten-second skim</h3>
        <p>
          Reads as qualified for: {a.skim.qualified_for}. Remembered: {a.skim.remembered.join("; ")}.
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
      </div>
    </details>
  );
}
