# CAL-01B — Inspection and verification

[Issue #38](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/38) · [Specification](spec.md) · [Plan](plan.md) · [Sketches](mockups/index.html) · 11 December 2026, Asia/Dhaka

Verified revision: Planning checkpoint on `codex/cal-01b` (base local `main` `b1da8d5`). No application, migration or test code modified in T-01.

## Inspection evidence

| What was checked | Observed result |
| --- | --- |
| `gh issue view 38 --json title,state,body,comments` | Open (`CAL-01: Term academic calendar (holidays, exam periods, teaching dates)`). 28 November progress comment confirms `CAL-01` delivered teaching dates, 5 entry types, lookup and A4 print; day swaps, CSV import/export, previous-term copying and expected class counts remain open. |
| [drizzle/0019_term-calendar.sql](../../../drizzle/0019_term-calendar.sql), [src/db/schema.ts](../../../src/db/schema.ts#L1076-L1113), [drizzle/meta/_journal.json](../../../drizzle/meta/_journal.json) | Latest migration is `0033_extra-load-claims-and-payments` (idx 33). `term_calendar_entries` enforces `kind IN (5 values)`, `start_date <= end_date`, exam-only `regular_classes`, trimmed lengths, HTTP(S) URLs and `(term_id, kind, start_date, end_date, lower(title))` uniqueness. Next additive migration is `0034_calendar-day-swaps` (only if D-1 approves day swaps). |
| [src/lib/calendar-records.ts](../../../src/lib/calendar-records.ts), [src/lib/calendar-store.ts](../../../src/lib/calendar-store.ts), [src/lib/calendar-actions.ts](../../../src/lib/calendar-actions.ts), [src/lib/calendar-data.ts](../../../src/lib/calendar-data.ts) | Writes serialize via global `manage_terms` (`hasCapability(actor, "manage_terms", null)`), `lockTermContext(tx, "share")`, `academicTerms ... for("update")`, `calendarEditable(term.status)`, monotonic `revision`, no-op detection and atomic `audit_events` (`entity = "term_calendar"`). `calendarDatesOutside` is called by `editTermAction` (`src/lib/term-actions.ts:62`) to prevent stranding calendar dates; calendar tables are excluded from `TERM_PROTECTED_TABLES` (`src/lib/term-protection.ts`). |
| [src/lib/attendance-schedule.ts](../../../src/lib/attendance-schedule.ts), [src/lib/class-changes.ts](../../../src/lib/class-changes.ts), [src/lib/class-change-actions.ts](../../../src/lib/class-change-actions.ts), [src/components/attendance-schedule-ui.tsx](../../../src/components/attendance-schedule-ui.tsx), [src/lib/leave.ts](../../../src/lib/leave.ts), [src/lib/leave-calendar.ts](../../../src/lib/leave-calendar.ts), [src/lib/my-day.ts](../../../src/lib/my-day.ts) | Every dated consumer flows through `lookupDate`, `routineClassesOn` and `scheduleOn`. Found a critical swap invariant: `copyFromEntry` (`src/lib/class-change-actions.ts:32`) currently copies `schedule.weekday!` into `RoutineCopy.dayOfWeek`, so `ScheduleEntry` must carry `meeting.dayOfWeek` on swapped dates for `copyMatches` to hold. `maintenanceOnDate` already uses the physical civil date, and `countLeaveDays` excludes only `public_holiday` and `university_holiday`. |
| [src/lib/csv-safe.ts](../../../src/lib/csv-safe.ts), [src/lib/certificates-bulk.ts](../../../src/lib/certificates-bulk.ts), [src/app/(portal)/routine/changes/notice/export/route.ts](../../../src/app/%28portal%29/routine/changes/notice/export/route.ts), [src/lib/offering-store.ts](../../../src/lib/offering-store.ts) | Established repo conventions: UTF-8 BOM + formula-injection neutralization via `safeCsv`, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `HEAD` → `405`, `term_rollovers.sourceTermId` source-term preference, and DB-free registration in `scripts/verify-db-free.ts`. |
| [scripts/safety/calendar.check.ts](../../../scripts/safety/calendar.check.ts), [scripts/safety/time-zone.check.ts](../../../scripts/safety/time-zone.check.ts) | `calendar.check.ts` demigrates from `0019` onward (`created_at >= 1794787200000`) and reapplies all subsequent migrations, so `0034` must be strictly idempotent DDL. `scheduleVersions` retains `state = "published"` after term completion (`src/lib/term-actions.ts`), so expected class counts resolve published snapshots uniformly across draft, active and completed terms. |

## Planning checks (T-01)

- **Relative link & anchor verification:** checked **395** relative links and heading anchors across `docs/specs/CAL-01B/{spec,plan,verification}.md`, `docs/PROJECT_BRIEF.md` and `docs/plans/LOCAL_DELIVERY_2026-10-26.md` — **0 broken**.
- **Headless Edge render, overflow, axe WCAG 2.1 A/AA & print check** on [mockups/index.html](mockups/index.html):
  - `1440px`: `0 px` horizontal overflow, all 5 TOC anchors resolved, `0` `axe-core` WCAG 2.1 A/AA violations.
  - `390px`: `0 px` horizontal overflow, all 5 TOC anchors resolved, `0` `axe-core` WCAG 2.1 A/AA violations.
  - `320px`: `0 px` horizontal overflow, all 5 TOC anchors resolved, `0` `axe-core` WCAG 2.1 A/AA violations.
  - Print (`@media print`, A4 landscape PDF): `0` `.screen-only` elements visible, `.sheet` visible, real PDF generated (`48,506` bytes). Visually inspected rendered `1440px` and `390px` captures.
- **Whitespace & diff check:** `git diff --check` passed (`0` issues). No application build or database preparation commands were run for documentation/planning verification.

## Acceptance evidence

| Criterion | Result | Method and evidence |
| --- | --- | --- |
| AC-01 | Pending | Awaits owner approval of D-1–D-6 and implementation (T-03, T-07). |
| AC-02 | Pending | Awaits owner approval and implementation (T-03, T-04, T-06, T-07). |
| AC-03 | Pending | Awaits owner approval and implementation (T-04, T-05, T-07). |
| AC-04 | Pending | Awaits owner approval and implementation (T-04, T-05, T-06, T-07). |
| AC-05 | Pending | Awaits owner approval and implementation (T-04, T-05, T-06, T-07). |
| AC-06 | Pending | Awaits owner approval and implementation (T-04, T-05, T-06, T-07). |
| AC-07 | Pending | Awaits owner approval and implementation (T-05, T-06, T-07). |
| AC-08 | Pending | Awaits owner approval and implementation (T-05, T-06, T-07). |
| AC-09 | Pending | Awaits owner approval and implementation (T-06, T-07). |
| AC-10 | Pending | Awaits owner approval and implementation (T-07). |

## Review findings

| Finding | Correction / disposition | Reverification |
| --- | --- | --- |
| Unescaped parentheses in `src/app/(portal)/...` link in `verification.md` broke markdown link parsing | Encoded parentheses as `%28portal%29` in the link target | Re-ran 395-link check (`0` broken) |
| Initial `mockups/index.html` at `390px`/`320px` had `363px`/`433px` page overflow from the wide A4 preview table and `scrollable-region-focusable` axe violations on `.table-wrap` | Wrapped `.sheet` in a screen-scrollable `.sheet-wrap` (`overflow: visible` in `@media print`) and added `tabindex="0" role="region" aria-label="..."` to all scrollable preview regions | Re-ran headless Edge + `axe-core` at `1440`/`390`/`320` px (`0 px` overflow, `0` violations) and visually inspected captures |

## Delivery and acceptance

- **Local branch / base:** `codex/cal-01b` from local `main` (`b1da8d5`).
- **Remaining gates:** Owner approval of D-1–D-6; T-02–T-08 implementation, verification and acceptance.
- **Owner acceptance:** Pending.
- **Local merge:** Pending.
- **GitHub synchronization / parent issue status:** Issue `#38` read read-only on 11 December 2026 (`OPEN`); no remote writes authorized.
