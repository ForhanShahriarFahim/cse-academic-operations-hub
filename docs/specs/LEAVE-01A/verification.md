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

## Verification

Pending. Nothing is implemented until the owner approves D-1–D-9.
