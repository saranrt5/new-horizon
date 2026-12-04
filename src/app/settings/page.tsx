import { getSupabase } from "@/lib/supabase";
import { LIMITS } from "@/lib/settings";
import { ALERT_EVENTS } from "@/lib/telegram";
import {
  saveAlertsAction,
  saveLimitsAction,
  saveProviderAction,
  telegramTestAction,
} from "../actions";
import { ActionForm, PendingButton } from "../action-form";
import { TopBar } from "../top-bar";

export const dynamic = "force-dynamic";

const ALERT_LABEL: Record<(typeof ALERT_EVENTS)[number], string> = {
  queue_ready: "Review queue is ready",
  resumes_ready: "Resumes are ready",
  code_needed: "A form needs an emailed code",
  submission: "An application was submitted",
  tracking: "Employer replies (receipts, interviews)",
  run_failed: "A run failed or got stuck",
  spend: "AI spend passed 50, 80 or 100% of the cap",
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
      <div className="page">
        <p className="notice">
          Database not connected yet, so there are no settings to show.
        </p>
      </div>
    );
  const off = new Set((s.alerts_off as string[] | null) ?? []);
  return (
    <>
      <TopBar title="Settings" />
      <div className="page">
        <div className="grid">
          <section className="panel">
            <div className="panel-head">
              <h2>Daily limits</h2>
              <span>Used from the next run</span>
            </div>
            <ActionForm action={saveLimitsAction} className="settings-form">
              {LIMITS.map(([k, label, min, max]) => (
                <label key={k}>
                  <span>{label}</span>
                  <input
                    type="number"
                    name={k}
                    min={min}
                    max={max}
                    step={1}
                    defaultValue={Number(s[k])}
                    required
                  />
                </label>
              ))}
              <PendingButton
                label="Save limits"
                busy="Saving…"
                className="button primary"
              />
            </ActionForm>
          </section>
          <section className="panel">
            <div className="panel-head">
              <h2>AI provider</h2>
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
              <h2>Telegram alerts</h2>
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
      </div>
    </>
  );
}
