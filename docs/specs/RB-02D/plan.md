# RB-02D — Implementation plan

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · Accepted and merged locally · 17 December 2026, Asia/Dhaka

Branch `codex/rb-02d` from `main` at `99aa507`. [Specification and decisions](spec.md) · [Inspection record](verification.md) · [Workflow sketches](mockups/index.html)

## Inspection and proposed approach

- **No schema changes and no new server actions.** All mutations go through existing `moveMeetingAction`, `updateMeetingAction`, `deleteMeetingAction`, `copyRoutinePatternAction`, `bulkMoveMeetingsAction`, and `undoCopiedMeetingsAction`. `MeetingView`, publication snapshots/fingerprints, `/routine/export` CSV, `/routine/official`, `/public/routine`, and `Week` view stay untouched.
- **Pure module `src/lib/routine-keyboard.ts`** (registered in `scripts/verify-db-free.ts`; tested by `scripts/verify-routine-keyboard.ts`, wired into `test:domain` and `test:routine`):
  - `BatchNavItem`, `navigateBatchGrid` and `resolveActiveBatchKey` (2D navigation across `rowCells` slot spans, stacked clash cards, column affinity `preferredSlot`, unplanned/empty row skipping, `Home`/`End`, `Ctrl/Meta+Home`/`End`, edge clamping).
  - `ResourceNavItem`, `navigateResourceGrid` and `resolveActiveResourceKey` (chronological timeline traversal across `TimelineMeetingCard`, `TimelineExternalCard`, `TimelineMaintenanceCard`, preset/fit/free-gap add buttons, overlapping conflict lanes, vertical midpoint time affinity `preferredMinute`, `Home`/`End`, `Ctrl/Meta+Home`/`End`, edge clamping).
  - `KeyboardMoveState`, `startKeyboardMove`, `stepKeyboardMoveSlot`, `stepKeyboardMoveDay` (pure state transitions for `M` inline move on `Batches` rows, reusing `daysFor` and `periodsFor` from `src/lib/time-grid.ts` for cross-day period-position / nearest-slot mapping).
  - `isEditableTarget`, `resolveWorkbenchShortcut` and `WORKBENCH_SHORTCUTS` (declarative shortcut catalog for both the runtime dispatcher and the `?` Shortcuts `<dialog>`, enforcing editable/dialog suppression, `canManageRoutine` gating, `view=day` gating, WCAG 2.1.4 `singleKeyEnabled` toggle, and safe `Ctrl/Cmd+Z` guard).
- **Grid roving `tabindex` & arrow-key handling (`grid.tsx` and `resource-grid.tsx`):**
  - `RoutineGrid`: collect rendered `BatchNavItem[]` from `group.rows` and `rowCells`, track `activeKey` + `preferredSlotRef` + element map `Map<string, HTMLElement>`, render `tabIndex={activeKey === item.key ? 0 : -1}` on every `ClassCard` and `AddButton`, handle `onKeyDown` for arrow/`Home`/`End`/`Ctrl+Home`/`Ctrl+End` and `M` (when focused on a `ClassCard` and `canManage && !selectionMode`), plus `onKeyDown` on `.table-region` to jump focus to the active cell on `ArrowDown`/`ArrowRight`. Also highlight the active Keyboard Move target cell with the existing `dropTarget`/`dropPreview` styling and clear `Press Enter to move here` / blocker banner.
  - `ResourceGrid`: collect rendered `ResourceNavItem[]` per visible row in chronological (`start`, `lane`) order across meetings, externals, maintenance, presets, fits, and free gaps; apply roving `tabindex` (`0`/`-1`), `onKeyDown` arrow/`Home`/`End`/`Ctrl+Home`/`Ctrl+End`, and `M` on `TimelineMeetingCard` (delegating to `onKeyboardMoveResource(meeting, trigger)` which opens `ClassPanel` focused on `#move-heading`).
