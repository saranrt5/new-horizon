import { FOLLOW_UP_AFTER_DAYS } from "@/lib/tracking/loop";
import Link from "next/link";
import { ActionForm, PendingButton } from "../action-form";
import { CopyButton } from "../copy-button";
import {
  addRoundAction,
  followUpDraftAction,
  followUpSentAction,
  roundDraftAction,
  saveOfferAction,
  saveRoundAction,
  suggestionAction,
  trackStatusAction,
} from "../actions";
import { TopBar } from "../top-bar";
import { getSupabase } from "@/lib/supabase";
import { comp, starLines, withMuse } from "@/lib/tracking/loop";
import { reviewStore } from "@/lib/review/server";
import { loadTrack, STAGES, type Round, type TrackApp } from "@/lib/tracking/loop-db";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const LANES = [
  ["waiting", "Waiting for a reply", ["submitted", "confirmed"]],
  ["interview", "Interviewing", ["interview"]],
  ["offer", "Offer", ["offer"]],
  ["closed", "Closed", ["rejected", "withdrawn"]],
] as const;
const TABS = [
  ["outcome", "Outcome"],
  ["follow", "Follow-up"],
  ["loop", "Interviews"],
  ["offer", "Offer"],
] as const;
type Tab = (typeof TABS)[number][0];
const STATUS_WORD: Record<string, string> = {
  submitted: "Submitted",
  confirmed: "Receipt matched",
  interview: "Interviewing",
  offer: "Offer",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};
const SUGGEST_WORD: Record<string, string> = { interview: "Interview", offer: "Offer", rejection: "Rejection" };
const stageName = (k: string) => STAGES.find(([s]) => s === k)?.[1] ?? k;
const money = (n: number, cur: string) => new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(n);
const when = (d: string | null) =>
  d ? new Date(d).toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Not scheduled";
const daysSince = (d: string | null) => (d ? Math.floor((Date.now() - Date.parse(d)) / 864e5) : null);

