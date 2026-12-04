"use server";
import { revalidatePath } from "next/cache";
import { reviewStore } from "@/lib/review/server";
import { logRun } from "@/lib/runs";
import { getSupabase } from "@/lib/supabase";
import { tailoringDeps } from "@/lib/tailoring/cron";
import { runTailorCollect, runTailorSubmit } from "@/lib/tailoring/pipeline";

// The user's own actions. Only the password-protected screens call these; Muse and the extension never do.
function store() {
  const s = reviewStore();
  if (!s) throw new Error("Database is not configured");
  return s;
}
const field = (fd: FormData, k: string) => {
  const v = fd.get(k);
  if (typeof v !== "string" || !v) throw new Error(`missing ${k}`);
  return v;
};

export async function approveAction(fd: FormData) {
  await store().approve(field(fd, "roleId"), field(fd, "resumeId"), field(fd, "pdfSha256"));
  revalidatePath("/review");
  revalidatePath("/apply");
}

export async function skipAction(fd: FormData) {
  await store().skip(field(fd, "roleId"));
  revalidatePath("/review");
}

export async function submittedAction(fd: FormData) {
  await store().markSubmitted(field(fd, "applicationId"));
  revalidatePath("/apply");
}

export async function handOffAction(fd: FormData) {
  await store().handOffToMuse(field(fd, "applicationId"));
  revalidatePath("/apply");
}

/** The Retry now button on Today: the tailoring run, now instead of at the next slot. Roles keep their 2-try limit. */
export async function retryTailoringAction() {
  const deps = tailoringDeps();
  const db = getSupabase();
  if (!deps || !db) throw new Error("Database is not configured");
  await logRun(db, "tailor", async () => ({ collected: await runTailorCollect(deps), submitted: await runTailorSubmit(deps) }));
  revalidatePath("/");
}
