import { isUS } from "./rules";
import type { Item } from "./review/store";

export type Tone = "urgent" | "attention" | "ready";

/** One thing on the Today screen that needs the user, with the one action that clears it. */
export interface HotTopic {
  key: string;
  count: number;
  title: string;
  detail: string;
  action: string;
  href: string;
  tone: Tone;
}

export interface Overdue {
  company: string;
  title: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** About 3.5 hours for 40 roles, from the pilot. */
const MINUTES_PER_ROLE = 5;

/** What needs the user today, most urgent first. Empty means nothing is waiting on them. */
export function hotTopics(queue: Item[], ready: Item[], overdue: Overdue[], spendUsd: number | null, capUsd: number): HotTopic[] {
  const out: HotTopic[] = [];

  if (spendUsd != null && spendUsd >= capUsd * 0.8) {
    out.push({
      key: "spend",
      count: Math.round(spendUsd),
      title: spendUsd >= capUsd ? "AI spend reached the cap" : "AI spend is near the cap",
      detail: `$${spendUsd.toFixed(2)} of $${capUsd} this month. Scoring and tailoring stop at the cap.`,
      action: "See spend",
      href: "/report#spend",
      tone: "urgent",
    });
  }

  if (overdue.length) {
    const first = overdue[0];
    out.push({
      key: "receipts",
      count: overdue.length,
      title: "No receipt after 48 hours",
      detail: `${first.company}, ${first.title}${overdue.length > 1 ? ` and ${plural(overdue.length - 1, "more")}` : ""}. The application may not have gone through.`,
      action: "Check them",
      href: "/report#receipts",
      tone: "urgent",
    });
  }

  if (queue.length) {
    const us = queue.filter((i) => i.geography && isUS(i.geography)).length;
    const lastDay = queue.filter((i) => i.carriedOver).length;
    const parts = [`${us} US, ${queue.length - us} other regions.`];
    if (lastDay) parts.push(`${plural(lastDay, "role")} carried over from yesterday and ${lastDay === 1 ? "drops" : "drop"} tonight.`);
    parts.push(`About ${queue.length * MINUTES_PER_ROLE} minutes.`);
    out.push({ key: "review", count: queue.length, title: "Roles to review", detail: parts.join(" "), action: "Start review", href: "/review", tone: "ready" });
  }

  const mine = ready.filter((i) => !i.handedToMuse);
  if (mine.length) {
    out.push({
      key: "submit",
      count: mine.length,
      title: "Approved and ready to submit",
      detail: "Do them in your Submit sitting, or hand them to Muse.",
      action: "Open Submit",
      href: "/apply",
      tone: "ready",
    });
  }

  const codes = ready.filter((i) => i.codeRequested);
  if (codes.length) {
    out.push({
      key: "codes",
      count: codes.length,
      title: "Form waiting for an email code",
      detail: `${codes[0].company}. Muse and the extension are reading your mailbox for it.`,
      action: "Open Submit",
      href: "/apply",
      tone: "attention",
    });
  }

  const flagged = queue.filter((i) => i.resume && i.resume.flags.length > 0).length;
  if (flagged) {
    out.push({
      key: "facts",
      count: flagged,
      title: "Facts to confirm before approving",
      detail: `${plural(flagged, "resume uses", "resumes use")} a fact found only in master 1. Confirm or remove it during review.`,
      action: "Review them",
      href: "/review",
      tone: "attention",
    });
  }

  return out;
}
