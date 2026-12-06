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
  addHiringCafeAction,
  importHiringCafeCsvAction,
  saveAlertsAction,
  saveDashboardAction,
  saveLimitsAction,
  saveProviderAction,
  telegramTestAction,
} from "../actions";
import { ActionForm, PendingButton } from "../action-form";
import { TopBar } from "../top-bar";
import { RangeField } from "./range-field";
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

const PROVIDERS = [
  ["auto", "Auto", "Gemini paid credits, then Gemini free, then Claude"],
  [
    "gemini",
    "Gemini only",
    "Never uses Claude; if Gemini refuses, the run fails and tries again next time",
  ],
  ["claude", "Claude only", "Skips Gemini; needs Claude API credits"],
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
  const off = new Set((s.alerts_off as string[] | null) ?? []);
  const shown = dashboardOrder(s);
  // Shown widgets in their saved order, then the hidden ones.
  const rows = [...shown, ...WIDGET_KEYS.filter((k) => !shown.includes(k))];
  return (
    <>
      <TopBar title="Settings & runs" />
      <div className="page settings-page">
        <nav className="tabs" aria-label="Settings sections"><a href="#dashboard">Dashboard</a><a href="#intake">Add roles</a><a href="#limits">Limits</a><a href="#provider">AI provider</a><a href="#alerts">Alerts</a><a href="#runs">Run history</a></nav>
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
              <h2 id="intake">Add a HiringCafe find</h2>
              <span>Scored and queued first</span>
            </div>
            <ActionForm action={addHiringCafeAction} className="settings-form">
              <label>
                <span>Employer job link</span>
                <input type="url" name="url" required placeholder="https://job-boards.greenhouse.io/company/jobs/123" />
                <small className="muted">
                  Press Apply on HiringCafe and paste the page it opens (Greenhouse, Lever or Ashby). The app reads the job from that
                  company&apos;s own board, never from HiringCafe, and adds the board to the daily run.
                </small>
              </label>
              <PendingButton label="Add role" busy="Adding…" className="button primary" />
            </ActionForm>
            <ActionForm action={importHiringCafeCsvAction} className="settings-form">
              <label>
                <span>Or upload a CSV of finds (up to 100 rows)</span>
                <input type="file" name="csv" accept=".csv,text/csv" required />
                <small className="muted">
                  First row is the header. Columns: <b>url</b> (required: the employer&apos;s job link), and <b>company</b>, <b>title</b>,{" "}
                  <b>location</b>, <b>description</b>. A Greenhouse, Lever or Ashby link is read from the company&apos;s board; any other link
                  needs company, title, location and description. Every row gets the same rules and priority as a pasted find.
                </small>
              </label>
              <PendingButton label="Upload CSV" busy="Uploading…" className="button primary" />
            </ActionForm>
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
              <h2 id="provider">AI provider</h2>
              <span>Scoring and tailoring, from the next run</span>
            </div>
            <ActionForm action={saveProviderAction} className="settings-form">
              {PROVIDERS.map(([v, label, note]) => (
                <label key={v} className="check">
                  <input
                    type="radio"
                    name="ai_provider"
                    value={v}
                    defaultChecked={(s.ai_provider ?? "auto") === v}
                  />
                  <span>
                    <b>{label}</b> <span className="muted">{note}</span>
                  </span>
                </label>
              ))}
              <p className="muted">
                One switch for both jobs: choosing Claude only also moves the 2
                AM scoring run off Gemini, not just tailoring.
              </p>
              <PendingButton
                label="Save provider"
                busy="Saving…"
                className="button primary"
              />
            </ActionForm>
          </section>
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
        </div>
        <h2 className="section-title" id="runs">Runs</h2>
        <Runs />
      </div>
    </>
  );
}
