# TASK-01B — Inspection and verification record

[Specification](spec.md) · [Plan](plan.md)

## Inspection, 10 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/task-01b` was created from local `main` `afb17ac`. The pre-existing modifications to `next-env.d.ts` and `output/perf-01/verified-pglite.json` and `verified-postgresql.json` are unrelated and left untouched.
- **GitHub.** Issue #41 was read with `gh issue view 41`: open, no comments, last updated 30 September 2026. Read-only; no remote writes.
- **Code read:**
  - `src/app/(portal)/my-day/page.tsx`, `src/lib/my-day.ts` and `src/lib/my-day-data.ts`: TASK-01A's Needs your action, Today and Next 7 days, read only, and the unlinked-account note;
  - `src/lib/class-changes.ts`: `scheduleOn`, `teacherDay` and `addDays`, the base for class links and "Before each class";
  - `src/lib/attendance-directory.ts`: the teacher's assigned and covered course groups;
  - `src/lib/auth/policy.ts`: roles and capabilities; no capability assigns work; `hasCapability` scopes by department;
  - `src/lib/auth/audit.ts` and `src/lib/leave-store.ts`: `auditedChange` and per-record history from `audit_events`; no general audit browser (`src/lib/auth/access-data.ts` reads only `portal_user` events);
  - `src/db/schema.ts` and `drizzle/0028_leave.sql`: `teachers`, `portal_users.teacher_id`, `batches` (no department), `teaching_groups`, the migration style (additive, named checks, no `BETWEEN`); no task or duty table; last migration `0029`;
  - `src/components/nav.tsx`: navigation groups and `required` capabilities.
- **Documents read:** issue #41, the TASK-01A specification and plan, the roadmap row, the owner brainstorm triage (invigilation rosters as a later extension) and the workflow.
- **Not done.** The app was not run. No database was opened, migrated or reset. No institutional data was read.
