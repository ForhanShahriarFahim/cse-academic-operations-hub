# RB-02C — Inspection and verification record

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · [Specification](spec.md) · [Implementation plan](plan.md) · [Workflow sketches](mockups/index.html)

Status: inspection and planning only (T-01) · 13 December 2026, Asia/Dhaka

## Inspection, 13 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/rb-02c` was created from local `main` (`8c39a1f`, after the RB-02B merge). Three pre-existing unrelated working-tree changes (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) were left untouched and unstaged.
- **GitHub.** No GitHub read or write in this session. Issue #33's `L3` scope comes from the 11 December 2026 read recorded in [RB-02A verification](../RB-02A/verification.md) and from [UX-01 Amendment A](../UX-01/amendment-a-routine-builder.md#recommendations).
- **Code inspected:**
  - `src/app/(portal)/routine/page.tsx`: builder data wiring, `canManageRoutine`, `meetingRevisions`, `groups` (`coverage` + `teacherIds`), `windows`, `maintenance`.
  - `src/lib/actions.ts`: single-class create/move/update/delete, `guardMeetingManage`, `latestMeetingActor`, `MeetingChanged`, `DeleteBlocked` (`BUG-27` attendance guard).
  - `src/lib/meeting-revision.ts`: optimistic revision parser and stale-message invariants (never mentioning `"term"` or `"context"`).
  - `src/lib/conflicts.ts`: `analyzeSchedule` negative-ID candidate handling (lines 84, 107, 201), duplicate teaching-group overlap check (line 136), and positive-ID maintenance date lookup.
  - `src/lib/time-grid.ts`, `src/lib/time-grid-legacy.ts`, `src/lib/time-grid-actions.ts`: `effectivePlan`, `periodRun` (line 319), `streamDays`, `GRID_DAY_START`/`GRID_DAY_END`, and multi-move revision increments (`applyMoves`).
  - `src/lib/room-transaction.ts`, `src/lib/room-lifecycle-transaction.ts`, `src/lib/room-maintenance-transaction.ts`, `src/lib/term-lock.ts`: deadlock-free multi-move lock order (`meetings` ascending → `term_context share` → `rooms` ascending), `validateRoomAssignment`, `assertActiveRooms`, `retainAssignedRooms`, and maintenance guards.
  - `src/lib/auth/policy.ts`, `src/lib/auth/index.ts`, `src/lib/auth/action-guard.ts`: department-scoped `manage_routine` resolution via `courses.owningDepartmentId`.
  - `src/lib/data.ts`, `src/db/schema.ts`, `src/lib/academic-actions.ts`, `src/lib/action-result.ts`: `GroupCoverage` weekly requirement fields, `meetings`/`meeting_teachers`/`meeting_rooms` constraints, `applyAutoScheduleAction` multi-insert audit pattern, and `ActionResult` contract.
  - `src/components/routine-workbench/workbench.tsx`, `grid.tsx`, `resource-grid.tsx`, `agenda.tsx`, `class-panel.tsx`, and `src/components/term-write-context.tsx`: toolbar, docked/modal `<dialog>` patterns, `TermWriteProvider`, Undo closures, and view/row-mode handling.
  - `scripts/verify-db-free.ts`, `scripts/safety/audit.check.ts`, `scripts/safety/history.check.ts`, and `package.json`: pure-module guard, audit-fault rollback checks, two-term isolation checks, and domain test wiring.
- **Key findings** (detailed in [spec.md](spec.md#problem-and-inspected-baseline)):
  - No schema change is required: `meetings.revision` (`0035`) and existing teacher/room role columns already cover bulk copy, bulk move, concurrency and Undo.
  - `analyzeSchedule` already supports multiple distinct negative IDs (`-1, -2, …`) for copies and real positive IDs for simultaneous moves without modifying `conflicts.ts`.
  - Writing per-meeting `meeting.move` audit rows with `after.revision` inside bulk moves lets `RB-02B`'s `latestMeetingActor` attribute bulk moves automatically.
  - Locking all involved `meetings` ascending before calling `lockRooms` (and re-checking target-day overlaps under lock) matches the existing deadlock-free lock protocol while preventing concurrent PostgreSQL double-bookings.

## Planning checks (T-01)

- Documentation and static sketches only: `spec.md`, `plan.md`, this record, `mockups/index.html`, plus pointer updates in `docs/PROJECT_BRIEF.md` and `docs/plans/LOCAL_DELIVERY_2026-10-26.md`. No application code, test, schema or database change. No database command was run.
- Checks run (13 December 2026):
  - All relative links and markdown heading anchors across `docs/specs/RB-02C/*`, `docs/PROJECT_BRIEF.md` and `docs/plans/LOCAL_DELIVERY_2026-10-26.md` verified present.
  - `git diff --check docs/` clean (no trailing whitespace or conflict markers).
  - Headless Edge (Playwright) render and overflow check of `docs/specs/RB-02C/mockups/index.html` passed with `0 px` page-wide horizontal overflow at `1440 px` (`scrollWidth 1440`), `390 px` (`scrollWidth 390`), and `320 px` (`scrollWidth 320`); all three full-page captures visually inspected.

## Acceptance evidence

Pending: implementation is not authorized yet. AC-01–AC-09 are defined in [spec.md](spec.md#acceptance-criteria).
