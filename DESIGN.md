# New Horizon design

Source of truth for the app's look and the input to the Stitch project ("MIGRATED COPY of New
Horizon v5 Review", id 11548190946852920009). Saran designs screens in Stitch; code follows them.
Tokens live in one place: the `:root` block of `src/app/globals.css`.

## Product

- **User:** one senior product manager running a daily job search alongside Muse (an AI agent).
- **Core job:** decide quickly which tailored applications go out, and see whether they turn into interviews.
- **Top tasks:** review and approve a tailored resume (Review); send the day's applications (Apply);
  check interviews and receipts (Outcomes).
- **Success signal:** 3 interviews a week; 60% of resumes pass the fact check on the first try;
  50% approved as first drafted; 10% of applications reach an interview.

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

## Do / don't

- Do use the job's and the pipeline's real words (role, company, run, receipt). Never lorem ipsum.
- Do keep one primary action per panel, in teal.
- Don't add gradients, glass effects, emoji icons or identical card grids.
- Don't show a number without what it counts ("12 of 20 roles").
- Don't hide a failure: name what failed and the button that fixes it.
