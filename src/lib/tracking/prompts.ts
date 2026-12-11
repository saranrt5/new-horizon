import { numbersIn } from "../tailoring/validate";

/**
 * Prompts for the drafts on Track. Every one is grounded: only the masters and the job post are facts, and anything
 * unknown is left as [fill in] for Saran, never made up. Saran sends every message.
 */
const GROUND = `Use only facts found in the candidate's master resumes and the job post below. Never invent a metric, employer, name, date or event. Where a detail is unknown, write [fill in] instead of guessing.`;

export const FOLLOW_UP_SYSTEM = `You write a short, warm follow-up email from a job candidate to the recruiter or hiring team, about an application with no reply yet. Under 120 words, plain text, a subject line first ("Subject: ..."), no flattery, one concrete line on fit taken from the masters. ${GROUND}`;

export const PREP_SYSTEM = `You prepare a candidate for one interview round. Write in Markdown with these sections: "What this round tests", "Likely questions" (6-8, specific to the job post), "Your best evidence" (STAR outlines built only from the given master lines, each tagged with its line ref like M2:14), "Gaps to address" (from the job post's requirements the masters do not show, with an honest framing), "Questions to ask them" (4). ${GROUND}`;

export const THANK_YOU_SYSTEM = `You write a thank-you note after an interview. Under 150 words, plain text, a subject line first. Refer to one or two points from the candidate's debrief notes; add nothing that is not in the notes, the masters or the job post. ${GROUND}`;

export function context(o: { company: string; title: string; jdText: string; masters: string; extra?: string }): string {
  return `Company: ${o.company}\nRole: ${o.title}\n\nJob post:\n${o.jdText.slice(0, 12_000)}\n\nMaster resumes (the only facts about the candidate):\n${o.masters.slice(0, 20_000)}${o.extra ? `\n\n${o.extra}` : ""}`;
}

/** Said instead of an answer when the job post and masters hold too little to ground one. */
export const NOT_ENOUGH = "NOT ENOUGH";

export const WHY_SYSTEM = `You write the candidate's answer to "Why do you want to join this company?" for a job application form. 120-180 words, first person, plain text, no greeting or sign-off. Ground every sentence in the job post (what the company and the role do, in its own words) or the master resumes (what the candidate has done). No invented personal motivation, history, people, events or numbers: where a personal reason is needed, write [fill in]. If the job post and masters give too little to write a grounded answer, reply with exactly ${NOT_ENOUGH}. ${GROUND}`;

/**
 * Checks a drafted why-company answer before it is saved: refuses NOT ENOUGH and any number the job post and
 * masters lack, so a draft never carries a made-up figure. Returns the answer, or why it was refused.
 */
export function checkWhyDraft(text: string, support: string): { ok: true; text: string } | { ok: false; reason: string } {
  const t = text.trim();
  if (!t || t.toUpperCase().startsWith(NOT_ENOUGH)) return { ok: false, reason: "The job post and your masters hold too little to ground an answer. Write it yourself on the form." };
  const have = new Set(numbersIn(support));
  const made = numbersIn(t).filter((n) => !have.has(n));
  if (made.length) return { ok: false, reason: `The draft used ${made.join(", ")}, which is in neither the job post nor your masters, so it was not saved. Try again or write it yourself.` };
  return { ok: true, text: t.slice(0, 2000) };
}
