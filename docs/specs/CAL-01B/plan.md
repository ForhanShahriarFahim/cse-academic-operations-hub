# CAL-01B — Implementation plan

[Issue #38](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/38) · Proposed · 11 December 2026, Asia/Dhaka

Branch `codex/cal-01b` from local `main` at `b1da8d5`. [Specification and decisions](spec.md) · [Inspection record](verification.md) · [Workflow sketches](mockups/index.html)

## Inspection and proposed approach

- **Additive, idempotent migration `0034_calendar-day-swaps` (only if D-1 approves day swaps; zero schema changes if D-1 omits them).**
  - Add nullable `follows_weekday smallint` to `term_calendar_entries`, extend `term_calendar_entries_kind_ck` to include `'day_swap'`, keep `term_calendar_entries_effect_ck` requiring `regular_classes IS NULL` for non-exam kinds, add `term_calendar_entries_day_swap_ck` using explicit `>= 0 AND <= 6` (never `BETWEEN`, matching `CAL-01`'s PostgreSQL dump/restore lesson), and create partial unique index `term_calendar_entries_day_swap_uq` on `(term_id, start_date) WHERE kind = 'day_swap'`.
  - Use idempotent DDL (`ADD COLUMN IF NOT EXISTS`, `DROP CONSTRAINT IF EXISTS` + `ADD CONSTRAINT`, `CREATE UNIQUE INDEX IF NOT EXISTS`) so `scripts/safety/calendar.check.ts`'s `0019` demigration/reapply continues to pass cleanly alongside `0034`.
  - Verify `scripts/safety/time-zone.check.ts` remains green (`follows_weekday` is `smallint`, not a date/timestamp). Keep `term_calendars` / `term_calendar_entries` outside `TERM_PROTECTED_TABLES` (`src/lib/term-protection.ts`) so draft calendar work never freezes draft identity or starting policy.
- **Pure database-free domain modules (all registered in `scripts/verify-db-free.ts`).**
  - `src/lib/calendar-records.ts`: add `'day_swap'` to `ENTRY_KINDS`, `WEEKDAY_FULL`/`WEEKDAY_SHORT` alignment (`0 = Saturday … 6 = Friday`), `followsWeekday: number | null` on `CalendarEntry`/`EntryFields`, `parseEntry` validation for `day_swap` (single date, valid `0..6`, distinct from `weekdayOf(startDate)`), `effectiveWeekday` & `daySwap` on `Lookup`, closure-over-swap precedence in `lookupDate`, and `CALENDAR_ACTION_LABELS` entries for `term_calendar.import.csv` and `term_calendar.copy`.
  - `src/lib/calendar-csv.ts`: RFC 4180 UTF-8 CSV parser (BOM stripping, quoted commas/quotes, `<= 128 KiB`, `<= 200` data rows, NUL/control rejection), flexible header-alias resolution, optional `end_date` fallback to `start_date`, optional shared fallback source/link, row classifier (`ready`, `duplicate_existing`, `duplicate_file`, `skipped_teaching`, `error`), canonical export serializer via `safeCsv()` (`src/lib/csv-safe.ts`), and term-bounded synthetic sample builder.
  - `src/lib/calendar-copy.ts`: default source-term selector (same-season term with calendar → `term_rollovers.sourceTermId` → latest earlier term with calendar), safe leap-year-aware holiday date alignment within `[target.startDate, target.endDate]`, variable-date blanking (`midterm`, `final`, `class_suspension`), `day_swap` exclusion, and fresh-provenance requirement.
  - `src/lib/calendar-expected.ts`: pure per-date projection over `[teaching.start, teaching.end]` (up to 731 days) using `lookupDate`, `routineClassesOn` (published snapshot while in force else draft meetings with effective bounds), canonical once-per-group counting (merged & co-taught groups counted once; unscheduled groups shown with `0`), non-double-subtracted active `cancel` and term-scoped `makeup` `class_changes`, non-voided `attendance_sessions` totals, explainable per-group closed/swapped/changed date lists, URL filter parsing (`stream`, `type`, `q`), and CSV serialization via `safeCsv()`.
  - Add pure domain test scripts (`scripts/verify-calendar-csv.ts`, `scripts/verify-calendar-expected.ts`, and extensions to `scripts/verify-calendar-records.ts`, `scripts/verify-attendance-schedule.ts`, `scripts/verify-class-changes.ts`) wired into `npm run test:domain`.
- **Downstream effective-schedule propagation (when D-1 approves day swaps).**
  - `src/lib/attendance-schedule.ts`: add optional `weekdayOverride?: number | null` to `routineClassesOn` (backwards-compatible default `weekdayOf(date)`).
  - `src/lib/class-changes.ts` & `src/lib/class-change-actions.ts`: pass `lookup.effectiveWeekday` from `scheduleOn` into `routineClassesOn`, expose `calendarWeekday` & `daySwap` on `DaySchedule`, carry `dayOfWeek` on routine `ScheduleEntry` so `copyFromEntry` records the true routine weekday (keeping `copyMatches` valid on swapped dates), use `effectiveWeekday` for `batchWindows`/`blockingBreaks`/`externalOn`, and keep `maintenanceOnDate` pinned to the physical civil date.
  - `src/components/attendance-schedule-ui.tsx`, `src/lib/academic-operations.ts`, `/routine/changes`, and `/my-day`: pass `effectiveWeekday` into `routineChoices` and display a plain-language day-swap banner whenever a viewed date follows another weekday's routine.
- **Transactional store, data loaders, Server Actions and Route Handlers.**
  - Consult installed Next.js 16 guides in `node_modules/next/dist/docs/` before writing app code (async `params`/`searchParams`, Route Handlers, Server Actions, `FormData` file uploads).
  - `src/lib/calendar-store.ts`: extend `changeCalendarInTransaction` for `followsWeekday` (including same-date `day_swap` conflict handling), and add `importCalendarInTransaction` and `copyCalendarInTransaction` sharing the exact same `hasCapability(actor, "manage_terms", null)`, `lockTermContext(tx, "share")`, `academicTerms ... for("update")`, `calendarEditable(term.status)`, `revision` check, full server re-validation, single revision bump, no-op protection, and single atomic `audit_events` write.
  - `src/lib/calendar-data.ts`: add `getCalendarCopyData(termId, requestedSourceId)` and `getExpectedClassCountsData(termId, query)` (loading term, calendar, published snapshot or draft meetings, teaching groups with canonical audiences & teacher codes, active `class_changes`, and non-voided `attendance_sessions` in batched queries with zero student PII), and update `storedEntry` for `followsWeekday`.
  - `src/lib/calendar-actions.ts`: extend `changeCalendarAction` with `followsWeekday`, add `previewCalendarCsvAction`, `commitCalendarCsvAction`, and `copyCalendarAction` with strict duplicate-field and file-size guards.
  - Route handlers (`GET`, `HEAD` → `405`, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`):
    - `src/app/(portal)/terms/[id]/calendar/export/route.ts` (`view_internal_portal`)
    - `src/app/(portal)/terms/[id]/calendar/import/sample/route.ts` (global `manage_terms`)
    - `src/app/(portal)/terms/[id]/calendar/expected/export/route.ts` (`view_internal_portal`, `409` if teaching dates unrecorded)
- **UI pages and print views (`src/app/(portal)/terms/[id]/calendar/` & `src/components/calendar/`).**
  - Update `/terms/[id]/calendar/page.tsx`: action bar (`Expected classes`, `Download CSV`, `Import CSV`, `Copy from term`, `Print calendar`, `Change history`, `Add calendar entry`), day-swap callout in `Check a date`, compact teaching-range summary strip, remove outdated deferred-features note.
  - Update `/terms/[id]/calendar/print/page.tsx`, `calendar-view.tsx`, `calendar-forms.tsx`: support `day_swap` input/display and batch import/copy formatting in `CalendarHistory`.
  - Add `/terms/[id]/calendar/import/page.tsx` + `calendar-import.tsx`, `/terms/[id]/calendar/copy/page.tsx` + `calendar-copy.tsx`, `/terms/[id]/calendar/expected/page.tsx`, `/terms/[id]/calendar/expected/print/page.tsx` + `calendar-expected-view.tsx`, link on `/terms/[id]/page.tsx`, and `.expected-classes-sheet` A4 landscape CSS in `src/app/globals.css`.

## Approval record

- **11 December 2026, owner:** Selected `CAL-01B / #38 — Remaining term calendar scope (copy from previous term, CSV, expected class counts, optional day swaps) — inspect & specify` as the next bounded task from local `main` (`b1da8d5`). Authorizes T-01 only.
- **Implementation authorization:** **Pending.** Owner decisions on D-1–D-6 in [spec.md](spec.md#owner-decisions) are required before T-02 commits the approved plan and before any schema, application or test code is written. Remote GitHub pushes, issue closure and institutional database operations remain unauthorized.

## Tasks

- [x] T-01 — Inspect issue `#38`, `CAL-01` schema/store/actions/UI/print/tests and downstream schedule consumers (`attendance-schedule`, `class-changes`, `leave`, `my-day`, `term-actions`). Create `codex/cal-01b` and propose `spec.md` (D-1–D-6, AC-01–AC-10), `plan.md`, `verification.md` and `mockups/index.html`.
- [ ] T-02 — Record and commit the owner's decisions on D-1–D-6 and implementation approval before any code or migration changes. Depends on T-01 and owner approval.
- [ ] T-03 — *(Conditional on D-1)* Implement additive idempotent migration `0034_calendar-day-swaps`, update `src/db/schema.ts` and `drizzle/meta/_journal.json`, extend `src/lib/calendar-records.ts` and propagate `effectiveWeekday` / `daySwap` through `attendance-schedule.ts`, `class-changes.ts`, `class-change-actions.ts`, `academic-operations.ts` and `attendance-schedule-ui.tsx` with domain tests. Covers AC-01, AC-02. Depends on T-02.
- [ ] T-04 — Implement pure DB-free `src/lib/calendar-csv.ts`, `src/lib/calendar-copy.ts` and `src/lib/calendar-expected.ts`, register all pure modules in `scripts/verify-db-free.ts`, and add comprehensive domain unit suites (`verify-calendar-csv.ts`, `verify-calendar-expected.ts`, plus updates to `verify-calendar-records.ts`) wired into `npm run test:domain`. Covers AC-02, AC-03, AC-04, AC-05, AC-06. Depends on T-03 (or T-02 if D-1 omits swaps).
- [ ] T-05 — Implement transactional store writes (`importCalendarInTransaction`, `copyCalendarInTransaction`, `day_swap` handling in `calendar-store.ts`), data loaders (`calendar-data.ts`), guarded Server Actions (`calendar-actions.ts`), and authenticated CSV/sample Route Handlers (`calendar/export`, `calendar/import/sample`, `calendar/expected/export`). Covers AC-01–AC-08. Depends on T-04.
- [ ] T-06 — Build and integrate UI screens and prints: updated `/terms/[id]/calendar` & `/print` & `/history` & `EntryForm` (`day_swap`), `/terms/[id]/calendar/import`, `/terms/[id]/calendar/copy`, `/terms/[id]/calendar/expected` & `/expected/print`, `/terms/[id]` link, and day-swap notices in Attendance / Class changes / My day, plus `.expected-classes-sheet` A4 landscape CSS. Covers AC-02–AC-09. Depends on T-05.
- [ ] T-07 — Verify on disposable synthetic data:
  - `npx tsc --noEmit`, `npm run lint`, `npm run test:domain`, default Turbopack `npm run build`;
  - affected safety groups across PGlite and PostgreSQL 17.11 (`CAL-01`, `CAL-01B` migration/constraints/recovery/races, `BUG-29` time-zone, `ATT-03B`, `RUT-05A`, `RUT-05B`, `LEAVE-01A`, `LEAVE-01B`, `TASK-01A`, `SET-01A`, `AUTH-02`, `T-01`, `T-03`, `BUG-26`; untouched older groups disclosed honestly);
  - compiled Edge review script (`scripts/review-calendar-complete.ts --check` / `--serve`) across `1440px`, `390px`, `320px` for manager and read-only viewer roles, covering day swaps across Calendar/Attendance/Class changes/My day, CSV export round-trip, sample CSV, CSV import error blocking & commit, previous-term copy review & commit, Expected class counts (ready + missing teaching dates + filters + drilldown), native A4 portrait & landscape PDFs, CSV byte/formula-safety readback, keyboard focus, zero PII leaks, and `axe-core` WCAG 2.1 A/AA (`0` violations);
  - record full evidence and runnable owner review steps in [verification.md](verification.md). Covers AC-01–AC-10. Depends on T-06.
- [ ] T-08 — Obtain owner delivery acceptance, record acceptance, and merge `codex/cal-01b` into local `main` (completing `#38` locally; no remote push or GitHub close until owner requests synchronization). Depends on T-07 and owner acceptance.

## Verification and delivery

- **Planning verification (T-01):** local link/anchor verification across `CAL-01B` docs, static HTML/CSS inspection and headless Edge render check of `mockups/index.html` at `1440px`, `390px`, `320px` and A4 print with `axe-core` WCAG 2.1 A/AA audit, plus `git diff --check`. No app code or database commands run during T-01.
- **Final implementation checks (T-07):** `npx tsc --noEmit`, `npm run lint`, `npm run test:domain`, `npm run build`, affected both-adapter safety groups (PGlite + PostgreSQL 17.11 via `SAFE01_PG_BIN`, including real two-connection lock races and backup/restore/reapply), and a guarded disposable compiled Edge review script (`--serve`) for owner inspection. Never touch institutional storage or push without authorization.

## Current checkpoint and exact handoff

- **Status:** **Proposed (T-01 complete); awaiting owner decisions on D-1–D-6.** Nothing is implemented, migrated or pushed.
- **Branch / base:** `codex/cal-01b` from local `main` (`b1da8d5`). Three pre-existing unrelated unstaged working-tree edits (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) remain untouched and unstaged.
- **Completed tasks:** T-01 (specification, plan, inspection record and static sketches).
- **Next action:** Owner reviews [spec.md](spec.md#owner-decisions) (D-1–D-6) and [mockups/index.html](mockups/index.html), then replies with approval or amendments. Once approved, T-02 commits the approval record before T-03–T-07 execute on `codex/cal-01b`.
