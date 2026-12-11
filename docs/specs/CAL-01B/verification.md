# CAL-01B — Inspection and verification

[Issue #38](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/38) · [Specification](spec.md) · [Plan](plan.md) · [Sketches](mockups/index.html) · 12 December 2026, Asia/Dhaka

Verified revision: `codex/cal-01b` (base local `main` `b1da8d5`; planning `e068c48`, owner approval `95f1636`, T-03/T-04 `8f4fad5`, T-05/T-06 `63f9926`, plus T-07 safety suite, compiled Edge review script and this verification record).

## Inspection evidence

| What was checked | Observed result |
| --- | --- |
| `gh issue view 38 --json title,state,body,comments` | Open (`CAL-01: Term academic calendar (holidays, exam periods, teaching dates)`). 28 November progress comment confirms `CAL-01` delivered teaching dates, 5 entry types, lookup and A4 print; day swaps, CSV import/export, previous-term copying and expected class counts remained open. |
| [drizzle/0019_term-calendar.sql](../../../drizzle/0019_term-calendar.sql), [drizzle/0034_calendar-day-swaps.sql](../../../drizzle/0034_calendar-day-swaps.sql), [src/db/schema.ts](../../../src/db/schema.ts), [drizzle/meta/_journal.json](../../../drizzle/meta/_journal.json) | Additive idempotent migration `0034_calendar-day-swaps` (idx 34, `when: 1796083200000`) adds nullable `follows_weekday smallint`, extends `term_calendar_entries_kind_ck` with `'day_swap'`, adds `term_calendar_entries_day_swap_ck` using explicit `>= 0 AND <= 6` (never `BETWEEN`, matching PostgreSQL dump/restore stability), and adds partial unique index `term_calendar_entries_day_swap_uq` on `(term_id, start_date) WHERE kind = 'day_swap'`. |
| [src/lib/calendar-records.ts](../../../src/lib/calendar-records.ts), [src/lib/calendar-store.ts](../../../src/lib/calendar-store.ts), [src/lib/calendar-actions.ts](../../../src/lib/calendar-actions.ts), [src/lib/calendar-data.ts](../../../src/lib/calendar-data.ts) | All calendar writes serialize via global `manage_terms` (`hasCapability(actor, "manage_terms", null)`), `lockTermContext(tx, "share")`, `academicTerms ... for("update")`, `calendarEditable(term.status)`, monotonic `revision`, no-op detection and single atomic `audit_events` (`entity = "term_calendar"`). `calendarDatesOutside` refuses draft narrowing that would strand a `day_swap`; calendar tables remain outside `TERM_PROTECTED_TABLES` (`src/lib/term-protection.ts`). |
| [src/lib/attendance-schedule.ts](../../../src/lib/attendance-schedule.ts), [src/lib/class-changes.ts](../../../src/lib/class-changes.ts), [src/lib/class-change-actions.ts](../../../src/lib/class-change-actions.ts), [src/lib/academic-operations.ts](../../../src/lib/academic-operations.ts), [src/lib/leave-store.ts](../../../src/lib/leave-store.ts), [src/lib/leave-calendar.ts](../../../src/lib/leave-calendar.ts), [src/components/attendance-schedule-ui.tsx](../../../src/components/attendance-schedule-ui.tsx) | Every dated schedule consumer flows through `lookupDate`, `routineClassesOn` and `scheduleOn`. `ScheduleEntry` carries `dayOfWeek: meeting.dayOfWeek` so `copyFromEntry` / `copyMatches` stays valid on swapped dates; `maintenanceOnDate` remains pinned to the physical civil date; `countLeaveDays` excludes only `public_holiday` and `university_holiday`; `leave-store.ts` + `leave-calendar.ts` surface day swaps in `My day`, `Leave` month calendar and `Teacher` week views. |
| [src/lib/calendar-csv.ts](../../../src/lib/calendar-csv.ts), [src/lib/calendar-copy.ts](../../../src/lib/calendar-copy.ts), [src/lib/calendar-expected.ts](../../../src/lib/calendar-expected.ts), [scripts/verify-db-free.ts](../../../scripts/verify-db-free.ts) | All pure domain modules are DB-free and verified by `verify-db-free.ts`. CSV exports use UTF-8 BOM + `safeCsv()` formula neutralization, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, and `HEAD` → `405`. |
| Next.js 16 route handler docs (`node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md`) | Verified `async params` / `NextRequest` conventions before implementing the 3 new Route Handlers (`export`, `import/sample`, `expected/export`). |

## Planning checks (T-01)

- **Relative link & anchor verification:** checked **395** relative links and heading anchors across `docs/specs/CAL-01B/{spec,plan,verification}.md`, `docs/PROJECT_BRIEF.md` and `docs/plans/LOCAL_DELIVERY_2026-10-26.md` — **0 broken**.
- **Headless Edge render, overflow, axe WCAG 2.1 A/AA & print check** on [mockups/index.html](mockups/index.html): `0 px` horizontal overflow and `0` `axe-core` violations at `1440px`, `390px` and `320px`; real A4 landscape PDF generated (`48,506` bytes).
- **Whitespace & diff check:** `git diff --check` passed (`0` issues).

## Final verification (T-07, 11–12 December 2026, Asia/Dhaka)

All checks ran against disposable synthetic data only. The default institutional PGlite directory metadata was verified unchanged (`present; it was never opened`) on every safety run.

### CLI, domain tests & production build

| Check | Result | Observed details |
| --- | --- | --- |
| `npx tsc --noEmit` | **Passed** | `0` TypeScript errors across app code, pure modules, safety suites and `scripts/review-calendar-complete.ts`. |
| `npm run lint` (`eslint .`) | **Passed** | `0` errors, `0` warnings. |
| `npm run test:domain` | **Passed** | All **37** domain scripts passed (including `verify-db-free.ts`, extended `verify-calendar-records.ts`, new `verify-calendar-csv.ts`, new `verify-calendar-expected.ts`, and all attendance/class-change/leave/my-day domain suites). |
| `npm run build` (Next.js 16.3.4 default Turbopack) | **Passed** | Exit `0`; all 9 new/updated calendar pages & route handlers compiled cleanly (only the pre-existing `src/db/target.ts` tracing warning appeared). |

### Both-adapter safety checks (PGlite + disposable PostgreSQL 17.11 via `SAFE01_PG_BIN`)

- **31 affected safety groups ran and passed** (out of **86** total registered in [scripts/verify-safety.ts](../../../scripts/verify-safety.ts)):
  - **Calendar & time-zone (6 groups):** `CAL-01 term calendar (PGlite, PostgreSQL)` (including `0018→0019→0034` demigration/reapply, PostgreSQL lock races, encrypted backup/restore), `CAL-01B calendar swaps/CSV/copy/expected (PGlite, PostgreSQL)` (`0033→0034` populated migration & idempotency, all 6 SQL constraints, `calendarDatesOutside` swap guard, `day_swap` schedule propagation, CSV export/sample/import strict blocking & idempotency, previous-term copy & fresh provenance, expected class counts on draft/active/completed terms, full auth matrix, zero PII leaks, real two-connection PostgreSQL lock races, cold PGlite & encrypted PostgreSQL backup/restore/reapply), `BUG-29 time zones (PGlite, PostgreSQL)` (all 101 instant columns intact).
  - **Affected downstream & core regressions (25 groups):** `ATT-03B attendance schedule (PGlite, PostgreSQL)`, `ATT-04 attendance marks (PGlite, PostgreSQL)`, `ATT-05 attendance ledger (PGlite, PostgreSQL)`, `RUT-05A class changes (PGlite, PostgreSQL)`, `RUT-05B extra-load links and search (PGlite, PostgreSQL)`, `LEAVE-01A leave (PGlite, PostgreSQL)`, `LEAVE-01B leave attachments (PGlite, PostgreSQL)`, `TASK-01A my day (PGlite, PostgreSQL)`, `SET-01A workspace (PGlite, PostgreSQL)`, `AUTH-02 accounts (PGlite, PostgreSQL)`, `BUG-26 reset keeps access (PGlite, PostgreSQL)`, `T-01 isolation`, `T-03 two-term history`, `T-04 audit atomicity`.
- **Untouched older safety groups (disclosed):** The remaining **55** older safety groups unrelated to term calendar, schedule projection, attendance, class changes, leave, My day or term/auth/audit boundaries (such as catalog, rooms, batches, commitments, certificates, extra-load claims, performance benchmarks) were not re-run.

### Compiled Edge, A4 PDF, UTF-8 BOM CSV, privacy & axe review

Executed `npx tsx scripts/review-calendar-complete.ts --check` against the compiled production build on a disposable PostgreSQL 17.11 cluster (ports `3268`/`3269`):

- **Multi-viewport & WCAG 2.1 A/AA (`axe-core`):** `0 px` horizontal page overflow and `0` `axe-core` violations across `1440px`, `390px` and `320px` on `/terms/[id]/calendar` (manager & read-only viewer), `/terms/[id]/calendar/import`, `/terms/[id]/calendar/copy`, `/terms/[id]/calendar/expected` (ready + filtered + drilldown + draft missing-teaching-dates state), `/terms/[id]/calendar/history`, `/routine/changes?date=2026-07-16` (day-swap banner & Monday classes on Thursday), and `/my-day?date=2026-07-16`.
- **Real exports & A4 PDFs:**
  - Calendar CSV (`GET /terms/[id]/calendar/export`): verified raw UTF-8 BOM bytes (`EF BB BF`), `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `HEAD` → `405`, `teaching_dates` + `day_swap` + holidays, and zero formula-injection issues.
  - Sample CSV (`GET /terms/[id]/calendar/import/sample`): `200` for manager, `403` for viewer, `401` for anonymous, term-bounded dates.
  - Expected classes CSV (`GET /terms/[id]/calendar/expected/export`): raw UTF-8 BOM bytes, respects `stream`/`type`/`q` filters, matches screen rows identically, `409` on draft term without teaching dates.
  - Native Edge A4 portrait PDF (`/terms/[id]/calendar/print`, rendering `day_swap` as `Follows Monday's routine`) and A4 landscape PDF (`/terms/[id]/calendar/expected/print`, repeating headers & zero clipping) generated and verified.
- **Privacy & auth:** Verified zero private teacher phone/email leaks across all pages, CSVs and prints; anonymous callers redirect to `/login` (pages) or receive `401` (routes); read-only viewers can inspect calendar, expected classes, prints and exports but receive `/forbidden` / `403` on import, copy, sample and history.
- **Visual inspection:** Reviewed rendered screenshots under `.tmp/cal-01b/browser/` (`01-calendar-dayswap-1440.png`, `02-import-copy-1440.png`, `03-calendar-mobile-390.png`, `04-expected-desktop-1440.png`, `05-expected-mobile-320.png`, `06-changes-dayswap-1440.png`, `07-calendar-print-a4.pdf`, `08-expected-print-a4.pdf`).
- **Benign server stderr note (disclosed):** When an anonymous client hits `/terms/[id]/calendar/expected`, `(portal)/layout.tsx` redirects cleanly to `/login` while Next.js parallel rendering logs an expected `AuthenticationError` from the page server component on server stderr; the client receives the `/login` redirect with zero leaked content.

## Acceptance evidence

| Criterion | Result | Method and evidence |
| --- | --- | --- |
| AC-01 | **Passed** | `0034_calendar-day-swaps` verified on PGlite & PostgreSQL 17.11 in `CAL-01` (`0018→0019→0034` reapply) and `CAL-01B` (`0033→0034`, all 6 SQL constraints, `calendarDatesOutside` swap guard, cold PGlite & encrypted PG backup/restore/reapply). |
| AC-02 | **Passed** | Verified in `verify-calendar-records.ts`, `CAL-01B` both-adapter scenarios, downstream `ATT-03B`/`RUT-05A`/`RUT-05B`/`LEAVE-01A`/`LEAVE-01B`/`TASK-01A` regressions, and compiled Edge captures on `/terms/[id]/calendar`, `/routine/changes?date=2026-07-16` and `/my-day?date=2026-07-16`. |
| AC-03 | **Passed** | Verified in `verify-calendar-csv.ts`, `CAL-01B` direct route handler tests (`export` & `import/sample`, `401`/`403`/`405`, `private, no-store`, `nosniff`, raw UTF-8 BOM bytes, completed & empty terms), and compiled Edge download readback. |
| AC-04 | **Passed** | Verified in `verify-calendar-csv.ts`, `CAL-01B` scenarios (strict error blocking, duplicate & `teaching_dates` skipping, shared fallback source, audit-fault rollback, two-connection PostgreSQL lock race & stale revision refusal, single `term_calendar.import.csv` audit), and compiled Edge preview→commit flow. |
| AC-05 | **Passed** | Verified in `verify-calendar-csv.ts`, `CAL-01B` scenarios (default source selection, fixed-date alignment, variable-date blanking, `day_swap` exclusion, mandatory fresh target-term provenance, source-term immutability, draft identity unfrozen, PostgreSQL concurrency, single `term_calendar.copy` audit), and compiled Edge copy flow. |
| AC-06 | **Passed** | Verified in `verify-calendar-expected.ts`, `verify-db-free.ts`, `CAL-01B` scenarios (missing teaching dates refusal, published/draft boundary, merged & co-taught once-per-group counts, unscheduled `0` groups, no double-subtraction of cancellations on closed dates, make-ups, day swaps, recorded roll-calls, draft/active/completed terms), and compiled Edge UI. |
| AC-07 | **Passed** | Verified in `verify-calendar-expected.ts`, `CAL-01B` export parity tests (`409` when unready, filtered row-for-row parity, raw UTF-8 BOM), and compiled Edge native A4 portrait (`/calendar/print`) & landscape (`/calendar/expected/print`) PDFs. |
| AC-08 | **Passed** | Verified in `CAL-01B` auth/privacy matrix (anonymous, viewer, dept-scoped manager, global manager, completed/legacy terms), zero PII assertions in safety + Edge checks, and `ATT-04`/`ATT-05`/`AUTH-02`/`T-03` both-adapter regressions. |
| AC-09 | **Passed** | Verified in `scripts/review-calendar-complete.ts --check` across `1440px`, `390px` and `320px`: `0 px` horizontal overflow, keyboard focus & accessible error/status announcements, non-color badges, and `0` `axe-core` WCAG 2.1 A/AA violations. |
| AC-10 | **Passed** | `npx tsc --noEmit`, `npm run lint`, all 37 `npm run test:domain` scripts, default Turbopack `npm run build`, 31 affected safety groups on PGlite & PostgreSQL 17.11 (55 untouched older groups disclosed), and compiled Edge/PDF/CSV/axe review passed with institutional PGlite metadata untouched. |

## Review findings & fixes

| Finding | Correction / disposition | Reverification |
| --- | --- | --- |
| Unescaped parentheses in `src/app/(portal)/...` link in `verification.md` broke markdown link parsing (T-01) | Encoded parentheses as `%28portal%29` in the link target | Re-ran 395-link check (`0` broken) |
| Initial `mockups/index.html` at `390px`/`320px` had page overflow and `scrollable-region-focusable` axe violations (T-01) | Wrapped `.sheet` in `.sheet-wrap` (`overflow: visible` in `@media print`) and added focusable region attributes | Re-ran headless Edge + `axe-core` at `1440`/`390`/`320` px (`0 px` overflow, `0` violations) |
| `parseEntry` silently ignoring leftover `regularClasses` on non-exam HTML submissions conflicted with initial CSV strictness (`verify-calendar-records.ts:31`) | Preserved HTML-form silent nulling in `parseEntry` while strictly rejecting non-blank `regular_classes`/`follows_weekday` on mismatched kinds in `src/lib/calendar-csv.ts` | All 37 `npm run test:domain` scripts passed |
| Five TypeScript strictness errors caught during initial `tsc --noEmit` (`attendance-manager.tsx`, `calendar-actions.ts`, `calendar-data.ts`, `calendar-import.tsx`, `calendar-complete-scenarios.ts`) | Fixed prop name, action result helper, readonly draft-date map cloning, nullable `teachingGroupId` guard, notice tone and `phonePrivate` column | `npx tsc --noEmit` and `npm run lint` passed cleanly |
| Fetch `Response.text()` strips leading UTF-8 BOM per WHATWG Fetch spec in safety & Edge CSV checks | Verified raw `EF BB BF` bytes via `arrayBuffer()` / Playwright `res.body()` | `CAL-01B` safety checks & Edge `--check` passed |
| Initial `scripts/review-calendar-complete.ts` fixture dates extended past Summer 2026's `2026-09-30` end date and `04-expected-desktop-1440.png` was captured before resetting viewport from `390px` | Bounded fixture teaching/exam dates to `2026-06-06..2026-09-17` / `2026-09-19..2026-09-29` and reset viewport to `1440px` before capturing `04` | Re-ran `--check` (passed), visually re-inspected refreshed `01` & `04` captures, and re-ran `tsc` + `lint` |

## Runnable owner review (disposable synthetic data)

Start the isolated review server on a disposable PostgreSQL 17.11 cluster (never touches institutional storage):

```powershell
$env:SAFE01_PG_BIN="F:\AI\tools\pgsql-17.11\pgsql\bin"
npx tsx scripts/review-calendar-complete.ts --serve
```

- **Role switcher:** `http://localhost:3269` — one-click sign-in as **Academic Manager** (global `manage_terms`) or **Read-only Viewer** (`view_internal_portal`).
- **Key URLs to inspect (`http://localhost:3268`):**
  1. Term calendar & day swap: `/terms/<summer-id>/calendar?date=2026-07-16` (Thursday `2026-07-16` follows Monday's routine; check the action bar, `Check a date` swap banner, **Download CSV**, and **Print calendar**).
  2. Downstream swap propagation: `/routine/changes?date=2026-07-16` and `/my-day?date=2026-07-16`.
  3. CSV import & sample: `/terms/<summer-id>/calendar/import` (download sample CSV, upload an edited CSV with an intentional error to confirm blocking, then upload a valid CSV and commit).
  4. Copy from previous term: `/terms/<spring-draft-id>/calendar/copy` (confirm source teaching dates are read-only, fixed holidays show `Review suggested date`, `day_swap` rows are excluded, fresh target-term source reference is required).
  5. Expected class counts, CSV & A4 landscape print: `/terms/<summer-id>/calendar/expected` (filter by stream/type/search, expand a group's date breakdown, download CSV, open **Print A4**; also inspect `/terms/<spring-draft-id>/calendar/expected` before recording teaching dates to confirm no guessed counts).
  6. Read-only viewer check: switch to **Read-only Viewer** at `http://localhost:3269` and verify calendar/expected/CSV/print work while import/copy/sample/history are refused.

## Delivery and acceptance

- **Local branch / base:** `codex/cal-01b` from local `main` (`b1da8d5`).
- **Owner acceptance:** Accepted on 12 December 2026 (Asia/Dhaka) — `"accept and merge and sync with github"` covering delivery `5bde114` and its verification disclosures.
- **Local merge:** Merging `codex/cal-01b` into local `main` (completing `#38`).
- **Institutional migration:** Applying `0022`–`0034` to institutional storage remains a separate, backed-up, owner-approved operation.
- **GitHub synchronization / parent issue status:** Owner-requested push of `main` to `origin/main`, closing `#38` (`CAL-01B`) and `#15` (`GOV-01B`) as completed, posting a progress update on `#33` (`RB-02A`; stays open for `L3`/`L5`/`L6`), and updating roadmap index `#16`.
