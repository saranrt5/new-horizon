import Link from "next/link";
import { keyName, PROVIDER_NAME, PROVIDERS as KEY_PROVIDERS } from "@/lib/ai/keys";
import { spendByProvider } from "@/lib/spend";
import { getSupabase } from "@/lib/supabase";
import {
  dashboardOrder,
  PRESETS,
  WIDGET_KEYS,
  WIDGETS,
} from "@/lib/dashboard-widgets";
import { LIMITS } from "@/lib/settings";
import { ALERT_EVENTS } from "@/lib/telegram";
import {
  pauseAction,
  saveAlertsAction,
  saveDashboardAction,
  saveLimitsAction,
  saveInstructionsAction,
  saveProviderAction,
  telegramTestAction,
  testKeyAction,
  saveTailorModelsAction,
} from "../actions";
import { ActionForm, PendingButton } from "../action-form";
import { TopBar } from "../top-bar";
import { RangeField } from "./range-field";
import { PromptPanel, type PromptRow } from "./prompt-panel";
import { QueuePanel, queueCounts } from "./queue-panel";
import { MODELS, TAILOR_MODELS } from "@/lib/domain";
import { typicalResumeUsd } from "@/lib/tailoring/tailorer";
import { SCHEDULE } from "@/lib/runs";
import { Runs } from "../runs/runs";

export const dynamic = "force-dynamic";
// Retry now (in Runs) runs the tailoring job inside this page's function.
export const maxDuration = 60;

const ALERT_LABEL: Record<(typeof ALERT_EVENTS)[number], string> = {
  queue_ready: "Review queue is ready",
  resumes_ready: "Resumes are ready",
  code_needed: "A form needs an emailed code",
  submission: "An application was submitted",
  tracking: "Employer replies (receipts, interviews)",
  run_failed: "A run failed or got stuck",
  spend: "AI spend passed 50, 80 or 100% of the cap",
  progress: "Every run start and finish, and every status change (approved, skipped, submitted, handed to Muse)",
};

const ROUTES = [
  ["auto", "Auto", "Gemini paid credits, Gemini free, OpenAI, then Claude, each when the one before is out of credits or down"],
  ["gemini", "Gemini only", "Never another provider; if Gemini refuses, the run fails and tries again next time"],
  ["openai", "OpenAI only", "Never another provider; needs OPENAI_API_KEY"],
  ["claude", "Claude only", "Skips Gemini and OpenAI; needs Claude API credits"],
] as const;
const TASKS = [
  ["ai_provider", "Default", "Used by every job set to Same as default"],
  ["score_provider", "Fit scoring", "Batch, 2 AM and after uploads"],
  ["tailor_provider", "Tailoring", "Batch, cited resumes"],
  ["draft_provider", "Drafts", "Follow-ups, thank-you notes, prep briefs (one call each)"],
] as const;

