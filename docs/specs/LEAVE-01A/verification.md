# LEAVE-01A — Inspection and verification record

[Specification](spec.md) · [Plan](plan.md)

## Inspection, 1 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/leave-01` was created from local `main` `29d39b5`. The pre-existing modifications to `output/perf-01/verified-pglite.json` and `verified-postgresql.json` are unrelated and left untouched.
- **GitHub.** Issue #40 was read with `gh issue view 40`: open, no comments. Read-only; no remote writes.
- **Code read:**
  - `src/db/schema.ts`: `teachers.status` includes `on_leave`, with no dated leave table;
  - `src/lib/teacher-records.ts` and `src/components/teachers/teacher-actions-menu.tsx`: the manual Set on leave and Back from leave;
  - `src/lib/class-changes.ts`: `scheduleOn`, `teacherDay`, `teacherItem`, `availabilityAt`, `LEAVE_NOTE` and `REASON_CATEGORIES`;
  - `src/lib/calendar-records.ts`: the term-scoped `lookupDate` and the holiday kinds;
  - `src/lib/attendance-schedule.ts`: weekdays 0 = Saturday … 6 = Friday;
  - `src/lib/auth/policy.ts`: the roles and capabilities, including `department_approver`;
  - `src/components/nav.tsx`;
  - `src/lib/student-roster-actions.ts`: in-memory uploads only.
- **Sources.** `docs/source/CSE_SUMMER_2026_ROUTINE_V1_6.md` has Friday and Saturday programmes, so there is no department weekend. `docs/decisions/INSTITUTIONAL_DECISIONS.md` and `docs/source/` contain no leave types, allowances or approval chain.
- **Not done.** The app was not run. No database was opened, migrated or reset. No institutional data was read.

## Verification, 2 December 2026 (Asia/Dhaka)

All checks ran on disposable data. The institutional database was not opened, backed up, migrated or reset.

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | Passed. |
| `npx eslint src scripts` | Passed. |
| `npm run test:domain` (includes `scripts/verify-leave.ts`) | Passed. |
| `npm run build` (default configuration) | Passed. Two attempts ran out of memory: one ran alongside the safety suite, and one ran on its own straight after it. The next attempt passed. |
| `npm run test:safety` with `SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin` | Every group passed (see the note below). |
| Compiled Edge review: `npx tsx scripts/review-attendance.ts --leave-01a --check` (port 3220) | Passed (details below). |

**Safety run.**

- The full run passed 52 groups. These include LEAVE-01A on both adapters, and every older group that removes and reapplies later migrations: CAL-01, ATT-03A and ATT-03B, OD-01A and OD-01B, SET-01B, GOV-01A, RUT-05A and RUT-05B.
- The run then stopped with `ECONNRESET` in ROM-01B (PostgreSQL), while a build was running out of memory alongside it.
- The remaining groups, from ROM-01B (PostgreSQL) to BUG-27, were rerun on their own. All passed except BUG-29.
- BUG-29 keeps a list of the date and time columns added after it. The nine `0028` columns were added to that list, and BUG-29 then passed on both adapters.
- AUTH-02 (roles) and TCH-01 passed.

### LEAVE-01A safety group (`scripts/safety/leave.check.ts`), PGlite and PostgreSQL

- **Migration.**
  - A populated `0027` database (both fixture terms and a class change) is migrated to `0028`.
  - Every other table and every existing class-change value is unchanged.
  - The leave tables and the class-change link start empty, and a repeat migration is identical.
  - The database enforces three rules: type names are unique per department in any case, there is one allowance per type and year, and a request that a class change links to cannot be deleted.
- **Types (D-1).**
  - Nothing is preloaded.
  - A teacher and an approver cannot add a type, and nobody can apply before one exists.
  - A manager adds types with an allowance or with no limit.
  - A duplicate name, an allowance off the 0.5 step and a stale edit are refused with no write.
- **Applications (D-2–D-5).**
  - A teacher applies only for their own leave.
  - Refused with no write: another teacher's leave, a half day on a type without half days, a range across 31 December, an overlap, a whole day over two booked halves, and an account without a teacher.
  - Opposite halves of one date are allowed.
  - A manager records leave for a teacher; it is stored with no applicant.
  - Two concurrent overlapping applications let exactly one through.
