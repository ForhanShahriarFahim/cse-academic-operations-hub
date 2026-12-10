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
