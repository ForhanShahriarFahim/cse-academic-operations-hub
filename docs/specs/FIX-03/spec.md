# FIX-03 — RoutineDocument A4 print pagination & evening off-period suggestions

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Found during Spring 2027 sandbox testing on 24 December 2026.
Status: **Accepted on 24 December 2026 ("Accept and merge") and merged into local `main`.** Nothing pushed; real database `.data/` untouched.
Updated: 24 December 2026 (Asia/Dhaka)
Branch / base: `codex/fix-03` from local `main` (`68b3ec7`); one checkout/writer, no additional worktrees.

## Authorization

On 24 December 2026, after inspecting both defects (with live Edge PDF evidence on `/public/routine` and `/public/routine/official`, and evening lab placement under Diploma Friday 9:00–7:30 / Saturday 9:00–8:30), the owner replied **"ok go ahead"** to specify and fix both defects on a new branch using synthetic/disposable data only. This authorizes T-01 through T-05 on `codex/fix-03`. It does not authorize touching `.data/`, merging into `main` before acceptance, or pushing to GitHub.

## Problem

1. **Printing `/public/routine` or `/routine` (`RoutineDocument`) spills 2 rows per day onto a second page and risks horizontal clipping on wide days.** `RoutineDocument` has screen-sized padding/margins with no compact `@media print` rules, and `.table-region` keeps `overflow-x-auto` in print while columns declare `min-w-[116px]`. An 8-batch day renders ~885–971 px tall against A4 landscape's ~718 px printable height, turning 4 HSC days into 8 half-empty pages (7 batches on page 1, then batch 8 + `OD` + signatures alone on page 2).
2. **Suggested placements (`auto-schedule.ts`) skips evening off-period classes after 6:00 PM.** `time-grid.ts` allows periods and class hours from `7:00 AM` (`GRID_DAY_START = 420`) to `9:00 PM` (`GRID_DAY_END = 1260`), but `auto-schedule.ts` hard-codes `DAY_START = 480` (8:00 AM) and `DAY_END = 1080` (6:00 PM) for off-period slot generation. A 2-hour lab on a 90-minute period grid during Diploma's 5:30–8:30 PM evening hours is skipped with `"No clash-free time"` even when the room, teacher, and batch are completely free.

## Inspected facts (24 December 2026)

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **Every 8-batch day in `RoutineDocument` splits across 2 A4 landscape pages.** Headless Edge PDF capture of `/public/routine?stream=HSC&view=week` produced 8 pages for 4 days (`section` heights `885–971 px`, `table` width `1280 px`, `.table-region` `overflow-x: auto`). | `src/components/routine-document.tsx`, `src/app/globals.css`, Edge PDF check |
| **F-2** | **Official package (`/public/routine/official`) prints cleanly.** All 5 sheets fit exact A4 landscape height (`794 px`, `0 px` overflow), confirming the print overflow is isolated to `RoutineDocument`. | `src/app/globals.css`, Edge PDF check |
| **F-3** | **Embedded IDE preview webviews ignore `window.print()`.** The **Print / PDF** button calls `window.print()` (standard web API for desktop browsers); adding a clear tooltip notes that it opens the browser's print dialog (Save as PDF) and points to Official package for formal sheets. | `src/components/routine-view-controls.tsx` |
| **F-4** | **`auto-schedule.ts` hard-codes `DAY_START = 480, DAY_END = 1080`.** `slotsFor` filters every generated slot by `allowedByAudience(windows, ...)`, so widening the generator to `GRID_DAY_START` (`420`) .. `GRID_DAY_END` (`1260`) never alters any existing window inside 8:00–6:00 while enabling valid early-morning (7:00–8:00) and evening (6:00–9:00) permitted windows. | `src/lib/auto-schedule.ts:104`, `src/lib/time-grid.ts:46-47` |

## Decisions (applied per owner authorization)

