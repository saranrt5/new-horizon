# New Horizon

A personal job-search pipeline for one user: discover roles, rank them, tailor a resume as an
extract of master resumes, and hand a ready application to the user or to Muse. **Nothing in this app submits.** The user, or
Muse (via the MCP endpoint, in its own browser), presses Submit; each approval and submit records
who did it.

Stack (approved architecture): Next.js on Vercel, Supabase (Postgres + Storage) as the only data
store, both on free tiers. AI runs on the Anthropic API: Sonnet 5.5 for US roles, Haiku 5.5 for other
geographies, with a $90 monthly cap.

## Status

Live at https://new-horizon-rose.vercel.app (Vercel Hobby, deploys from `main`) on Supabase
project `bajlsejxxqntqswdllcl`, in pilot mode until the Claude API credits arrive (12 roles scored,
12 reviewed and 10 US roles a day). The app still builds and renders without a database, and
`APP_PASSWORD=x REVIEW_SAMPLE_DATA=1 npm run dev` shows sample roles.

Scheduled runs (UTC; `vercel.json`): discover 10:00, rank 14:00, tailor 15:00 and 18:00, watch 20:00
(Telegram alert for silent run failures and applications with Muse for over four hours). While a
tailoring batch is pending, Supabase `pg_cron` calls `/api/cron/collect` every 5 minutes
(`supabase/collect-schedule.sql`).

Database changes: a production build runs `scripts/release-migrate.mjs`, which applies every
migration in `supabase/migrations/` from `20261220000000` on, in order, once each and
checksum-guarded; merging the PR is the approval. Earlier migrations were run by hand in the
Supabase SQL editor.

Look and feel: see `DESIGN.md`.

## Discovery and ranking (`src/lib/discovery`)

Two daily Vercel Cron runs (`vercel.json`, times in UTC = 2 AM and 6 AM Pacific in winter):