- **Workbench shortcuts, Keyboard Move bar, `ClassPanel` focus & Shortcuts dialog (`workbench.tsx`, `class-panel.tsx`, `shortcuts-dialog.tsx`):**
  - `shortcuts-dialog.tsx`: native `<dialog>` listing `Grid navigation`, `View & jump`, and (when `canManageRoutine`) `Editing & bulk actions`, plus the persisted WCAG 2.1.4 **"Enable single-key shortcuts"** checkbox (`localStorage` key `routine-builder.single-key-shortcuts`, safe `try/catch`). Responsive at `1440`/`390`/`320 px`, `.no-print`, `Esc` focus return.
  - `class-panel.tsx`: add optional `initialFocus?: "heading" | "move"` prop so mounting `ClassPanel` focuses `headingRef` (or `#move-heading` `tabIndex={-1}` when launched via `M` from `Teachers`/`Rooms`) unless a stale conflict alert is already focused; preserve `tests/ux/routine-builder.spec.ts` selectors and `Esc` focus return.
  - `workbench.tsx`:
    - Add `findInputRef`, `attentionHeadingRef`, `shortcutsTriggerRef`, `shortcutsOpen`, `singleKeyEnabled`, `keyboardMove` state, and a polite `sr-only` `aria-live="polite"` announcer (`liveAnnouncement`).
    - Render compact **Shortcuts (`?`)** button in the `view=day` toolbar (`.no-print`).
    - Render compact **Keyboard move** status region above the grid when `keyboardMove` is active (`role="region" aria-label="Keyboard move"`), with target summary, live fit/blocker status, `Move here`, and `Cancel` buttons (`.no-print`).
    - Attach one clean `window` `keydown` listener (scoped to `selection.view === "day"`) delegating to `resolveWorkbenchShortcut` and handling Keyboard Move (`ArrowLeft`/`ArrowRight`/`[`/`]`/`Enter`/`Space`/`Esc`) and layered `Esc` dismissal cleanly.
    - On `Find` input `Esc`: clear non-empty query first; if empty, blur/focus active grid element.
    - Consult installed Next.js 16 guides in `node_modules/next/dist/docs/` before modifying client components / router calls (T-03–T-04).
- **Compiled Edge review script `scripts/review-routine-keyboard.ts`** (`--check` / `--serve`):
  - Two coordinators (`FSF`, `MHR`) + read-only viewer on disposable PostgreSQL 17.11; verifies roving `tabindex` (`1` tab stop per grid across `Batches`, `Teachers`, and `Rooms`), 2D arrow-key + `Home`/`End` + `Ctrl+Home`/`Ctrl+End` focus assertions, stacked clash cell traversal, docked `ClassPanel` `Enter` → focus-on-heading → `Esc` focus-return, `M` Keyboard Move (same-day blocked + free preview, cross-day `[`/`]`, `Enter` commit, `Ctrl+Z` Undo, and two-coordinator stale `M` refusal), `Teachers` `M` → `#move-heading`, global shortcuts (`/` Find + `Esc` clear, `[`/`]`, `1`/`2`/`3`, `W`, `A`, `S` + `Space` + `M` bulk move dialog, `C` copy dialog, `?` Shortcuts dialog + WCAG 2.1.4 single-key toggle off/on), read-only viewer isolation (`M`/`S`/`C`/`Ctrl+Z` inert and omitted from `?`), `0 px` horizontal overflow at `1440`/`390`/`320 px`, `0` WCAG 2.1 A/AA `axe-core` violations, and `/routine/export` CSV parity.

## Approval record

