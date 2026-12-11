# New Horizon design

Source of truth for the app's look. Stitch projects: V6 in "MIGRATED COPY of New Horizon v5 Review"
(id 11548190946852920009, read-only to the API); V7 in "New Horizon V7 — Finalize revamp"
(id 15469394325844426857). Saran designs screens in Stitch; code follows them.
Tokens live in one place: the `:root` block of `src/app/globals.css`.

## Product

- **User:** one senior product manager running a daily job search alongside Muse (an AI agent).
- **Core job:** turn HiringCafe extracts (uploaded by Saran or by Muse) into submitted, tracked
  applications, and learn from outcomes which roles turn into interviews.
- **Workflow:** Inbox (upload) → Review (approve a tailored resume) → Apply (submit or hand to Muse)
  → Track (receipts, follow-ups, interviews, offers) → Insights (what converts, fit floor).
- **Top tasks:** drop an extract and see what it added (Inbox); approve or skip a tailored resume
  (Review); send the day's applications (Apply); act on follow-ups and interviews (Track).
- **Success signal:** 3 interviews a week; 10% of submissions reach an interview; 60% of resumes
  pass the fact check on the first try; 90% of submissions confirmed by receipt within 48 hours.

## Screens and navigation

Side nav on desktop, bottom tabs on phones, keys 1-8, plus a ⌘K command palette.

| # | Screen | Holds |
|---|---|---|
| 1 | Today | "Your next move", one Action Center list (badge = rows), KPI strip, morning digest |
| 2 | Inbox | Drop zone for HiringCafe CSV or markdown, batch history (by you or Muse), one line per row: added, already had, filtered with reason, needs info |
| 3 | Review | Decision desk: decisions left, resume right; job→resume trace, Master-2 diff, re-tailor with a model, skip with undo |
| 4 | Apply | Yours to submit / With Muse / Submitted; Muse blockers on top |
| 5 | Track | Pipeline board (waiting, interview, offer) with a drawer: outcome, follow-up, prep, interview loop and offer |
| 6 | Insights | Conversion by fit band, source, ATS, model and region; fit-floor recommendation; variant stats |
| 7 | Library | Master sources, verification, candidate profile |
| 8 | Settings | AI Studio (models, routing, credit pools, prompt, editing settings, skills), limits, schedule and pause, alerts, export |

## Archetype and genre

- **Archetype:** AI / agent tool (a pipeline that discovers, scores, tailors and hands off).
- **Genre:** modern-minimal, a calm "decision desk": light canvas, one accent, dense but quiet.
  Saran chose it in Stitch V6 over an atmospheric dark look; status, not decoration, carries colour.
- **Motion:** state feedback only (pending buttons, toasts, a flash on the item you jumped to).
  Every animation stops under `prefers-reduced-motion`.

## Tokens

| Role | Token | Value |
|---|---|---|
| Canvas | `--canvas` | #fafbf9 |
| Surface | `--surface` / `--surface-2` | #ffffff / #f1f5ef |
| Border | `--border` / `--border-strong` | #d8e1d9 / #8c9a97 |
| Text | `--ink` / `--ink-2` / `--ink-3` | #142b24 / #4b5e5b / #5f716e |
| Accent (primary action, links, focus) | `--teal`, `--on-teal`, `--teal-tint` | #086448, #ffffff, #e4f1e5 |
| Good | `--green`, `--green-tint` | #086448, #e4f1e5 |
| Needs attention | `--amber`, `--amber-ink`, `--amber-tint` | #b45309, #78350f, #fef3c7 |
| Error / destructive | `--red`, `--red-tint` | #b91c1c, #fee2e2 |
| Radius | `--radius` (panels), 8px (buttons, notices), 999px (chips) | 14px |

- **Type:** Inter 400/500/600/700 for everything; JetBrains Mono for hashes, ids and numbers in tables.
  Scale: 28 (hero), 24 (page title), 18 (section), 16 (panel heading), 15, 13, 12 (meta), 11 (labels).
- **Spacing:** 4-pt steps; pages pad 28×32, panels 20, gaps 24 between sections.
- **Motion durations:** 100 ms hover, 160 ms toast in, 0.7 s spinner, 1.6 s target flash.

## Component rules

- Every action button uses `ActionForm` / `PendingButton` (`src/app/action-form.tsx`); server
  actions return `{ok, message}` and never throw.
- Every screen has a loading state (`loading.tsx`), an error state (`error.tsx`) and a written
  empty state that says what happens next.
- Every focusable control shows the teal focus ring; a "Skip to content" link leads each page.
- Status words come with colour, never colour alone ("Needs you", "Ready", "Waiting").
- Icons are text arrows and checkmarks today; new icons use lucide at one stroke width.

