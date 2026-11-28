# RUT-05B — verification

Branch `codex/rut-05b` from local `main` at `8649b25`. This record holds the inspection evidence and the T-03–T-07 implementation checks. No institutional database was opened or migrated. Every check ran on disposable PGlite or PostgreSQL copies with synthetic data.

## Inspection, 28 November 2026 (Asia/Dhaka)

| What was read | Finding |
| --- | --- |
| Issue #39 (GitHub, read 28 November) | Open. Its scope asks for "who is free", rooms free on a date, and extra-load records from make-ups and substitutes "where policy allows". The RUT-05A progress comment is present. |
| `src/lib/class-changes.ts` | `scheduleOn`, `teacherClashes`, `checkMakeup` and `checkSubstitute` check one chosen teacher or room. They cover verified external teaching, maintenance, verified physical commitments and room fit (`roomFit`). Search can reuse them. |
| `src/components/class-changes/class-changes-view.tsx` | The substitute menu lists all active teachers. The room menu lists all active rooms. Clashes appear only after a choice, through `checkClassChangeAction`. |
| `src/lib/room-occupancy.ts` | `roomGapResults` searches the free gaps of one room, and the date view already uses `scheduleOn`. There is no search across all rooms. |
| `src/lib/time-grid.ts` | Periods and blocking breaks per stream or batch and weekday are available to the server and the browser. |
| `src/lib/academic-actions.ts:74`, `src/db/schema.ts:664` | Extra load: the teacher records for themselves (`submit_extra_load`). The course must be assigned to them, and the threshold in force on the date applies. `extra_load_classes` has no link to class changes. Records are hard-deleted (`extra_load.delete`). |
| `src/lib/auth/policy.ts` | Routine coordinators hold `manage_routine` but not `submit_extra_load`. Teachers hold `take_attendance` and `submit_extra_load`. |
| GOV-01A specification | Claim review and payment status are GOV-01B, which has not started. |

## Documentation checks

- The new links in `spec.md`, `plan.md` and the brief resolve to existing files.
- Whitespace was checked with `git diff --check`.
- No database preparation command was run.

## Implementation checks, 28 November 2026 (Asia/Dhaka)

Commits: `d558ad4` (T-03), `c4dad4d` (T-04, T-05), `6b4830a` (T-06), and the T-07 record commit.

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | Passed. |
| `npx eslint .` | Passed, with no warnings. |
| `npm run test:domain` | Passed. `verify-class-changes.ts` adds three RUT-05B lines: search rules and parity; make-up slots and notices; extra-load claim rules and the past 14 days list. |
| `npm run build` (default Turbopack) | Passed. Its only warning is the existing whole-project tracing warning from `src/db/target.ts`, which this branch does not touch. |
| `npm run test:safety` (full run, `SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin`) | Passed: 70 groups, none failed or skipped. These include RUT-05A, ATT-03B, ROM-01B, ROM-01C, CAL-01, GOV-01A, SET-01B and BUG-LOAD-BASIS. The default PGlite directory was never opened. |
| `npm run test:safety -- RUT-05B`, after the last scenario edit | Passed on PGlite and PostgreSQL 17.11. |
| Compiled Edge review: `npx tsx scripts/review-attendance.ts --rut-05b --check` (port 3210) | Passed (details below). |

### New SAFE-01 group "RUT-05B" (both adapters)

- **Migration.**
  - A populated `0026` database (both fixture terms, extra-load records and a class change) migrates to `0027`.
  - No other table changes. Existing extra-load values are identical, so totals and amounts for existing records are unchanged.
  - The migration links nothing, and running it again gives an identical result.
  - The database refuses a duplicate link for one change and teacher, a link to an unknown change, and deleting a linked change.
  - Unlinked records are still allowed in any number.
- **Claims (real actions).**
  - Allowed: the make-up teacher, and a substitute who is not assigned to the group. Class, date and time come from the change and override the form.
  - Refused, with no write:
    - a second claim by the same teacher;
    - a teacher who did not teach the class;
    - the replaced teacher;
    - a cancellation;
    - an invalid link;
    - another teacher's claim (permission);
    - a teacher below the threshold.
  - Unlinked records still require an assigned course.
- **Concurrency.**
  - Two concurrent claims of one change by one teacher let exactly one through.
  - A claim and a withdrawal were run together on one unclaimed change, twice. Each time the result was either a withdrawn change with no record, or an active change with one record.
- **Withdrawal.**
  - Withdrawing a make-up or substitute that has been claimed is refused.
  - After the extra-load record is deleted, the withdrawal succeeds, and the withdrawn change can no longer be claimed.
