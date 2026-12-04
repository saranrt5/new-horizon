"use client";
import { usePathname } from "next/navigation";

/** Hides its children on Today, which shows the same thing in its Happening now widget. */
export function NotOnToday({ children }: { children: React.ReactNode }) {
  return usePathname() === "/" ? null : children;
}
