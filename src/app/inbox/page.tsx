import Link from "next/link";
import { ActionForm, PendingButton } from "../action-form";
import { addHiringCafeAction, dismissRoleAction, importExtractAction, queueRolesAction } from "../actions";
import { TopBar } from "../top-bar";
import { getSupabase } from "@/lib/supabase";
import { OUTCOMES, type Outcome } from "@/lib/intake/record";

export const dynamic = "force-dynamic";

const WORD: Record<Outcome, [string, string]> = {
  added: ["Added", "good"],
  already_had: ["Already had", "neutral"],
  filtered: ["Filtered", "attention"],
  needs_info: ["Needs info", "attention"],
};

interface Batch {
  id: string;
  uploaded_by: "user" | "muse";
  format: string;
  file_name: string | null;
  created_at: string;
  counts: Partial<Record<Outcome, number>>;
}
interface Line {
  position: number;
  url: string;
  company: string;
  title: string;
  location: string;
  outcome: Outcome;
  reason: string;
}

/** Where an uploaded row's role is now, and what you can do with it. */
interface RoleNow {
  id: string;
  status: string;
}
const norm = (u: string) => u.trim().toLowerCase().replace(/\/+$/, "");
const STATUS_WORD: Record<string, [string, string]> = {
  new: ["Waiting for you", "neutral"],
  filtered: ["Filtered", "attention"],
  queued: ["In review", "good"],
  carried_over: ["In review", "good"],
  skipped: ["Skipped", "neutral"],
  dropped: ["Dropped", "neutral"],
  closed: ["Closed", "neutral"],
};
const SENDABLE = ["new", "filtered", "skipped", "dropped"];