- **Labels.** Linked records carry Make-up or Substitute in the extra-load data that feeds the page and the teacher sheet. Records entered by hand carry no label.
- **Read-only access (D-5).**
  - Find free, suggested times and the notice CSV refuse anonymous callers (the CSV returns 401).
  - They also refuse a signed-in account with no active role. Every role holds `view_internal_portal`, so this is the "no access" case.
  - A teacher who cannot record changes gets results.
  - The CSV is private, `no-store` and sent as an attachment. It includes the substitute, but no withdrawn change, reason or recorder.
  - The CSV refuses a range over 14 days.
  - These reads change no table fingerprint.
- **Isolation.** Every table except class changes, extra load, workload set-up, audit and the synthetic accounts is byte-identical before and after.
- **Recovery.** The database holds a make-up recorded as extra load. A cold PGlite backup and an encrypted PostgreSQL backup each restore with an identical full fingerprint. Reapplying migrations to the restored copy changes nothing.
- **RUT-05A group.** Its demigration now drops `0027`'s link first. Without that, `class_changes` would still be referenced and the exact `0025` state could not be rebuilt.

### Compiled Edge review (`--rut-05b`, port 3210)

The review uses the RUT-05A fixture: every class meets today (Saturday 28 November in this run), and the term runs 14 more days. SYB is raised above the 15 credit-hour threshold. Captures are in `.tmp/rut-05b/browser` and are not committed.

1. **Find free.**
   - An end time before the start shows "End after the start time." on the field.
   - At 09:00–10:15 nobody is free. Both teachers are listed as busy with their classes, and both rooms as booked, each with a Show class link.
   - At 16:00–17:00 both teachers and both rooms are free, ranked by classes that day, and each room offers **Add make-up here**.
2. **Add make-up here** opens the make-up dialog with 16:00–17:00 filled in.
3. **Substitute list.**
   - While SYB teaches the overlapping lab, the list shows "0 free, 1 busy" with SYB's reason and "No teacher is free at this time.", and nobody can be chosen.
   - After the lab is cancelled, SYB is listed as free and is chosen. The checks are clear and the change is saved.
4. **Suggested times.**
   - Next Saturday, no start fits the 150-minute lab. The page says "No 150-minute start fits HSC 22B's day on this date. Try a shorter length or another date."
   - **Not offered (4)** explains each start: one clashes with the batch's own class, two overlap the break, and one runs outside class hours.
   - On Sunday it offers 09:00 and 10:00, with both teachers and SX-406 free. **Use** fills the form, the full check is clear, and the make-up is saved.
5. **Change notice.**
   - The screen, the A4 print and the CSV hold the same three rows: Cancelled, Substitute and Make-up.
   - **One page per batch** gives two sheets.
   - The A4 PDFs (`notice-a4.pdf`, `notice-per-batch-a4.pdf`) and the print capture show the heading, range, printed time, reference line and signature cell.
6. **The substitute (SYB) records the covered class as extra load.**
   - My routine shows "Make-ups and covered classes, past 14 days" with **Record as extra load**.
   - The extra-load page shows the locked panel: Substitute, the class, date and time, the teacher and the change number.
   - Saving shows "Extra class recorded…", the row is labelled Substitute, and My routine then shows "Recorded as extra load."
   - Opening `?change=999999` explains that it cannot be recorded.
7. **Withdrawal is refused** for the claimed substitute: "This change is recorded as extra load. Remove the extra-load record first; nothing was changed."
8. **Accessibility and layout.**
   - axe (WCAG 2 A/AA, 2.1 AA) found no violations.
   - No page overflows sideways at 1440, 390 or 320 px. This covers Find free (busy and free), the notice, My routine and the extra-load claim.
   - The substitute dialog and suggested times were checked at 390 and 320 px.

The RUT-05A review script was updated for the new substitute radio list, which replaced the old menu. It was not re-run end to end in this session.

## Deviations and notes

- **Assigned-teacher rule.**
  - The spec waived it for substitutes only.
  - It is also waived for an added make-up teacher who is not assigned to the group, because the linked change already shows they taught the class.
- **Not exercised in the safety group:**
  - a future-date claim, because the fixture dates are all past and the action uses the real date;
  - a Needs-review claim, because it needs a republication.

  Both are covered by the domain tests of `claimableChange`, which the action calls.
- **Output generators.** This branch does not change the publication, archive, routine CSV, official package or teacher routine A4 generators. The tables they read are byte-identical in the scenario fingerprints.
- **Empty suggestions message.** It now names the length and suggests a shorter length or another date. The reasons are often clashes or breaks, not class hours.