/** Daily limits, the spend cap, the AI provider, and which Telegram alerts go out. */
export default async function SettingsPage() {
  const db = getSupabase();
  const s = (
    db ? (await db.from("app_settings").select("*").single()).data : null
  ) as Record<string, unknown> | null;
  if (!s)
    return (
      <>
        <TopBar title="Settings & runs" />
        <div className="page"><p className="notice">
          Database not connected yet, so there are no settings to show.
        </p></div>
      </>
    );
  const [byProvider, instructions, prompts, queue] = await Promise.all([
    spendByProvider(db!, new Date()).catch(() => ({}) as Record<string, number>),
    db!
      .from("tailor_instructions")
      .select("id, body, created_at")
      .order("id", { ascending: false })
      .limit(6)
      .then((r) => (r.data ?? []) as { id: number; body: string; created_at: string }[]),
    db!
      .from("tailor_prompts")
      .select("id, body, excluded, outline, version, raw_tokens, tokens, created_at")
      .order("id", { ascending: false })
      .limit(6)
      .then((r) => (r.data ?? []) as PromptRow[]),
    queueCounts(db!),
  ]);
  const off = new Set((s.alerts_off as string[] | null) ?? []);
  const shown = dashboardOrder(s);
  // Shown widgets in their saved order, then the hidden ones.
  const rows = [...shown, ...WIDGET_KEYS.filter((k) => !shown.includes(k))];
  return (
    <>
      <TopBar title="Settings & runs" />
      <div className="page settings-page">
        <nav className="tabs" aria-label="Settings sections"><a href="#dashboard">Dashboard</a><a href="#intake">Add roles</a><a href="#limits">Limits</a><a href="#provider">AI provider</a><a href="#alerts">Alerts</a><a href="#queue">Queue and cache</a><a href="#runs">Run history</a></nav>
        <div className="grid">
          <section className="panel">
            <div className="panel-head">
              <h2 id="dashboard">Dashboard</h2>
              <span>Today, after the pinned Needs you list</span>
            </div>
            <div className="actions" style={{ marginBottom: 12 }}>
              {Object.entries(PRESETS).map(([k, [label]]) => (
                <ActionForm key={k} action={saveDashboardAction}>
                  <input type="hidden" name="preset" value={k} />
                  <PendingButton label={label} busy="Saving…" />
                </ActionForm>
              ))}
            </div>
            <ActionForm action={saveDashboardAction} className="settings-form">
              {rows.map((k, i) => (
                <label key={k} className="check widget-row">
                  <input
                    type="checkbox"
                    name={`show_${k}`}
                    defaultChecked={shown.includes(k)}
                  />
                  <span>
                    {WIDGETS[k][0]}{" "}
                    <span className="muted">
                      {WIDGETS[k][1] === "rail" ? "side column" : "main column"}
                    </span>
                  </span>
                  <input
                    type="number"
                    name={`pos_${k}`}
                    min={1}
                    max={WIDGET_KEYS.length}
                    defaultValue={i + 1}
                    aria-label={`Position of ${WIDGETS[k][0]}`}
                  />
                </label>
              ))}
              <p className="muted">
                Tick to show. Lower numbers come first within each column.
              </p>
              <PendingButton
                label="Save layout"
                busy="Saving…"
                className="button primary"
              />
            </ActionForm>
          </section>
          <section className="panel">
            <div className="panel-head">
              <h2 id="intake">Add roles</h2>
              <span>Moved</span>
            </div>
            <p>
              HiringCafe extracts and single job links now go in the <Link href="/inbox">Inbox</Link>, with a record of every upload.
            </p>
          </section>
          <section className="panel">
            <div className="panel-head">
              <h2 id="limits">Daily limits</h2>
              <span>Used from the next run</span>
            </div>
            <ActionForm action={saveLimitsAction} className="settings-form">
              {LIMITS.map(([k, label, min, max]) =>
                k === "fact_check_min_support" ? (
                  <label key={k}>
                    <span>{label}</span>
                    <RangeField name={k} min={min} max={max} initial={Number(s[k] ?? 60)} />
                    <small className="muted">
                      Higher means stricter: fewer resumes pass, but each sticks closer to your masters. Lower lets more reworded lines through.
                      Numbers, names and words like &quot;AI&quot; or &quot;led&quot; are always checked exactly.
                    </small>
                  </label>
                ) : (
                  <label key={k}>
                    <span>{label}</span>
                    <input
                      type="number"
                      name={k}
                      min={min}
                      max={max}
                      step={1}
                      defaultValue={Number(s[k] ?? (k === "weekly_interview_target" ? 3 : min))}
                      required
                    />
                  </label>
                ),
              )}
              <PendingButton
                label="Save limits"
                busy="Saving…"
                className="button primary"
              />
            </ActionForm>
          </section>
          <section className="panel">
            <div className="panel-head">
              <h2 id="provider">AI models</h2>
              <span>Keys stay in Vercel; changes apply from the next run</span>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Provider</th>
                    <th>Key</th>
                    <th>Spent this month</th>
                    <th>Credit left</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {KEY_PROVIDERS.map((p) => {
                    const start = s[`credit_${p}_usd`];
                    return (
                      <tr key={p}>
                        <td>{PROVIDER_NAME[p]}</td>
                        <td>{keyName(p) ? <span className="state good">{keyName(p)} set</span> : <span className="state neutral">Not set</span>}</td>
                        <td>${(byProvider[p] ?? 0).toFixed(2)}</td>
                        <td>{start == null ? "–" : `$${Math.max(0, Number(start) - (byProvider[p] ?? 0)).toFixed(2)} of $${Number(start).toFixed(2)}`}</td>
                        <td>
                          <ActionForm action={testKeyAction}>
                            <input type="hidden" name="provider" value={p} />
                            <PendingButton label="Test key" busy="Testing…" />
                          </ActionForm>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <ActionForm action={saveProviderAction} className="settings-form">
              {TASKS.map(([col, task, note]) => (
                <fieldset key={col}>
                  <legend>
                    <b>{task}</b> <span className="muted">{note}</span>
                  </legend>
                  {col !== "ai_provider" ? (
                    <label className="check">
                      <input type="radio" name={col} value="" defaultChecked={!s[col]} />
                      <span>Same as default</span>
                    </label>
                  ) : null}
                  {ROUTES.map(([v, label, why]) => (
                    <label key={v} className="check">
                      <input type="radio" name={col} value={v} defaultChecked={(s[col] ?? (col === "ai_provider" ? "auto" : "")) === v} />
                      <span>
                        <b>{label}</b> {col === "ai_provider" ? <span className="muted">{why}</span> : null}
                      </span>
                    </label>
                  ))}
                </fieldset>
              ))}
              <fieldset>
                <legend>
                  <b>Credit pools</b> <span className="muted">What you loaded this month per provider; leave empty to hide</span>
                </legend>
                {KEY_PROVIDERS.map((p) => (
                  <label key={p}>
                    <span>{PROVIDER_NAME[p]} ($)</span>
                    <input type="number" name={`credit_${p}_usd`} min={0} max={10000} step="0.01" defaultValue={s[`credit_${p}_usd`] == null ? "" : String(s[`credit_${p}_usd`])} />
                  </label>
                ))}
              </fieldset>
              <p className="muted">The ${String(s.monthly_spend_cap_usd ?? 90)} monthly cap counts every provider. A malformed request is reported, not passed to the next provider.</p>
              <PendingButton label="Save AI models" busy="Saving…" className="button primary" />
            </ActionForm>
            <ActionForm action={saveTailorModelsAction} className="settings-form">
              <h3 id="tailor-model">Claude model for tailoring</h3>
              {([
                ["tailor_model_us", "US roles", MODELS.us],
                ["tailor_model_other", "Every other region", MODELS.otherGeos],
              ] as const).map(([col, label, def]) => (
                <fieldset key={col}>
                  <legend>
                    <b>{label}</b>
                  </legend>
                  {TAILOR_MODELS.map(([m, name, why]) => (
                    <label key={m} className="check">
                      <input type="radio" name={col} value={m === def ? "" : m} defaultChecked={(s[col] ?? def) === m} />
                      <span>
                        <b>{name}</b> <span className="muted">{why} · about ${typicalResumeUsd(m).toFixed(3)} a resume{m === def ? " · default" : ""}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              ))}
              <p className="muted">
                Used when tailoring runs on Claude. Prices are batch rates for a typical role; long job descriptions and retries cost more. The fact check
                and the ${String(s.monthly_spend_cap_usd ?? 90)} cap apply to every model.
              </p>
              <PendingButton label="Save tailoring models" busy="Saving…" className="button primary" />
            </ActionForm>
          </section>
          <section className="panel">
            <div className="panel-head">
              <h2 id="instructions">Tailoring instructions</h2>
              <span>{instructions.length ? `Version ${instructions[0].id}, ${new Date(instructions[0].created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "None yet"}</span>
            </div>
            <ActionForm action={saveInstructionsAction} className="settings-form">
              <label>
                <span>Standing preferences for every tailored resume</span>
                <textarea name="body" rows={5} maxLength={4000} defaultValue={instructions[0]?.body ?? ""} placeholder="Lead with payments and risk outcomes. Prefer “launched” over “spearheaded”. Keep the summary to two lines." />
                <small className="muted">
                  Wording and emphasis only. Every line must still cite your masters and pass the fact check; anything here that asks
                  otherwise is ignored. Each save is kept as a version.
                </small>
              </label>
              <PendingButton label="Save instructions" busy="Saving…" className="button primary" />
            </ActionForm>
            {instructions.slice(1).map((v) => (
              <ActionForm key={v.id} action={saveInstructionsAction} className="row">
                <input type="hidden" name="body" value={v.body} />
                <span className="who">
                  <span>
                    <b>Version {v.id}</b> · {v.body.slice(0, 90)}
                    {v.body.length > 90 ? "…" : ""}
                  </span>
                </span>
                <PendingButton label="Use again" busy="Saving…" />
              </ActionForm>
            ))}
          </section>
          <PromptPanel rows={prompts} />
          <QueuePanel {...queue} />
          <section className="panel">
            <div className="panel-head">
              <h2 id="alerts">Telegram alerts</h2>
              <span
                className={`chip ${s.telegram_chat_id ? "tone-good" : "tone-neutral"}`}
              >
                {s.telegram_chat_id ? "Connected" : "Not linked"}
              </span>
            </div>
            <p className="muted">
              @taarssbot · quiet 10 PM to 6 AM Pacific, except email codes.
            </p>
            <ActionForm action={saveAlertsAction} className="settings-form">
              {ALERT_EVENTS.map((e) => (
                <label key={e} className="check">
                  <input
                    type="checkbox"
                    name={e}
                    defaultChecked={!off.has(e)}
                  />
                  <span>{ALERT_LABEL[e]}</span>
                </label>
              ))}
              <PendingButton
                label="Save alerts"
                busy="Saving…"
                className="button primary"
              />
            </ActionForm>
            <div className="actions" style={{ marginTop: 12 }}>
              <ActionForm action={telegramTestAction}>
                <PendingButton label="Send a test" busy="Sending…" />
              </ActionForm>
              <ActionForm action={telegramTestAction}>
                <input type="hidden" name="relink" value="1" />
                <PendingButton label="Link again" busy="Linking…" />
              </ActionForm>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2 id="schedule">Schedule</h2>
              <span className={`chip ${s.paused ? "tone-attention" : "tone-good"}`}>{s.paused ? "Paused" : "On"}</span>
            </div>
            <p className="muted">
              Daily, Pacific time. Uploads to the Inbox are scored and tailored right away, paused or not.
            </p>
            <ul className="plain">
              {SCHEDULE.map((x) => (
                <li key={`${x.job}-${x.utcHour}`}>
                  {new Date(Date.UTC(2026, 0, 15, x.utcHour)).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" })} · {x.label}
                </li>
              ))}
              <li>6:30 AM · Morning digest to Telegram</li>
              <li>Every 5 min while a batch is out · Collect finished resumes</li>
            </ul>
            <ActionForm action={pauseAction}>
              <input type="hidden" name="paused" value={s.paused ? "0" : "1"} />
              <PendingButton label={s.paused ? "Resume the schedule" : "Pause the schedule"} busy="Saving…" className={s.paused ? "button primary" : "button"} />
            </ActionForm>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2 id="export">Export</h2>
            </div>
            <p className="muted">Every table and every row as one JSON file: roles, resumes, applications, interviews, offers, AI spend. Emailed codes are left out.</p>
            <a className="button" href="/api/export" download>
              Download everything
            </a>
          </section>
        </div>
        <h2 className="section-title" id="runs">Runs</h2>
        <Runs />
      </div>
    </>
  );
}