const when = (d: string) =>
  new Date(d).toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ b?: string; show?: string }> }) {
  const db = getSupabase();
  const { b, show } = await searchParams;
  const batches: Batch[] = db
    ? (((await db.from("intake_batches").select("id, uploaded_by, format, file_name, created_at, counts").order("created_at", { ascending: false }).limit(30)).data ?? []) as Batch[])
    : [];
  const open = batches.find((x) => x.id === b) ?? batches[0];
  const filter = OUTCOMES.includes(show as Outcome) ? (show as Outcome) : null;
  let lines: Line[] = [];
  if (db && open) {
    let q = db.from("intake_rows").select("position, url, company, title, location, outcome, reason").eq("batch_id", open.id).order("position").limit(500);
    if (filter) q = q.eq("outcome", filter);
    lines = ((await q).data ?? []) as Line[];
  }
  // Uploads keep the employer link; the role it became is found by that link.
  const roleByUrl = new Map<string, RoleNow>();
  const urls = [...new Set(lines.flatMap((l) => (/^https?:\/\//i.test(l.url) ? [l.url.trim(), l.url.trim().replace(/\/+$/, ""), `${l.url.trim().replace(/\/+$/, "")}/`] : [])))];
  if (db && urls.length)
    for (let i = 0; i < urls.length; i += 150) {
      const { data } = await db.from("roles").select("id, status, jd_url").in("jd_url", urls.slice(i, i + 150));
      for (const r of (data ?? []) as (RoleNow & { jd_url: string })[]) roleByUrl.set(norm(r.jd_url), r);
    }
  const roleOf = (l: Line) => roleByUrl.get(norm(l.url));
  const waiting = lines.map(roleOf).filter((r): r is RoleNow => r?.status === "new");
  const total = (x: Batch) => OUTCOMES.reduce((n, o) => n + (x.counts[o] ?? 0), 0);

  return (
    <>
      <TopBar title="Inbox">
        <span>
          <b>{batches.length}</b> uploads · <b>{batches.reduce((n, x) => n + (x.counts.added ?? 0), 0)}</b> roles added
        </span>
      </TopBar>
      <div className="page">
        {!db ? <p className="notice">Database not connected yet, so uploads can&apos;t be stored.</p> : null}
        <section className="panel" aria-labelledby="upload">
          <div className="panel-head">
            <h2 id="upload">Upload a HiringCafe extract</h2>
            <span>Scored and tailored right away, queued first</span>
          </div>
          <ActionForm action={importExtractAction} className="settings-form">
            <label>
              <span>Drop or choose a HiringCafe CSV or markdown extract (up to 500 rows)</span>
              <input type="file" name="file" accept=".csv,.md,.markdown,.txt,text/csv,text/markdown,text/plain" />
            </label>
            <label>
              <span>Or paste the extract</span>
              <textarea name="text" rows={6} placeholder={"## Staff Product Manager, Risk at Stripe\nLocation: San Francisco, CA\n$240k - $290k\nhttps://boards.greenhouse.io/stripe/jobs/123"} />
              <small className="muted">
                A CSV needs a <b>url</b> column (the employer&apos;s job link); <b>company</b>, <b>title</b>, <b>location</b>, <b>pay</b> and{" "}
                <b>description</b> are read too. Markdown is split into one card per heading with an employer link. Greenhouse, Lever and Ashby
                links are read from the company&apos;s own board, never from HiringCafe. Muse can upload the same way.
              </small>
            </label>
            <PendingButton label="Upload" busy="Reading rows…" className="button primary" />
          </ActionForm>
          <ActionForm action={addHiringCafeAction} className="settings-form">
            <label>
              <span>One role: employer job link</span>
              <input type="url" name="url" required placeholder="https://job-boards.greenhouse.io/company/jobs/123" />
            </label>
            <PendingButton label="Add role" busy="Adding…" />
          </ActionForm>
        </section>

        <section className="panel flush" aria-labelledby="history">
          <div className="panel-head">
            <h2 id="history">Uploads ({batches.length})</h2>
            <span>Newest first</span>
          </div>
          {batches.map((x) => (
            <Link key={x.id} href={`/inbox?b=${x.id}`} className="row" aria-current={x === open ? "true" : undefined}>
              <div className="who">
                <span>
                  <b>{x.file_name ?? (x.format === "csv" ? "Pasted CSV" : "Pasted markdown")}</b> · {x.uploaded_by === "muse" ? "Muse" : "You"},{" "}
                  {when(x.created_at)}
                </span>
              </div>
              <em className="state good">{x.counts.added ?? 0} added</em>
              <span className="muted">of {total(x)}</span>
            </Link>
          ))}
          {batches.length === 0 ? <p className="row muted">No uploads yet. Export a search from HiringCafe and drop it above.</p> : null}
        </section>

        {open ? (
          <section className="panel flush" aria-labelledby="rows">
            <div className="panel-head">
              <h2 id="rows">Rows of this upload</h2>
              {waiting.length ? (
                <ActionForm action={queueRolesAction}>
                  {waiting.map((r) => (
                    <input key={r.id} type="hidden" name="roleId" value={r.id} />
                  ))}
                  <PendingButton label={`Send all ${waiting.length} new to Review`} busy="Sending…" className="button primary" />
                </ActionForm>
              ) : null}
              <nav className="chips" aria-label="Filter rows">
                <Link className="chip-button" href={`/inbox?b=${open.id}`} aria-current={!filter ? "true" : undefined}>
                  All {total(open)}
                </Link>
                {OUTCOMES.map((o) => (
                  <Link key={o} className="chip-button" href={`/inbox?b=${open.id}&show=${o}`} aria-current={filter === o ? "true" : undefined}>
                    {WORD[o][0]} {open.counts[o] ?? 0}
                  </Link>
                ))}
              </nav>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Role</th>
                    <th>Place</th>
                    <th>Result</th>
                    <th>Why</th>
                    <th>Now</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.position}>
                      <td>{l.position}</td>
                      <td className="wrap">
                        {l.title || "Untitled"}
                        {l.company ? ` at ${l.company}` : ""}
                        {/^https?:\/\//i.test(l.url) ? (
                          <>
                            {" "}
                            <a href={l.url} target="_blank" rel="noopener noreferrer">
                              link
                            </a>
                          </>
                        ) : null}
                      </td>
                      <td>{l.location || "–"}</td>
                      <td>
                        <em className={`state ${WORD[l.outcome][1]}`}>{WORD[l.outcome][0]}</em>
                      </td>
                      <td className="wrap">{l.reason}</td>
                      {(() => {
                        const r = roleOf(l);
                        if (!r)
                          return (
                            <>
                              <td className="muted">{l.outcome === "added" || l.outcome === "already_had" ? "–" : "Not stored"}</td>
                              <td />
                            </>
                          );
                        const [word, tone] = STATUS_WORD[r.status] ?? [r.status, "neutral"];
                        return (
                          <>
                            <td>
                              {r.status === "queued" || r.status === "carried_over" ? (
                                <Link href="/review">{word}</Link>
                              ) : (
                                <em className={`state ${tone}`}>{word}</em>
                              )}
                            </td>
                            <td className="row-actions">
                              {SENDABLE.includes(r.status) ? (
                                <ActionForm action={queueRolesAction}>
                                  <input type="hidden" name="roleId" value={r.id} />
                                  <PendingButton
                                    label={r.status === "filtered" ? "Review anyway" : "Send to review"}
                                    busy="Sending…"
                                    className={r.status === "new" ? "button primary" : "button"}
                                  />
                                </ActionForm>
                              ) : null}
                              {r.status === "new" ? (
                                <ActionForm action={dismissRoleAction}>
                                  <input type="hidden" name="roleId" value={r.id} />
                                  <PendingButton label="Skip" busy="Skipping…" className="button" />
                                </ActionForm>
                              ) : null}
                            </td>
                          </>
                        );
                      })()}
                    </tr>
                  ))}
                </tbody>
              </table>
              {lines.length === 0 ? <p className="row muted">No rows with this result.</p> : null}
            </div>
          </section>
        ) : null}
      </div>
    </>
  );
}
