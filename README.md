# New Horizon

A personal job-search pipeline for one user: discover roles, rank them, tailor a resume as an
extract of master resumes, and hand a ready application to the user. **The user presses Submit on
every application. Nothing in this app submits, and Muse (via the future MCP endpoint) can fill but
never approve or submit.**

Stack (approved architecture): Next.js on Vercel, Supabase (Postgres + Storage) as the only data
store, both on free tiers. AI runs on the Anthropic API: Sonnet 5.5 for US roles, Haiku 5.5 for other
geographies, with a $90 monthly cap.

## Status

Milestone M3 foundation: app skeleton, data model and CI. Vercel and Supabase projects are **not
created yet**; the app builds and renders without them.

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
| `app_settings` | Daily review limit (max 40), spend cap (max $90), throttle, fit line. |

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
