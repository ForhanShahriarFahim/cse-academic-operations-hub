# RUT-05A — verification

Branch `codex/rut-05a`. Everything below ran on disposable synthetic data. No institutional database was opened, backed up or migrated, and `db:reset` was not run. Migrating the institutional database to `0026` is a separate operation that needs the owner's approval and a cold backup first.

## Commands

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | Passed. |
| `npm run lint` | Passed, with no warnings. |
| `npm run test:domain` | Passed, including `verify-class-changes.ts`. It covers `scheduleOn`, parsing, the checks, `upcomingChanges`, Needs review and the `teacherChanges` window. |
| `npm run build` (default Turbopack, Next.js 16.3.4) | Passed. `/routine/changes` is a dynamic route. The only warning is the existing whole-project tracing warning at `src/db/target.ts`, which is unrelated. |
| `npm run test:safety -- "RUT-05A"` | Both new groups passed: **RUT-05A class changes (PGlite)** and **(PostgreSQL)**. |
| Affected existing groups, both adapters | Passed: 16 groups × 2 adapters, 32 runs. The groups are ATT-03A, ATT-03B, ATT-04, ATT-05, BUG-ATT-MARKS, ROM-01A, ROM-01B, ROM-01C, CAL-01, GOV-01A, CRS-01C, CRS-01D, BUG-25 publications, BUG-26 reset keeps access, BUG-27 blocked deletes and BUG-29 time zones. The full `test:safety` suite was not rerun; only these groups and the two new ones ran. |
| Compiled Edge review `npx tsx scripts/review-attendance.ts --rut-05a --check` (port 3200) | Passed (below). |

## New safety group: RUT-05A class changes (PGlite and PostgreSQL)

- **Migration.** A populated `0025` database (both fixture terms, attendance in every earlier basis, publications) migrates to `0026`.
  - No other table changes, and no existing session value changes.
  - No change rows or session links are written, and repeating the migration is identical.
  - The constraints reject 15 invalid shapes: an unknown kind, a cancel without a reason or a routine copy, a short or untrimmed note, a second active cancel for the same class, a substitute without a teacher, a make-up with a class link, an inverted time, a withdrawal without a reason, an edit, a delete, and three invalid session basis/link shapes.
- **Permissions and cancel.** Only `manage_routine` holders write; a teacher and an anonymous user write nothing. A cancel needs a reason category and a 3–300 character note. It refuses a wrong weekday, a date outside the term, a date with a non-voided session and a second cancel. Attendance cannot be started for a cancelled class.
- **Make-up.** Teacher and room clashes are blockers and nothing is written. A past date and a time outside class hours each need a ticked confirmation. A stand-alone make-up needs a reason, and times use 5-minute steps. A cancelled class frees its slot. Each cancellation can have only one active make-up. When two make-ups book the same room at the same time concurrently, exactly one is saved (class-change lock).
- **Attendance.** A make-up roll-call records basis `class_change` with the change id and the make-up times. It can be taken once, only on its date, and its basis cannot be edited. A make-up with a live session cannot be withdrawn, and neither can a cancellation with an active make-up. Withdrawing needs a reason and keeps the row.
- **Substitute (D-6).** The substitute sees the group in cover mode. Only the covered session is shown, with no marks summary. The substitute can create and mark that one occurrence's session, which is linked to the change. Other dates, unscheduled sessions and the group's other sessions are refused. Today shows **Covering** with Start roll-call for the substitute and **Covered** for the assigned teacher. Each occurrence can have one substitute and cannot also be cancelled. A substitute with a live session cannot be withdrawn.
- **Needs review.** After a routine class moves, its recorded cancellation is listed under Needs review, and the class shows as scheduled until a coordinator withdraws the cancellation.
- **Outputs (AC-06).**
  - Every table except class changes, attendance, audit and the synthetic accounts is byte-identical before and after. That covers publications and their snapshots, the routine, rooms and the calendar.
  - The public routine read is unchanged.
  - Each successful write has exactly one audit event: 5 records and 3 withdrawals.
  - This branch does not touch the publication, archive, CSV, official package or teacher A4 generators, and the tables they read are unchanged.
- **Recovery.** A cold PGlite backup and an encrypted PostgreSQL backup, each with a cancellation and a make-up (with room and teacher), restore to a separate database with an identical full fingerprint. Reapplying migrations to the restore changes nothing.

## Compiled Edge review (`--rut-05a`, port 3200)

The seed puts every routine class on today's weekday. The term and a synthetic teaching calendar run 14 more days. SYA (assigned) and SYB (not on the theory group) can sign in. The coordinator steps use the synthetic administrator, who holds `manage_routine`. Captures are in `.tmp/rut-05a/browser` and are not committed.

