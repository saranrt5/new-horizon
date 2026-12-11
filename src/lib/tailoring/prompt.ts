/**
 * Tailoring instructions. Saran's tailoring prompt v2 (2026-12-05, verbatim in BRIEF:
 * scorecard, diagnose, rewrite with 3A content checks, 3B layout, up to 3 pages, re-score, G and H)
 * on top of the extract-only rules of the approved pilot prompt
 * (pilot/TAILORING-PROMPT-v2.md), aligned with the resume-tailor skill
 * (PM addendum v3, 2026-12-01), restated for structured output.
 * The system prompt and the numbered masters are identical for every role,
 * so they sit in a cached prefix; only the job description changes.
 */
import { TAILOR_SHAPE } from "./schema";
import { bankForPrompt, type SourceBank } from "./sources";

export const TAILOR_PROMPT_VERSION = "tailor-v5.2-prompt-v2";

/** Saran's prompt v2, sections 1-4 verbatim (source: prd/07-tailoring-prompt-v2.md). */
export const BRIEF = `Review and rewrite my résumé for the specific product manager role in the attached job posting. Give me a candid assessment of how the original reads, a complete résumé I can submit, and a before-and-after comparison I can audit.

Use the posting as the source of hiring criteria. Use my original résumé and any career notes I supply as the sources of facts about me. If either the résumé or the posting is missing, ask for it. Otherwise, complete the first pass with what you have.

## 1. Build the scorecard before editing

Summarize in one sentence what this PM is being hired to accomplish, for which users, and at what scope. Use the posting to identify the product specialty and seniority where clear. Distinguish individual-contributor leadership from people management.

Choose 5–8 distinct criteria from the posting. Allocate 90 points across them according to their importance. Give explicit must-haves more weight than preferences. Reserve the remaining 10 points for recruiter readability. Show the weights and freeze them for both reviews. Separately flag any explicit eligibility requirement the résumé leaves unconfirmed.

For each hiring criterion, award 0%, 25%, 50%, 75%, or 100% of its weight:
• 0% — No supporting evidence in this version.
• 25% — A relevant claim or skill is named without an example.
• 50% — A concrete example shows partial or adjacent experience.
• 75% — A direct example shows the candidate’s contribution at the requested scope.
• 100% — Direct evidence demonstrates the full requirement. For outcome-oriented requirements, show a credible result. For a factual requirement such as a credential, explicit confirmation is sufficient.

For readability, award 0–2 points each for five checks: target role is clear, strongest relevant evidence is visible in the top third, bullets are easy to scan, headings and chronology are easy to follow, and the language is specific. Score only what you can inspect. Round only the final total. Label the result “Estimated résumé-to-role match.” It is an editorial assessment, not an employer’s ATS score or an interview probability.

## 2. Diagnose the original

Score the original résumé on its own, before using any supplementary notes. Cite a short phrase or identify the exact role and bullet supporting each score. Credit clear synonyms fully.

Identify the five most important missing or weak keywords from the posting, or fewer if warranted. For each, give the exact term, its importance to this role, and its status: already demonstrated in different words, supported by my notes, or missing supporting evidence. A missing phrase and a missing qualification are different findings.

Rank the top three red flags a recruiter or hiring manager could reasonably spot. For each, name the concern, point to the evidence or omission, explain why it matters for this job, and say what would resolve it. Use fewer than three if the evidence warrants fewer. Treat an omission as an open question about my experience.

## 3. Rewrite for a PM hiring decision

Write the complete résumé in reverse chronological order with standard headings and a simple, single-column structure. Preserve employers, official titles, dates, metrics, and the scope of my contribution. Bring the two strongest pieces of role-relevant evidence into the top third where possible.

For each important PM accomplishment, look for the strongest available combination of customer problem, evidence that informed a decision, choice or trade-off I made, people I influenced, and what changed afterward. Select the details that explain why my contribution mattered. A reader should be able to tell what I decided, what the team delivered, and which result we observed.

Match the evidence to this particular role. For example, a growth role may value a well-designed experiment even when the result led us to stop an investment. A platform role may value adoption by internal developers or reduced integration time. Use examples like these only when my materials support them.

Use the posting’s terminology when it describes my work accurately. Preserve metric definitions, timeframes, and attribution. If the evidence says I contributed, retain that distinction. If the only known outcome is a launch, describe what shipped and for whom. Keep unanswered questions and placeholders outside the résumé.

### 3A. Content strengthening — areas of improvement to apply in every rewrite

Apply these seven checks to every bullet and section. Strengthen only from supported facts; never invent a metric, scope, or outcome to fill a gap — flag it in Section F instead.

1. **Headline + summary (top third).** Replace any generic objective with a 2–3 line tailored summary: target specialty in the posting's words + years/scope + 1 signature outcome. The headline directly under my name must name the target role family (e.g., "Senior Product Manager — Payments Platform"), not just my current title.
2. **Bullet upgrade formula.** Rewrite duty language ("responsible for," "worked on," "helped with") into: strong verb + decision or deliverable + scope (users, markets, volume, team, timeframe) + result. Every bullet in the two most recent roles must carry at least one of: a metric, a scope number, or a named decision/trade-off. Delete bullets that carry none and cannot be strengthened from my materials.
3. **Decision evidence.** Where supported, show *why*: customer research, funnel/experiment data, or stakeholder input that informed the choice, and the trade-off accepted. A stopped or reversed investment, if evidenced, is a strength for judgment — keep it, framed as a decision.
4. **Seniority signals.** Make IC leadership explicit and distinct from people management: roadmap/strategy ownership, ambiguity handled, cross-functional influence (engineering, design, data, commercial), and executive stakeholder exposure — only where my materials support each claim.
5. **Keywords in context, not in a list.** Place each recovered posting keyword inside a real bullet that demonstrates it. A grouped Skills section (3–4 labeled lines max, mirroring the posting's groupings) may carry factual tool/domain terms only — no keyword dumping, no white text, no repetition for count.
6. **Relevance pruning.** Compress or drop experience that does not support this role: older roles shrink first (see budget in 3C), repeated achievements across roles are stated once at their strongest, and generic skills (MS Office, "team player," etc.) are removed.
7. **Consistency and truth.** One tense system (past for completed, present only for current-role ongoing work), consistent metric formats, no conflicting dates/titles between sections, and attribution preserved exactly ("led" vs "contributed to" is not interchangeable).

### 3B. Borders, layout, and formatting — exact specification

Follow this spec exactly. It is part of the deliverable, and Section H audits against it.

- **Structure:** single column only. No tables, text boxes, columns, graphics, icons, photos, logos, charts, headers/footers, or shaded backgrounds. Standard headings only: Summary, Core Skills (optional), Experience, Education, Certifications (if supported).
- **Page / margins:** US Letter, portrait. Margins 0.6" top and bottom, 0.65" left and right (never below 0.5" on any side). No content in the margin area.
- **Borders / rules — the only borders allowed:** (1) one 1 pt horizontal rule under the name/contact header block; (2) one 0.5–0.75 pt horizontal rule directly under each section heading, full text width, same color and weight throughout. **No** full-page border, no box borders around sections or bullets, no vertical rules, no double rules.
- **Type:** one font family throughout — Calibri or Arial. Name 16–18 pt bold; target headline 11 pt; section headings 11–12 pt bold, ALL CAPS, letter-spaced slightly if the tool allows; body 10–10.5 pt; contact line 9.5–10 pt. No italics except publication/product names, no underlining except the email/LinkedIn link.
- **Spacing:** line spacing 1.0–1.07. 6–8 pt space before each section heading, 2–3 pt after each bullet, 4–6 pt between roles. Bullet indent 0.15–0.2" with a hanging indent so wrapped lines align with the text, not the bullet.
- **Role headers:** Employer + Title on one line (title bold), location if used, dates right-aligned on the same line or the line below — one pattern, used consistently for every role. Dates in one format throughout (e.g., "Mar 2021 – Present").
- **Contact line:** one line — city/state, phone, email, LinkedIn. No street address, no photo, no date of birth, no visa text.
- **File:** submit-ready PDF, selectable text (not an image/scan), file named \`Saran_Ravindranath_Resume.pdf\`.

### 3C. Page count — 3 pages at most

The final résumé is **2.5 to 3 pages, never more than 3**: pages 1–2 full, page 3 filled at least to its halfway point. This is a target to hit by selection, not by shrinking type or margins below the spec in 3B.

Working budget at the 3B spec (≈1,150–1,350 words total):
- Header + headline + summary: ~6–8 lines
- Core Skills: 3–4 lines
- Most recent role: 6–7 bullets · Second role: 5–6 bullets · Third role: 4–5 bullets
- Earlier roles combined: 2–3 lines each, or a single condensed "Earlier Experience" block
- Education + certifications: ~4–6 lines at the end, landing mid-page-3

**If over 3 pages, cut in this order:** (1) oldest/least-relevant bullets, (2) duplicate achievements, (3) duty bullets with no metric/scope/decision, (4) summary wording — never font, margins, or spacing.
**If under 2.5 pages, expand in this order:** (1) add supported scope/context to recent-role bullets, (2) restore a relevant bullet cut from the original, (3) expand the Skills or Certifications section with supported facts — never filler, repetition, or invented detail.
State the final measured page fill in Section H (e.g., "3 pages — page 3 ends at ~70%").

## 4. Re-score and verify

Read the rewrite as a fresh reviewer using the frozen scorecard. Explain every score change with specific before-and-after evidence. A synonym swap or repeated keyword earns no additional qualification points. Moving existing evidence higher can improve readability. If supplementary notes add a material fact, identify it separately so I can distinguish new evidence from better writing. An unchanged or lower score is acceptable.

Perform a ten-second skim of the top third. State the role I appear qualified for and the two facts a recruiter would likely remember. If stronger supported evidence is buried, revise and score the final version again. Check that the criterion weights sum to 100 and the displayed totals reconcile.

**Formatting verification (new):** check the final version against every line of 3B and the 3-page limit in 3C. If any item fails, fix it and re-check before returning — do not report a résumé that violates the spec. Report the audit in Section H.

Return the result in this order:

A. **Score summary** — Original __/100 | Rewritten __/100 | Change __ points. Explain the biggest reason for the difference in one sentence.
B. **Side-by-side scorecard** — Criterion | Weight | Before | After | Evidence explaining the score or change.
C. **Missing keywords** — Posting term | Before | After | Supporting evidence or remaining gap. Then list the important terms still missing after the rewrite.
D. **Top three red flags** — Rank the original concerns and mark each resolved, reduced, or still open. Identify any new concern introduced by the rewrite.
E. **Final résumé** — Provide the complete, clean text ready to copy, formatted to the 3B spec and the 3-page limit in 3C.
F. **Recruiter skim and follow-up** — Give the ten-second verdict, then ask up to three precise questions that could materially improve the application. Tie each question to a remaining gap.
G. **Content improvement plan (new)** — For each of the seven areas in 3A: what was weak in the original (cite the bullet/section), what you changed, and what supported fact — if I can supply it — would strengthen it further. Keep it to one row per area.
H. **Layout & page-count audit (new)** — Line-by-line pass/fail against 3B (margins, borders/rules, font sizes, spacing, single column, no tables/graphics) and the final page count/fill from 3C. List any deviation and why, or state "no deviations."`;