export default async function TrackPage({ searchParams }: { searchParams: Promise<{ a?: string; tab?: string; q?: string; r?: string }> }) {
  const db = getSupabase();
  const { a, tab: t, q, r } = await searchParams;
  if (!db)
    return (
      <>
        <TopBar title="Track" />
        <div className="page">
          <p className="notice">Database not connected yet, so there is nothing to track.</p>
        </div>
      </>
    );
  const store = reviewStore();
  const [apps, muse] = await Promise.all([loadTrack(db), store ? store.readyToApply().then(withMuse) : []]);
  const picked = apps.find((x) => x.id === a) ?? apps.find((x) => x.suggestions.length || x.followUpDue) ?? apps[0];
  const tab: Tab = TABS.some(([k]) => k === t) ? (t as Tab) : picked?.status === "offer" ? "offer" : picked?.status === "interview" ? "loop" : "outcome";
  const suggestions = apps.flatMap((x) => x.suggestions.map((s) => ({ ...s, app: x })));
  const due = apps.filter((x) => x.followUpDue);
  const offers = apps.filter((x) => x.offer);
  const href = (id: string, k?: Tab) => `/track?a=${id}${k ? `&tab=${k}` : ""}`;

  return (
    <>
      <TopBar title="Track">
        <span>
          <b>{muse.length}</b> with Muse · <b>{apps.filter((x) => x.status === "interview").length}</b> interviewing · <b>{due.length}</b> follow-ups due · <b>{suggestions.length}</b> to confirm ·{" "}
          <Link href="/report">Weekly numbers</Link>
        </span>
      </TopBar>
      <div className="page">
        <section className="kpis" aria-label="Track at a glance">
          {[
            ["Submitted this week", apps.filter((x) => (daysSince(x.submittedAt) ?? 99) < 7).length, "since last week"],
            ["Interviewing", apps.filter((x) => x.status === "interview").length, "with a round open"],
            ["Follow-ups due", due.length, `${FOLLOW_UP_AFTER_DAYS}+ days, no reply`],
            ["Mail to confirm", suggestions.length, "from your mailbox"],
          ].map(([label, n, note]) => (
            <div className="kpi" key={label}>
              <h2>{label}</h2>
              <strong>{n}</strong>
              <small>{note}</small>
            </div>
          ))}
        </section>
        {suggestions.length ? (
          <section className="panel flush" aria-labelledby="confirm">
            <div className="panel-head">
              <h2 id="confirm">From your mailbox, to confirm ({suggestions.length})</h2>
              <span>Nothing changes until you confirm</span>
            </div>
            {suggestions.map((s) => (
              <div key={s.id} className="row">
                <div className="who">
                  <b>
                    {SUGGEST_WORD[s.kind]}? {s.app.company} · {s.app.title}
                  </b>
                  <span className="muted">
                    “{s.subject}” · {when(s.received_at)}
                  </span>
                </div>
                <div className="actions">
                  <ActionForm action={suggestionAction}>
                    <input type="hidden" name="id" value={s.id} />
                    <input type="hidden" name="decision" value="accept" />
                    <PendingButton label="Confirm" busy="Saving…" className="button primary" />
                  </ActionForm>
                  <ActionForm action={suggestionAction}>
                    <input type="hidden" name="id" value={s.id} />
                    <input type="hidden" name="decision" value="dismiss" />
                    <PendingButton label="Not this" busy="Saving…" />
                  </ActionForm>
                </div>
              </div>
            ))}
          </section>
        ) : null}

        {muse.length ? (
          <section className="panel flush" aria-labelledby="muse-h">
            <div className="panel-head">
              <h2 id="muse-h">With Muse, not submitted yet ({muse.length})</h2>
              <span>Muse submits only when you ask it</span>
            </div>
            {muse.map((x) => (
              <Link key={x.roleId} href={`/apply?r=${x.roleId}`} className="row">
                <div className="who">
                  <b>
                    {x.company} · {x.title}
                  </b>
                  <span className="muted">Handed to Muse {when(x.museHandoffAt ?? null)} Pacific</span>
                </div>
                <em className="state neutral">Open in Apply</em>
              </Link>
            ))}
          </section>
        ) : null}

        <div className="track-grid">
          {apps.length ? (
          <div className="lanes">
            {LANES.map(([k, label, statuses]) => {
              const list = apps.filter((x) => (statuses as readonly string[]).includes(x.status));
              return (
                <section key={k} className="panel flush" aria-labelledby={`lane-${k}`}>
                  <div className="panel-head">
                    <h2 id={`lane-${k}`}>
                      {label} ({list.length})
                    </h2>
                  </div>
                  {list.slice(0, k === "closed" ? 10 : 60).map((x) => (
                    <Link key={x.id} href={href(x.id)} className="row" aria-current={x === picked ? "true" : undefined} scroll={false}>
                      <div className="who">
                        <b>
                          {x.company} · {x.title}
                        </b>
                        <span className="muted">
                          {STATUS_WORD[x.status]} · submitted {daysSince(x.submittedAt) ?? "?"} days ago
                          {x.rounds.filter((rd) => rd.status === "scheduled").length ? ` · ${x.rounds.filter((rd) => rd.status === "scheduled").length} round scheduled` : ""}
                        </span>
                      </div>
                      {x.suggestions.length ? <em className="state attention">Mail to confirm</em> : x.followUpDue ? <em className="state ready">Follow-up due</em> : null}
                    </Link>
                  ))}
                  {list.length === 0 ? <p className="row muted">None.</p> : null}
                </section>
              );
            })}
          </div>
          ) : null}

          {picked ? (
            <section className="panel drawer" aria-labelledby="drawer">
              <div className="panel-head">
                <h2 id="drawer">
                  {picked.company} · {picked.title}
                </h2>
                <Link href={`/role/${picked.roleId}`}>Role</Link>
              </div>
              <nav className="tabs" aria-label="Application">
                {TABS.map(([k, label]) => (
                  <Link key={k} href={href(picked.id, k)} aria-current={k === tab ? "page" : undefined} scroll={false}>
                    {label}
                  </Link>
                ))}
              </nav>
              {tab === "outcome" ? <Outcome app={picked} /> : null}
              {tab === "follow" ? <FollowUp app={picked} /> : null}
              {tab === "loop" ? <Loop app={picked} q={q ?? ""} openRound={r} masters={await masters()} /> : null}
              {tab === "offer" ? <OfferTab app={picked} /> : null}
            </section>
          ) : (
            <p className="notice">
              Nothing submitted in the last 120 days.{muse.length ? " The applications with Muse above join the lanes once submitted." : " Applications show here once you or Muse press Submit."}
            </p>
          )}
        </div>

        {offers.length > 1 ? (
          <section className="panel" aria-labelledby="compare">
            <div className="panel-head">
              <h2 id="compare">Offers side by side</h2>
              <span>Each in its own currency</span>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Base</th>
                    <th>Bonus</th>
                    <th>Equity a year</th>
                    <th>Steady total</th>
                    <th>Year one</th>
                    <th>Deadline</th>
                  </tr>
                </thead>
                <tbody>
                  {offers.map((x) => {
                    const o = x.offer!;
                    const c = comp({ base: Number(o.base), bonusPct: Number(o.bonus_pct), equityTotal: Number(o.equity_total), vestYears: Number(o.vest_years), signOn: Number(o.sign_on), currency: o.currency });
                    return (
                      <tr key={x.id}>
                        <td>{x.company}</td>
                        <td>{money(Number(o.base), o.currency)}</td>
                        <td>{money(c.bonus, o.currency)}</td>
                        <td>{money(c.equityPerYear, o.currency)}</td>
                        <td>
                          <b>{money(c.steady, o.currency)}</b>
                        </td>
                        <td>{money(c.yearOne, o.currency)}</td>
                        <td>{o.deadline ?? "–"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
      </div>
    </>
  );

  async function masters() {
    const { data } = await db!.from("resume_sources").select("slot, content_text").eq("kind", "master").order("slot");
    return (data ?? []) as { slot: number; content_text: string | null }[];
  }
}

function Outcome({ app }: { app: TrackApp }) {
  const moves = [
    ["confirmed", "Receipt arrived"],
    ["interview", "Interview"],
    ["offer", "Offer"],
    ["rejected", "Rejected"],
    ["withdrawn", "I withdrew"],
  ].filter(([s]) => s !== app.status);
  return (
    <div className="drawer-body">
      <p>
        Now: <b>{STATUS_WORD[app.status]}</b>. Submitted {app.submittedAt ? when(app.submittedAt) : "–"}.
      </p>
      <ActionForm action={trackStatusAction} className="settings-form">
        <input type="hidden" name="applicationId" value={app.id} />
        <fieldset>
          <legend>Move to</legend>
          {moves.map(([s, label]) => (
            <label key={s} className="check">
              <input type="radio" name="status" value={s} required />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        <label>
          <span>Note (optional)</span>
          <input name="note" maxLength={500} placeholder="Recruiter call booked for Tuesday" />
        </label>
        <PendingButton label="Save" busy="Saving…" className="button primary" />
      </ActionForm>
    </div>
  );
}

function FollowUp({ app }: { app: TrackApp }) {
  const open = app.followUps.find((f) => !f.sent_at);
  return (
    <div className="drawer-body">
      <p className="muted">
        A follow-up is due 5 days after Submit with no reply, then every 7 days. The draft uses only your masters and the job post; you send it.
      </p>
      {open ? (
        <>
          <pre className="draft">{open.draft}</pre>
          <div className="actions">
            <CopyButton text={open.draft} label="Copy" />
            <ActionForm action={followUpSentAction}>
              <input type="hidden" name="id" value={open.id} />
              <PendingButton label="I sent it" busy="Saving…" className="button primary" />
            </ActionForm>
          </div>
        </>
      ) : (
        <ActionForm action={followUpDraftAction}>
          <input type="hidden" name="applicationId" value={app.id} />
          <PendingButton label={app.followUpDue ? "Draft follow-up (due)" : "Draft follow-up"} busy="Writing…" className={app.followUpDue ? "button primary" : "button"} />
        </ActionForm>
      )}
      {app.followUps.filter((f) => f.sent_at).length ? (
        <p className="muted">Sent: {app.followUps.filter((f) => f.sent_at).map((f) => new Date(f.sent_at!).toLocaleDateString("en-US", { month: "short", day: "numeric" })).join(", ")}</p>
      ) : null}
    </div>
  );
}

function Loop({ app, q, openRound, masters }: { app: TrackApp; q: string; openRound?: string; masters: { slot: number; content_text: string | null }[] }) {
  return (
    <div className="drawer-body">
      {app.rounds.map((rd) => (
        <RoundCard key={rd.id} app={app} rd={rd} open={rd.id === openRound} q={q} masters={masters} />
      ))}
      <ActionForm action={addRoundAction} className="settings-form">
        <input type="hidden" name="applicationId" value={app.id} />
        <fieldset>
          <legend>Add a round</legend>
          <label>
            <span>Stage</span>
            <select name="stage" defaultValue="recruiter">
              {STAGES.map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>When (your time)</span>
            <input type="datetime-local" name="scheduledAt" />
          </label>
          <label>
            <span>With</span>
            <input name="interviewer" maxLength={200} placeholder="Name, role" />
          </label>
        </fieldset>
        <PendingButton label="Add round" busy="Adding…" />
      </ActionForm>
    </div>
  );
}

function RoundCard({ app, rd, open, q, masters }: { app: TrackApp; rd: Round; open: boolean; q: string; masters: { slot: number; content_text: string | null }[] }) {
  const lines = open ? starLines(masters, q || app.title) : [];
  const chosen = new Set(rd.star_refs);
  const all = masters.flatMap((m) => (m.content_text ?? "").split("\n").map((t, i) => ({ ref: `M${m.slot}:${i + 1}`, text: t.replace(/^[-•*\s]+/, "") })));
  return (
    <details className="round" open={open || rd.status === "scheduled"}>
      <summary>
        <b>{stageName(rd.stage)}</b> · {when(rd.scheduled_at)}
        {rd.interviewer ? ` · ${rd.interviewer}` : ""} · <em className={`state ${rd.status === "done" ? "good" : rd.status === "cancelled" ? "neutral" : "ready"}`}>{rd.status}</em>
      </summary>
      <ActionForm action={saveRoundAction} className="settings-form">
        <input type="hidden" name="roundId" value={rd.id} />
        <label>
          <span>Status</span>
          <select name="status" defaultValue={rd.status}>
            <option value="scheduled">Scheduled</option>
            <option value="done">Done</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </label>
        <fieldset>
          <legend>
            STAR stories from your masters ({chosen.size}){" "}
            {!open ? (
              <Link href={`/track?a=${app.id}&tab=loop&r=${rd.id}`} scroll={false}>
                Choose
              </Link>
            ) : null}
          </legend>
          {[...chosen].map((ref) => (
            <label key={ref} className="check">
              <input type="checkbox" name="star" value={ref} defaultChecked />
              <span>
                <code>{ref}</code> {all.find((l) => l.ref === ref)?.text ?? "(line no longer in the master)"}
              </span>
            </label>
          ))}
          {lines
            .filter((l) => !chosen.has(l.ref))
            .map((l) => (
              <label key={l.ref} className="check">
                <input type="checkbox" name="star" value={l.ref} />
                <span>
                  <code>{l.ref}</code> {l.text}
                </span>
              </label>
            ))}
        </fieldset>
        <label>
          <span>Debrief notes</span>
          <textarea name="debrief" rows={3} maxLength={4000} defaultValue={rd.debrief ?? ""} placeholder="What they asked, what landed, what to send" />
        </label>
        <PendingButton label="Save round" busy="Saving…" />
      </ActionForm>
      {open ? (
        <form action="/track" className="inline-form">
          <input type="hidden" name="a" value={app.id} />
          <input type="hidden" name="tab" value="loop" />
          <input type="hidden" name="r" value={rd.id} />
          <label>
            <span className="sr-only">Find master lines</span>
            <input name="q" defaultValue={q} placeholder="Search your masters: fraud, payments, launch" />
          </label>
          <button className="button" type="submit">
            Find
          </button>
        </form>
      ) : null}
      <div className="actions">
        <ActionForm action={roundDraftAction}>
          <input type="hidden" name="roundId" value={rd.id} />
          <input type="hidden" name="kind" value="prep" />
          <PendingButton label={rd.prep_brief ? "Rewrite prep brief" : "Prep brief"} busy="Writing…" />
        </ActionForm>
        <ActionForm action={roundDraftAction}>
          <input type="hidden" name="roundId" value={rd.id} />
          <input type="hidden" name="kind" value="thanks" />
          <PendingButton label={rd.thank_you ? "Rewrite thank-you" : "Thank-you note"} busy="Writing…" />
        </ActionForm>
      </div>
      {rd.prep_brief ? (
        <>
          <h3>Prep brief</h3>
          <pre className="draft">{rd.prep_brief}</pre>
        </>
      ) : null}
      {rd.thank_you ? (
        <>
          <h3>Thank-you note</h3>
          <pre className="draft">{rd.thank_you}</pre>
          <CopyButton text={rd.thank_you} label="Copy" />
        </>
      ) : null}
    </details>
  );
}

function OfferTab({ app }: { app: TrackApp }) {
  const o = app.offer;
  const c = o ? comp({ base: Number(o.base), bonusPct: Number(o.bonus_pct), equityTotal: Number(o.equity_total), vestYears: Number(o.vest_years), signOn: Number(o.sign_on), currency: o.currency }) : null;
  return (
    <div className="drawer-body">
      {o && c ? (
        <dl className="kv">
          <dt>Bonus</dt>
          <dd>{money(c.bonus, o.currency)}</dd>
          <dt>Equity a year</dt>
          <dd>{money(c.equityPerYear, o.currency)}</dd>
          <dt>Steady total comp</dt>
          <dd>
            <b>{money(c.steady, o.currency)}</b>
          </dd>
          <dt>Year one (with sign-on)</dt>
          <dd>{money(c.yearOne, o.currency)}</dd>
        </dl>
      ) : null}
      <ActionForm action={saveOfferAction} className="settings-form">
        <input type="hidden" name="applicationId" value={app.id} />
        <label>
          <span>Currency</span>
          <select name="currency" defaultValue={o?.currency ?? (app.geography && ["bengaluru", "chennai", "hyderabad"].includes(app.geography) ? "INR" : "USD")}>
            {["USD", "CAD", "INR", "SGD", "AED"].map((cur) => (
              <option key={cur}>{cur}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Base a year</span>
          <input name="base" inputMode="numeric" required defaultValue={o ? String(o.base) : ""} />
        </label>
        <label>
          <span>Bonus target %</span>
          <input name="bonusPct" inputMode="decimal" defaultValue={o ? String(o.bonus_pct) : ""} />
        </label>
        <label>
          <span>Equity grant, total</span>
          <input name="equityTotal" inputMode="numeric" defaultValue={o ? String(o.equity_total) : ""} />
        </label>
        <label>
          <span>Vesting years</span>
          <input name="vestYears" inputMode="decimal" defaultValue={o ? String(o.vest_years) : "4"} />
        </label>
        <label>
          <span>Sign-on</span>
          <input name="signOn" inputMode="numeric" defaultValue={o ? String(o.sign_on) : ""} />
        </label>
        <label>
          <span>Decision deadline</span>
          <input type="date" name="deadline" defaultValue={o?.deadline ?? ""} />
        </label>
        <label>
          <span>Notes</span>
          <textarea name="notes" rows={2} maxLength={2000} defaultValue={o?.notes ?? ""} />
        </label>
        <PendingButton label="Save offer" busy="Saving…" className="button primary" />
      </ActionForm>
    </div>
  );
}
