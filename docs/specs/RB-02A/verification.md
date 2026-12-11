# RB-02A — Inspection and verification record

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · [Specification](spec.md) · [Implementation plan](plan.md) · [Workflow sketches](mockups/index.html)

Verified revision: Planning package (T-01) on `codex/rb-02a` from local `main` (`8b8f19b`) · 11 December 2026, Asia/Dhaka

## Inspection, 11 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/rb-02a` was created from local `main` (`8b8f19b`, merged `GOV-01B`). Three pre-existing unrelated working-tree changes (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) were inspected and preserved untouched (not staged or committed). No application code, schema or database was touched.
- **GitHub (read-only).** Issue #33 (`RB-02: Routine builder follow-ups`) was read with `gh issue view 33 --json number,title,state,body,comments`: open, zero comments, listing `L1` (teacher and room rows), `L3` (copy/bulk moves), `L4` (compare with published — already covered on `/publications` by `GOV-01A`), `L5` (keyboard grid navigation), and `L6` (concurrent edit warnings). No remote writes were made.
- **Inspected codebase seams:**
  - `src/app/(portal)/routine/page.tsx` and `src/lib/data.ts`: `getPortalData()` already returns all active-term meetings across HSC and Diploma, teachers, rooms, active-term external commitments, `maintenance` (`room_unavailability`), `timeGrid`, `windows`, `allocations`, `coverage`, and `analyzeSchedule` issues. No schema change or migration is needed. Observed two real baseline gaps addressed in `RB-02A`: (1) `groups[].teacherIds` reads only `coverage.teacherCodes` (scheduled meetings) rather than combining `data.allocations` for unscheduled groups; (2) `RoutinePage` does not yet pass `can(actor, "manage_routine")` to `RoutineWorkbench` for clean read-only rendering.
  - `src/lib/time-grid.ts` and `src/lib/time-grid-legacy.ts`: Saturday has incompatible overlapping stream patterns (HSC `9:30–10:45`, `10:45–12:00`, `12:00–1:15`, `2:30–3:45` vs Diploma `12:00–1:00`, `1:00–2:00`, `2:00–3:00`, `3:00–4:00`). Teacher and Room rows therefore require a cross-stream exact-minute timeline with non-overlapping sub-lanes rather than a single-stream period table.
  - `src/lib/routine-workbench.ts`, `src/lib/commitment-records.ts`, `src/lib/room-maintenance.ts`, `src/lib/room-records.ts`, `src/lib/teacher-records.ts`: `teacherAvailability`, `roomAvailability`, `roomFit`, `fitsForGroup`, `blocksTeacher`, `blocksRoom`, `maintenanceOverlap`, `isAssignable`, and `isPlaceholder` are all pure database-free helpers that `src/lib/routine-resource-projection.ts` can reuse directly for 100% conflict-engine parity.
  - `src/components/routine-workbench/*` (`workbench.tsx`, `grid.tsx`, `agenda.tsx`, `class-panel.tsx`, `attention.tsx`, `availability-picker.tsx`) and `tests/ux/routine-builder.spec.ts`: preserving `rows=batches` as the default URL/render path keeps all existing `UX-01` flows, `RoutineDocument` print, `/routine/export` CSV, `/routine/official`, and `/public/routine` intact.

## Acceptance evidence

All implementation acceptance criteria remain **Pending** until owner approval (T-02) and implementation/verification (T-03–T-06).

| Criterion | Status | Planned verification |
| --- | --- | --- |
| AC-01 | Pending | `verify-routine-resource-projection.ts` + compiled Edge URL/reload/mode-switch flow + Batch CSV/official parity check |
| AC-02 | Pending | `verify-routine-resource-projection.ts` (Saturday cross-stream, merged once, lane packing, off-grid, no-plan day) + compiled Edge inspection |
| AC-03 | Pending | Domain tests + compiled Edge inspection (teacher/room OD filtering, dated maintenance overlap, `UT`/unresolved/inactive badges, pinned unassigned rows) |
| AC-04 | Pending | Domain parity tests against `teacherAvailability`/`roomAvailability`/`roomFit` + compiled Edge filter & `Free during` checks |
| AC-05 | Pending | Compiled Edge edit/add/related-outline/Esc/Needs-attention/Where-does-it-fit/day-tab-drag/Undo flows + existing both-adapter action/audit safety groups |
| AC-06 | Pending | Both-adapter auth/privacy checks + compiled Edge read-only viewer & coordinator verification (zero private contact/PII leak) |
| AC-07 | Pending | Compiled Edge multi-viewport captures (`1440px`, `390px`, `320px`, `0 px` overflow) + keyboard + `axe-core` WCAG 2.1 A/AA (0 violations) |
| AC-08 | Pending | Native Edge A4 landscape PDF render/visual inspection for Teacher & Room print + unchanged Batch/CSV/published parity |
| AC-09 | Pending | `verify-db-free.ts`, `npx tsc --noEmit`, `npm run lint`, `npm run test:domain`, `npm run build` and affected PGlite + PostgreSQL 17.11 safety groups |

## Documentation and sketch checks (T-01)

- [x] Links and relative paths across `spec.md`, `plan.md`, `verification.md`, `mockups/index.html`, `PROJECT_BRIEF.md` and `LOCAL_DELIVERY_2026-10-26.md` verified (`0` broken links, `0` broken anchors).
- [x] `mockups/index.html` rendered and checked via headless Microsoft Edge (`@playwright/test` + `axe-core`) at `1440px`, `390px`, and `320px` (`0 px` horizontal page overflow and `0` axe WCAG 2.1 A/AA violations at all three widths; fixed an initial `320px` `scrollable-region-focusable` violation on the day segmented bar by allowing clean flex-wrap and wrapping the print table in a focusable scroll region) and rendered to A4 landscape PDF (`67,879` bytes).
- [x] `git diff --check` and staged diff reviewed: documentation and sketches only, zero application/schema/database changes, and pre-existing unrelated modified files untouched.

## Delivery and acceptance

- Branch: `codex/rb-02a` (base `8b8f19b`)
- Implementation approval: **Pending** (D-1–D-6)
- Owner acceptance: **Pending**
- Local merge: **Pending**
- GitHub synchronization / issue #33 status: Open as read on 11 December 2026; `#33` remains open after `RB-02A` for remaining `L3`/`L5`/`L6` slices, and remote updates are deferred until an agreed synchronization boundary.
