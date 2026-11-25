# ATT-03B — Inspection evidence and verification

[Issue #10](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/10) · [Specification](spec.md) · [Plan](plan.md) · [Sketches](mockups/index.html)

## Inspection, 25 November 2026 (Asia/Dhaka)

Branch `codex/att-03b` from local `main` at `47560d0`. This was a read-only inspection: no database was opened and no command changed data. GitHub issues #8 and #10 were read once with `gh issue view`.

| Source | Finding |
| --- | --- |
| Issue #10 body | Done items: duplicate detection (BUG-ATT-MARKS), and the lifecycle, reasons and void (ATT-03A). Still open: "Link sessions to scheduled meetings when possible; allow unscheduled or extra classes with a reason." |
| Issue #8, owner input 30 September 2026 | The owner asked for these: start from today's classes; everyone Present by default, tap to mark Absent or Late, large touch targets, roll-number order, search and a live present count; date and time suggested from the routine and the CAL-01 calendar. This was recorded as brainstorm input, not approved scope. ATT-03A D-1 assigned it to ATT-03B. |
| [Requirements ATT-03](../../PRODUCT_REQUIREMENTS.md#att-03--attendance-session-lifecycle) | Proposed: "Link sessions to a scheduled meeting whenever possible" and "Allow an unscheduled/extra class with an explicit reason." |
| `src/db/schema.ts` `attendance_sessions` | `meeting_id` (nullable, FK `meetings.id`) and `notes` have existed since the first schema. Neither is written by any code path, so every existing session has no meeting link and no reason. |
| `src/lib/academic-actions.ts` `createAttendanceSessionActionInTerm` | Creates a session from typed date, phase, optional teacher and optional times. Every captured student is inserted as **absent**. The duplicate key is term, group, date, start and end, and it ignores voided sessions. Creation is serialized by an advisory lock per group. |
| `src/lib/actions.ts` `deleteMeetingActionInTerm` | Deleting a routine class is already refused when any attendance session references it via `meeting_id` ("Attendance recorded … Keep the class, or change its time instead."). Moving or editing the class is allowed. Today this guard never fires, because nothing sets `meeting_id`. |
| `src/lib/attendance-directory.ts` `attendanceToday` | Today's slots come from the published snapshot when it is in force today, otherwise from the working draft with per-class effective dates. The calculation works only for today. |
| `src/app/(portal)/attendance/page.tsx` | A Today slot opens the group with `?slot=` and the message "Choose a dated session or create one". The create form is **not** prefilled from the slot. |
| `src/lib/calendar-records.ts` `lookupDate` | Classifies a date as outside the term, regular classes suspended (holiday, suspension, or an exam with classes suspended), no teaching dates recorded, outside teaching dates, or within teaching dates. Midterm and final exam entries carry dates. Nothing in attendance reads the calendar yet. |
| `src/components/attendance-manager.tsx` | The roll-call is a table with one `<select>` per student, in student-ID order (the `students.student_code` sort in `getAttendanceData`), plus a "Mark all present" button. There is no search, no live count, no unsaved-changes guard when switching sessions, and no layout for phone widths beyond table overflow. |
| `students` table | The schema has no roll-number field. Student ID (`student_code`) is the department's identifier, and the existing order already uses it. |
| `extra_load_classes` | Extra-load honorarium classes are a separate payment record with their own teacher, date and times. They are not linked to attendance sessions. |

## Verification, 25 November 2026 (Asia/Dhaka)

The owner approved D-1–D-8 unchanged. Every check below used disposable synthetic data: in-memory or temporary PGlite, and disposable PostgreSQL 17.11 clusters (`SAFE01_PG_BIN=F:/AI/tools/pgsql-17.11/pgsql/bin`). No institutional database was opened or migrated. Migrating the institutional database to `0022`–`0024` remains a separate, backed-up, owner-approved operation.

### Commands

| Check | Result |
| --- | --- |
| `npm run typecheck` (`tsc --noEmit`) | Passed. |
| `npm run lint` | Passed, with no warnings. |
| `npm run test:domain` | Passed, including the new `verify-attendance-schedule.ts`. It covers weekday numbering, routine classes for a date (draft, published and effective dates), the calendar confirmation, the phase suggestion, basis validation and labels, search and the tally. The database-free guard lists it. |
| `npm run build` (default Turbopack, Next.js 16.3.4) | Passed. The only warning is the existing whole-project tracing warning at `src/db/target.ts:36`, which is unrelated to this change. No Webpack fallback was needed. |
| `npm run test:safety`, full run on both adapters | The first 26 groups passed, including BUG-ATT-MARKS, ATT-01, ATT-03A, CAL-01 and both new ATT-03B groups. The run then stopped during OD-01B (PostgreSQL) on an unhandled `57P01 terminating connection due to administrator command`. This is the intermittent disposable-cluster error already recorded in CAL-01; OD-01B does not touch attendance. |
| `npm run test:safety -- <prefix>` for every group from OD-01B onward | OD-01B, ATT-04, ATT-05, all BUG-, BAT-, SET-01A, ROM-, T-0x, AUTH-02 and TCH-01 groups passed on both adapters. |
| Compiled Edge review `npx tsx scripts/review-attendance.ts --att-03b --check` | Passed (below). |
| Regression reviews `--att-01`, `--att-03a`, `--att-04`, `--att-05` with `--check` | All passed. The ATT-01 and ATT-03A checks now use the status-button radio groups, **Start roll-call** and the prefilled date. |

### New safety group: ATT-03B attendance schedule (PGlite and PostgreSQL)

- **Migration.** A populated `0023` database migrates to `0024` (the same fixture includes a session with an existing meeting link). No other table, and no existing session value, changes. Every existing session becomes "not recorded". Repeating the migration is identical. The basis, kind and reason constraints reject the nine invalid shapes.
- **Create.** A routine-linked create stores the class, takes its time, starts every student Present and audits the basis. These requests write nothing:
  - a wrong weekday, another group's class, an unknown class or a date before the class takes effect;
  - a missing basis, a routine session with a reason, or an invalid unscheduled kind or reason;
  - a duplicate.
- **Calendar.** Holidays, exam days with classes suspended, and dates outside teaching dates require **Hold this class anyway**, and the confirmation is audited. Teaching days need no confirmation. Dates outside the term cannot be overridden.
- **Edit details.**
  - An unchanged save writes nothing.
  - A stale revision, a wrong-weekday routine class or a duplicate time is refused.
  - A change records the before and after values and both basis labels.
  - A not-recorded session can be linked. Submitted sessions and anonymous users are refused.
- **Today and routine deletes.** Today matches a linked session even after its class moves. Sessions from before ATT-03B keep the exact-time rule. Deleting a routine class that has linked attendance is refused.
- **Recovery.** A cold PGlite backup and an encrypted PostgreSQL backup were each restored to a separate database with an identical full fingerprint. Reapplying migrations to the restore changes nothing.

### Compiled Edge review (`--att-03b`, port 3170)

The seed adds a synthetic term calendar: a public holiday one week before today, and a recorded midterm on 1–8 August with classes suspended. Captures are in `.tmp/att-03b/browser`, which is not committed.

1. **Teacher, Today.** **Start roll-call for SYN-4102** opens the form already filled in: today's date, the routine class selected, and focus on **Create and open roll-call**. Nothing is written until that button is pressed. One press creates the session, opens its roll-call with focus there, and starts the student Present.
2. **Marking.**
   - P/A/L/E radio buttons respond to clicks and arrow keys, and the live count shows "1 unsaved change".
   - Search shows "Showing x of y", and **Clear** resets it.
   - A mark saves while search hides that student, and the debounced announcement settles on the saved counts.
3. **Unsaved-changes guard.** Following the **My classes** link with an unsaved mark asks **Leave without saving?**. Cancelling keeps the page and the mark.
4. **Edit details.**
   - Switching to an unscheduled class without a reason shows the alert in the dialog.
   - With a reason, the session saves as "Unscheduled · Extra — Extra revision class before the lab test".
   - History shows "Details changed" and "Schedule: Routine … → Unscheduled · Extra".
5. **Phone.** At 390 px the pinned bar's Save button is at least 44 px tall. At 320 px there is no page-wide overflow, and saving from the pinned bar works.
6. **Administrator, holiday.**
   - Choosing the holiday date shows "Regular classes suspended on …" with the holiday, suggests **After midterm / final** from the calendar, and disables Create.
   - Ticking **Hold this class anyway** enables it, and the history records "Held anyway: Regular classes suspended".
7. **Accessibility and layout.** Every screen was checked with axe (WCAG 2 A/AA, 2.1 AA) and found no violations. Every screen was also checked for page-wide overflow at 1440, 390 and 320 px, and none was found.

### Fixes made during verification

- **Create-button focus.** A Today slot now gives focus to the **Create and open roll-call** button, falling back to the section when the button is disabled. Before, the page's focus handler moved focus to the section after the form had focused the button.
- **Single success message.** When a session is created, the success message now appears only in the opened roll-call, not again under the create form.
- **Consistent wording.** The desktop and phone notes for an unsaved mark now read the same: "unsaved, was …".

### Acceptance criteria

| AC | Evidence |
| --- | --- |
| AC-01 | Domain routine-for-date tests; safety create scenarios (linked create and refusals). |
| AC-02 | Safety migration and constraint checks, unscheduled create and Edit details scenarios; browser step 4. |
| AC-03 | Domain calendar and phase tests; safety calendar scenarios; browser step 6. |
| AC-04 | Browser step 1; safety Today-match scenario; ATT-01 regression review and BUG-ATT-MARKS group. |
| AC-05 | Safety Present-default check; browser steps 1–3 and 5. Existing sessions are untouched (migration fingerprints). |
| AC-06 | Migration fingerprints; BUG-ATT-MARKS, ATT-01, ATT-03A, ATT-04 and ATT-05 groups and reviews; routine delete guard scenario. |
| AC-07 | ATT-03B migration and recovery on both adapters. |
| AC-08 | Browser steps 1–7 with keyboard, axe and the three widths. |
| AC-09 | Command table above; no institutional database touched. |

### Known gaps

- The STU-01A browser check in `scripts/review-attendance.ts` still selects the roll-call `<select>` that ATT-03A replaced. It was already stale before this delivery and is not part of the attendance reviews. Update it when STU-01 is next touched.
- `output/perf-01/verified-*.json` are rewritten by T-06 timing runs. They are left uncommitted, as before.

### Owner review

Run this from the repository. It builds nothing, so run `npm run build` first if the build is out of date.

```powershell
$env:SAFE01_PG_BIN = "F:/AI/tools/pgsql-17.11/pgsql/bin"; npx tsx scripts/review-attendance.ts --att-03b --serve
```

Then open `http://localhost:3171/teacher` to work as the synthetic teacher, or `http://localhost:3171/sign-in` to work as the administrator. The data is synthetic and is discarded when the command stops.