1. **`/api/cron/discover`** reads public job feeds only: Greenhouse, Lever and Ashby board APIs
   for the companies in `boards.ts`, plus the Canada Job Bank open-data CSV when
   `JOB_BANK_CSV_URL` is set, plus the board of every HiringCafe find (below). LinkedIn, Indeed,
   Naukri, Work at a Startup, HiringCafe and the regional boards stay with the user (filing policy;
   HiringCafe's terms allow personal use only, so the app never reads hiringcafe.com). Each posting is kept only if its title is
   one of the 7 target roles and its location is one of the 10 geographies. Kept roles that miss
   the pay floor or rule out sponsorship are stored as `filtered` with the reason; no pay posted is
   kept and flagged. New roles go to the fit scorer as one Message Batch.
2. **`/api/cron/rank`** collects the batch and, on weekdays, builds the review queue: up to 20 US
   roles, up to 15 per other geography (fit above 65 only), at most 40 a day, HiringCafe finds
   first, then US, then score. A role not reviewed on its day carries over one day, then drops.

**HiringCafe finds** (Settings > "Add a HiringCafe find", or Muse's `add_role` with
`source: "hiringcafe"`): paste the employer's Greenhouse, Lever or Ashby link that HiringCafe's
Apply button opens. The app reads that job from the employer's public board, tags it
`hiringcafe` (scored first, queued first), and reads that board every day from then on.
A CSV of finds (Settings, up to 100 rows, header row; columns `url` required, `company`, `title`,
`location`, `description` optional, common header variants accepted) runs each row the same way;
a row whose link is not Greenhouse/Lever/Ashby is accepted when it has company, title, location and
description. The result lists one line per row.

The fit scorer is Sonnet 5.5 with the pilot rubric (0-100: required 50, responsibilities 20,
domain 15, level 15) against the filled masters, which sit in a cached system block. Every call's
cost goes to `ai_usage`; a batch is trimmed or skipped if it could push the month past the cap.
Without `ANTHROPIC_API_KEY` or a filled master, roles are stored and scoring waits.

Nothing here creates, fills or submits an application.

## Tailoring (`src/lib/tailoring`)

Extract-only, per the approved rule: one template (layout) plus up to three masters (facts).

- **Source bank** (`sources.ts`): each master as numbered lines. Master 2 has the preferred
  wording (lowest `precedence`); master 1 facts found nowhere else are flagged
  (`flag_sole_facts`); master 3 lines carry no numbers (`no_numbers`) and are cited by id
  (`M3:3.4`).
- **Model** (`tailorer.ts`): Sonnet 5.5 for US roles, Haiku 5.5 elsewhere, through the Message
  Batches API with structured output (`schema.ts`). Every line of the reply carries citations:
  a master reference (`M2:50-51`) plus a quote copied from those lines. The masters sit in a
  cached system block. A `MockTailorer` quotes master lines verbatim for tests and for running
  before an API key exists.
- **Grounding checks** (`validate.ts`): each quote must really be in its cited lines; no number,
  acronym/tool name or stronger word (ML, led, real-time...) that the cited lines lack; the
  settled chargeback conflict; umbrella master-3 facts kept whole; every master-2 employer
  present with title, location and dates as written; competency items copied exactly; every
  "Why <company>" sentence quotes the job post or a master. A resume with any error is not
  stored; the role is retried once with the errors in the prompt.
- **Output** (`render.ts`): a PDF in the template layout aiming at 2.5 pages (prompt v2) at a fixed
  10 pt body, never reached by shrinking type; over 3 pages is rejected and a near miss is saved
  with its layout audit marked Fail. Always named `Saran_Ravindranath_Resume.pdf`; markdown
  with and without source tags; the "Why <company>" draft; the gap list.
- **Daily run**: `/api/cron/tailor` (7 AM and 10 AM Pacific) collects finished batches, then
  sends queued roles that have no resume. Past $75 month-to-date only US roles are tailored; the
  $90 cap stops everything. The database re-checks every citation quote against the master text.

Local, no database: `npm run tailor:local -- --sources sources.json --jobs jobs.json --out out/
[--mode live]` (see `scripts/tailor-local.ts`). Load masters into Supabase with
`npm run sources:load -- --sources sources.json`.

Nothing here approves a resume or submits an application.

## Review and apply (`/review`, `/apply`)

- **`/review`** (phone): the day's queue, US first then fit score. Each role shows fit score,
  the tailored resume (PDF and Word links), gaps, master-1-only facts to confirm, the "Why
  <company>" draft and the form answers. Buttons: **Approve resume** (bound to the PDF hash shown)
  or **Skip role**. Approving opens the application as `ready_for_user`, which also stops the
  role being carried over.
- **`/apply`** (laptop, the batched daily Submit sitting): approved roles with the form link,
  resume files and answers. The user presses Submit on the employer's site, then **I pressed
  Submit on their site** here, or **Hand off to Muse** (`user_handoff_to_muse`) so Muse submits
  it. Anything Muse can't finish (a CAPTCHA) stays on this screen.
- **`GET /api/apply`**: read-only JSON of the same ready applications for the autofill
  extension (with `handedToMuse`, `codeRequested`, `emailCode`). **`POST /api/apply/code`**
  `{ applicationId }` asks Muse for an emailed code (`app_request_code`). There is no submit or
  approve endpoint for it.
- The three user actions are SQL functions (`user_approve_resume`, `user_skip_role`,
  `user_mark_submitted`) that record the user as actor and are not callable with public keys.
- Form answers come from `answer_bank` rows with `use_in` form/both. Keys `work_auth.<region>.*`
  (`us`, `canada`, `india`, `singapore`, `uae`) only show on that country's roles; `open` rows show
  as "Yours to answer".
- Every page needs `APP_PASSWORD` (HTTP Basic); cron routes keep their own `CRON_SECRET`.
  Try it locally without a database: `APP_PASSWORD=pw REVIEW_SAMPLE_DATA=1 npm run dev`.

## Autofill extension (`extension/`)

A Chrome extension (Manifest V3, plain JS, no build step) for the daily Submit sitting. It fills
approved Greenhouse, Lever and Ashby applications from `GET /api/apply`. Use **Authorize filing** in the extension popup on the active employer tab to permit one final Submit for that job and PDF. Only verified, single-step native forms qualify. Any consent, CAPTCHA, unknown answer, unsupported control or PDF mismatch stops filing. An uncertain attempt stays locked for manual reconciliation. The extension records a submission only after an explicit employer acknowledgement.

- **Install**: `chrome://extensions` → Developer mode → Load unpacked → pick `extension/`. In the
  popup's Settings enter the app address and `APP_PASSWORD`.
- **Open**: the popup lists approved roles; **Open** focuses the tab already showing that job, or
  opens one (no duplicate tabs).
- **Fill**: on a matching form it uploads the tailored resume first (Lever's parser overwrites
  the name), then fills every field it has an answer for. Every dropdown, radio and yes/no choice
  is read back after it is set; options are matched exactly, by the answer's first word
  ("Yes (H-1B)" → "Yes") or by a unique "starts with" (never fuzzy: "US" is never Australia).
  A panel lists what is left for you: questions without an answer, consents, options that did
  not match.
- **Emailed code**: when the code field appears after Submit, two readers run at once and the
  first code wins: (1) the extension reads the newest code email in the mailbox typed on the form
  (read-only Gmail, token kept in the browser only; off until a Google client id is saved, setup
  below), and (2) it asks the app, Muse reads the same mail and posts the code (`post_email_code`).
  You press Submit again.
- Answer keys it understands (rows in `answer_bank`, `use_in` form/both; `a|b` lists acceptable
  options in order, e.g. race `South Asian|Asian`): `contact.name|email|phone|linkedin|website|country`,
  `work.current_company|current_title`, `work_auth.<region>.authorized|sponsorship|relocate|location`,
  `background.how_heard|previously_employed|gov_official|gov_relative|conflict|referred|age_18`,
  `eeo.gender|hispanic|race|veteran|disability|pronouns`. "Why <company>" comes from the approved
  resume. Questions like "authorized ... without sponsorship" are always left for you.
- Tests: `npm run test:extension` fills sample Greenhouse, Lever and Ashby forms in Chromium
  (react-select style comboboxes, remote location search, Ashby yes/no buttons, file upload) and
  runs the packaged extension against a routed Greenhouse page.

**Connect the job-search mailbox.** The release includes the public TrackWise OAuth client and the New Horizon site address. Load the unpacked extension in Chrome, open Settings, enter the New Horizon app password and the job-search Gmail address, then choose **Save and check receipts**. Grant read-only Gmail access to that account. Chrome uses the fixed redirect `https://pbdbdohmplkleiogmkidkdmoednnnnbb.chromiumapp.org/`. The extension verifies the mailbox and checks receipts when its popup opens and every 30 minutes while Chrome runs.

## Muse MCP endpoint (`/api/mcp`, `src/lib/muse`)

An MCP server (Streamable HTTP, stateless, tools only) so Muse can work alongside the app.
Muse signs in with its own token, `MUSE_TOKEN`, sent as `Authorization: Bearer <token>` only (a token in the URL would end up in logs). Muse never gets `APP_PASSWORD`, so it
cannot reach the review screen's approve, skip or submitted buttons.

| Tool | Does |
|---|---|
| `list_roles` | Roles newest first, optional status filter, with each role's application status. |
| `get_role` | One role: job post, fit scores, newest resume package (PDF/Word links valid 1 hour, gaps, Why-company draft), application and its history. |
| `add_role` | Needs the job text. Stores a role as added by Muse (`status new`); the daily run scores and queues it. Same job URL returns the stored role. |
| `approve_resume` | Approves the newest draft resume of a role still in the review queue (`queued`/`carried_over`), bound to the `pdf_sha256` Muse read, via `muse_approve_resume`. Recorded as `muse`. |
| `list_ready_to_apply` | Approved, unsubmitted applications with fill data (same as `GET /api/apply`). |
| `post_email_code` | A code Muse read from the user's mail for an application whose form asked for one (`codeRequested`). The extension fills it; kept 15 minutes, cleared on submit. |
| `mark_submitted` | Only for applications the user handed off (**Hand off to Muse**). After Muse itself pressed Submit on the employer site: moves the `ready_for_user` application to `submitted` via `muse_mark_submitted`, `submitted_by = muse`. If a CAPTCHA or code stops Muse, it does not call this and the application stays in the user's Submit sitting. |
| `update_tracking` | Only after submit: `confirmed`, `interview`, `offer` or `rejected`, and/or a note, via the `muse_update_tracking` SQL function, recorded as `muse`. |
| `weekly_report` | Weekly funnel for the last 8 weeks and submissions with no receipt email after 48 hours (same as `/report`). |

There is no tool to skip a role. Muse can approve or submit only pending work (the SQL functions
check the state), and `approved_by`/`submitted_by` and `application_events` say whether the user
or Muse did it. The app (`app`) can never approve or submit. Connect from Claude: add a custom connector (or
`claude mcp add --transport http muse-nh https://<app>/api/mcp --header "Authorization: Bearer <token>"`).

## Confirmations and weekly report (`/report`, `src/lib/tracking`)

- **Receipts**: every 30 minutes while Chrome runs with an authorized mailbox, and when the popup opens, it reads the From, Subject and snippet of
  recent emails in the mailbox saved in its Settings (Gmail, read-only, same Google client id as
  emailed codes) since the oldest unconfirmed submission, and posts them to `/api/tracking`. The app
  matches a receipt to a submitted application by company, title and time (rejections are left
  alone) and marks it `confirmed` via `app_record_confirmation`, recorded as `app`, with the Gmail
  message id as `confirmation_ref`. Nothing sends, labels or changes mail.
- **Flag**: a submission with no matched receipt after 48 hours is listed on `/report`, in the
  popup and in Muse's `weekly_report` (`overdue_confirmations` view). Flagging needs no mail access.
- **Weekly report**: `/report` shows, per week, roles found, queued, approved, submitted,
  confirmed, interviews, offers and rejections (`weekly_funnel` view). Interviews, offers and
  rejections come from tracking updates (Muse's `update_tracking`).

## Data model (`supabase/migrations`)

| Table | Holds |
|---|---|
| `resume_sources` | 1 template slot + up to 3 master slots, seeded empty. Files go in the private `resume-sources` bucket. |
| `roles` | Discovered or hand-added roles. Geography and role family are limited to the approved 10 and 7. |
| `scores` | Fit scores 0-100, before and after tailoring, with breakdown and top misses. |
| `tailored_resumes` | One per role and version. Approval is by the user only and bound to the PDF hash. |
| `tailored_bullets` | Every bullet points to a master and line (extract-only rule). |
| `applications` | From preparing to interview. Only the user can mark submitted. |
| `application_events` | Who changed what (`user`, `app`, `muse`). |
| `answer_bank` | Confirmed facts for forms and master 3. |
| `app_settings` | Daily review limit (max 40), spend cap (max $90), throttle, fit line, daily scoring limit. |
| `discovery_runs` | One row per discover run: counts, errors, and the scoring batch until it is collected. |
| `ai_usage` | Tokens and cost of every Claude API call, for the monthly cap. |
| `tailoring_jobs` | One row per role per tailoring attempt (max 2), with the grounding errors that sent it back. |

Row level security is on for every table with no policies, so only the server (service role) can
read or write.

## Develop

```bash
npm ci
npm run dev          # http://localhost:3000
npm run lint && npm run typecheck && npm test && npm run build
npm run db:test      # applies migrations to a throwaway Postgres and checks the rules
```

`npm run db:test` uses `$DATABASE_URL` if set, otherwise a temporary local Postgres.
Copy `.env.example` to `.env.local` once the Supabase project exists.
