import { getSupabase } from "@/lib/supabase";
import { TopBar } from "../top-bar";
import { DEFAULT_SLOTS, readyToTailor, type ResumeSlot } from "@/lib/resume-slots";

export const dynamic = "force-dynamic";

async function loadSlots(): Promise<ResumeSlot[]> {
  const db = getSupabase();
  if (!db) return DEFAULT_SLOTS;
  const { data, error } = await db
    .from("resume_sources")
    .select("kind, slot, label, is_empty, notes, updated_at")
    .order("kind", { ascending: false })
    .order("slot");
  if (error || !data) return DEFAULT_SLOTS;
  return data.map((r) => ({
    kind: r.kind,
    slot: r.slot,
    label: r.label,
    isEmpty: r.is_empty,
    notes: r.notes,
    updatedAt: r.updated_at,
  }));
}

export default async function ResumesPage() {
  const slots = await loadSlots();
  const { ready, missing } = readyToTailor(slots);
  return (
    <>
      <TopBar title="Resumes" />
      <div className="page">
        <p className="lead">
          One template sets the layout. Up to three masters hold the facts. Every tailored resume is an extract of the masters, and every bullet
          points back to its master line.
        </p>
        <div className="notice">{ready ? "Ready to tailor." : `Needed before tailoring: ${missing.join(", ")}.`}</div>
        <div className="grid">
          {slots.map((s) => (
            <div className="panel" key={`${s.kind}-${s.slot}`}>
              <h2>{s.label ?? `${s.kind} ${s.slot}`}</h2>
              <span className={`chip ${s.isEmpty ? "tone-attention" : "tone-good"}`} style={{ alignSelf: "flex-start" }}>
                {s.isEmpty ? "empty slot" : "filled"}
              </span>
              {s.notes ? <p className="muted">{s.notes}</p> : null}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
