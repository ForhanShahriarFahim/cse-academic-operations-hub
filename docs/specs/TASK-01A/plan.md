# TASK-01A — Implementation plan

[Issue #41](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/41) · Approved · 10 December 2026, Asia/Dhaka

Branch `codex/task-01a` from local `main` at `4cf4ed8`. [Specification and decisions](spec.md) · [Inspection record](verification.md) · [Workflow sketches](mockups/index.html)

## Proposed approach

- **Rules.** A new database-free `src/lib/my-day.ts`:
  - `rollCallsNotTaken(ctx, sessions, leave, teacherId, groups, now)`: for each date in the window, `scheduleOn` and `teacherDay`, then the D-4 filters and `exactSlotSession`;
  - `pastSlotStartable(ctx, slotKey, teacherId, groups, now)`: the same rules for one slot, used by Attendance;
  - `todayTimeline` (roll-call state, Now and Next) and `upcomingDays` (7 dates with classes, leave and calendar entries);
  - `actionGroups`: ordering, the 5-item cut and the "Nothing needs your action" state.

  Domain tests in a new `scripts/verify-my-day.ts`, added to `test:domain`, cover each rule, including exact-minute ends, half-day leave, make-ups, covers, closures and the term start.
- **Data.** A new `src/lib/my-day-data.ts` loads, once per request:
  - `getPortalData` and `loadClassChangeState`;
  - the sessions of the teacher's groups from the window start to today (one query, as `todayAttendanceSessions`), and the draft and reopened sessions in the term;
  - the teacher's own leave and, for approvers and coordinators, the leave they can act on, through `visibleViews`;
  - `pastTeacherChanges` with `claimableChange`, and `overviewNotice`.

  No new table and no migration.
- **Attendance.** `src/app/(portal)/attendance/page.tsx` resolves a `slot` for a past date in the window through `pastSlotStartable`, then fills in the form as it does for today. The refusal message and every create rule stay as they are.
- **Screens.**
  - `src/app/(portal)/my-day/page.tsx` with Needs your action, Today and Next 7 days, built from the paper, ink, pine and gold components and the Attendance row layout.
  - `src/components/nav.tsx`: My day first, for every role with portal access.
  - The Dashboard's Today panel heading links to My day for a linked teacher.

## Approval record

- 10 December 2026, owner: "Go for the next task". The local delivery plan names TASK-01 / #41 as next (row 25). This starts TASK-01A inspection and specification from local `main`. It does not approve implementation.
- 10 December 2026, owner: "Approve as recommended", in reply to "Do you approve D-1 to D-7 as recommended, or do you want to change any?". D-1–D-7 are accepted unchanged. Implementation of T-03–T-06 is authorized. TASK-01B, institutional migration and the out-of-scope items are not authorized.
- 10 December 2026, owner: "Accept and merge", in reply to "Do you accept TASK-01A for merging into local `main`?". This accepts delivery `46c716a` (T-03–T-06) and authorizes T-07.

## Tasks

- [x] T-01 — Inspect issue #41, the Dashboard, Attendance, My routine, the schedule for a date, the attendance lifecycle, leave and routine review notices, extra load and the navigation. Propose the specification, D-1–D-7 and the sketches.
- [x] T-02 — Record and commit the owner's decisions and implementation approval.
- [x] T-03 — Add the rules in `src/lib/my-day.ts` with domain tests. Covers the rules of AC-02, AC-04 and AC-05.
- [x] T-04 — Add the data loader and the past-slot start on Attendance. Covers AC-02–AC-04.
- [x] T-05 — Build My day, the navigation entry and the Dashboard link. Covers AC-01, AC-05 and AC-07.
- [x] T-06 — Verify on disposable data:
  - a new safety group: the per-role matrix, the roll-call-not-taken cases on both adapters, past-slot start and refusals, and row counts and publication fingerprints unchanged by visiting My day;
  - the ATT-03B, RUT-05A, LEAVE-01A and AUTH-02 groups;
  - a compiled Edge review at 1440, 390 and 320 px as a teacher, an approver, a coordinator, a viewer and an unlinked administrator, with axe.

  Record the evidence and a runnable owner review. Covers AC-01–AC-08.
- [x] T-07 — Record owner acceptance and merge into local `main`. #41 stays open for TASK-01B.

## Verification and delivery

- Final checks: `npx tsc --noEmit`, `npm run lint`, `npm run test:domain`, `npm run build` and `npm run test:safety` with `SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin`.
- Only synthetic data in owned review copies. The institutional database is not opened, migrated or reset. Nothing is pushed.

## Current checkpoint and exact handoff

- **State.** Accepted ("Accept and merge") and merged into local `main` at `503f79c` on 10 December, with no conflicts; no tests were repeated for the merge. Branch `codex/task-01a` is retained. Nothing is pushed.
- **Next.** The next session starts from local `main`. The owner chooses TASK-01B (the rest of #41: personal tasks, assigned duties, By course and Done history; it needs a migration), the next item in the delivery sequence (row 26, CERT-01 / #42), or another item, with inspection and specification only.
- **Not authorized.** TASK-01B, institutional migration and any GitHub update. #41 stays open.
