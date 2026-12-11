import { createHash } from "node:crypto";
import Link from "next/link";
import { getSupabase } from "@/lib/supabase";
import { GEO } from "../role-card";
import { TopBar } from "../top-bar";
import {
  DEFAULT_SLOTS,
  readyToTailor,
  type ResumeSlot,
} from "@/lib/resume-slots";
import { SOURCE_TYPES } from "@/lib/tailoring/extract";
import { ActionForm, PendingButton } from "../action-form";
import { uploadSourceAction } from "../actions";
import { AnswerBank, type AnswerRow } from "./answer-bank";

const TABS = [
  ["tailored", "Tailored resumes"],
  ["confirm", "Lines to confirm"],
  ["masters", "Sources"],
] as const;
type Tab = (typeof TABS)[number][0];

interface Row {
  id: string;
  roleId: string;
  company: string;
  title: string;
  geography: string | null;
  status: string;
  created: string;
  promptVersion: string | null;
  flags: number;
  fit: number | null;
  fitAfter: number | null;
  pdf: string | null;
  docx: string | null;
}

/** The newest 100 tailored resumes with their role, fit before and after tailoring, and signed file links. */
async function loadTailored(): Promise<Row[]> {
  const db = getSupabase();
  if (!db) return [];
  const { data } = await db
    .from("tailored_resumes")
    .select(
      "id, role_id, status, created_at, prompt_version, review_flags, pdf_path, docx_path, roles(company, title, geography)",
    )
    .order("created_at", { ascending: false })
    .limit(100);
  const rows = (data ?? []) as unknown as {
    id: string;
    role_id: string;
    status: string;
    created_at: string;
    prompt_version: string | null;
    review_flags: unknown[] | null;
    pdf_path: string | null;
    docx_path: string | null;
    roles: { company: string; title: string; geography: string | null } | null;
  }[];
  const ids = [...new Set(rows.map((r) => r.role_id))];
  const paths = rows
    .flatMap((r) => [r.pdf_path, r.docx_path])
    .filter((p): p is string => !!p);
  const [{ data: scores }, signed] = await Promise.all([
    ids.length
      ? db
          .from("scores")
          .select("role_id, stage, score")
          .in("role_id", ids)
          .order("created_at", { ascending: false })
      : { data: [] },
    paths.length
      ? db.storage.from("tailored").createSignedUrls(paths, 3600)
      : { data: [] },
  ]);
  const links = new Map(
    (signed.data ?? [])
      .filter((x) => x.path && x.signedUrl)
      .map((x) => [x.path!, x.signedUrl]),
  );
  const score = (id: string, stage: string) =>
    (scores ?? []).find((s) => s.role_id === id && s.stage === stage)?.score ??
    null;
  return rows.map((r) => ({
    id: r.id,
    roleId: r.role_id,
    company: r.roles?.company ?? "",
    title: r.roles?.title ?? "",
    geography: r.roles?.geography ?? null,
    status: r.status,
    created: r.created_at.slice(0, 10),
    promptVersion: r.prompt_version,
    flags: r.review_flags?.length ?? 0,
    fit: score(r.role_id, "pre_tailor"),
    fitAfter: score(r.role_id, "post_tailor"),
    pdf: r.pdf_path ? (links.get(r.pdf_path) ?? null) : null,
    docx: r.docx_path ? (links.get(r.docx_path) ?? null) : null,
  }));
}

const STATUS: Record<string, string> = {
  draft: "Draft",
  approved: "Approved",
  rejected: "Skipped",
};