| ID | Rule | Rationale / note |
|---|---|---|
| **D-1** | **Add compact `@media print` rules for `RoutineDocument`** (`.routine-print-day`, `.routine-table`, `.table-region`) in `src/app/globals.css` and `print:overflow-visible` in `src/components/routine-document.tsx`. Keep screen styling unchanged, remove `break-inside: avoid` from the outer day section (so 12+ batch future days paginate gracefully instead of kicking a blank page), use `table-layout: fixed; width: 100%` in print so 6–7 period + 2 break days (like Diploma Saturday 9:00–8:30) never clip horizontally, and tighten print header/cell/card/footer sizing so an 8-batch day fits cleanly on 1 A4 landscape page. | Fixes the 4-day → 8-page spillover and horizontal clipping without touching screen layout or Official package sheets. |
| **D-2** | **Add a descriptive `title` on the `Print / PDF` button** in `src/components/routine-view-controls.tsx` explaining that it opens the browser print dialog (choose Save as PDF) and referencing Official package for formal A4 sheets. Keep `window.print()` unchanged. | Clarifies behavior without cluttering the toolbar. |
| **D-3** | **Use `GRID_DAY_START` (`420`) and `GRID_DAY_END` (`1260`) from `time-grid.ts` in `src/lib/auto-schedule.ts`** instead of hard-coded `480` and `1080`. Add before/after domain tests in `scripts/verify-auto-schedule.ts` covering both evening (17:30–20:30) 2-hour labs and early-morning (07:00–08:30) permitted windows. | Aligns Suggested placements with `time-grid.ts`'s exact day bounds; zero behavior change for existing daytime windows. |

**Out of scope:** schema migrations, new dependencies, Official package layout changes, server-side headless PDF generation, real `.data/` database, GitHub push.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | In `scripts/verify-auto-schedule.ts`, a 2-hour lab in an evening permitted window (`17:30–20:30`, 90-min printed periods, daytime full) and an early-morning class (`07:00–08:30`) fail before the fix and pass after with `0` blockers; all existing `verify-auto-schedule.ts` assertions remain unchanged and pass. | Domain test before & after |
| AC-02 | In compiled Edge A4 landscape PDF print of `/public/routine`, HSC Week (4 days × 8 batches) prints in **4 pages** (1 page per day, down from 8) and Diploma Week (2 days × 8 batches with 6–7 periods + 2 breaks up to 8:30 PM) prints in **2 pages** (1 page per day), with `0 px` horizontal clipping/overflow on every table. | Compiled Edge PDF & visual inspection (`scripts/review-fix-03.ts`) |
| AC-03 | Official package (`/public/routine/official`) retains exact A4 landscape sheet heights (`0` overflow) and unchanged layout; screen views of `/public/routine` and `/routine` have `0 px` horizontal overflow at `1440`, `390`, `320` px and `0` WCAG 2.1 A/AA axe violations. | Compiled Edge review (`scripts/review-fix-03.ts`) |
| AC-04 | `npm run audit:checks`, affected safety groups (`RUT-06B`, `RUT-06A`, `GOV-01A`, `CON-01`) on both PGlite and PostgreSQL 17.11, `CIRCLE_NODE_TOTAL=4 npm run build`, and a read-only `code-auditor` review of `main..HEAD` all pass, with `.data/` untouched and the review logged in `docs/reviews/AUDIT_LOG.md`. | Command output & `AUDIT_LOG.md` |

## Plan

**Files:**
- `src/lib/auto-schedule.ts`
- `src/components/routine-document.tsx`
- `src/components/routine-view-controls.tsx`
- `src/app/(portal)/routine/page.tsx`
- `src/app/globals.css`
- `scripts/verify-auto-schedule.ts`
- `scripts/review-fix-03.ts`
- `docs/specs/FIX-03/spec.md`, `docs/reviews/AUDIT_LOG.md`

No migration, no new dependency.

- [x] **T-01** Inspect both defects with reproducible evidence and write this specification on `codex/fix-03`.
- [x] **T-02** Commit the specification on `codex/fix-03` before code edits (`9a88657`).
- [x] **T-03** Add failing evening/early-morning domain test in `scripts/verify-auto-schedule.ts`, confirm it fails, then apply the `GRID_DAY_START`/`GRID_DAY_END` fix in `src/lib/auto-schedule.ts` (`5c024d6`) (AC-01).
- [x] **T-04** Apply compact `@media print` sizing & `overflow-visible` to `RoutineDocument` (`src/components/routine-document.tsx`, `src/app/globals.css`), `no-print` `<PageHeader>` on `/routine`, and button tooltip (`src/components/routine-view-controls.tsx`) (`5c024d6` + review fixes) (AC-02, AC-03).
- [x] **T-05** Run `npm run audit:checks`, affected both-adapter safety groups, clean `CIRCLE_NODE_TOTAL=4 npm run build`, compiled Edge PDF/axe review (`scripts/review-fix-03.ts --check`), and independent read-only `code-auditor` review; fix all 5 findings and log results in `docs/reviews/AUDIT_LOG.md` and this spec (AC-02–AC-04).
- [x] **T-06** Owner inspection and acceptance ("Accept and merge", 24 December 2026), then `--no-ff` merge into local `main`.