- **Decisions.**
  - Only an approver decides; a teacher and a manager are refused.
  - A stale decision, a rejection without a reason and a second decision are refused with no write.
  - Two concurrent decisions let exactly one through.
  - An approver who is also a teacher cannot decide their own leave.
- **Withdraw and cancel.**
  - A withdrawn application cannot be withdrawn again.
  - A teacher cannot cancel leave that has started, and an approver must give a reason to cancel it.
- **Privacy (D-6).**
  - Everyone sees approved leave only, without the type, reason or day count.
  - A routine coordinator also sees pending leave and the arrangements note, never the reason.
  - Approvers and the teacher see everything, including withdrawn applications.
  - The balances CSV refuses anonymous (401) and viewer (403) callers.
  - Approvers get private, no-store day counts with no reasons. Going over the allowance shows as a negative remainder.
- **Availability and links (D-7).**
  - Approved leave makes the teacher busy "on leave" in Find free.
  - A class change links only to leave that covers that teacher's class on that date, and the database refuses an unknown link.
  - Cancelling the leave leaves its class changes in place.
- **Constraints.** The database refuses:
  - an approval without a decision;
  - a rejection without a comment;
  - dates out of order or across a year;
  - a closed request that does not record who closed it;
  - an unknown half.
- **Isolation.** Every table outside leave, class changes, audit and the synthetic accounts is byte-identical before and after. This includes the routine and publication tables.
- **Recovery.**
  - The test database holds a leave type, an approved request and a linked class change.
  - It restores from a cold PGlite backup and from an encrypted PostgreSQL backup with an identical full fingerprint.
  - Reapplying migrations to the restore changes nothing.

### Compiled Edge review (`--leave-01a`, port 3220)

The review reuses the RUT-05A fixture, where every class meets today (Wednesday 2 December in this run). It adds two CSE leave types:

- Casual: 10 days, half days allowed;
- Medical: no limit.

It also adds an approver, a routine coordinator and a viewer. Captures are in `.tmp/leave-01a/browser` and are not committed.

1. **Teacher SYA applies** for today and tomorrow.
   - The preview shows "2 days", "10 days left of 10" and today's two classes as Not arranged.
   - Sending opens the application page with "Application sent. An approver decides it; you can withdraw it while it is pending."
   - My leave lists the application.
2. **Pending privacy.**
   - The viewer's Who is away shows nobody on leave.
   - The coordinator's application page shows the dates, the arrangements note and the affected classes, but no type and no reason.
3. **The approver** opens Leave to decide and sees the reason on the application page.
   - The approval confirmation says "2 class(es) are not arranged yet".
   - After approving, the page shows "Leave approved".
4. **Who is away.**
   - The viewer now sees SYA under On leave, with no type or reason.
   - The two-week grid shows "Leave" in words.
5. **The coordinator arranges a class.**
   - **Cancel this class** opens the cancel form, filled in with the note "On leave" and the banner "For SYA's leave. The change is linked to it; the leave type and reason are not copied."
   - Saving shows "Class cancelled for this date".
   - The application page then shows "1 of 2 arranged" and "Cancelled · linked to this leave".
6. **Managers and the dashboard.**
   - Leave types, Balances (SYA: 2 taken, 8 remaining) and All applications all render.
   - The teacher's Dashboard shows "Your approved Casual leave: Wed 2 Dec – Thu 3 Dec 2026".
7. **Accessibility and layout.**
   - axe (WCAG 2 A/AA, 2.1 AA) found no violations.
   - No page overflows sideways at 1440, 390 or 320 px. This covers every page above and the prefilled dialog.

**Fixed during the review:**

- The preview showed raw "12-02" dates. It now shows "Wed 2 Dec".
- Screen-reader-only text inside table cells escaped the scroll box and widened the page, on the two-week grid and on Leave types. `TableRegion` and the types table now contain that text.

**Note.** The server logged "The destination stream closed early" twice. This comes from the script leaving a page while it was still loading, not from an application error.
