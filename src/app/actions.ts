"use server";
import { revalidatePath } from "next/cache";
import { reviewStore } from "@/lib/review/server";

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