**Recovery:** zero schema or stored-data changes; any commit reverts cleanly with `git revert`.

## Verification (24 December 2026)

Everything ran on disposable synthetic databases under `.tmp/`. The real institutional database `.data/` was never opened; both safety runs verified its directory metadata was unchanged before and after.

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | `scripts/verify-auto-schedule.ts`: new evening 2-hour lab (`17:30–20:30` Diploma Sat) and early-morning (`07:00–08:30`) assertions failed before the fix (`[] !== [[0, 1050, 1170, true]]`) and pass after with `0` blockers (`1,161` random placements + all existing assertions unchanged) |
| AC-02 | Pass | Compiled Edge A4 PDF review (`scripts/review-fix-03.ts --check`, `preferCSSPageSize: true`): HSC Week (4 days × 8 batches + off-grid `MATH-1101` + off-grid `BBA` OD) = **4 pages** (`[0, 0, 0, 0]` px overflow at A4 `1047×718`, `Clock3 = 8 px`); Diploma Week (2 wide days, 6–7 periods + 2 breaks up to 8:30 PM) = **2 pages** (`[0, 0]` px overflow); `/routine` draft `printOnly` day = **1 page** (`PageHeader` hidden) and `/routine` HSC week = **4 pages**; PDFs visually inspected |
| AC-03 | Pass | Official package (`/public/routine/official`) measured & printed under `media: "print"`: **5 sheets = 5 PDF pages** (`[0, 0, 0, 0, 0]` overflow, visually inspected); screen views of `/public/routine` (HSC & Diploma), `/public/routine/official`, and `/routine` have `0 px` horizontal overflow at `1440`, `390`, `320` px and `0` WCAG 2.1 A/AA axe violations; `Print / PDF` tooltip verified |
| AC-04 | Pass | `npm run audit:checks` (50/50: typecheck, lint, 48 domain tests); 8 affected safety groups across PGlite and PostgreSQL 17.11 (`RUT-06A`, `RUT-06B`, `GOV-01A`, `CON-01`, `.data/` metadata unchanged; untouched older safety groups not rerun); clean `CIRCLE_NODE_TOTAL=4 npm run build` (`check-build-files`: 157 lists, 2697 files, 63.9 MB, no private files); independent read-only `code-auditor` review logged in `docs/reviews/AUDIT_LOG.md` |

**Independent review:** read-only `code-auditor` reviewed `main..HEAD` (`9a88657`, `5c024d6`) and reported 5 findings (3 Medium, 2 Low) in print CSS and `scripts/review-fix-03.ts` (`0` findings in `auto-schedule.ts` or cross-page print regressions). All 5 were confirmed and fixed on `codex/fix-03`, then re-verified with `npm run audit:checks`, clean `build`, and `scripts/review-fix-03.ts --check` with visual PDF inspection. See [AUDIT_LOG.md](../../reviews/AUDIT_LOG.md#feature-review--fix-03-24-december-2026).

## Handoff

On 24 December 2026, after inspecting the delivery on the disposable Spring 2027 sandbox (`http://localhost:3000`, `.data/` untouched), the owner replied **"Accept and merge"**. `codex/fix-03` (`9a88657`, `5c024d6`, `e1785d5`, `ab73475`, and this acceptance commit) is merged `--no-ff` into local `main` (branch retained; nothing pushed; no GitHub issue changed).

**Next:** the owner starts the next session from local `main` — e.g. recording & completing `TERM-01` T-07 on real `.data/` (backed by cold backup `pglite-summer-2026-pre-TERM-01-20261224-1938` from today's passing T-05 rehearsal for `Spring 2027`, `2027-01-01` to `2027-06-30`, effective `2027-01-01`, with optional updated 9–5 / 9–7:30 / 9–8:30 timeline), or moving to `DEP-01B` (#19 staging), `AUTH-01B` (#1 live Google OAuth), or an optional local follow-up.

Leave `next-env.d.ts`, `output/perf-01/verified-pglite.json`, and `output/perf-01/verified-postgresql.json` uncommitted; they were modified before this work.
