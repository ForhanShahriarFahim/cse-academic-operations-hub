# RB-02C — Implementation plan

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · Accepted, merged and pushed · 13 December 2026, Asia/Dhaka

Branch `codex/rb-02c` from local `main` at `8c39a1f`. [Specification and decisions](spec.md) · [Inspection record](verification.md) · [Workflow sketches](mockups/index.html)

## Inspection and proposed approach

- **No schema change.** `meetings.revision` (`0035_meeting-revisions`), `meeting_teachers.role`, `meeting_rooms.room_role`, `audit_events`, `period_patterns`, `day_plans` and `permitted_windows` already exist. Zero migrations needed; `MeetingView` and publication snapshots stay byte-identical.
- **Pure module `src/lib/routine-bulk.ts`** (registered in `scripts/verify-db-free.ts`; tested by `scripts/verify-routine-bulk.ts`, wired into `test:domain` and `test:routine`):
  - `MAX_BULK_CLASSES = 60`.
  - `periodIndexRun`, `mapTimeToDay` (`period_position` | `exact_time`) and `shiftTime` (`period_step` | `minutes`), built on `effectivePlan` from `src/lib/time-grid.ts`.
  - `selectCopyCandidates` (canonical deduplication by `meeting.id`, merged-class metadata, weekly-requirement `defaultSelected` per D-3).
  - `previewCopyPattern` (structural checks + one combined `analyzeSchedule` call with distinct negative IDs `-1, -2, …`, `isException = false`, same-day duplicate group warning, cumulative weekly-coverage projection).
  - `previewBulkMove` (removes all checked moved IDs from old positions, evaluates all new positions together in one `analyzeSchedule` call using real positive `meeting.id`s so `maintenance.meetingDates` stays accurate, supports chained shifts, flags cross-day approved exceptions and no-op moves).
  - `staleBulkMessage` (Asia/Dhaka actor attribution wording; invariant: never contains `"term"` or `"context"`).
