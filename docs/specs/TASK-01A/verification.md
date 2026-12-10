# TASK-01A — Inspection and verification record

[Specification](spec.md) · [Plan](plan.md)

## Inspection, 10 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/task-01a` was created from local `main` `4cf4ed8`. The pre-existing modifications to `output/perf-01/verified-pglite.json` and `verified-postgresql.json` are unrelated and left untouched.
- **GitHub.** Issue #41 was read with `gh issue view 41`: open, no comments. Read-only; no remote writes.
- **Code read:**
  - `src/app/(portal)/page.tsx`: the Dashboard; its Today panel uses the published weekly routine by weekday, and it shows `dashboardLeave` and `overviewNotice`;
  - `src/app/(portal)/attendance/page.tsx` and `src/lib/attendance-directory.ts`: My classes, `attendanceAgenda` (the schedule for the date), `todayAttendanceSessions`, and a `slot` link that works only for today;
  - `src/lib/attendance-selection.ts`: `exactSlotSession`, the rule matching a session to a routine class or a make-up;
  - `src/lib/attendance-lifecycle.ts` and `src/lib/academic-operations.ts`: draft and reopened sessions are unsubmitted, counted per group;
  - `src/app/(portal)/my-routine/page.tsx` and `src/lib/class-changes.ts`: `scheduleOn`, `teacherDay`, `teacherChanges`, `pastTeacherChanges`, `claimableChange` and the 14-day window;
  - `src/lib/leave.ts` and `src/lib/leave-data.ts`: `affectedClasses`, `visibleViews`, `dashboardLeave` and the teacher week;
  - `src/lib/publication-review-data.ts`: `overviewNotice`;
  - `src/lib/calendar-records.ts`: calendar entry kinds (holidays, class suspension, midterm and final periods); no deadlines;
  - `src/lib/extra-load.ts` and `src/db/schema.ts`: extra-load classes have no claim status; no task or duty table;
  - `src/lib/auth/policy.ts` and `src/components/nav.tsx`: roles, capabilities and the `linkedTeacher` navigation rule.
- **Not done.** The app was not run. No database was opened, migrated or reset. No institutional data was read.

## Verification, 10 December 2026 (Asia/Dhaka)

All checks ran on disposable data. The institutional database was not opened, backed up, migrated or reset. No migration was added.

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | Passed. |
| `npm run lint` | Passed. |
| `npm run test:domain` (includes the new `scripts/verify-my-day.ts` and `my-day` in the DB-free import check) | Passed. |
| `npm run test:safety` with `SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin` | Every group passed: 76 groups, exit 0, including TASK-01A my day on PGlite and PostgreSQL 17.11 and the ATT-03B, RUT-05A, LEAVE-01A and AUTH-02 groups. |
| `npm run build` (default configuration) | Passed. |
| Compiled Edge review: `npx tsx scripts/review-attendance.ts --task-01a --check` (port 3240) | Passed (details below). |

**Domain tests (AC-02, AC-03, AC-05).** Ended and not-ended classes at the exact end minute; the 14-day window and the term start; matching by routine link, exact times and make-up link; voided sessions ignored; cancelled, closed, covered, covering and make-up classes; full-day and half-day leave; past-slot start and every refusal (out of window, future, another teacher's, changed times, cancelled since, unlinked); roll-call states; Now and Next; the 5-item cut; leave window; Dhaka minutes.

**Safety group TASK-01A my day (both adapters, AC-01, AC-02, AC-04, AC-06).** Through the real loader and authorization for a linked teacher, a co-teacher, an approver, a routine coordinator, a viewer and an unlinked administrator:

- the teacher sees today's ended class and last week's held class without a session (a class with a session is not listed), the draft session, their own pending and unarranged leave lines, today's timeline and the next 7 days, and no approver or coordinator work;
- the approver sees only applications they can decide, with type and dates; the coordinator sees "0 of 1 classes arranged" without the type; neither sees the reason; the viewer has nothing; unlinked accounts have no classes;
- more than 5 items show 5 and the hidden count, and all when expanded;
- every table is identical before and after every visit (My day writes nothing).

**Compiled Edge review (AC-01, AC-03, AC-05, AC-07).** On a disposable PostgreSQL copy where every class meets today:

- My day is the first menu item; the teacher sees today's ended class and last week's two classes as Roll-call not taken, the June draft, both leave lines, today's timeline with Now on the class in progress, and the approved leave in Next 7 days; no reason appears;
- **Start roll-call** on last week's class opens Attendance with "Routine class · 3 Dec 2026", the date filled in; Create removes it from Roll-call not taken and it appears under Roll-call not submitted;
- a slot 21 days back is refused with the existing "unavailable" message;
- approver, coordinator, viewer and unlinked administrator pages show what the safety group asserts;
- teacher, past-slot Attendance, approver, coordinator, viewer and administrator pages at 1440, 390 and 320 px: no page-wide overflow and no axe (WCAG 2.1 AA) violations. 18 captures in `.tmp/task-01a/browser/` (ignored, synthetic).

**Limits.** "Now" follows the load time; the review ran at one time of day, so the before-first-class and after-last-class states are covered by domain tests, not captures. A holiday today and leave today are covered by the shared `teacherWeek` and leave rules and domain tests, not by a capture. `next-env.d.ts` is rewritten by `next build`; that generated change is not committed.

## Owner review

```powershell
npx tsx scripts/review-attendance.ts --task-01a --serve
```

Then open, one at a time: `http://localhost:3241/as/teacher?to=/my-day`, `…/as/approver?to=/my-day`, `…/as/coordinator?to=/my-day`, `…/as/viewer?to=/my-day` and `…/as/admin?to=/my-day`. It uses synthetic data in a disposable PostgreSQL database and needs the production build (`npm run build`). Stop it with Ctrl+C.
