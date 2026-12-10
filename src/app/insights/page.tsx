import { ActionForm, PendingButton } from "../action-form";
import { applyFloorAction } from "../actions";
import { TopBar } from "../top-bar";
import { getSupabase } from "@/lib/supabase";
import { loadFacts } from "@/lib/insights/load";
import { attribution, DIMENSIONS, MIN_N, rate, recommendFloor } from "@/lib/insights/stats";

export const dynamic = "force-dynamic";

export default async function InsightsPage() {
  const db = getSupabase();
  if (!db)
    return (
      <>
        <TopBar title="Insights" />
        <div className="page">
          <p className="notice">Database not connected yet, so there is nothing to learn from.</p>
        </div>
      </>
    );
  const [facts, settings] = await Promise.all([
    loadFacts(db),
    db.from("app_settings").select("non_us_min_fit_score").single().then((r) => (r.data ?? {}) as { non_us_min_fit_score?: number }),
  ]);
  const all = rate("all", facts);
  const floor = settings.non_us_min_fit_score ?? 65;
  const rec = recommendFloor(facts, floor);
  const pct = (p: number | null) => (p == null ? "too few" : `${p.toFixed(0)}%`);

  return (
    <>
      <TopBar title="Insights">
        <span>
          <b>{all.replies}</b> replies from <b>{all.n}</b> submitted · {pct(all.pct)}
        </span>
      </TopBar>
      <div className="page">
        <p className="muted">
          A reply is an interview or an offer. Rates show once a group has {MIN_N} applications. Missing labels show as “unknown”.
        </p>

        <section className="panel" aria-labelledby="floor">
          <div className="panel-head">
            <h2 id="floor">Fit floor outside the US</h2>
            <span>Now {floor}</span>
          </div>
          {rec ? (
            <>
              <p>
                Raise it to <b>{rec.floor}</b>. {rec.why}
              </p>
              <ActionForm action={applyFloorAction}>
                <input type="hidden" name="floor" value={rec.floor} />
                <PendingButton label={`Set floor to ${rec.floor}`} busy="Saving…" className="button primary" />
              </ActionForm>
              <small className="muted">Nothing changes until you click.</small>
            </>
          ) : (
            <p className="muted">No change suggested. It needs 30 scored applications, and a band under half the overall reply rate.</p>
          )}
        </section>

        <div className="grid">
          {Object.entries(DIMENSIONS).map(([k, [label, by]]) => (
            <section key={k} className="panel flush" aria-labelledby={`dim-${k}`}>
              <div className="panel-head">
                <h2 id={`dim-${k}`}>By {label.toLowerCase()}</h2>
              </div>
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th scope="col">{label}</th>
                      <th scope="col">Sent</th>
                      <th scope="col">Replies</th>
                      <th scope="col">Rate</th>
                      <th scope="col" className="bar-col">
                        <span className="sr-only">Rate as a bar</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {attribution(facts, by).map((r) => (
                      <tr key={r.key}>
                        <td className="nowrap">{r.key}</td>
                        <td className="num">{r.n}</td>
                        <td className="num">{r.replies}</td>
                        <td className={r.pct == null ? "muted" : "num"}>{pct(r.pct)}</td>
                        <td className="bar-col" aria-hidden="true">
                          {/* No bar for a group too small to have a rate: an empty track would read as 0%. */}
                          {r.pct == null ? null : (
                            <span className="rate-bar">
                              <i style={{ width: `${Math.min(100, r.pct)}%` }} />
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {facts.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="muted">
                          Nothing submitted yet.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      </div>
    </>
  );
}