function Table({ rows }: { rows: Row[] }) {
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th scope="col">Company</th>
            <th scope="col">Role</th>
            <th scope="col">Region</th>
            <th scope="col">Fit</th>
            <th scope="col">Status</th>
            <th scope="col">Created</th>
            <th scope="col">Files</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.company}</td>
              <td>
                <Link href={`/role/${r.roleId}`}>{r.title}</Link>
                {r.promptVersion?.endsWith("prompt-v2") && <Link href={`/resumes?verify=${r.id}#verification`}> · Verify v2 PDF</Link>}
                {r.flags ? (
                  <span className="chip tone-attention">
                    {" "}
                    {r.flags} to confirm
                  </span>
                ) : null}
              </td>
              <td>{GEO[r.geography ?? ""] ?? "Unknown"}</td>
              <td>
                {r.fit == null
                  ? "–"
                  : r.fitAfter == null
                    ? r.fit
                    : `${r.fit} → ${r.fitAfter}`}
              </td>
              <td>{STATUS[r.status] ?? r.status}</td>
              <td>{r.created}</td>
              <td className="files">
                {r.pdf ? (
                  <a href={r.pdf} target="_blank" rel="noreferrer">
                    PDF
                  </a>
                ) : null}{" "}
                {r.docx ? (
                  <a href={r.docx} target="_blank" rel="noreferrer">
                    Word
                  </a>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const dynamic = "force-dynamic";

async function loadSlots(): Promise<ResumeSlot[]> {
  const db = getSupabase();
  if (!db) return DEFAULT_SLOTS;
  const { data, error } = await db
    .from("resume_sources")
    .select("kind, slot, label, is_empty, notes, updated_at, content_sha256")
    .order("kind", { ascending: false })
    .order("slot");
  if (error || !data) return DEFAULT_SLOTS;
  // Every slot shows, uploaded or not (a cleared database has no rows).
  return DEFAULT_SLOTS.map((d) => {
    const r = data.find((x) => x.kind === d.kind && x.slot === d.slot);
    return r ? { kind: r.kind, slot: r.slot, label: r.label, isEmpty: r.is_empty, notes: r.notes, updatedAt: r.updated_at, sha: r.content_sha256 } : d;
  });
}

/** Answer bank for the Sources list: every row, grouped by topic in the view. */
async function loadAnswers(): Promise<AnswerRow[] | null> {
  const db = getSupabase();
  if (!db) return null;
  const { data } = await db
    .from("answer_bank")
    .select("id, question_key, topic, question, answer, detail, status, use_in")
    .order("topic")
    .order("question_key");
  return data ?? null;
}

async function Verification({id}: {id: string}) {
  const db = getSupabase();
  if (!db || !/^[a-f0-9-]{36}$/i.test(id)) return null;
  const {data} = await db.from("tailored_resumes")
    .select("pdf_path,pdf_sha256,model,prompt_version,validation,assessment:output_json->assessment,layout:output_json->layout")
    .eq("id",id).single();
  if (!data?.pdf_path) return <p>Résumé file unavailable.</p>;
  const [file, citations] = await Promise.all([db.storage.from("tailored").download(data.pdf_path),
    db.from("tailored_bullets").select("id",{count:"exact",head:true}).eq("tailored_resume_id",id)]);
  const bytes = file.data && Buffer.from(await file.data.arrayBuffer());
  const verified = bytes && bytes.subarray(0,5).toString() === "%PDF-" && createHash("sha256").update(bytes).digest("hex") === data.pdf_sha256;
  const audit = data.layout as {pages?: number; checks?: {pass:boolean}[]} | null;
  const assessment = data.assessment as {criteria?: unknown[]; content_plan?: unknown[]} | null;
  return <section className="panel" id="verification" aria-label="Résumé verification"><h2>Résumé verification</h2>
    <p>{verified ? "Stored PDF matches its SHA-256 fingerprint." : "PDF verification failed."}</p>
    <p>{data.prompt_version} · {data.model}</p>
    <p>{assessment?.criteria?.length ?? 0} scoring criteria · {assessment?.content_plan?.length ?? 0} content plan rows · {citations.count ?? 0} sourced lines</p>
    <p>{data.validation?.errors?.length ?? "Unknown"} grounding errors · {audit?.pages ?? "Unknown"} equivalent pages · {audit?.checks?.filter(c => c.pass).length ?? 0}/{audit?.checks?.length ?? 0} layout checks passed</p>
  </section>;
}

export default async function ResumesPage({
  searchParams,
}: {
  searchParams: Promise<{
    verify?: string;
    tab?: string;
    geo?: string;
    status?: string;
    q?: string;
  }>;
}) {
  const sp = await searchParams;
  const tab: Tab = TABS.some(([k]) => k === sp.tab)
    ? (sp.tab as Tab)
    : "tailored";
  const [slots, all, answers] = await Promise.all([
    loadSlots(),
    loadTailored(),
    loadAnswers(),
  ]);
  const { ready, missing } = readyToTailor(slots);
  const confirmedAnswers = (answers ?? []).filter((r) => r.status.startsWith("confirmed")).length;
  const upload = !!getSupabase(); // uploads need the database; sample mode shows the slots only
  const confirm = all.filter((r) => r.status === "draft" && r.flags > 0);
  const q = (sp.q ?? "").trim().toLowerCase();
  const shown = all.filter(
    (r) =>
      (!sp.geo || r.geography === sp.geo) &&
      (!sp.status || r.status === sp.status) &&
      (!q ||
        `${r.company} ${r.title} ${GEO[r.geography ?? ""] ?? ""}`
          .toLowerCase()
          .includes(q)),
  );
  const count = {
    tailored: all.length,
    confirm: confirm.length,
    masters: slots.length,
  };
  return (
    <>
      <TopBar
        title={
          confirm.length
            ? `Library · ${confirm.length} with lines to confirm`
            : "Library"
        }
      >
        <span>
          Files are always named <code>Saran_Ravindranath_Resume.pdf</code>
        </span>
      </TopBar>
      <div className="page library-page">
        {sp.verify && <Verification id={sp.verify} />}
        <nav className="tabs" aria-label="Resume views">
          {TABS.map(([k, label]) => (
            <Link
              key={k}
              href={k === "tailored" ? "/resumes" : `/resumes?tab=${k}`}
              aria-current={k === tab ? "page" : undefined}
            >
              {label} ({count[k]})
            </Link>
          ))}
        </nav>
        {tab === "tailored" ? (
          <section className="panel flush" aria-label="Tailored resumes">
            <form className="filters" method="get">
              <select
                name="geo"
                defaultValue={sp.geo ?? ""}
                aria-label="Region"
              >
                <option value="">All regions</option>
                {Object.entries(GEO).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <select
                name="status"
                defaultValue={sp.status ?? ""}
                aria-label="Status"
              >
                <option value="">All statuses</option>
                {Object.entries(STATUS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <input
                type="search"
                name="q"
                defaultValue={sp.q ?? ""}
                placeholder="Search company, role, region"
                aria-label="Search"
              />
              <button className="button">Filter</button>
            </form>
            {shown.length ? (
              <Table rows={shown} />
            ) : (
              <p className="row muted">No tailored resumes match.</p>
            )}
          </section>
        ) : null}
        {tab === "confirm" ? (
          <section className="panel flush" aria-label="Lines to confirm">
            <div className="panel-head">
              <h2>Lines found only in master 1</h2>
              <Link href="/review">Confirm them in Review</Link>
            </div>
            {confirm.length ? (
              <Table rows={confirm} />
            ) : (
              <p className="row muted">Nothing to confirm.</p>
            )}
          </section>
        ) : null}
        {tab === "masters" ? (
          <>
            <p className="lead">
              One template sets the layout. Up to three masters hold the facts.
              Every tailored resume is an extract of the masters, and every
              bullet points back to its master line.
            </p>
            <div className="notice">
              {ready
                ? "Ready to tailor."
                : `Needed before tailoring: ${missing.join(", ")}.`}
            </div>
            <section className="panel flush" aria-label="Master resume sources">
              <div className="panel-head">
                <h2>Master resume sources</h2>
                <span className="muted">Tailoring reads only these</span>
              </div>
              <p className="muted source-help">
                PDF, .txt or .md, up to 5 MB. The text is pulled out line by line and checked before it replaces the slot.
                Master 2 leads every resume and wins when masters disagree; facts only in master 1 are flagged for you; master 3 never carries numbers.
              </p>
              <ul className="sources">
                {slots.map((s) => (
                  <li key={`${s.kind}-${s.slot}`}>
                    <div>
                      <b>{s.label ?? `${s.kind} ${s.slot}`}</b>
                      {s.notes ? <p className="muted">{s.notes}</p> : null}
                    </div>
                    <span className="mono muted">
                      {s.updatedAt ? `Updated ${s.updatedAt.slice(0, 10)}` : ""}
                      {s.sha ? ` · sha ${s.sha.slice(0, 8)}` : ""}
                    </span>
                    <span
                      className={`chip ${s.isEmpty ? "tone-attention" : "tone-good"}`}
                    >
                      {s.isEmpty ? "Empty slot" : "Filled"}
                    </span>
                    {upload ? (
                      <ActionForm action={uploadSourceAction} className="source-upload">
                        <input type="hidden" name="kind" value={s.kind} />
                        <input type="hidden" name="slot" value={s.slot} />
                        <label>
                          <span>{s.isEmpty ? "Upload" : "Replace"} {s.kind === "template" ? "template" : `master ${s.slot}`}</span>
                          <input type="file" name="file" accept={SOURCE_TYPES.join(",")} required />
                        </label>
                        {s.kind === "master" ? (
                          <label>
                            <span>Name (optional)</span>
                            <input name="label" maxLength={80} placeholder={s.label ?? ""} />
                          </label>
                        ) : null}
                        <PendingButton label={s.isEmpty ? "Upload" : "Replace"} busy="Reading…" />
                      </ActionForm>
                    ) : null}
                  </li>
                ))}
                {answers ? (
                  <li>
                    <div>
                      <b>Answer bank</b>
                      <p className="muted">Standing answers for application forms.</p>
                    </div>
                    <span className="mono muted">
                      {confirmedAnswers} of {answers.length} confirmed
                    </span>
                    <span
                      className={`chip ${confirmedAnswers < answers.length ? "tone-attention" : "tone-good"}`}
                    >
                      {confirmedAnswers < answers.length ? "Open answers" : "Confirmed"}
                    </span>
                    {answers.length ? <AnswerBank rows={answers} /> : null}
                  </li>
                ) : null}
              </ul>
            </section>
          </>
        ) : null}
      </div>
    </>
  );
}
