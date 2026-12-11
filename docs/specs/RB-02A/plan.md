# RB-02A — Implementation plan

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · Accepted and merged locally · 11 December 2026, Asia/Dhaka

Branch `codex/rb-02a` from local `main` at `8b8f19b`. [Specification and decisions](spec.md) · [Inspection record](verification.md) · [Workflow sketches](mockups/index.html)

## Inspection and proposed approach

- **Zero schema changes, zero migrations, zero new server actions.**
  - `getPortalData()` already returns all active-term meetings (both HSC and Diploma), teachers (with `status`, `homeDepartmentCode`, `designation`), rooms (with `roomType`, `capabilities`, `capacity`, `owningDepartmentCode`, `isActive`), active-term external commitments (with `effectiveFrom`/`effectiveTo`), active-term room maintenance (`MaintenanceContext`), `timeGrid`, `windows`, `allocations`, `coverage` and `analyzeSchedule` issues.
  - All mutations continue to flow through the existing audited, room-locked, `manage_routine`-guarded Server Actions (`createMeetingAction`, `updateMeetingAction`, `moveMeetingAction`, `deleteMeetingAction`) via `TermWriteProvider`.
  - Before writing application code, consult installed Next.js 16 guides in `node_modules/next/dist/docs/` for async `searchParams`, Server/Client boundaries and `useRouter().replace`.
