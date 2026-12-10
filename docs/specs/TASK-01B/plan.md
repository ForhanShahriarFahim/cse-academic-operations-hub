# TASK-01B — Implementation plan

[Issue #41](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/41) · Proposed, awaiting owner decisions · 10 December 2026, Asia/Dhaka

Branch `codex/task-01b` from local `main` at `afb17ac`. [Specification and decisions](spec.md) · [Inspection record](verification.md) · [Workflow sketches](mockups/index.html)

## Proposed approach

- **Schema (migration `0030_tasks-and-duties`, additive).**
  - `personal_tasks`: owner `user_id`, title, notes, `due_date`, `due_minutes`, priority, link (`teaching_group_id`, `batch_id`, or `class_date` with `slot_key`), repeat (`repeat_kind`, `repeat_weekdays`, `repeat_until`), `series_id`, `done_at`, timestamps. Checks for lengths, a time needing a date, at most one link and repeat rules.
  - `personal_task_items`: `task_id`, position, text, done; cascade delete with the task.
  - `duties`: `department_id`, optional `term_id`, title, description, due, link, status (`open`, `closed`, `cancelled`), cancel reason, created and changed by, timestamps.
  - `duty_assignees`: `duty_id`, `teacher_id` (unique together), `done_at`, note, `recorded_by_user_id`.
  - Indexes for the owner's open tasks by due date, a department's duties by status and due date, and a teacher's assignments.
- **Capability.** `assign_duties` added to `ROLE_CAPABILITIES` for system administrator, academic administrator, routine coordinator and department approver (D-6). No database change.
- **Rules.** A database-free `src/lib/tasks.ts`: field validation, overdue in Dhaka time, the Upcoming sections and order, By course grouping, `nextDue` for each repeat kind (using `scheduleOn` and `teacherDay` for "Before each class"), duty progress and the visible fields per viewer. Domain tests in `scripts/verify-tasks.ts`, added to `test:domain`.
- **Data and actions.** `src/lib/task-store.ts` and `src/lib/task-actions.ts` for personal tasks (owner checks, update-time stale checks, done creates the next occurrence in the same transaction, no audit). `src/lib/duty-store.ts` and `src/lib/duty-actions.ts` for duties through `auditedChange`, department checks with `hasCapability`, and the assignee shortcuts.
- **Screens.**
  - `/tasks` with Upcoming, By course and Done, `/tasks/new`, `/tasks/[id]` and `/tasks/duties/[id]`.
  - `/duties`, `/duties/new` and `/duties/[id]` with progress, record as done, edit, close, reopen, cancel and history.
  - My day: the Tasks card, class-linked tasks in Today, due items in Next 7 days, Duties due and Duties past due (`src/lib/my-day-data.ts`, `src/app/(portal)/my-day/page.tsx`).
  - Navigation: Tasks after My day; Duties under Planning records for `assign_duties`.

## Approval record

- 10 December 2026, owner: "Go for the next task" (twice, in one message). The local delivery plan's row 25 (TASK-01 / #41) has TASK-01B open, and the TASK-01A handoff named it first. This starts TASK-01B inspection and specification from local `main`. It does not approve implementation.

## Tasks

- [x] T-01 — Inspect issue #41, My day, the schedule for a date, accounts and teacher links, capabilities, audit, leave workflows as the audited-record pattern, and the schema. Propose the specification, D-1–D-8 and the sketches.
- [ ] T-02 — Record and commit the owner's decisions and implementation approval.
- [ ] T-03 — Migration `0030`, schema and the `assign_duties` capability; migration check on a populated PGlite copy and PostgreSQL. Covers AC-08.
- [ ] T-04 — Rules in `src/lib/tasks.ts` with domain tests. Covers the rules of AC-02–AC-06.
- [ ] T-05 — Personal task store and actions, and the Tasks pages. Covers AC-01–AC-04 and AC-06.
- [ ] T-06 — Duty store and actions, and the Duties pages. Covers AC-01 and AC-05.
- [ ] T-07 — My day integration and navigation. Covers AC-07.
- [ ] T-08 — Verify on disposable data:
  - a new safety group: the per-role matrix, personal task privacy and no audit, links, repeats, duty lifecycle with audit atomicity, stale refusals, both adapters, and row counts and publication fingerprints unchanged outside the new tables;
  - the TASK-01A, LEAVE-01A, RUT-05A and AUTH-02 groups;
  - a compiled Edge review at 1440, 390 and 320 px as a teacher, a coordinator, an approver, a viewer and an unlinked administrator, with axe.

  Record the evidence and a runnable owner review. Covers AC-01–AC-10.
- [ ] T-09 — Record owner acceptance and merge into local `main`. #41 is then complete locally.

## Verification and delivery

- Final checks: `npx tsc --noEmit`, `npm run lint`, `npm run test:domain`, `npm run build` and `npm run test:safety` with `SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin`.
- Only synthetic data in owned review copies. The institutional database is not opened, migrated or reset. Nothing is pushed.

## Current checkpoint and exact handoff

- **State.** T-01 is done: the specification, D-1–D-8, this plan and the sketches are on `codex/task-01b` from local `main` `afb17ac`. Nothing is implemented, migrated or pushed.
- **Next.** The owner decides D-1–D-8 (approve as recommended, or change any). T-02 records the actual words and commits them; only then does T-03 start.
- **Not authorized.** Implementation, institutional migration and any GitHub update. #41 stays open.