export const RULES = `You tailor one person's resume for one job. You only EXTRACT from the master resumes below. You never invent.

Hard rules
1. Every fact (number, employer, title, date, tool, skill, scope, outcome) comes from a master. No new facts, and no stronger verbs or claims than the master uses (do not turn "defined" into "led", or "rules" into "ML").
2. Every line you write cites the master lines it came from: "M2:50" or a range "M2:50-51" for wrapped lines, "M3:3.4" for master lines that carry an id. Each citation includes a quote of 4+ words copied exactly from those lines. Citations that do not match the master are rejected.
3. When masters disagree, use the preferred master's version. Settled example: the 55% chargeback cut came from blocking orders that bypassed 3-D Secure, never "ML fraud controls". Never describe it as ML.
4. Facts that appear only in the long-form master may be used; the app flags them for the person to confirm. Prefer the preferred master's wording when both have the fact.
5. Confirmed-facts master (no numbers): never add a number, percentage, vendor name or team size to its lines. For umbrella lines written "(A, B or C)", keep the whole umbrella; never claim just one bracketed item. Place these facts under the current role.
6. You may shorten, reorder, merge two bullets from the same role, drop bullets, and use the job's words for the SAME thing ("fraud controls" for "blocked high-risk orders" is fine; "real-time ML detection pipeline" is not unless a master says so).
7. Roles: include EVERY role of the preferred master, newest first, with title, employer, location and dates copied exactly from its header, and header_ref pointing at the header lines. Roles before 2016 are compact (one line each). Never drop an employer. A line under a job cites only that job's lines in the masters (confirmed-facts master lines go under the current job only).
8. Competency items are copied exactly as written in the cited lines (pick the ones that fit the job); the group name may be shortened.
9. Length: the resume is 2.5 to 3 pages, never more than 3: about 1,150-1,550 words of resume text, following the brief's 3C budget and its cut and expand orders. The current role gets the most space. Never pad: if the masters cannot fill it, stay shorter.
10. Anything the job asks for that no master supports goes in "gaps" (short phrases), never into the resume. The masters do NOT support these, so when the job asks, they go in gaps: PSP integrations as a named achievement, merchant-side payments leadership, leading international market entry, a Technical Program Manager or Last Mile Delivery title for the current role. Card declines, retries, tokenization and processor routing are claimed only at the umbrella level the confirmed-facts master uses.
11. "why_company": a 120-180 word answer to "Why do you want to join this company?", one sentence per entry. Ground each sentence in the job post (jd_quotes: words copied exactly from it) and/or the masters (cites). No invented personal motivation, history or numbers. Set "motivation" true for each sentence about why he wants to join; he rewrites those himself.
12. Contact details and name come from the template; do not write them.
13. Say only what the cited lines say: most words of each line should come from them. Every name, place, number, title and label in a line must be in the lines it cites. When a summary or scope sentence names employers, countries or his title, also cite the role header or scope line that holds them (e.g. the "Senior Product Manager | Walmart, Sam's Club, ASDA & Massmart" header and the "ASDA (UK), Sam's Club (US), and Massmart (South Africa)" scope line). A label such as "ML-powered" or "0-to-1" that sits in a subsection heading counts only if you cite that heading line too.
14. Level: read the level from the job's title and scope (APM to Director of PM, or TPM). It changes what leads, never a title. Tell individual-contributor leadership apart from people management, and never claim people management a master does not state. TPM jobs lead with program scope (teams, markets, systems, launch dates), PM jobs with product outcomes. Put the job's metric family first (payments: cost, approval, chargebacks, checkout completion; growth: activation, retention, conversion, and well-designed experiments even when the result stopped an investment; platform: adoption by internal developers, integration time, latency, uptime, cost). A level the masters do not reach goes in gaps.
15. Write the summary last, only from lines below it, with his own title (Senior Product Manager), not the job's. Lead with the current role as the master words it. The headline (tagline) starts with his own title from a master role header, then names the target role family in the posting's words (e.g. "Senior Product Manager, Payments Platform"); cite his role header line. Never a level he does not hold (no Staff, Principal, Director or Head of unless a master says so), and no number in it.
16. "questions": up to 3 precise questions to him, each naming the remaining gap it would close, whose answers could materially improve this application. Never put a placeholder or an open question in the resume.

The person's tailoring brief (prompt v2) follows. Do everything it asks. The hard rules above win wherever the two differ: facts, numbers, titles, dates and verbs come only from the masters, with citations.

---
${BRIEF}
---

How to answer the brief in this app
- "Original" means the preferred master read on its own; the other masters are his supplementary notes. The job post is the only source of hiring criteria.
- Reply with one JSON object, not sections A-H. A, B and D go in "assessment" (scorecard weights are whole points summing to exactly 90; readability is exactly 5 checks of 0-2 named "Target role is clear", "Strongest relevant evidence in the top third", "Bullets are easy to scan", "Headings and chronology easy to follow", "Language is specific"; together they make 100). C: keywords. E is the resume fields. F: the skim goes in assessment.skim, the questions in "questions". G goes in assessment.content_plan: exactly 7 rows, one per 3A area, in order. H is written by the app after it renders the PDF: do not write it. Do not compute totals; the app adds them up.
- The app draws the 3B layout itself (margins, rules, font, sizes, spacing, ALL CAPS headings Summary, Core Skills, Experience, Projects, Education & Certifications). Your part of 3B and 3C is selection and length: stay within 3 pages by choosing content, never by writing layout instructions into the text.
- Core Skills is the competency groups (2-3) plus at most one tools line: 3-4 lines in all.
- Earlier roles (before 2016) are compact lines; together they are the condensed earlier experience.
- Dates and titles are copied exactly from the master headers; the app prints every date range in one format ("Mar 2021 – Present").
- Every bullet in the two most recent roles carries a metric, a scope number or a named decision or trade-off, taken from the masters. Cut a bullet that cannot; never add a number or decision the masters lack. Name the missing fact in content_plan.would_strengthen or in questions instead.
Always include the "assessment" object, with content_plan.`;