- **Server actions `src/lib/routine-bulk-actions.ts`** (wired into `src/components/term-write-context.tsx` via `useTermActions()`):
  - `copyRoutinePatternAction`, `bulkMoveMeetingsAction`, `undoCopiedMeetingsAction` — each wrapped in `withActiveTermContext`.
  - Authoritative checks before transaction: base `guardAction("manage_routine")`, batch bounds (`1..60`, no duplicate IDs, valid days/minutes/revisions), existence check, `isInActiveTerm("meeting", id)` for every meeting, per-meeting `guardAction("manage_routine", { kind: "meeting", meetingId })`, fast revision check against `data.meetingRevisions`, and combined `analyzeSchedule` conflict gate.
  - Inside one atomic transaction (`roomAssignmentGuard`):
    - Strictly follows `room-lifecycle-transaction.ts`'s deadlock-free lock order: lock all involved `meetings` in ascending `id` order (`for update`), verify existence & `expectedRevision`, read fresh `meetingTeachers`/`meetingRooms`, then call `lockRooms(tx, sortedRoomIds)` (`term_context share` → `rooms` ascending `for update`).
    - Under lock: verify active teachers (Copy), `validateRoomAssignment` / `assertActiveRooms`, `assertGroupMaintenanceClear` / `assertMeetingMaintenanceClear`, attendance session guard (`BUG-27`, on `undoCopiedMeetingsAction`), and under-lock target-day overlap re-check against active-term meetings so concurrent PostgreSQL double-submits or two-coordinator races cannot double-book.
    - Compare-and-set updates (`where id = ? and revision = ?`) on moves and undo-deletes; `retainAssignedRooms` on copies.
    - Per-meeting `audit_events` rows (`meeting.move` with `before.revision`/`after.revision` so `RB-02B`'s `latestMeetingActor` attributes bulk moves automatically; `meeting.copy`; `meeting.delete`) plus one term-level summary audit (`meeting.bulk_move`, `meeting.copy_pattern`, `meeting.copy_undo`) inside the same transaction.
  - Reuse shared `latestMeetingActor` helper (exported or shared cleanly from a server helper) so stale messages match `RB-02B`'s exact actor/Dhaka-time format without duplicating query logic.
- **Routine builder UI** (`src/components/routine-workbench/`):
  - `bulk-dialog.tsx`: native `<dialog>` implementing both **Copy classes** and **Move classes** with live pure preview, `Exclude blocked (N)`, per-row Include checkboxes, stacked card layout `< 640 px` (0 px overflow at 390/320 px), stale/conflict `role="alert"` recovery with focus management and `router.refresh()`, and clear Apply gating.
  - `workbench.tsx`: toolbar **Copy classes** button and **Select to move** toggle (gated by `canManageRoutine && selection.view === "day"`), sticky selection bar (`N classes selected · Move selected… · Select all on day · Clear · Done`), canonical `selectedMeetingIds: Set<number>` state, context-preserving success notice with **`View <TargetDay>`** and **`Undo`** (calling `bulkMoveMeetingsAction(..., "undo")` or `undoCopiedMeetingsAction`).
  - `grid.tsx`, `resource-grid.tsx`, `agenda.tsx`, `resource-agenda.tsx`: optional `selectionMode` and `selectedMeetingIds` / `onToggleSelect` props rendering accessible card selection checkboxes and pine selection ring across all visual occurrences of a merged/co-taught/multi-room class, pausing drag-and-drop while selecting.
  - Consult installed Next.js 16 guides in `node_modules/next/dist/docs/` for Server Functions and `router.refresh()` before coding (T-03–T-05).
- **Both-adapter safety group `RB-02C bulk copy and move`** (`scripts/safety/routine-bulk.check.ts` + child scenario, wired into `scripts/verify-safety.ts`):
  - PGlite and PostgreSQL 17.11: atomic Copy (period mapping, exact time, merged dedup, cleared exceptions, preserved roles, `retainAssignedRooms`, blocker rollback), atomic Bulk Move (chained shift, cross-day move, revision increment, `RB-02B` actor attribution, blocker rollback), atomic Undo (Move Undo + Copy Undo + `BUG-27` attendance block + stale Undo refusal), permission matrix (anonymous/viewer/teacher/approver/out-of-department), historical-term refusal (`T-03`), audit-fault rollback (`T-04`), and real PostgreSQL concurrent double-copy and bulk-move vs single-update lock races.
- **Compiled Edge review script `scripts/review-routine-bulk.ts`** (`--check` / `--serve`):
  - Two coordinators + read-only viewer on disposable PostgreSQL 17.11; verifies Copy day/batch flow (default-unchecked met requirement, Exclude blocked, apply, View target day, Undo), Select-to-move flow across `Batches` and `Teachers` rows (chained shift, cross-day move, Undo), two-coordinator stale bulk-move refusal alert, desktop `1440 px` and phone `390 px` / `320 px` (`0 px` overflow), keyboard `Esc`/focus, `0` WCAG 2.1 A/AA `axe-core` violations, read-only viewer isolation, and `/routine/export` CSV parity.

## Approval record

- **13 December 2026, owner:** selected `"(Recommended) RB-02C / #33 (L3): Copy day/batch pattern & bulk move with validation preview (medium, builds on RB-02B revisions)"` for inspection and specification only. This authorizes T-01 (`6624c64`).
- **13 December 2026, owner:** `"Approve as recommended"`. D-1–D-5 in [spec.md](spec.md#owner-decisions) are approved as recommended, authorizing T-02–T-06 on `codex/rb-02c` (zero schema changes). Remote GitHub pushes, issue closure, local merge (T-07), and institutional database operations remain unauthorized.
- **13 December 2026, owner:** `"accept and also sync with github"`. Owner accepted delivery `4138fda` on `codex/rb-02c`, authorizing T-07 (recording acceptance, merging `codex/rb-02c` into `main`, fast-forward pushing `main` to `origin/main` including `RB-02B` and `RB-02C`, and updating `#33` and `#16`). Parent issue `#33` stays open for remaining `L5` slice; institutional database operations (`0022`–`0035`) remain separate and unauthorized.

## Tasks

- [x] T-01: Inspect Routine builder components, `actions.ts`, `time-grid.ts`, `conflicts.ts`, `room-lifecycle-transaction.ts`, `room-maintenance-transaction.ts`, `auth/index.ts`, `data.ts`, `meeting-revision.ts` and safety suites. Create `codex/rb-02c` from local `main` (`8c39a1f`) and propose `spec.md` (D-1–D-5, AC-01–AC-09), `plan.md`, `verification.md` and `mockups/index.html`. (`6624c64`)
- [x] T-02: Record and commit the owner's decisions on D-1–D-5 (`"Approve as recommended"`, 13 December 2026) and implementation approval before any code changes. (`afcb9e9`)
- [x] T-03: Implement pure module `src/lib/routine-bulk.ts` and domain unit suite `scripts/verify-routine-bulk.ts` (register in `scripts/verify-db-free.ts`, `test:domain`, `test:routine`). Covers AC-01. Depends on T-02. (`4ee5282`)
- [x] T-04: Implement `src/lib/routine-bulk-actions.ts` (`copyRoutinePatternAction`, `bulkMoveMeetingsAction`, `undoCopiedMeetingsAction`), wire `TermWriteProvider` / `useTermActions()`, and add both-adapter safety group `RB-02C` (including PostgreSQL concurrent races and audit-fault rollback). Covers AC-02–AC-06 and AC-09. Depends on T-03. (`9481d9a`)
- [x] T-05: Implement Routine builder selection mode (`grid.tsx`, `resource-grid.tsx`, `agenda.tsx`, `resource-agenda.tsx`), shared preview `<dialog>` (`bulk-dialog.tsx`), and `workbench.tsx` toolbar/selection-bar/Undo integration. Covers AC-05, AC-07 and AC-08. Depends on T-04. (`1670298`)
- [x] T-06: Run full verification on disposable synthetic data (`npx tsc --noEmit`, `npm run lint`, all 39 `npm run test:domain` scripts, default `npm run build`, 21 affected safety groups across PGlite and PostgreSQL 17.11, and `scripts/review-routine-bulk.ts --check` with visual inspection of 6 desktop/mobile captures, `0` axe violations, viewer isolation and CSV/snapshot parity) and record evidence plus owner review command in [verification.md](verification.md). Covers AC-01–AC-09. Depends on T-05. (`e98dd20`)
- [x] T-07: Owner accepted delivery (`"accept and also sync with github"`, 13 December 2026); recorded acceptance, merged `codex/rb-02c` into `main`, pushed `main` to `origin/main` (including `RB-02B` and `RB-02C`), and updated `#33` (stays open for `L5`) and `#16`. Depends on T-06 and owner acceptance.

## Verification and delivery

- Planning checks (T-01): relative links and heading anchors across edited docs, `git diff --check docs/`, and headless Edge render/overflow verification of `mockups/index.html` at `1440 px`, `390 px` and `320 px` with visual inspection. Zero application code or database commands run in T-01.
- Implementation verification (T-06): never touch institutional storage, never run `db:reset` on it, and never push remotely without owner instruction.

## Current checkpoint and exact handoff

- **Status:** **Accepted, merged into `main`, and synchronized with GitHub** (`"accept and also sync with github"`, 13 December 2026). Parent issue `#33` stays open for remaining `L5` slice (arrow-key grid navigation & keyboard shortcuts).
- **Branch / base:** `codex/rb-02c` (from local `main` `8c39a1f`) merged into `main` and pushed to `origin/main` alongside `RB-02B`. Completed checkpoints: T-01 (`6624c64`), T-02 (`afcb9e9`), T-03 (`4ee5282`), T-04 (`9481d9a`), T-05 (`1670298`), T-06 (`e98dd20`, `4138fda`), T-07 (acceptance record, merge into `main`, GitHub push and `#33`/`#16` updates). Three pre-existing unrelated unstaged working-tree edits (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) remain untouched and unstaged.
- **Next session handoff:** Start from `main`. The owner selects the next bounded item for inspection and specification only — such as the final remaining `RB-02 / #33` slice **`L5` (arrow-key grid navigation & keyboard shortcuts)**, an external-gate item (`AUTH-01 / #1`, `RUT-03 / #3`, `DEP-01 / #19`), or a separate backed-up, owner-approved institutional migration (`0022`–`0035`). Nothing new is authorized yet.
