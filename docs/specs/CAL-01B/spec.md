# CAL-01B — Term calendar swaps, CSV, previous-term copy and expected class counts

[Issue #38](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/38) · Approved by owner (`"Approve as recommended"`) · 11 December 2026, Asia/Dhaka

[Implementation plan](plan.md) · [Inspection record](verification.md) · [Desktop, phone and print sketches](mockups/index.html) · First slice: [CAL-01](../CAL-01/spec.md) · Delivery sequence: [CAL-01 / #38](../../plans/LOCAL_DELIVERY_2026-10-26.md)

**CAL-01B** completes the remaining deferred scope of issue `#38`: optional whole-day routine swaps (e.g. *"Thursday follows Sunday's routine"*), calendar CSV export and reviewed two-step CSV import, starting a term's calendar from a previous term with safe date and provenance review, and read-only expected class counts per course/teaching group with matching CSV and A4 print views. Completing `CAL-01B` finishes `#38` locally (to close at the next agreed GitHub synchronization).

## Problem and inspected baseline

Inspected on branch `codex/cal-01b` from local `main` (`b1da8d5`). Issue `#38` was read read-only on 11 December 2026: open, with a 28 November progress comment confirming `CAL-01` (`6969eb2`) delivered teaching dates, five dated entry types, date lookup, audit history and A4 print while leaving day swaps, CSV import/export, previous-term copying and expected class counts open.

- **Current calendar storage and write seam.** Migration `0019_term-calendar` (`drizzle/0019_term-calendar.sql`, `src/db/schema.ts:1076–1113`) stores `term_calendars` (paired nullable `teaching_start`/`teaching_end`/`teaching_source`/`teaching_source_url`, monotonic `revision`) and `term_calendar_entries` (`kind IN ('public_holiday', 'university_holiday', 'class_suspension', 'midterm', 'final')`, `start_date <= end_date`, exam-only `regular_classes`, `title`, `source`, `source_url`, unique identity index `(term_id, kind, start_date, end_date, lower(title))`). All writes serialize through `changeCalendarInTransaction` (`src/lib/calendar-store.ts`) under global `manage_terms` (`hasCapability(actor, "manage_terms", null)`), `lockTermContext(tx, "share")`, `academicTerms ... for("update")`, expected `revision` checks and atomic `audit_events` (`entity = "term_calendar"`). Draft term-date narrowing (`src/lib/term-actions.ts:62`) checks `calendarDatesOutside` so no calendar date can be stranded outside the term. Calendar rows do not appear in `TERM_PROTECTED_TABLES` (`src/lib/term-protection.ts`), so preparing a draft calendar never freezes draft identity or starting policy.
- **No bulk entry, reuse, or export path.** Every holiday, suspension and exam notice must be entered one form at a time on `/terms/[id]/calendar/new`. Managers cannot export a term's saved calendar to CSV, import an approved holiday notice list from CSV, or start a new semester's calendar from an earlier term's holiday list.
- **No expected class count projection.** Although the portal already holds each term's regular teaching dates, calendar closures, published/draft weekly routine (`RoutineSource`), dated class changes (`RUT-05A`) and non-voided attendance sessions (`ATT-03A/B`), coordinators and teachers have no screen, CSV or print report showing how many classes each teaching group is expected to hold across the term or why a course has fewer/more sessions than raw weekly slots.
- **Whole-day routine swaps are not yet modeled.** `lookupDate` (`src/lib/calendar-records.ts:137`) and `routineClassesOn` (`src/lib/attendance-schedule.ts:42`) always resolve a civil date to its natural academic weekday (`weekdayOf(date)`, `0 = Saturday … 6 = Friday`). Every dated consumer in the portal — `scheduleOn` (`src/lib/class-changes.ts:188`), `attendance-schedule-ui.tsx:30`, `academic-actions.ts:297`, `leave.ts:308` (`affectedClasses`), `leave-calendar.ts:112` (`teacherWeek`), and `my-day.ts:55` (`heldOn` / `rollCallsNotTaken` / `startableSlot`) — reads through those shared seams. In addition, `copyFromEntry` (`src/lib/class-change-actions.ts:32`) currently copies `schedule.weekday!` into `RoutineCopy.dayOfWeek`, which must use the effective routine weekday (`entry`'s `dayOfWeek`) so `copyMatches` never flags valid class changes on a swapped date as `needsReview`.
- **Dependencies.** `CAL-01` (#38 first slice), `ATT-03A/B` (#10), `RUT-05A/B` (#39), `LEAVE-01A/B` (#40), `TASK-01A/B` (#41), `CRS-01A–D` (#7) and `SET-01A/B` (#14) are merged on local `main`. No external gate blocks `CAL-01B`; institutional dates remain staff-entered from approved local notices (`CAL-01` D-1).

## Outcome and scope

- **Outcome:** Term managers can record whole-day routine swaps (if approved in D-1), export and reviewed-import calendar entries via CSV, start a term's calendar from any earlier term's calendar without silently copying stale dates or old circulars, and every internal portal user can inspect, export (CSV) and print (A4) explainable expected class counts per course/teaching group for draft, active and completed terms.
- **Included:**
  - Whole-day routine swaps (`day_swap` entry kind + `follows_weekday smallint`, additive forward-only migration `0034_calendar-day-swaps`) flowing through one shared rule into `lookupDate`, `routineClassesOn`, `scheduleOn`, Attendance Today/create, Class changes, Find free, Leave affected classes/calendar/teacher week, My day and Expected class counts (subject to D-1).
  - Authenticated calendar CSV export (`GET /terms/[id]/calendar/export`) matching screen and A4 print, plus a manager-only Sample CSV download (`GET /terms/[id]/calendar/import/sample`).
  - Reviewed two-step CSV import (`/terms/[id]/calendar/import`) with shared fallback source reference, strict error blocking, idempotent duplicate skipping, revision check and one atomic audit event (`term_calendar.import.csv`).
  - Copy / start calendar from another term (`/terms/[id]/calendar/copy`) with editable date review, read-only previous-source reference, required fresh target-term source reference, revision check and one atomic audit event (`term_calendar.copy`).
  - Pure DB-free expected class count engine (`src/lib/calendar-expected.ts`, registered in `scripts/verify-db-free.ts`), read-only `/terms/[id]/calendar/expected` page with per-group date breakdown, matching CSV export (`GET /terms/[id]/calendar/expected/export`), A4 print (`/terms/[id]/calendar/expected/print`), summary card on `/terms/[id]/calendar` and link on `/terms/[id]`.
  - Updated A4 calendar print (`/terms/[id]/calendar/print`) and change history formatting (`CalendarHistory`) to render `day_swap`, CSV import and previous-term copy events cleanly and remove the outdated deferred-features footer note.
- **Excluded:**
  - `.xlsx` workbook import/export for calendars (CSV is plain, lightweight and directly round-trippable).
  - Automatic web scraping or unreviewed fetching of university notice pages.
  - Stream-, batch- or department-specific partial holidays or partial day swaps (calendar facts remain term-wide per `CAL-01` D-3).
  - Changes to student attendance mark/percentage denominators (`ATT-04` / `ATT-05` continue to count held non-voided sessions only).
  - Changes to frozen publication snapshots, public routine outputs or institutional database migration execution (applying `0022`–`0034` to institutional storage stays a separate backed-up owner-approved operation).

## Required behavior

### 1. Whole-day routine swaps (`day_swap`, D-1)

- **Data model & constraints (when D-1 selects Option A):**
  - Extend `term_calendar_entries` via additive, idempotent migration `0034_calendar-day-swaps`:
    - Add nullable `follows_weekday smallint`.
    - Extend `term_calendar_entries_kind_ck` to allow `'day_swap'` alongside the five existing kinds.
    - Keep `term_calendar_entries_effect_ck` requiring `regular_classes IS NULL` for `'day_swap'`.
    - Add `term_calendar_entries_day_swap_ck`: `(kind = 'day_swap' AND start_date = end_date AND follows_weekday IS NOT NULL AND follows_weekday >= 0 AND follows_weekday <= 6) OR (kind <> 'day_swap' AND follows_weekday IS NULL)` (explicit `>=`/`<=`, avoiding `BETWEEN` for dump/restore stability).
    - Add partial unique index `term_calendar_entries_day_swap_uq` on `(term_id, start_date) WHERE kind = 'day_swap'` so at most one day swap can exist on any civil date of a term.
  - **Domain validation (`parseEntry`):**
    - `day_swap` accepts one civil date (`startDate === endDate`; if `endDate` differs or is omitted, forms set single-date input and server rejects `endDate !== startDate` with a plain-language error).
    - `followsWeekday` must be an integer `0..6` (Bangladesh academic week: `0 = Saturday … 6 = Friday`) and MUST differ from `weekdayOf(startDate)` — refusing no-op swaps such as *"Thursday follows Thursday's routine"*.
    - Requires a plain-text `title` (e.g. `"Follows Sunday's routine — post-holiday adjustment"`), approved `source` reference and optional public HTTP(S) `sourceUrl`.
    - Editing an existing `day_swap` keeps `kind = 'day_swap'` fixed, allows correcting date, `followsWeekday`, title, source or link with a required correction `reason`, and checks for same-date swap conflicts and term bounds (`calendarDatesOutside` automatically protects draft term narrowing because `day_swap` rows live in `term_calendar_entries`).
- **Precedence & lookup rules (`lookupDate`):**
  - `Lookup` retains its existing five statuses (`outside_term`, `suspended`, `no_teaching_dates`, `outside_teaching`, `teaching`) and adds `calendarWeekday: number | null`, `effectiveWeekday: number | null` and `daySwap: T | null`.
  - Precedence order on `date`:
    1. **Outside term bounds** (`date < term.startDate || date > term.endDate`): `status = "outside_term"`, `effectiveWeekday = null`, `daySwap = null`, `entries = []`.
    2. **Closure wins over day swap:** `closesRegularClasses(entry)` remains `false` for `day_swap`. If any holiday, class suspension or `regular_classes = 'suspended'` exam overlaps `date`, `status = "suspended"`. Any overlapping `day_swap` stays visible in `lookup.entries` and `lookup.daySwap` for transparency, while regular classes remain closed.
    3. **Teaching range check:** unchanged (`no_teaching_dates` when teaching range is unrecorded; `outside_teaching` outside `[teaching.start, teaching.end]`; `teaching` inside range with no closure).
    4. **Effective weekday resolution:** inside the term, `effectiveWeekday = daySwap?.followsWeekday ?? calendarWeekday`.
- **Downstream schedule & portal propagation:**
  - `routineClassesOn(source, date, groupId?, weekdayOverride?)` accepts an optional `weekdayOverride` (defaulting to `weekdayOf(date)` for backwards compatibility).
  - `scheduleOn(ctx, date)` resolves `lookup = lookupDate(...)`, passes `effectiveWeekday` to `routineClassesOn`, exposes `calendarWeekday`, `weekday` (effective routine weekday), and `daySwap` on `DaySchedule`, and stores `meeting.dayOfWeek` on each routine `ScheduleEntry` so `copyFromEntry` records the true routine weekday (preserving `copyMatches` on swapped dates).
  - **Physical vs routine rules on a swapped date:**
    - Routine classes, permitted class windows (`batchWindows`), blocking breaks (`blockingBreaks`) and verified weekly cross-department commitments (`externalOn`) follow `effectiveWeekday`.
    - Dated room maintenance (`maintenanceOnDate`) stays pinned to the physical civil date (`classDate` and its actual calendar weekday) because physical room work happens on the calendar date.
    - Leave day counting (`countLeaveDays`) still excludes only `public_holiday` and `university_holiday`; a `day_swap` date is a working teaching day and counts as leave. `affectedClasses`, `leaveCalendar` and `teacherWeek` automatically surface the swapped classes and day-swap label via `scheduleOn` and `kindLabel`.
    - If a manager adds or removes a `day_swap` on a date that already had an active `cancel` or `substitute` class change, existing `RUT-05A` D-3 `needsReview` detection surfaces that stale class change safely without deleting or corrupting it; recorded `attendance_sessions` are never modified.
  - **UI visibility of swaps:**
    - `/terms/[id]/calendar` `Check a date` displays a gold swap callout (*"Day swap · Follows Sunday's routine"* + title & source) whenever `lookup.daySwap` applies.
    - `/terms/[id]/calendar/print` renders `Follows <Weekday>'s routine` in the `Regular classes` column for `day_swap` entries.
    - `/attendance` create form (`attendance-schedule-ui.tsx`) passes `effectiveWeekday` into `routineChoices` and displays a plain-language notice (*"Day swap: <date> follows <Weekday>'s routine"*) when active; `/routine/changes` and `/my-day` display the same banner when viewing a swapped date.

### 2. Calendar CSV export & sample download (D-2)

- **Export route:** `GET /terms/[id]/calendar/export` (`HEAD` returns `405 Allow: GET`).
  - **Auth:** `401` if anonymous; `403` if lacking `view_internal_portal`; `404` if term ID is invalid or missing. Works identically for draft, active, completed and legacy terms.
  - **Headers:** `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="academic-calendar-<safe-slug>.csv"`, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`.
  - **Encoding & columns:** UTF-8 BOM + quoted CRLF rows with spreadsheet formula-injection neutralization via `safeCsv()` (`src/lib/csv-safe.ts`).
  - **Exact projection parity:** header row `kind,title,start_date,end_date,regular_classes,follows_weekday,source,source_url` (or omitting `follows_weekday` if D-1 omits swaps):
    - First data row (when `teaching` is recorded): `teaching_dates,Regular teaching dates,<start>,<end>,,,<source>,<sourceUrl>`.
    - Followed by every saved calendar entry in `sortEntries` order using canonical values (`kind`, `title`, `startDate`, `endDate`, `regularClasses ?? ""`, `followsWeekday != null ? WEEKDAY_FULL[followsWeekday] : ""`, `source`, `sourceUrl ?? ""`).
    - When a term has no recorded calendar at all, exports the header row only (valid empty CSV, never invented rows).
- **Sample CSV route:** `GET /terms/[id]/calendar/import/sample` (`HEAD` returns `405 Allow: GET`).
  - **Auth:** `401` if anonymous; `403` unless actor holds global `manage_terms` (`hasCapability(actor, "manage_terms", null)`).
  - **Content:** UTF-8 BOM CSV with canonical headers and 3–4 clearly labelled synthetic example rows inside the selected term's administrative date bounds (public holiday, midterm period with `continue`, final period with `suspended`, and—when D-1 enables swaps—a single-date `day_swap`) so managers have an immediately valid template.

### 3. Reviewed two-step CSV import (D-3)

- **Route & permissions:** `/terms/[id]/calendar/import`. Requires sign-in and global `manage_terms` (`requireCalendarEditor`). Read-only (completed/legacy) terms show a clear read-only notice and omit the import form; raw server actions independently refuse unauthorized actors and read-only terms.
- **Step 1 — Upload & Preview (`previewCalendarCsvAction`):**
  - Accepts a `.csv` file (`<= 128 KiB`, UTF-8, `<= 200` data rows, no NUL bytes), plus optional **Shared source reference** (`<= 300` chars) and **Shared public source link** (`http(s)://`, `<= 500` chars) used as fallback whenever a row's `source` cell is empty (per-row `source`/`source_url` always overrides the shared fallback when present).
  - Pure RFC 4180 parser (`src/lib/calendar-csv.ts`, DB-free) strips UTF-8 BOM, supports quoted fields, embedded commas and escaped quotes, and maps flexible column header aliases (case/space/punctuation-insensitive):
    - `kind` / `type` / `entry_type` (accepts both canonical keys like `public_holiday` and display labels like `Public holiday`)
    - `title` / `name` / `occasion` / `event`
    - `start_date` / `start` / `date` / `from`
    - `end_date` / `end` / `to` (optional — blank or missing column defaults to `start_date`)
    - `regular_classes` / `effect` / `classes` (accepts `continue` / `Regular classes may continue`, `suspended` / `Regular classes suspended`)
    - `follows_weekday` / `follows_day` / `routine_day` (accepts `Saturday`/`Sat`/`0` … `Friday`/`Fri`/`6`)
    - `source` / `source_reference` / `notice` (optional column if Shared source reference is supplied)
    - `source_url` / `url` / `link` (optional)
  - Classifies every data row against the term's current calendar (snapshot at `revision`) and earlier rows in the same file:
    - `ready` — valid new entry ready to insert (with preview checkbox checked by default).
    - `duplicate_existing` — matches an existing saved entry (`sameEntryIdentity`); skipped idempotently.
    - `duplicate_file` — matches an earlier row in the same CSV; skipped with first-seen row number.
    - `skipped_teaching` — `kind = teaching_dates` row from a round-tripped export; skipped with a note linking to *Edit teaching dates* (never silently overwrites teaching dates).
    - `error` — row has one or more validation issues (bad/reversed/out-of-term dates, unsupported kind, missing exam effect, unexpected exam effect on holiday/swap, same-weekday or multi-day `day_swap`, conflicting `day_swap` on a date that already has a swap in the calendar or earlier in the CSV, missing source with no fallback, unsafe URL, control characters, length exceeded).
  - **Strict on errors, idempotent on duplicates (D-3):** summary banner displays exact counts (`Ready to add`, `Already in calendar / duplicates`, `Errors`). If `errorCount > 0`, **Commit import** is disabled and exact row numbers + field messages are listed; the manager fixes the CSV and re-uploads.
- **Step 2 — Commit (`changeCalendarAction` / `commitCalendarImportInTransaction`):**
  - Submits `termId`, expected `revision`, optional `reason` (`<= 300` chars), `fileName` (sanitized plain text, `<= 120` chars), and the selected canonical entry payloads.
  - Inside ONE transaction under global `manage_terms`, `lockTermContext(tx, "share")`, and `academicTerms ... for("update")`:
    - Re-verifies term existence, `calendarEditable(term.status)`, and exact `revision` (returning `stale` with `"Reload and re-preview"` on mismatch).
    - Re-validates every entry with `parseEntry`, intra-batch duplicate/day-swap conflict checks, and live `view.entries` checks (never trusting client preview).
    - If all selected rows already exist (`0` new rows), returns `succeeded("Nothing changed.")` with zero audit row and zero revision increment.
    - Otherwise inserts all new entries atomically, advances `term_calendars.revision` **once**, and writes **one** `audit_events` row (`action = "term_calendar.import.csv"`, `entity = "term_calendar"`, `entityId = termId`, `after = inserted entries`, `detail = { term, fileName, addedCount, skippedCount, entryIds, reason }`).

### 4. Copy / start calendar from a previous term (D-4)

- **Route & permissions:** `/terms/[id]/calendar/copy`. Global `manage_terms` only; draft and active terms only.
- **Source term selection:**
  - Lists every other term (`candidate.id !== target.id`) that has a `term_calendars` row with either recorded teaching dates or `>= 1` entries. If no other term has a recorded calendar, displays an explicit empty state with links to *Add calendar entry* and *Import CSV*.
  - Default source selection (overridable via `?source=<id>` dropdown):
    1. Most recent term with a calendar whose name shares the same season keyword (`Spring`, `Summer`, `Fall`, `Autumn`, `Winter`) as the target term (so Spring 2027 defaults to Spring 2026 for matching annual holidays!), else
    2. Rollover source term (`term_rollovers.sourceTermId`) if it has a calendar, else
    3. Most recent earlier term with a calendar (else most recent other term with a calendar).
- **Safe date & provenance review (zero blind copying):**
  - Displays the source term's regular teaching dates (if recorded) in a read-only reference banner with a link to *Record teaching dates* — never auto-copies them.
  - Lists source entries (excluding `day_swap` rows, noting clearly *"Day swaps are one-off dated decisions and are not copied."*) in an editable checklist:
    - **Fixed-date holiday alignment (`public_holiday`, `university_holiday`):** if shifting the source entry's year to align with `[target.startDate, target.endDate]` yields a real civil range wholly inside the target term (respecting leap years, never shifting Feb 29 into an invalid date), prefill `startDate` and `endDate` with a visible gold tag **`Review suggested date`** (and tick the row unless an identical entry already exists in the target term). Otherwise leave dates blank with read-only hint *"Previous: 16 Dec 2026 — enter this term's date or leave unticked"* and leave the row unticked.
    - **Variable-date entries (`midterm`, `final`, `class_suspension`):** keep `kind`, `title`, and exam `regularClasses` ready, show previous dates as a read-only reference hint (*"Previous: 8–13 Mar 2026"*), leave target `startDate`/`endDate` blank, and leave the row unticked until the manager supplies confirmed dates.
    - **Fresh provenance required:** display the source entry's previous notice text as read-only reference (*"Previous source: …"*). Require a fresh target-term **Shared source reference** (and optional shared link) at the top of the form — with optional per-row source override — so old circulars are never silently recycled as proof for a new semester.
    - **Already in calendar:** rows matching an existing target-term entry (`sameEntryIdentity`) are badged `Already in calendar` and disabled.
- **Validation, concurrency & audit:**
  - Submitting validates every ticked row on the server inside ONE transaction (`lockTermContext(tx, "share")`, `academicTerms ... for("update")`, expected `revision`, full `parseEntry` + duplicate checks).
  - Any field error keeps every entered date, tick and source value intact and focuses the error summary.
  - Never modifies the source term. Does not freeze draft term identity or starting policy.
  - Inserts all ticked new entries atomically, increments `term_calendars.revision` once, and writes one `audit_events` row (`action = "term_calendar.copy"`, `detail = { term, sourceTermId, sourceTermName, addedCount, entryIds, reason }`). No-op (zero selected/new rows) returns an informative validation/no-op message without advancing revision or writing an audit row.

### 5. Expected class counts per course / teaching group (D-5)

- **Route & access:** `/terms/[id]/calendar/expected` (read-only; accessible to all `view_internal_portal` users; works for draft, active, completed and legacy terms). Also adds a compact calendar summary card on `/terms/[id]/calendar` and a direct link on `/terms/[id]`.
- **Pure calculation module (`src/lib/calendar-expected.ts`, DB-free, registered in `scripts/verify-db-free.ts`):**
  - **Missing teaching dates:** when `teaching === null`, returns `ready: false` without inventing dates from administrative term bounds. Screen explains *"Record regular teaching dates first to calculate expected class counts."* (with a *Record teaching dates* button for editors); CSV/print refuse or clearly render the unready state without fabricated zeros.
  - **Term calendar day summary:** across every civil date in `[teaching.start, teaching.end]` (supporting spans up to 731 days without silent truncation):
    - Total days in teaching range, open teaching-range days, suspended days (by closures), exam-period days (`continue` vs `suspended`), and day-swap count (when enabled).
  - **Routine source (matching `ATT-03B` / `RUT-05A`):** uses the term's `published` `schedule_versions` snapshot while its `[effectiveFrom, effectiveTo]` covers date `d`, and the term's working draft meetings (respecting `term.effectiveFrom` and per-meeting `effectiveFrom`/`effectiveTo`) otherwise. Discloses the exact basis in the header (*"Published routine v2"*, *"Published routine v2 + working draft outside publication window"*, or *"Working draft routine (not yet published)"*).
  - **Per-group projection (every teaching group in the term):**
    - One row per canonical teaching group (`courseCode`, `courseTitle`, `courseType`, canonical merged `audience`, assigned teacher codes, weekly scheduled slot count & weekly scheduled minutes). Merged classes count **once** per canonical teaching group; co-taught meetings count **once** per occurrence; unscheduled/flexible groups appear transparently with `0` expected and a `Not scheduled` tag.
    - Exact arithmetic:
      - `routineOccurrences`: number of weekly routine slots for this group landing on dates `d ∈ [teaching.start, teaching.end]` using `effectiveWeekday` (applying `day_swap` when enabled).
      - `closedByCalendar`: subset of `routineOccurrences` landing on dates where `lookupDate(...).status === "suspended"`.
      - `calendarExpected = routineOccurrences - closedByCalendar`.
      - `cancelledByChange`: active `cancel` `class_changes` matching an **open** (`status !== "suspended"`) routine occurrence in `[teaching.start, teaching.end]` (never double-subtracting a class already closed by a holiday).
      - `makeupCount`: active `makeup` `class_changes` for this group within `[term.startDate, term.endDate]`.
      - `effectiveExpected = calendarExpected - cancelledByChange + makeupCount`.
      - `recordedSessions`: count of non-voided `attendance_sessions` for this group in this term (showing `submitted/locked` vs `draft/reopened` split in detail).
      - `expectedHours`: total planned hours across `effectiveExpected` classes (from meeting/make-up durations).
    - **Explainable drilldown (`<details>` per group on screen):** lists the exact routine weekday/times, every closed date with its calendar entry title, every day-swap date that added or removed a slot, and every active cancellation/make-up date.
  - **Explicit operational disclosures:**
    - States clearly: *"Teacher leave and room maintenance are not subtracted automatically — record cancellations or make-ups in Class changes."*
    - States clearly: *"Student attendance marks and percentages continue to be calculated from held roll-calls only (ATT-04 / ATT-05)."*
  - **Filters (URL-persisted, shared across screen, CSV and print):** `stream` (`all | HSC | DIPLOMA | other`), `type` (`all | theory | sessional`), `q` (search by course code, title, batch label, or teacher short code). Invalid filter values fall back safely to defaults.

### 6. Expected class counts CSV export, A4 print & existing calendar polish (D-6)

- **Expected counts CSV:** `GET /terms/[id]/calendar/expected/export` (`HEAD` → `405`, `view_internal_portal`, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, UTF-8 BOM via `safeCsv`, respects active `stream`/`type`/`q` filters). Refuses with `409` plain-text message when teaching dates are not recorded yet. Columns: `Course code,Course title,Type,Audience,Teachers,Weekly slots,Routine occurrences,Closed by calendar,Calendar expected,Cancelled changes,Make-up changes,Effective expected,Expected hours,Recorded roll-calls,Routine basis`.
- **Expected counts A4 print:** `/terms/[id]/calendar/expected/print` (`view_internal_portal`, A4 landscape with repeating `<thead>`, university/department header, term name & status, teaching range, routine basis, active filter summary, Asia/Dhaka generation timestamp, exact screen table rows, zero interactive controls, zero clipping).
- **Updated existing calendar views:**
  - `/terms/[id]/calendar`: action bar adds **Expected classes**, **Download CSV** (internal viewers) and **Import CSV** / **Copy from term** (global `manage_terms` on editable terms); compact teaching-range summary strip beneath Regular teaching dates; remove the outdated bottom note *"Day swaps, CSV import and copying from a previous term are not part of this calendar yet."*
  - `/terms/[id]/calendar/print`: renders `day_swap` entries with `Follows <Weekday>'s routine` and preserves exact multi-page A4 portrait formatting.
  - `/terms/[id]/calendar/history`: formats `day_swap` entries and batch `term_calendar.import.csv` / `term_calendar.copy` audit records clearly with counts, source filename / source term name, and reasons.

### 7. Permissions, concurrency, privacy & accessibility

| Capability / check | View & A4 print & CSV export (calendar + expected) | Add/edit/remove, Import CSV, Sample CSV, Copy from term, History |
| --- | --- | --- |
| Anonymous | Redirect `/login` (pages) / `401` (routes) | Redirect `/login` / `401` / denied |
| Authenticated (`view_internal_portal`, non-manager or dept-scoped manager) | Allowed (draft, active, completed, legacy) | Forbidden (`/forbidden` / `403` / `denied`) |
| Global `manage_terms` (`system_administrator`, `academic_administrator` unscoped) | Allowed | Allowed on `draft` and `active` terms; read-only refusal on `completed` and legacy terms |

- **Zero PII:** no student names, student IDs, private teacher phone numbers, emails or private leave reasons appear anywhere in calendar pages, expected class counts, CSV exports, A4 prints or audit details.
- **Responsive & accessible:** desktop (`1440px`), narrow/phone (`390px` and `320px`) with `0 px` page-wide horizontal overflow, `>= 44 px` touch targets on controls, associated labels/error summaries with focus management, non-color status indicators, and `0` WCAG 2.1 A/AA `axe-core` violations.

## Acceptance criteria

| ID | Observable condition | Verification method |
| --- | --- | --- |
| AC-01 | *(When D-1 approves day swaps)* Migration `0034_calendar-day-swaps` applies cleanly and idempotently to populated PGlite and PostgreSQL databases with zero mutations to prior rows; DB enforces single-date `day_swap`, valid `follows_weekday` `0..6`, `regular_classes IS NULL`, and at most one `day_swap` per `(term_id, start_date)`; `calendarDatesOutside` refuses draft term narrowing that would strand a `day_swap`. | Both-adapter migration, demigration/reapply, SQL constraint tests and backup/restore parity (`safety/calendar.check.ts`). |
| AC-02 | *(When D-1 approves day swaps)* A `day_swap` entry rejects same-weekday swaps and duplicate-date swaps; `lookupDate` returns `effectiveWeekday = followsWeekday` while closures still take precedence (`suspended`); `routineClassesOn`, `scheduleOn`, Attendance Today/create, Class changes (`RoutineCopy` + `Find free`), Leave (`affectedClasses`, month calendar, teacher week — with leave day counts unchanged), and My day all reflect the swapped routine and keep room maintenance on the physical calendar date. | Domain tests (`verify-calendar-records.ts`, `verify-attendance-schedule.ts`, `verify-class-changes.ts`) + both-adapter action tests + compiled Edge flow. |
| AC-03 | `GET /terms/[id]/calendar/export` returns UTF-8 BOM formula-safe CSV matching screen and A4 print (including `teaching_dates` when set and all entries in date order), enforces `view_internal_portal` (`401`/`403`/`405` on `HEAD`), sets `private, no-store` and `nosniff`, and exports cleanly for empty and completed terms; `GET /terms/[id]/calendar/import/sample` requires global `manage_terms` and returns a valid importable sample inside the term's dates. | Direct route handler tests + CSV round-trip domain tests + compiled Edge check. |
| AC-04 | `/terms/[id]/calendar/import` previews valid CSV files (`<= 128 KiB`, `<= 200` rows, flexible headers, optional `end_date`, optional shared fallback source), skips existing/intra-file duplicates and exported `teaching_dates` rows idempotently, blocks commit with exact row-level errors whenever any row is invalid, refuses stale revisions under concurrent writes, commits atomically with one revision bump and one `term_calendar.import.csv` audit event, and rolls back cleanly on audit fault. | Domain CSV parser tests + both-adapter safety scenarios, fault rollback & independent PostgreSQL race + compiled Edge flow. |
| AC-05 | `/terms/[id]/calendar/copy` defaults to the best matching source term with a calendar, shows source teaching dates read-only, aligns fixed-date holidays inside target bounds with a `Review suggested date` badge, leaves variable-date entries blank for confirmation, excludes `day_swap` rows, requires fresh target-term provenance (never recycling old circulars), commits atomically with one `term_calendar.copy` audit event, leaves the source term untouched, and does not freeze draft identity. | Domain copy-proposal tests + both-adapter scenarios & PostgreSQL concurrency check + compiled Edge flow. |
| AC-06 | `/terms/[id]/calendar/expected` refuses to guess when teaching dates are unrecorded; when teaching dates exist, computes exact per-group `routineOccurrences`, `closedByCalendar`, `calendarExpected`, `cancelledByChange` (never double-subtracted on closed dates), `makeupCount`, `effectiveExpected`, `expectedHours`, and `recordedSessions` across published/draft routine boundaries, merged groups (counted once), co-taught classes (counted once), unscheduled groups, and day swaps, with expandable per-group date breakdowns. | Pure DB-free domain tests (`verify-calendar-expected.ts`, `verify-db-free.ts`) + both-adapter tests on draft, active and completed terms + compiled Edge check. |
| AC-07 | Expected class counts CSV export (`GET /terms/[id]/calendar/expected/export`) and A4 landscape print (`/terms/[id]/calendar/expected/print`) match the filtered screen projection row-for-row with UTF-8 BOM formula neutralization, Asia/Dhaka timestamp, routine basis, repeating headers, and no clipping; existing `/terms/[id]/calendar/print` renders `day_swap` entries cleanly. | Export/print parity tests + native Edge A4 PDF capture and inspection. |
| AC-08 | Authorization boundaries hold on every page, route and Server Action (anonymous → `/login`/`401`, non-manager or department-scoped manager → `/forbidden`/`403`/denied for import/copy/sample/history, completed/legacy terms read-only); zero student PII or private teacher contacts leak; existing ATT-04/ATT-05 attendance marks/ledgers and frozen publications remain unchanged. | Both-adapter auth/privacy/regression tests + compiled Edge viewer & manager checks. |
| AC-09 | Desktop (`1440px`) and phone (`390px`, `320px`) views for calendar, import, copy and expected counts have `0 px` page-wide horizontal overflow, keyboard focus & error-summary restoration, accessible announcements, non-color status badges, and `0` axe WCAG 2.1 A/AA violations. | Compiled Edge multi-viewport captures + keyboard + `axe-core` audit. |
| AC-10 | `npx tsc --noEmit`, `npm run lint`, `npm run test:domain` (including `verify-db-free.ts` and new calendar/expected tests), `npm run build`, affected safety groups across PGlite and PostgreSQL 17.11, and compiled Edge/PDF/CSV review pass on disposable synthetic data with institutional storage untouched. | CLI verification suite + both-adapter safety run + verification record. |

## Owner decisions (approved as recommended on 11 December 2026)

On 11 December 2026 (Asia/Dhaka), the owner replied `"Approve as recommended"`, approving D-1–D-6 below as recommended (including whole-day routine swaps with additive idempotent migration `0034_calendar-day-swaps`).

| ID | Decision & recommended choice | Alternative / note |
| --- | --- | --- |
| **D-1** | **Whole-day routine swaps (`day_swap`) & migration `0034`:** **Recommended — Include `day_swap`** as a 6th single-date entry kind (`follows_weekday` `0..6`, distinct from natural weekday, max 1 per term date, sourced & audited, closures win over swaps) via additive idempotent migration `0034_calendar-day-swaps`, wired cleanly through `lookupDate`/`scheduleOn` into Attendance, Class changes, Find free, Leave, My day and Expected class counts. | **Alternative:** Omit day swaps if PUST CSE never uses whole-day routine swaps; delivers D-2–D-6 with **zero schema changes**. |
| **D-2** | **Calendar CSV export & sample download:** **Recommended** — `GET /terms/[id]/calendar/export` (`view_internal_portal`, UTF-8 BOM via `safeCsv`, `private, no-store`, `nosniff`, includes `teaching_dates` row when recorded + all entries in date order so CSV matches screen & A4 print and round-trips into import), plus `GET /terms/[id]/calendar/import/sample` (global `manage_terms`). | — |
| **D-3** | **CSV import semantics:** **Recommended** — Two-step preview → commit (`/terms/[id]/calendar/import`, global `manage_terms`, `<= 128 KiB`, `<= 200` rows), optional shared fallback source reference + link on upload form, **strict on validation errors** (commit blocked until error rows are fixed so no official holiday is silently dropped) and **idempotent on duplicates & `teaching_dates` rows** (skipped transparently), committed atomically with one `term_calendar.import.csv` audit event. | **Alternative:** Allow partial commit of valid rows while skipping error rows. |
| **D-4** | **Copy from a previous term:** **Recommended** — `/terms/[id]/calendar/copy` (global `manage_terms`) defaults to the best matching source term (same-season term with calendar → rollover source → latest term with calendar), displays source teaching dates read-only, aligns fixed-date holidays inside target bounds with a `Review suggested date` tag, leaves variable-date entries blank, excludes `day_swap` entries, and requires a fresh target-term source reference (never recycling old circulars as evidence). | — |
| **D-5** | **Expected class counts per course / teaching group:** **Recommended** — Read-only `/terms/[id]/calendar/expected` (`view_internal_portal`, draft/active/completed terms, requires recorded teaching dates — never guesses from term bounds), reporting per canonical teaching group: `Routine occurrences`, `Closed by calendar`, `Calendar expected`, `Dated changes` (`-cancelled` / `+make-up`, no double-subtraction on holidays), `Effective expected`, `Expected hours`, and `Recorded roll-calls`, with expandable exact-date breakdown. Student attendance marks (`ATT-04`/`ATT-05`) stay strictly based on held sessions. | — |
| **D-6** | **Expected counts CSV/A4 print & scope closure:** **Recommended** — Matching `GET /terms/[id]/calendar/expected/export` CSV and `/terms/[id]/calendar/expected/print` A4 landscape view from one shared DB-free projection (`src/lib/calendar-expected.ts`); keep `.xlsx` calendar import, external notice scraping and stream-only holidays out of scope; completing `CAL-01B` completes `#38` locally. | — |

## Decisions and sources

- [Issue #38 (`CAL-01`)](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/38) — read read-only 11 December 2026 (`OPEN`).
- [CAL-01 specification](../CAL-01/spec.md) — approved D-1–D-5 (19 November 2026); `CAL-01B` resolves deferred D-2 and deferred CSV, copying and expected class counts.
- [Institutional decisions](../../decisions/INSTITUTIONAL_DECISIONS.md) — source authority remains staff entry from approved university/CSE notices; no unverified institutional dates are fabricated.
- [ADR-001](../../architecture/ADR-001-academic-operations-boundaries.md) — canonical merged teaching groups (counted once), term isolation, and single-projection screen/CSV/print parity.
- Downstream specifications already merged on `main`: [ATT-03B](../ATT-03B/spec.md), [RUT-05A](../RUT-05A/spec.md), [RUT-05B](../RUT-05B/spec.md), [LEAVE-01A](../LEAVE-01A/spec.md), [LEAVE-01B](../LEAVE-01B/spec.md), [TASK-01A](../TASK-01A/spec.md).