## V7 decisions (Dec 10)

Six Stitch iterations reviewed: Today desktop, Inbox, Track, Insights (two rounds), Today phone, plus three
Today layout variants. Chosen and built:

- **Today:** V7 01 (hero, one Needs attention list, side rail). Every attention row leads with a status word
  (Needs you, Ready, Urgent, Waiting, Clear), never a colour dot alone; on phones the word sits above the title.
  The hero always offers "Upload a HiringCafe extract".
- **Nav:** count as a white pill (teal when current); the shortcut key is a faint kbd after it, hidden on phones.
- **Inbox:** V7 02. The file picker is a dashed drop zone; the paste box is full width with a visible label.
- **Insights:** V7 04 revised. A rate bar only for groups with a rate (an empty track reads as 0%); group
  labels never wrap; "Nothing changes until you click" under the fit-floor action.
- **Track:** V7 03 (screen 1ea3ce10…). Took its KPI strip (submitted this week, interviewing, follow-ups due, mail to
  confirm); kept the app's lanes + detail drawer, which do more than the design's cards. The weekly funnel stays on
  Weekly numbers. Dropped "+ Log application" (the app has no manual logging).
- **Today variants** (A single column, B by stage, C split view): kept V7 01. A wastes the desktop width; B loses
  "most urgent first" across stages and repeats the nav; C costs a click and client state for 2–6 items.
- **Phone nav:** Today, Inbox, Review, Apply as tabs, the rest under More (teal when you're on one of them).
- **Settings > Queue and cache:** clear chosen parts of the queue (typed CLEAR; roles dropped, never deleted;
  approved roles never touched) and Clear cache (reload screens, new prompt-cache prefix).
- **Rejected:** V7 05 phone action buttons on their own line (doubles list height); generated avatars or names
  (the app has one user and shows none).

## V9 Ivory & Bronze theme (Dec 10)

Source: Figma Make "Job Search Tracker App", Option 02. Supersedes the sage/evergreen palette below; layouts stay.
- Light (Ivory & Burnished Bronze): canvas #F8F6F2, rail #FCFBF9, surface #FFF, surface-2 #F2EEE7, hero #F6F0E4,
  border #E6E0D5, ink #1B1712 / #595045 / #74695C, accent #8C6226 on tint #F2E6D2.
- Dark (Espresso & Champagne Bronze): canvas #110F0C, rail #15120F, surface #1A1713, surface-2 #231F19, hero #2B2318,
  border #322C24, ink #F5F1EA / #C9BFB1 / #9B9184, accent #D6A55B (text on it #1B1306) on tint #3A2D1A.
- Type (Dec 10, replaces Plus Jakarta / IBM Plex): Apple system fonts, SF Pro (-apple-system) and SF Mono (ui-monospace)
  for money, counts and codes; no web fonts. macOS text styles on desktop: body 13, callout 12, subheadline 11,
  title 3 15, title 2 17, title 1 22, large title 26 (page titles). Phones follow iOS: body 15, fields 16, titles 28.
  No custom letter-spacing: SF tracks itself. Sidebar section headers in sentence case, as in macOS.
  Radius 16 cards, 12 buttons and nav items.
- Theme: follows the system until Light or Dark is picked (sidebar, or More on phones); saved per browser.
- Shell: brand block, "Add role or extract", nav grouped Daily flow / Workspace. Phones keep 4 tabs + More.
- Tokens `--teal*` keep their names but are the bronze accent. Green is kept muted for "good" states (the Figma has none).
- Every text pair meets WCAG AA in both themes (checked by calculation).

## V8 Settings (Dec 10)

Stitch: A sticky index (d9997334…), B tabs (1371ef66…), C summary cards (bcad4977…). Built A:
status strip (schedule + pause, spend vs cap, keys set, Telegram), sticky in-page index that marks the group in view
(a scrolling strip on phones), then one column of groups: Running, AI models, Tailoring, Today layout, Alerts, Data,
Run history. Inside a group each setting is label + help on the left (240px) and the control on the right; it stacks
on phones. Clear queue sits in a red-bordered danger zone. Old anchors (#dashboard, #limits, #provider, #instructions,
#prompt, #alerts, #schedule, #export, #queue, #runs) still land. Rejected B (hides six of seven groups) and C (an Edit
click before every change).

## Do / don't

- Do use the job's and the pipeline's real words (role, company, run, receipt). Never lorem ipsum.
- Do keep one primary action per panel, in teal.
- Don't add gradients, glass effects, emoji icons or identical card grids.
- Don't show a number without what it counts ("12 of 20 roles").
- Don't hide a failure: name what failed and the button that fixes it.
