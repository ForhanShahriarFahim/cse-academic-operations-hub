# RB-02D — Inspection and verification record

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · [Specification](spec.md) · [Implementation plan](plan.md) · [Workflow sketches](mockups/index.html)

Status: T-01 planning inspection complete; implementation pending owner approval of D-1–D-5 · 17 December 2026, Asia/Dhaka

## Inspection findings, 17 December 2026 (Asia/Dhaka)

- **Git:** Branch `codex/rb-02d` was created from `main` (`99aa507`, after the accepted `RB-02C` merge and GitHub sync). Three pre-existing unrelated unstaged working-tree edits (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) were preserved untouched.
- **GitHub:** No GitHub read or write in this session. Issue `#33`'s `L5` scope comes from the 11 December 2026 read recorded in [RB-02A verification](../RB-02A/verification.md) and [UX-01 Amendment A](../UX-01/amendment-a-routine-builder.md#recommendations).
- **Code inspected:**
  - `src/components/routine-workbench/workbench.tsx`: confirmed `docked = useWide("(min-width: 1400px)")`, `Esc` currently only handled on `<aside onKeyDown>` (line 998), `previewMove`/`move` flow (`moveMeetingAction` with `RB-02B` `meetingRevisions` + `Undo`), `selectionMode` / `BulkRoutineDialog` (`RB-02C`), and `canManageRoutine` read-only gating.
  - `src/components/routine-workbench/grid.tsx`: confirmed native `<table>` with `rowCells` `colSpan`, `break-column` `<td aria-hidden="true">`, `Other departments` bookings row, `ClassCard` and `AddButton` all carrying default `tabIndex={0}` (32+ tab stops on a typical day), and `dropTarget` / `dropPreview` cell highlight pattern.
  - `src/components/routine-workbench/resource-grid.tsx`: confirmed `role="list"` / `role="listitem"` proportional exact-minute timeline with `TimelineMeetingCard`, `TimelineExternalCard`, `TimelineMaintenanceCard`, `Free during` preset, `Where does it fit?`, and free-gap buttons all in default tab order (80–150+ tab stops).
  - `src/components/routine-workbench/class-panel.tsx`: confirmed `headingRef` (`<h2 ref={headingRef} tabIndex={-1}>`) already exists across view-only, removed, and edit/new modes, `alertRef` already moves focus on stale conflict refusals, and `"Move to a free time"` (`#move-heading`) already provides the panel-based free-slot list.
  - `src/components/routine-workbench/agenda.tsx`, `attention.tsx`, `bulk-dialog.tsx`, `src/lib/routine-workbench.ts`, `src/app/(portal)/routine/page.tsx`, `scripts/verify-db-free.ts`, `package.json`, and `tests/ux/routine-builder.spec.ts`: confirmed exact accessible name and role contracts (`getByRole("row")`, `ClassCard` `^${code},`, `AddButton` `/Add a class to /`, `Esc` focus return) so `RB-02D` preserves them without breaking existing UX tests.
- **No database or application commands executed during T-01.** Institutional PGlite storage was never opened.

## Planning verification (T-01)

- Relative links and heading anchors across `docs/specs/RB-02D/*`, `docs/PROJECT_BRIEF.md`, and `docs/plans/LOCAL_DELIVERY_2026-10-26.md`: **Passed** (`0` broken links or anchors).
- `git diff --check docs/`: **Passed** (`0` whitespace issues).
- Static mockup `docs/specs/RB-02D/mockups/index.html` rendered in headless Edge at `1440 px`, `390 px`, and `320 px`: **Passed** (`0 px` horizontal overflow at all three widths, `0` `axe-core` WCAG 2.1 A/AA violations after fixing origin-card contrast, `[✓]` flex-shrink wrapping, and scrollable region `tabindex="0"` attributes; renders visually inspected).

## Implementation verification (pending T-02 approval)

| Criterion | Status | Planned verification |
| --- | --- | --- |
| **AC-01** | Pending | `scripts/verify-db-free.ts` and `scripts/verify-routine-keyboard.ts` (`test:domain`, `test:routine`). |
| **AC-02** | Pending | `scripts/review-routine-keyboard.ts --check` (`1440 px` roving `tabIndex` & arrow-key focus assertions across `Batches`, `Teachers`, `Rooms`). |
| **AC-03** | Pending | `scripts/review-routine-keyboard.ts --check` (`Enter` -> `ClassPanel` heading focus -> `Esc` focus return). |
| **AC-04** | Pending | `scripts/review-routine-keyboard.ts --check` (`M` Keyboard Move same-day/cross-day, `Enter` + `Ctrl+Z`, two-coordinator stale `M` refusal, `Teachers` `M` -> `#move-heading`). |
| **AC-05** | Pending | `scripts/review-routine-keyboard.ts --check` (all global shortcuts, input/dialog suppression, WCAG 2.1.4 single-key toggle). |
| **AC-06** | Pending | `scripts/review-routine-keyboard.ts --check` (read-only viewer grid navigation + edit-shortcut inertness & omission from `?`). |
| **AC-07** | Pending | `scripts/review-routine-keyboard.ts --check` (`0 px` overflow at `1440`/`390`/`320 px`, `0` axe WCAG 2.1 A/AA violations, CSV parity). |
| **AC-08** | Pending | `npx tsc --noEmit`, `npm run lint`, all `npm run test:domain` scripts, default `npm run build`, and affected both-adapter safety groups (PGlite + PostgreSQL 17.11) on disposable data. |