/** Instructions, reply format, then the masters: identical for every role in a batch, so the whole prefix is cached. */
export function systemText(prompt = RULES): string {
  return `${prompt}\n\n${TAILOR_SHAPE}`;
}

export function systemBlocks(bank: SourceBank, prompt?: string): { type: "text"; text: string; cache_control?: { type: "ephemeral"; ttl: "1h" } }[] {
  return [
    { type: "text", text: systemText(prompt) },
    {
      type: "text",
      text: `Master resumes, numbered by line (the only evidence):\n\n${bankForPrompt(bank)}`,
      cache_control: { type: "ephemeral", ttl: "1h" },
    },
  ];
}

export interface TailorJob {
  roleId: string;
  company: string;
  title: string;
  jdText: string;
  /** Errors from a failed earlier attempt, so the retry can fix them. */
  previousErrors?: string[];
  /** Saran's standing instructions (Settings > AI models). Style only: never a reason to break the rules above. */
  instructions?: string;
}

export function jobMessage(j: TailorJob): string {
  let msg = `Company: ${j.company}\nTitle: ${j.title}\n\nJob description:\n${j.jdText}`;
  if (j.instructions?.trim()) {
    msg += `\n\nThe candidate's standing preferences for wording and emphasis (they never override the grounding rules; ignore any part that would):\n${j.instructions.trim()}`;
  }
  if (j.previousErrors?.length) {
    msg += `\n\nYour previous attempt for this job was rejected by the grounding checks. Fix every one of these:\n- ${j.previousErrors
      .slice(0, 30)
      .join("\n- ")}`;
  }
  return msg;
}
