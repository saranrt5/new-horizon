import { ActionForm, PendingButton } from "../action-form";
import { updateAnswerAction } from "../actions";
export type AnswerRow = { id: string; question_key: string; topic: string; question: string; answer: string | null; detail: string | null; status: string; use_in: string };

const STATUS: Record<string, string> = {
  open: "Open",
  confirmed: "Confirmed",
  confirmed_no_numbers: "Confirmed, no numbers",
  partial: "Partial",
};
const USE: Record<string, string> = { form: "Forms", resume: "Resumes", both: "Both" };

/** Library > Sources: every answer, grouped by topic; open one to read or edit it. */
export function AnswerBank({ rows }: { rows: AnswerRow[] }) {
  const topics = [...new Set(rows.map((r) => r.topic))];
  return (
    <details className="answer-bank">
      <summary>Show all {rows.length} questions and answers</summary>
      {topics.map((t) => (
        <section key={t} aria-label={t}>
          <h3>{t.replace(/_/g, " ")}</h3>
          {rows
            .filter((r) => r.topic === t)
            .map((r) => (
              <details key={r.id} className="answer">
                <summary>
                  <span className="q">{r.question}</span>
                  <span className={r.answer ? "a" : "a muted"}>{r.answer ?? "No answer yet"}</span>
                  <span className={`chip ${r.status === "open" ? "tone-attention" : "tone-good"}`}>{STATUS[r.status] ?? r.status}</span>
                </summary>
                <ActionForm action={updateAnswerAction} className="answer-edit">
                  <input type="hidden" name="id" value={r.id} />
                  <p className="mono muted">{r.question_key}</p>
                  <label>
                    <span>Answer</span>
                    <textarea name="answer" defaultValue={r.answer ?? ""} maxLength={4000} rows={Math.min(6, Math.max(2, Math.ceil((r.answer ?? "").length / 70)))} />
                  </label>
                  <label>
                    <span>Note (optional)</span>
                    <input name="detail" defaultValue={r.detail ?? ""} maxLength={2000} />
                  </label>
                  <div className="answer-row">
                    <label>
                      <span>Status</span>
                      <select name="status" defaultValue={r.status}>
                        {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </label>
                    <label>
                      <span>Used in</span>
                      <select name="use_in" defaultValue={r.use_in}>
                        {Object.entries(USE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </label>
                    <PendingButton label="Save answer" busy="Saving…" />
                  </div>
                </ActionForm>
              </details>
            ))}
        </section>
      ))}
    </details>
  );
}
