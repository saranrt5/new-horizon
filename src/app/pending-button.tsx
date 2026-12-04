"use client";
import { useFormStatus } from "react-dom";

/** A submit button that shows it is working and can't be pressed twice while its action runs. */
export function PendingButton({ label, busy = "Running…" }: { label: string; busy?: string }) {
  const { pending } = useFormStatus();
  return (
    <button className="button" disabled={pending} aria-busy={pending}>
      {pending ? busy : label}
    </button>
  );
}
