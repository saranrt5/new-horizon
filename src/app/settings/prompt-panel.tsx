import { ActionForm, PendingButton } from "../action-form";
import { restorePromptAction, savePromptAction } from "../actions";
import { DEFAULT_PROMPT, defaultPrompt, type PromptSection } from "@/lib/tailoring/prompt-graph";
import { TAILOR_SHAPE } from "@/lib/tailoring/schema";

export interface PromptRow {
  id: number;
  body: string;
  excluded: string[];
  outline: PromptSection[];
  version: string;
  raw_tokens: number;
  tokens: number;
  created_at: string;
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** Settings > Tailoring prompt: read it, edit it, switch sections off, see what each costs. */
export function PromptPanel({ rows }: { rows: PromptRow[] }) {
  const cur = rows[0];
  // The stored outline is the one compiled on save; only the built-in prompt is compiled here (once per process).
  const built = defaultPrompt();
  const body = cur?.body ?? DEFAULT_PROMPT;
  const outline = cur?.outline ?? built.sections;
  const tokens = cur?.tokens ?? built.tokens;
  const raw = cur?.raw_tokens ?? built.rawTokens;
  const title = new Map(outline.map((s) => [s.id, s.title.replace(/^(\d+[A-Z]?)\..*/, "$1")]));
  const shapeTokens = Math.ceil(TAILOR_SHAPE.length / 4);
  const builtIn = !cur || cur.version === built.version;
  return (
    <div className="set-block">
      <div className="panel-head">
        <h3 id="prompt">Tailoring prompt</h3>
        <span className={`chip ${builtIn ? "tone-neutral" : "tone-good"}`}>{builtIn ? "Built-in" : `Edited ${day(cur.created_at)}`}</span>
      </div>
      <p className="muted">
        <code>{cur?.version ?? built.version}</code> · about <b>{tokens.toLocaleString()}</b> tokens sent per resume (written: {raw.toLocaleString()}), plus{" "}
        {shapeTokens.toLocaleString()} for the reply format, then your masters. That whole prefix is the same for every role, so each provider reads it from
        its prompt cache after the first resume, at about a tenth of the price. The outline is worked out once, when you save.
      </p>
      <ActionForm action={savePromptAction} className="settings-form">
        <input type="hidden" name="outline" value="1" />
        <fieldset>
          <legend>Sections to send</legend>
          <div className="table-wrap">
            <table className="data outline">
              <thead>
                <tr>
                  <th scope="col">Send</th>
                  <th scope="col">Section</th>
                  <th scope="col">Tokens</th>
                  <th scope="col">Cited by</th>
                </tr>
              </thead>
              <tbody>
                {outline.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <input type="hidden" name="shown" value={s.title} />
                      <input type="checkbox" name="send" value={s.title} defaultChecked={s.included} aria-label={`Send ${s.title}`} />
                    </td>
                    <td style={{ paddingLeft: `${(s.level - 1) * 14 + 8}px` }}>{s.title}</td>
                    <td>{s.tokens.toLocaleString()}</td>
                    <td className={s.refsFrom.length ? "amber" : "muted"}>{s.refsFrom.length ? s.refsFrom.map((r) => title.get(r)).join(", ") : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <small className="muted">
            Switching a section off leaves it, and the sections under it, out of every request. “Cited by” lists sections that still refer to it. Edits to
            the text below change the outline when you save.
          </small>
        </fieldset>
        <label>
          <span>Prompt</span>
          <textarea name="body" rows={22} maxLength={60000} defaultValue={body} spellCheck={false} className="mono" />
          <small className="muted">
            Use <code>## Heading</code> and <code>### 3A. Heading</code> for sections. The fact check, the citations to your masters and the 2.5-page
            check are enforced by the app whatever this says.
          </small>
        </label>
        <PendingButton label="Save prompt" busy="Saving…" className="button primary" />
      </ActionForm>

      <details>
        <summary>Reply format (fixed: the app reads replies in this shape)</summary>
        <pre className="draft">{TAILOR_SHAPE}</pre>
      </details>

      {!builtIn ? (
        <ActionForm action={restorePromptAction}>
          <PendingButton label="Back to the built-in prompt" busy="Restoring…" />
        </ActionForm>
      ) : null}
      {rows.slice(1).map((v) => (
        <ActionForm key={v.id} action={restorePromptAction} className="row">
          <input type="hidden" name="id" value={v.id} />
          <span className="who">
            <span>
              <b>{v.version}</b> · {day(v.created_at)} · {v.tokens.toLocaleString()} tokens{v.excluded.length ? ` · ${v.excluded.length} off` : ""}
            </span>
          </span>
          <PendingButton label="Use again" busy="Saving…" />
        </ActionForm>
      ))}
    </div>
  );
}

