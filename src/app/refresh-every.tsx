"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-renders the server parts (layout included) every `ms` while mounted, so a shared banner can't go stale. */
export function RefreshEvery({ ms }: { ms: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), ms);
    return () => clearInterval(t);
  }, [router, ms]);
  return null;
}
