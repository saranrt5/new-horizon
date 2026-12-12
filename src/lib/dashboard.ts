import { isUS } from "./rules";
import type { Item } from "./review/store";
import type { RunCard } from "./runs";

export type Tone = "urgent" | "attention" | "ready" | "routine";

/** One thing on the Today screen that needs the user, with the one action that clears it. */
export interface HotTopic {
  key: string;
  count: number;
  title: string;
  detail: string;
  action: string;
  href: string;
  tone: Tone;
  /** Show a "Retry in Review" link (tailoring). It never starts paid work: the user presses Tailor on Review. */
  retry?: boolean;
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
    const named = overdue.slice(0, 2).map((o) => `${o.company}, ${o.title}`).join(" · ");
    out.push({
      key: "receipts",
      count: overdue.length,
      title: `${plural(overdue.length, "application")} ${overdue.length === 1 ? "has" : "have"} no receipt after 48 hours`,
      detail: overdue.length > 2 ? `${named} and ${overdue.length - 2} more` : named,
      action: "Check them",
      href: "/report#receipts",
      tone: "urgent",
    });
  }

  const back = ready.filter((i) => i.blocker);
  if (back.length) {
    out.push({
      key: "blocked",
      count: back.length,
      title: `Muse handed back ${plural(back.length, "application")}`,
      detail: `${back[0].company}: ${back[0].blocker!.reason}`.slice(0, 200),
      action: "Clear it",
      href: "/apply",
      tone: "urgent",
    });
  }

  const codes = ready.filter((i) => i.codeRequested);
  if (codes.length) {
    out.push({
      key: "codes",
      count: codes.length,
      title: `${plural(codes.length, "form")} ${codes.length === 1 ? "is" : "are"} waiting for an email code`,
      detail: `${codes[0].company}, ${codes[0].title}. Muse and the extension are reading your mailbox for it.`,
      action: "Open",
      href: "/apply",
      tone: "attention",
    });
  }

  // Only roles with a resume are review work; roles still waiting for one show as their own item (stuckTopic).
  const decidable = queue.filter((i) => i.resume);
  if (decidable.length) {
    const us = decidable.filter((i) => i.geography && isUS(i.geography)).length;
    const lastDay = decidable.filter((i) => i.carriedOver).length;
    const other = decidable.length - us;
    const parts = [`${us} US, ${other} ${other === 1 ? "other region" : "other regions"}`];
    if (lastDay) parts.push(`${lastDay} on ${lastDay === 1 ? "its" : "their"} last day`);
    parts.push(`about ${decidable.length * MINUTES_PER_ROLE} min`);
    out.push({ key: "review", count: decidable.length, title: `Review ${plural(decidable.length, "role")}`, detail: parts.join(" · "), action: "Start review", href: "/review", tone: "ready" });
  }

  const mine = ready.filter((i) => !i.handedToMuse);
  if (mine.length) {
    out.push({
      key: "submit",
      count: mine.length,
      title: `Submit ${mine.length} approved ${mine.length === 1 ? "application" : "applications"}`,
      detail: "Open each form and the extension fills it, or hand it to Muse.",
      action: "Submit sitting",
      href: "/apply",
      tone: "ready",
    });
  }

  const muse = ready.filter((i) => i.handedToMuse);
  if (muse.length) {
    const oldest = muse.map((i) => i.museHandoffAt).filter((s): s is string => !!s).sort()[0];
    const since = oldest && new Date(oldest).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    out.push({
      key: "muse",
      count: muse.length,
      title: `${plural(muse.length, "application")} with Muse, not submitted yet`,
      detail: (since ? `Oldest handoff since ${since} Pacific. ` : "") + "Muse submits only when you ask it. Ask Muse to submit them, or take them back in Submit.",
      action: "See them",
      href: "/apply",
      tone: "routine",
    });
  }

  const flagged = queue.filter((i) => i.resume && i.resume.flags.length > 0).length;
  if (flagged) {
    out.push({
      key: "facts",
      count: flagged,
      title: `Confirm facts in ${plural(flagged, "resume")}`,
      detail: "Facts from master 1, or numbers from a line the resume did not cite. Keep them only if true for the role.",
      action: "Confirm",
      href: "/review",
      tone: "routine",
    });
  }

  return out;
}