- **17 December 2026, owner:** `"Go for the next task."` Following the `RB-02C` handoff from `main`, the final remaining slice of `#33` is `RB-02D / #33 (L5)` (arrow-key grid navigation and keyboard shortcuts). This authorizes T-01 (inspection and specification only) on `codex/rb-02d` (`d0d6db1`).
- **17 December 2026, owner:** `"Approve as recommended"`. D-1–D-5 in [spec.md](spec.md#owner-decisions) are approved as recommended, authorizing T-02–T-05 on `codex/rb-02d` (zero schema changes and zero new server actions). Local merge (T-06), remote GitHub push, `#33` closure, and institutional database operations remain unauthorized until delivery inspection and acceptance.
- **17 December 2026, owner:** `"accept"`. Owner accepted delivery `84b7915` on `codex/rb-02d`, authorizing T-06 (recording acceptance and merging `codex/rb-02d` into local `main`). Issue `#33` is complete locally and closes at the next owner-requested GitHub synchronization; no remote push or institutional database operation (`0022`–`0035`) is authorized.

## Tasks

- [x] T-01: Inspect `workbench.tsx`, `grid.tsx`, `resource-grid.tsx`, `class-panel.tsx`, `agenda.tsx`, `attention.tsx`, `routine-workbench.ts`, and `tests/ux/routine-builder.spec.ts`. Create `codex/rb-02d` from `main` (`99aa507`) and propose `spec.md` (D-1–D-5, AC-01–AC-08), `plan.md`, `verification.md`, and `mockups/index.html`. (`d0d6db1`)
- [x] T-02: Record and commit the owner's decisions on D-1–D-5 (`"Approve as recommended"`, 17 December 2026) and implementation approval before any code changes. (`6a2bbba`)
- [x] T-03: Implement pure module `src/lib/routine-keyboard.ts` and domain unit suite `scripts/verify-routine-keyboard.ts` (register in `scripts/verify-db-free.ts`, `test:domain`, `test:routine`). Covers AC-01. Depends on T-02. (`fb6c7f1`)
- [x] T-04: Implement roving `tabindex`, arrow-key navigation, Keyboard Move mode (`M`), docked `ClassPanel` focus-on-open, workbench shortcuts, polite live announcer, and `shortcuts-dialog.tsx` (`grid.tsx`, `resource-grid.tsx`, `class-panel.tsx`, `attention.tsx`, `workbench.tsx`). Covers AC-02–AC-07. Depends on T-03. (`d66455d`)
- [x] T-05: Add compiled Edge review script `scripts/review-routine-keyboard.ts` (`--check` / `--serve`), run full verification on disposable synthetic data (`npx tsc --noEmit`, `npm run lint`, all 40 `npm run test:domain` scripts, default `npm run build`, 13 affected safety groups across PGlite and PostgreSQL 17.11, and `scripts/review-routine-keyboard.ts --check` with visual inspection of 7 desktop/mobile captures, `0` axe violations, viewer isolation, and CSV parity) and record evidence plus owner review command in [verification.md](verification.md). Covers AC-01–AC-08. Depends on T-04. (`84b7915`)
- [x] T-06: Owner accepted delivery (`"accept"`, 17 December 2026); recorded acceptance and merged `codex/rb-02d` into local `main` (completing `#33` locally; GitHub push and `#33` closure await owner-requested synchronization). Depends on T-05 and owner acceptance.

## Verification and delivery

- Planning checks (T-01): relative links and heading anchors across edited docs, `git diff --check docs/`, and headless Edge render/overflow verification of `mockups/index.html` at `1440 px`, `390 px`, and `320 px` with visual inspection. Zero application code or database commands run in T-01.
- Implementation verification (T-05): never touch institutional storage, never run `db:reset` on it, and never push remotely without owner instruction.

## Current checkpoint and exact handoff

- **Status:** **Accepted, merged into `main` (`5cad846`), pushed to GitHub, and `#33` closed as completed** on 17 December 2026 (with `#16` updated).
- **Branch / base:** `codex/rb-02d` (from `main` `99aa507`) merged into `main` (`5cad846`) and pushed to `origin/main`. Completed checkpoints: T-01 (`d0d6db1`), T-02 (`6a2bbba`), T-03 (`fb6c7f1`), T-04 (`d66455d`), T-05 (`84b7915`), T-06 (`d8671a2` / merge `5cad846`), and GitHub sync (`#33` closed, `#16` updated). Three pre-existing unrelated unstaged working-tree edits (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) remain untouched and unstaged.
- **Next session handoff:** Start from local `main`. All numbered local delivery rows and all `#33` (`RB-02`) slices are complete locally. The owner selects the next action — such as an owner-requested GitHub synchronization (pushing `RB-02D` and closing `#33` + updating `#16`), an external-gate item (`AUTH-01 / #1`, `RUT-03 / #3`, `DEP-01 / #19`), a separate backed-up, owner-approved institutional migration (`0022`–`0035`), or a newly scoped improvement — with inspection and specification only. Nothing new is authorized yet.
