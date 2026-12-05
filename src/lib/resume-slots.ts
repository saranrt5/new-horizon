import { MAX_MASTER_SLOTS, type ResumeSourceKind } from "./domain";

export interface ResumeSlot {
  kind: ResumeSourceKind;
  slot: number;
  label: string | null;
  isEmpty: boolean;
  notes?: string | null;
  updatedAt?: string | null;
  sha?: string | null;
}

/** The four slots the migration seeds: 1 template + 3 masters, all empty. */
export const DEFAULT_SLOTS: ResumeSlot[] = [
  { kind: "template", slot: 1, label: "Resume template", isEmpty: true, notes: "Layout only: fonts, section order, margins, 2.5-page length." },
  { kind: "master", slot: 1, label: "Master 1", isEmpty: true, notes: "Suggested: Product Management." },
  { kind: "master", slot: 2, label: "Master 2", isEmpty: true, notes: "Suggested: Program Management." },
  { kind: "master", slot: 3, label: "Master 3", isEmpty: true, notes: "Optional." },
];

/** Tailoring needs the template and at least one master filled. */
export function readyToTailor(slots: ResumeSlot[]): { ready: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!slots.some((s) => s.kind === "template" && !s.isEmpty)) missing.push("resume template");
  const masters = slots.filter((s) => s.kind === "master" && !s.isEmpty);
  if (masters.length === 0) missing.push("at least one master resume");
  if (slots.filter((s) => s.kind === "master").length > MAX_MASTER_SLOTS) {
    missing.push(`no more than ${MAX_MASTER_SLOTS} master resumes`);
  }
  return { ready: missing.length === 0, missing };
}