- **Pure database-free projection module (`src/lib/routine-resource-projection.ts`).**
  - Register in `scripts/verify-db-free.ts` (must never load `src/db/index.ts`).
  - Implement:
    - `BuilderRowMode` (`"batches" | "teachers" | "rooms"`) and `parseBuilderRowMode(params, view)` (keeping `parseRoutineSelection` in `src/lib/routine-projection.ts` untouched for `/routine/export`, `/public/routine` and `verify-routine-projection.ts`).
    - `resourceDays(grid, meetings, externals)` (ordered union of active teaching days across both streams plus any day with classes/blocking OD) and `resourceBlockersByDay(issues, days)`.
    - `dayPeriodPresets(grid, day)` (distinct period bands across all patterns active on `day`, labeled by stream(s), for the `Free during` picker).
    - `commonBlockingBreaks(grid, day)` (breaks shared by every active pattern on `day`, such as Friday Jumu'ah, without falsifying Saturday's mixed stream schedules).
    - `assignLanes(items)` (deterministic half-open `[start, end)` interval lane packing).
    - `computeFreeGaps(axis, busyIntervals, commonBreaks, dayPresets)` (contiguous free intervals and snap-to-period add defaults).
    - `projectTeacherRows(...)` and `projectRoomRows(...)` (canonical once-per-resource merged meetings, co-teacher/multi-room attribution, teacher- vs room-blocking OD rules via `blocksTeacher`/`blocksRoom`, active-term weekday-matching maintenance via `maintenanceOverlap`, `UT`/unresolved/inactive badges, pinned `No teacher assigned` / `No room assigned` rows, daily class/minute/clash summaries).
    - `filterResourceRows(...)` (scope, department, room type/capability, text search, and `Free during` using shared `teacherAvailability` / `roomAvailability` + `roomFit` so screen and conflict engine always agree).
    - `resourceFitsForGroup(...)` (maps `fitsForGroup` across the group's own `periodsFor` onto teacher row IDs or suitable room row IDs for `"Where does it fit?"`).
  - Add comprehensive domain unit tests in `scripts/verify-routine-resource-projection.ts` and wire into `npm run test:domain` and `npm run test:routine`.
- **Server page seam (`src/app/(portal)/routine/page.tsx`).**
  - Parse `rows` mode via `parseBuilderRowMode` alongside `parseRoutineSelection`.
  - Compute `canManageRoutine = await can(actor, "manage_routine")` on the server and pass it to `RoutineWorkbench`.
  - Enrich `groups[].teacherIds` with teachers from `data.allocations` (in addition to `coverage.teacherCodes`) so unscheduled allocated groups appear first when adding from a teacher row and work in `"Where does it fit?"`.
  - Keep zero private contacts (`phone`, `email`) in serialized workbench props.
- **Workbench & UI components (`src/components/routine-workbench/`).**
  - Update `workbench.tsx`: add `Rows` segmented switcher (`Batches` | `Teachers` | `Rooms`), cross-stream day tabs and blocker counts in resource modes, mode-specific filters (`Scope`, `Department` / `Type & capability`, `Free during`, row-filtering `Find`), cross-stream `dayIssues`/`unplaced` for `AttentionList`, extended `related` highlights (same teacher, room, or batch), read-only enforcement when `!canManageRoutine`, and `RoutineExportMenu` CSV label clarity.
  - Add `resource-grid.tsx`: desktop exact-minute timeline grid (`hidden lg:block`), sticky left resource header column, sticky clock ruler with 30-min hairlines, optional `Free during` highlighted band, shared blocking-break hatching, lane-packed class/OD/maintenance cards, clickable free-gap `+ Add` buttons (when `canManageRoutine` and active/assignable), fit highlights, and plain-language legend + `/routine/changes/free` link.
  - Add `resource-agenda.tsx`: mobile/narrow (`lg:hidden`) stacked `<details>` agenda per teacher/room with 0 px overflow at `390px` and `320px`, clash auto-open, chronological classes/OD/maintenance, free-windows summary, and `+ Add a class` button.
  - Add `resource-print.tsx`: `print-only` A4 landscape `DRAFT — NOT OFFICIAL` document for Teacher/Room day view built from the exact same `ResourceDayProjection` and active filters (with repeating `<thead>`, Asia/Dhaka timestamp, active filter summary, and zero interactive UI).
  - Update `class-panel.tsx`: extend `PanelMode` `"new"` variant to support `{ kind: "new"; day: number; start: number; end: number; batchId?: number; presetTeacherId?: number; presetRoomId?: number; groupId?: number }`, add read-only inspection view when `!canManageRoutine`, and keep all existing Batch-mode creation/editing/move/delete/Undo flows unchanged.
  - Update `attention.tsx`: accept cross-stream context label (`"across HSC and Diploma"`) when in Teacher/Room mode.

## Approval record

- **11 December 2026, owner:** Selected `RB-02 / #33 (L1) — Routine builder teacher & room rows view (inspect & specify)` as the next bounded item from local `main` (`8b8f19b`). Authorizes T-01 (`7c7c429`).
- **11 December 2026, owner:** `"Approve as recommended"`. D-1–D-6 in [spec.md](spec.md#owner-decisions) are approved as recommended, authorizing T-02–T-06 on `codex/rb-02a`. Remote GitHub pushes, issue closure, and institutional database operations remain unauthorized.
- **11 December 2026, owner:** `"accept"`. Owner accepted delivery `28f7316` on `codex/rb-02a`, authorizing T-07 (recording acceptance and merging into local `main`). Parent issue #33 stays open for remaining `L3`/`L5`/`L6` slices; remote GitHub push/sync and institutional database operations remain separate and unauthorized.

## Tasks

- [x] T-01 — Inspect issue #33, routine builder components, `time-grid`, `routine-projection`, `routine-workbench`, `room-maintenance`, `commitment-records`, `data.ts`, `auth/policy.ts` and UX tests. Create `codex/rb-02a` and propose `spec.md` (D-1–D-6, AC-01–AC-09), `plan.md`, `verification.md` and `mockups/index.html`. (`7c7c429`)
- [x] T-02 — Record and commit the owner's decisions on D-1–D-6 and implementation approval before any code changes.
- [x] T-03 — Implement pure DB-free `src/lib/routine-resource-projection.ts` (register in `scripts/verify-db-free.ts`) and unit suite `scripts/verify-routine-resource-projection.ts` (wire into `test:domain` and `test:routine`). Covers AC-01, AC-02, AC-03, AC-04, AC-09. Depends on T-02. (`10d759c`)
- [x] T-04 — Wire `src/app/(portal)/routine/page.tsx` (`rows` parsing, `canManageRoutine`, allocated `teacherIds`) and extend `class-panel.tsx` (teacher/room prefilled `new` mode + read-only view) and `attention.tsx` (cross-stream day issues & unplaced groups). Covers AC-01, AC-05, AC-06. Depends on T-03. (`aa252fe`)
- [x] T-05 — Build `resource-grid.tsx`, `resource-agenda.tsx`, `resource-print.tsx`, and integrate the `Rows` switcher, cross-stream day tabs, filters, `Free during`, fit highlights, related highlights, and print/export wiring in `workbench.tsx`. Covers AC-01–AC-08. Depends on T-04. (`aa252fe`)
- [x] T-06 — Verify on disposable synthetic data:
  - `npx tsc --noEmit`, `npm run lint`, `npm run test:domain` (all 35 scripts), default Turbopack `npm run build`;
  - 13 affected safety groups on both PGlite and PostgreSQL 17.11 (`T-01`, `T-03`, `T-04`, `AUTH-02`, `ROM-01C`, `OD-01A`, `GOV-01A`, `TCH-01`; remaining 71 untouched older groups disclosed);
  - compiled Edge review (`scripts/review-routine-rows.ts --check`) across `1440px`, `390px`, and `320px` for coordinator (`manage_routine`) and read-only viewer roles, covering Saturday cross-stream overlap, OD/maintenance/UT/unassigned rows, `Free during`, edit/add/delete, `Batches` CSV parity, A4 landscape print PDFs, keyboard/Esc focus, zero private contact leaks, and `axe-core` WCAG 2.1 A/AA (`0` violations);
  - recorded full evidence and runnable owner review command in [verification.md](verification.md). Covers AC-01–AC-09. Depends on T-05. (`28f7316`)
- [x] T-07 — Obtain owner delivery acceptance (`"accept"`, 11 December 2026), record acceptance, and merge `codex/rb-02a` into local `main` (keep parent issue #33 open for remaining `L3`/`L5`/`L6` slices; no remote push). Depends on T-06.

## Verification and delivery

- Planning verification (T-01): relative link/anchor check across all planning docs, static HTML/CSS inspection and headless Edge visual render check of `mockups/index.html` at `1440px`, `390px`, `320px` and A4 landscape print, plus `git diff --check`. No app code or database commands run in T-01.
- Final implementation checks (T-06): `npx tsc --noEmit`, `npm run lint`, `npm run test:domain`, `npm run build`, relevant both-adapter safety groups (PGlite + PostgreSQL 17.11 via `SAFE01_PG_BIN`), and a guarded synthetic compiled Edge review script (`--serve`) for owner inspection. Never touch institutional storage or push without authorization.

## Current checkpoint and exact handoff

- **Status:** **Accepted and merged locally** (`"accept"`, 11 December 2026). Parent issue #33 stays open for remaining `L3`/`L5`/`L6` slices; nothing is pushed.
- **Branch / base:** `codex/rb-02a` (from local `main` `8b8f19b`) merged into local `main`. Three pre-existing unrelated unstaged working-tree edits (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) remain untouched and unstaged.
- **Completed tasks:** T-01 (`7c7c429`), T-02 (`668ce21`), T-03 (`10d759c`), T-04 & T-05 (`aa252fe`), T-06 (`28f7316`), T-07 (this acceptance record and local merge into `main`).
- **Next session handoff:** Start from local `main`. The owner selects the next bounded item for inspection and specification only (for example: remaining `CAL-01 / #38` scope such as term copy/CSV/expected class counts/optional day swaps, another individually scoped `RB-02 / #33` slice such as `L3` copy/bulk move, `L5` keyboard grid navigation, or `L6` concurrent-edit warnings, an external-gate item `AUTH-01 / #1`, `RUT-03 / #3`, `DEP-01 / #19`, or an owner-requested GitHub synchronization / backed-up institutional migration `0022`–`0033`). Nothing new is authorized yet.
