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

## Verification, 10 December 2026 (Asia/Dhaka)

All checks ran on disposable data. The institutional database was not opened, backed up, migrated or reset. Migration `0030` was applied only to disposable PGlite and PostgreSQL copies.

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | Passed. |
| `npm run lint` | Passed. |
| `npm run test:domain` (adds `scripts/verify-tasks.ts`; `tasks` in the DB-free import check; the coordinator capability list now includes `assign_duties`) | Passed. |
| `npm run build` (default configuration) | Passed. |
| `npm run test:safety` with `SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin` | Every group passed: 78 groups, exit 0, including TASK-01B tasks and duties and TASK-01A, LEAVE-01A, RUT-05A, AUTH-02 and BUG-29 on both adapters. The first full run stopped at the BUG-26 development reset: the reset's table list did not include the new tables, which reference course groups. The reset now empties `personal_task_items`, `personal_tasks`, `duty_assignees` and `duties` too (`src/db/reset-access.ts`); it still refuses the institutional database. The rerun passed. |
| Compiled Edge review: `npx tsx scripts/review-attendance.ts --task-01b --check` (port 3250) | Passed (details below). |

**Domain tests (AC-02–AC-06).** Field rules for tasks and duties; links offered only for the teacher's own courses and classes; class-link states (cancelled, closed, covered, no longer on the schedule); calendar repeats across month and year ends with the monthly anchor day kept after a short month; Saturday-to-Friday weekly days; "before each class" skipping cancellations and closures, counting make-ups, excluding a class handed to a substitute and ending at the term end or Until; overdue at the exact minute and date-only items the next day; the Upcoming sections and order; By course grouping; duty progress, assignee states, past due and due soon.

**Safety group TASK-01B tasks and duties (both adapters, AC-01–AC-08).** Populated 0029→0030 adds empty tables and changes nothing else; repeat migration is identical; the table checks refuse bad rows; backup and restore keep the full fingerprint. Through the real actions: validation and stale edits write nothing; personal tasks write no audit events; another teacher and an administrator cannot read, tick, edit or delete someone's task; the 501st open task is refused; repeats never leave two open occurrences; duties can be assigned only by holders of `assign_duties`, each change is audited once in the same transaction and an injected audit failure rolls it back; fellow assignees' notes are hidden; a cancelled duty leaves the lists and stays in Done history; nothing outside the new tables changes.

**Compiled Edge review (AC-01, AC-03, AC-05, AC-07, AC-09).** On a disposable PostgreSQL copy where every class meets today: Tasks follows My day in the menu; a teacher adds an overdue High task with a checklist, ticks an item, adds a task on today's class (due at its start, shown under the class on My day) and a "before each class" task; Done shows the next due date and Undo leaves exactly one open; By course shows the next class; a coordinator assigns a duty to the whole department and records it for one teacher with a note; the teacher sees it under Duties due on My day, marks it done with a note and cannot see the other note; the coordinator sees both notes and the history; the approver closes it; the viewer has no Duties item and gets the not-found page, with none of the content, for the teacher's task, its edit page and both duty pages, as does the coordinator for the teacher's task; an unlinked administrator has no class links. Tasks (empty, Upcoming, By course, Done), task detail and form, My day, the assignee's duty, Duties (empty and list), assign form, progress page and the viewer's and administrator's pages at 1440, 390 and 320 px: no page-wide overflow and no axe (WCAG 2.1 AA) violations. 42 captures in `.tmp/task-01b/browser/` (ignored, synthetic).

**Fixed during review.** Checklist ticks and the Done square now change at once (they waited for the server); the Duties list progress used `aria-label` on a plain element (axe); "due today" wording inside sentences; "Undo done" wrapping.

**Amendments to the approved specification** (recorded in the spec, for the owner's confirmation at acceptance): editing a repeating task applies to it and the occurrences created from it, without a "This one / This and later ones" choice; reopening a done occurrence removes the next one while it is unchanged, and is refused once the next one was changed, so a series never has two open occurrences.

**Limits.** A record that is not the viewer's returns HTTP 200 with the portal's not-found page, because the portal's loading screen starts the response before the check runs; every other portal record page behaves the same, and no content is sent. Reminders are out of scope. `next-env.d.ts` is rewritten by `next build`; that generated change is not committed.

## Owner review

```powershell
npx tsx scripts/review-attendance.ts --task-01b --serve
```

Then open, one at a time: `http://localhost:3251/as/teacher?to=/tasks`, `…/as/coordinator?to=/duties`, `…/as/approver?to=/duties`, `…/as/viewer?to=/tasks` and `…/as/admin?to=/my-day`. It uses synthetic data in a disposable PostgreSQL database and needs the production build (`npm run build`). Stop it with Ctrl+C.