/** Track work: mail to confirm, follow-ups due, interviews in the next 7 days. */
export function trackTopics(t: { suggestions: number; followUps: number; rounds: { company: string; at: string }[] }): HotTopic[] {
  const out: HotTopic[] = [];
  if (t.suggestions)
    out.push({ key: "mail", count: t.suggestions, title: `Confirm ${plural(t.suggestions, "email")} about your applications`, detail: "Interview, offer or rejection emails. Nothing changes until you confirm.", action: "Confirm", href: "/track", tone: "attention" });
  if (t.rounds.length) {
    const first = t.rounds[0];
    const when = new Date(first.at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", hour: "numeric", minute: "2-digit" });
    out.push({ key: "rounds", count: t.rounds.length, title: `${plural(t.rounds.length, "interview")} in the next 7 days`, detail: `Next: ${first.company}, ${when} Pacific. Prep briefs are on Track.`, action: "Prepare", href: "/track", tone: "ready" });
  }
  if (t.followUps)
    out.push({ key: "followups", count: t.followUps, title: `${plural(t.followUps, "follow-up")} due`, detail: "No reply 5 days after Submit. Draft one, send it yourself.", action: "Draft", href: "/track", tone: "routine" });
  return out;
}

/**
 * Today's runs that failed, did not run, or partly went wrong, as Needs you items.
 * A later run of the same job that finished clears the item. Tailoring problems that remain show as
 * stuck roles instead (see stuckTopic), so a morning failure doesn't linger after a retry fixed it.
 * `pendingRoles` (roles with a tailoring job still pending) clears results that could not be saved once every one of
 * those roles was saved or failed by a later collect; without it they count as still open.
 */
export function runTopics(cards: RunCard[], pendingRoles?: Set<string>): HotTopic[] {
  const finished = (c: RunCard) => c.status === "done" || (c.status === "warn" && !!c.onlyRoleFailures);
  const unsavedResolved = (c: RunCard) => !!pendingRoles && !!c.unsavedRoles?.length && !c.skipped && !c.unsavedRoles.some((id) => pendingRoles.has(id));
  return cards.flatMap((c, i) => {
    if (c.status !== "failed" && c.status !== "missed" && c.status !== "warn") return [];
    if (c.onlyRoleFailures) return [];
    // What's left of it is role failures, which stuckTopic shows from current state.
    if (c.status === "warn" && unsavedResolved(c)) return [];
    if (cards.some((later) => later.job === c.job && later.at > c.at && finished(later))) return [];
    const what = c.status === "failed" ? "failed" : c.status === "missed" ? "did not run" : "needs a look";
    return [{
      key: `run-${i}`,
      count: 1,
      title: `${c.label} ${what}`,
      detail: c.error ?? c.detail,
      action: "See timeline",
      href: "#timeline",
      tone: c.status === "warn" ? "attention" : "urgent",
      retry: c.job === "tailor",
    }];
  });
}

/**
 * Queued roles with no resume and nothing tailoring for them, linking to Review, where Tailor gives them a fresh start.
 * Shown after one failed try too, not only after both: the next tailoring run can be hours away.
 * `stuck` is how many of them used both tries (a try fails the fact check or comes back unusable).
 */
export function stuckTopic(roles: { company: string; title: string }[], stuck = roles.length): HotTopic[] {
  if (!roles.length) return [];
  const named = roles.slice(0, 2).map((s) => `${s.company}, ${s.title}`).join(" · ");
  const why = stuck === roles.length ? "Both tries failed." : stuck ? `${stuck} used both tries.` : "The last try failed or none has run yet.";
  return [{
    key: "stuck",
    count: roles.length,
    title: `${plural(roles.length, "role")} ${roles.length === 1 ? "has" : "have"} no resume yet`,
    detail: `${roles.length > 2 ? `${named} and ${roles.length - 2} more` : named}. ${why} Review lists them; press Tailor there to try again.`,
    action: "Retry in Review",
    href: "/review",
    tone: "attention",
  }];
}
