"use client";
import { useFormStatus } from "react-dom";

/** A submit button that shows it is working and can't be pressed twice while its action runs. */
export function PendingButton({ label, busy = "Running…", className = "button" }: { label: string; busy?: string; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button className={className} disabled={pending} aria-busy={pending}>
      {pending ? busy : label}
    </button>
  );
}