1. **Class changes, day view.** Today lists SYN-4101 and SYN-4102 with the teacher, batch and room filters and the 14-day aside.
2. **Cancel.** Saving without a reason shows the alert "Check the highlighted fields; nothing was saved." With **Teacher unavailable** and a note, the class is cancelled. The status message "Class cancelled for this date. The weekly routine and published versions are unchanged." takes focus. The row is struck through and tagged Cancelled, and **Add make-up** appears.
3. **Substitute.** **Save change** stays disabled until a teacher is chosen. The live check reports "SYB is free". After saving, the row reads "SYB for SYA".
4. **Make-up.** From the cancelled row, the dialog opens with the class group, the cancellation, room and teachers filled in. Next week 14:00–16:30 checks all clear, except a **Confirm**: the time is outside HSC 22B's class hours. Save is enabled only after **Hold this class outside class hours anyway** is ticked. The cancelled row then shows "make-up on Sat 5 Dec", and the aside lists the cancellation, the substitute and the make-up.
5. **Room date check.** SX-406 next week shows "Make-up · class change #…". Today it shows the lab as cancelled and the room as free.
6. **Assigned teacher (SYA).**
   - Today shows "Covered by SYB · no roll-call for you" and the cancelled lab, with no roll-call link for either.
   - My routine lists both changes under "Changes in the next 14 days".
7. **Substitute (SYB).**
   - Today shows "Substitute · covering SYA" with Start roll-call. Create opens the roll-call with everyone Present, in cover mode.
   - There is no marks or ledger link, and no Edit details.
8. **Withdraw.**
   - Withdrawing the make-up without a reason shows an alert.
   - With a reason, the make-up moves to "History of withdrawn changes (1)", which shows who withdrew it and the reason.
   - The cancelled class offers **Add make-up** again.
9. **Accessibility and layout.**
   - axe (WCAG 2 A/AA, 2.1 AA) found no violations on every page and dialog state above.
   - No page overflows sideways at 1440, 390 or 320 px. That covers the day view before and after changes, the room date check, the teacher's Today and My routine, and the substitute's Today and roll-call. The make-up dialog was also checked at 390 and 320 px.

Observation, not changed: after **Create and open roll-call** from a Today link, the "… class today · The form below is filled in" notice stays above the reset create form until the page is left. The same thing happens for routine classes (ATT-03B), so it is not specific to this change.

## Deviations from the specification

- **No `revision` column on `class_changes`.** Changes are append-only and can only be withdrawn. The class-change lock and the one-active-per-occurrence unique indexes stand in for optimistic revisions.
- **`meeting_id` is a stored id, not a foreign key.** A change keeps its routine copy if the class is later deleted, and Needs review compares against that copy.
- **The routine copy also stores `replacedTeacherIds`** for substitutes, so a change can still be explained if the routine's teachers change later.
- **`class_change_id` is also set on routine-basis sessions taken by a substitute**, not only on `class_change` sessions. This is how D-6 limits the substitute to that one session.
- **The room date check uses the working routine plus the dated schedule**, so it matches the room planning view's existing basis rather than the published version.
- **Migration `0026` was corrected in place before merge.** A cancel with a NULL reason category passed the check, because `NULL IN (...)` is not false. The check now requires `reason_category IS NOT NULL`. `0026` has only ever been applied to disposable databases.

## Finding outside scope (not changed)

`0024`'s basis check has the same `NULL IN (...)` hole: an `unscheduled` session with a NULL `unscheduled_kind` passes the database check. The application always sets a kind, so no stored data is affected. Fixing it needs a new migration on the institutional database and should be its own small issue.

## Acceptance criteria

| AC | Evidence |
| --- | --- |
| AC-01 | Domain `scheduleOn` tests; safety Needs review scenario; browser steps 1–4. |
| AC-02 | Safety permission, field and refusal scenarios with no-write checks and audit counts; browser steps 2 and 8. |
| AC-03 | Safety clash, confirmation and concurrent booking scenarios; browser steps 3–4. |
| AC-04 | Safety attendance and substitute scenarios; browser steps 6–7; affected attendance groups. |
| AC-05 | Domain `teacherChanges` tests; browser steps 4–6 (Class changes, My routine, Today and the room date check agree). |
| AC-06 | Safety before/after fingerprints and the public routine read; unchanged generators. |
| AC-07 | Safety migration, constraints and recovery on both adapters. |
| AC-08 | Browser steps 1–9 with axe and the three widths. |
| AC-09 | Command table above; no institutional database touched. |
