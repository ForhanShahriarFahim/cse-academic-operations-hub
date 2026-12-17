# RB-02D — Arrow-key grid navigation and keyboard shortcuts

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · Accepted and merged locally · 17 December 2026, Asia/Dhaka

[Implementation plan](plan.md) · [Inspection record](verification.md) · [Desktop and phone sketches](mockups/index.html) · Parent amendment: [UX-01 Amendment A](../UX-01/amendment-a-routine-builder.md#recommendations) (`L5`) · Previous slices: [RB-02A](../RB-02A/spec.md), [RB-02B](../RB-02B/spec.md), [RB-02C](../RB-02C/spec.md) · Delivery sequence: [RB-02 / #33](../../plans/LOCAL_DELIVERY_2026-10-26.md)

**RB-02D** is the fourth and final independently scoped slice of issue #33 (`L5`: arrow-key grid navigation and keyboard shortcuts). Today, the Routine builder grids expose every class card, add button, OD booking, maintenance block and free gap as a separate `Tab` stop — forcing 30–150+ `Tab` presses to move past a grid on desktop — with no arrow-key traversal, no inline keyboard move on the grid, no docked-panel focus-on-open, and no keyboard shortcuts or help reference. RB-02D adds roving-`tabindex` 2D arrow-key navigation across `Batches`, `Teachers`, and `Rooms` day grids, inline conflict-checked Keyboard Move mode (`M`), zero-conflict workbench shortcuts with a WCAG 2.1.4 single-key toggle, docked `ClassPanel` focus-on-open, and a responsive `?` Keyboard Shortcuts `<dialog>` — with zero schema changes and zero new server actions. Completing RB-02D completes #33 locally.

## Problem and inspected baseline

Inspected on branch `codex/rb-02d` from `main` (`99aa507`, after the RB-02C merge and push). Issue #33's `L5` scope comes from the 11 December 2026 read recorded in [RB-02A verification](../RB-02A/verification.md) and from [UX-01 Amendment A](../UX-01/amendment-a-routine-builder.md#recommendations) (`L5`: "Arrow-key grid navigation and keyboard shortcuts — Better designed together with L2"); GitHub was not re-read because nothing indicates `#33` changed after the 13 December update.

- **Excessive `Tab` stops across all three grids.** In `src/components/routine-workbench/grid.tsx`, every `<ClassCard>` and empty-slot `<AddButton>` sits in the default tab order (32+ tab stops on an 8-batch × 4-period day). In `src/components/routine-workbench/resource-grid.tsx`, every `TimelineMeetingCard`, `TimelineExternalCard`, `TimelineMaintenanceCard`, `Free during` preset button, `Where does it fit?` band, and free-gap button sits in the default tab order (80–150+ tab stops across 42 teachers or 25+ rooms). Reaching the docked side panel (`<aside>`) or footer by keyboard requires tabbing through the entire grid.
- **No arrow-key movement across rows, columns, spans, or timeline lanes.** Coordinators cannot step horizontally through periods/timeline items or vertically across batches, teachers, or rooms with arrow keys, nor jump to row/grid boundaries with `Home`/`End` or `Ctrl+Home`/`Ctrl+End`. Real schedule layouts also include multi-slot `colSpan` cells (`rowCells` in `src/lib/routine-workbench.ts`), stacked clashing cards inside one cell (`cell.meetings.length > 1`), unplanned rows (`No classes planned` with zero buttons), read-only sparse rows (empty cells have no `AddButton` when `!canManage`), multiple period groups stacked on one day (`dayView.groups.length > 1`), and overlapping conflict lanes on `ResourceGrid`.
- **Docked `ClassPanel` does not move focus on open.** In `src/components/routine-workbench/workbench.tsx:998`, `Esc` closes the docked `<aside>` (`>= 1400 px`) only when focus is already inside `<aside>`. Clicking or pressing `Enter` on a class card opens `ClassPanel` (which already renders `<h2 ref={headingRef} tabIndex={-1}>`), yet focus stays on the grid button — so pressing `Tab` steps to the next grid cell instead of the editor form, and pressing `Esc` immediately after opening a class does nothing in docked mode.
- **No grid-level keyboard move pairing with `L2` drag-and-drop.** Pointer drag-and-drop moves a class to another slot in its batch row or to another day tab with live `previewMove` feedback (`workbench.tsx:392`). The existing keyboard alternative (`Move to a free time` inside `ClassPanel`) requires opening the panel, scrolling to the bottom, and scanning a flat list of up to 18 free slots — without seeing occupied/blocked slots in context on the grid.
- **No quick keyboard shortcuts or shortcut help.** Jumping to `Find`, stepping between days, switching between `Batches`/`Teachers`/`Rooms`, toggling `Show warnings`, opening `Needs attention`, triggering `Copy classes` or `Select to move` (`RB-02C`), or undoing the last change requires moving focus back to the toolbar or notice banner every time.
- **Existing tests and contracts to preserve.** `tests/ux/routine-builder.spec.ts` relies on native `<table>`/`<tr>` row roles (`getByRole("row", { name: /HSC-22B/ })`), `ClassCard` `aria-label` starting with `${courseCode},`, `AddButton` `aria-label` matching `/Add a class to /`, `"Move to a free time"` heading in `ClassPanel`, and `Esc` closing `ClassPanel` and restoring focus to the triggering card. Keeping native `<table>` (`RoutineGrid`) and `role="list"` (`ResourceGrid`) with roving `tabindex` preserves every existing selector and avoids brittle ARIA `role="grid"` mismatches with `aria-hidden` break columns and `colSpan`.
- **Zero schema or server-action changes needed.** All mutations continue to run through existing `moveMeetingAction`, `updateMeetingAction`, `deleteMeetingAction`, `copyRoutinePatternAction`, `bulkMoveMeetingsAction`, and `undoCopiedMeetingsAction`, retaining `RB-02B` optimistic revisions, `RB-02C` bulk atomicity, `BUG-27` attendance guards, `T-03` active-term isolation, `T-04` audit atomicity, and `manage_routine` server authorization.
- **Dependencies.** `UX-01` (#18), `RUT-04` (#34), `RB-02A` (`L1`), `RB-02B` (`L6`), and `RB-02C` (`L3`) are merged on `main`. No external gate blocks RB-02D.

## Outcome and scope

- **Outcome:** On `/routine` (`view=day`), coordinators and read-only viewers can traverse the `Batches`, `Teachers`, and `Rooms` desktop grids smoothly with arrow keys (one `Tab` stop per grid), jump across days/views/search/attention with safe keyboard shortcuts, open a `?` Keyboard Shortcuts reference dialog (with a WCAG 2.1.4 single-key toggle), edit classes with immediate panel focus and `Esc` focus return, and — for coordinators (`canManageRoutine`) — move classes directly on the grid via inline Keyboard Move mode (`M`) with live conflict preview and `Undo`.
- **Included:**
  - Pure, database-free navigation and shortcut engine `src/lib/routine-keyboard.ts` (registered in `scripts/verify-db-free.ts`) with comprehensive unit tests in `scripts/verify-routine-keyboard.ts` (wired into `test:domain` and `test:routine`).
  - Roving `tabindex` and 2D arrow-key navigation in `RoutineGrid` (`Batches`) and `ResourceGrid` (`Teachers`, `Rooms`), handling `colSpan`, stacked clash cards, overlapping timeline lanes, unplanned/empty rows, read-only sparse grids, multiple period groups, and selection mode (`RB-02C`).
  - Inline **Keyboard move mode (`M`)** on `Batches` day rows (same-day `ArrowLeft`/`ArrowRight` slot stepping, cross-day `[`/`]` day switching with period-position / nearest-slot alignment, live `previewMove` visual + screen-reader status banner, `Enter`/`Space` commit through `moveMeetingAction` with `RB-02B` revision check and `Undo`, `Esc` cancel), plus `M` jumping to **Move to a free time** in `ClassPanel` from `Teachers`/`Rooms`, and `M` opening **Move selected…** while in `Select to move` mode with `>= 1` class selected.
  - Safe global workbench shortcuts (`view=day`), polite `aria-live="polite"` keyboard status announcer, docked `ClassPanel` focus-on-open (`headingRef` or `#move-heading`), workbench-level `Esc` dismiss hierarchy, and a responsive **Keyboard shortcuts (`?`)** toolbar button & `<dialog>` (`shortcuts-dialog.tsx`) with a persisted **"Enable single-key shortcuts"** checkbox (WCAG 2.1 SC 2.1.4).
  - Compiled Edge keyboard, accessibility, read-only viewer, two-coordinator stale-keyboard-move, desktop/mobile (`1440`/`390`/`320 px`) and CSV parity review script `scripts/review-routine-keyboard.ts`.
- **Excluded (deferred or unchanged):**
  - Database schema changes, migrations, or new Server Actions (none needed).
  - Arrow-key editing on `View = Week` (Week view is a read-only printable document; only `?` help and `/` are unnecessary there, keeping `Week` view unchanged).
  - Custom per-user key remapping / saved profiles beyond the local browser single-key toggle.
  - Cross-row drag or keyboard reassignment (changing a class's teacher or room by moving between resource rows; continues to use `ClassPanel`).
  - Changes to `MeetingView`, publication snapshots/fingerprints, `/routine/export` CSV, `/routine/official`, `/public/routine`, A4 print layouts (all keyboard hints/bars/dialogs carry `no-print`), dated class changes (`RUT-05`), or attendance.
  - Applying pending migrations (`0022`–`0035`) to the institutional database.

## Required behavior

### Roving `tabindex` and arrow-key navigation (D-2)

- **Single `Tab` stop per grid:**
  - Each `RoutineGrid` table (one per period group on the day) and each `ResourceGrid` maintains exactly **one** interactive descendant with `tabIndex={0}` (the active roving item); every other interactive button/link inside that grid uses `tabIndex={-1}`.
  - Clicking or focusing any interactive item inside a grid updates the grid's active roving key to that item.
  - If the active item disappears after a save, move, delete, filter change, or toggling `Select to move` mode (which hides `+ Add class` buttons), `resolveActiveKey` immediately promotes the nearest surviving item in the same row/slot (or the first focusable item in the grid) so the grid never loses its `tabIndex={0}` stop.
  - Pressing `ArrowDown` or `ArrowRight` while focused on the scrollable `.table-region` container moves focus directly onto the active roving item inside that grid.
  - Focused roving items display a clear, high-contrast visible focus ring (`focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-pine)]`) that remains distinct from the selected-card outline and related-class gold ring.
- **`Batches` grid (`RoutineGrid`) 2D navigation (`navigateBatchGrid`):**
  - **`ArrowRight` / `ArrowLeft`:** moves horizontally to the next / previous slot column with an interactive item in the same batch row (skipping non-interactive empty cells in read-only or selection mode). Updates the row's remembered column affinity (`preferredSlot`).
  - **`ArrowDown` / `ArrowUp`:**
    - If the current `<td>` cell holds multiple stacked clash cards (`cell.meetings.length > 1`), steps through stacked cards in that cell first (`stackIndex + 1` / `stackIndex - 1`) before crossing to the next / previous batch row that contains at least one interactive item (automatically skipping `No classes planned` rows or empty rows for read-only viewers).
    - When landing on a different row, picks the item whose slot range `[slotFirst, slotLast]` overlaps `preferredSlot`; if no item overlaps (e.g., sparse read-only rows or selection mode), picks the item with minimum `|centerSlot - preferredSlot|` (breaking ties by earlier `slotFirst`). Preserves `preferredSlot` across consecutive vertical moves through multi-slot `colSpan` or sparse rows.
  - **`Home` / `End`:** first / last interactive item in the current row (updating `preferredSlot`).
  - **`Ctrl+Home` / `Ctrl+End` (and `Meta+Home` / `Meta+End`):** first / last interactive item in the grid.
  - **Edge clamping:** never silently wraps from the last column to the next row or from the last row to the top.
- **`Teachers` & `Rooms` timeline grid (`ResourceGrid`) navigation (`navigateResourceGrid`):**
  - Interactive items in each row include `TimelineMeetingCard`, `TimelineExternalCard`, `TimelineMaintenanceCard`, `Free during` preset add buttons, `Where does it fit?` buttons, and free-gap add buttons (ordered chronologically by `start`, then `lane`, then `end`).
  - **`ArrowRight` / `ArrowLeft`:** next / previous interactive item along the same resource row; updates `preferredMinute` to the item's midpoint `(start + end) / 2`.
  - **`ArrowDown` / `ArrowUp`:** if the current row has another interactive item in an overlapping conflict lane (`overlaps(cur, other) && other.lane > cur.lane` or `< cur.lane`), steps to that lane first; otherwise moves to the next / previous resource row that has at least one interactive item and focuses the item whose midpoint `(start + end) / 2` is closest to `preferredMinute`.
  - **`Home` / `End`:** first / last interactive item in the current row.
  - **`Ctrl+Home` / `Ctrl+End` (and `Meta+Home` / `Meta+End`):** first / last interactive item in the resource grid.
- **Screen-reader context:**
  - `RoutineGrid` `<caption>` and `ResourceGrid` `aria-label` / description note arrow-key traversal briefly without breaking existing `ClassCard`, `AddButton`, or `<tr>` accessible names.

### Inline Keyboard Move mode (`M`) (D-3)

- **Activating Keyboard Move mode (`canManageRoutine === true`, `view=day`):**
  - **In `Batches` grid (normal mode):** pressing `M` while focus is on a `ClassCard` enters inline Keyboard Move mode for that canonical `meeting` on that batch row.
  - **Visual & live-region feedback:**
    - A compact pine-accented status bar appears above the grid (`role="region" aria-label="Keyboard move"`): displays the moving class (`CSE-2101 · HSC-27A`), origin (`Saturday 9:00–10:00 AM`), previewed target (`Saturday 10:00–11:00 AM`), live status (`Fits — press Enter to move` or `Can't move here: <blocker>`), shortcut hints (`←/→ time · [/] day · Enter move · Esc cancel`), and clickable `Move here` (disabled when blocked or unchanged) and `Cancel` buttons.
    - When previewing a slot on the active day, the target `<td>` cell shows the exact same pine/clay `dropTarget` + `dropPreview` highlight and reason badge as pointer drag-and-drop.
    - Moving between slots or days announces the updated target slot and fit/blocker reason via the polite `aria-live="polite"` status announcer.
  - **Controls during Keyboard Move mode:**
    - `ArrowLeft` / `ArrowRight`: step `targetSlotIndex` across the batch's effective slots on `targetDay` (clamped at ends), updating `previewMove(meeting, targetDay, targetStart)`.
    - `[` / `]`: switch `targetDay` across `daysFor(grid, meeting.audiences)` (the class's configured teaching days), mapping to the same period position if available or the nearest slot by start time.
    - `Enter` / `Space`: if `preview.ok` and the placement changed, commits via the existing `move(meeting, targetDay, targetStart)` (`moveMeetingAction` with `expectedRevision` and `Undo`), exits move mode, and keeps focus cleanly on the grid (or reports the `RB-02B` stale refusal notice if another coordinator edited/removed the class first). If blocked or unchanged, stays in move mode and re-announces the reason.
    - `Esc`: cancels move mode with zero writes and returns focus to the origin class card.
    - Changing view/day/row-mode via toolbar or clicking away cancels move mode safely.
  - **In `Teachers` / `Rooms` grid (normal mode):** pressing `M` on a focused `TimelineMeetingCard` opens `ClassPanel` for that class and moves focus directly to the **Move to a free time** section (`#move-heading`, `tabIndex={-1}`), giving immediate keyboard access to all free slots without implying unsupported cross-row reassignment.
  - **In `Select to move` mode (`RB-02C`):** pressing `M` when `selectedBulkIds.size > 0` opens the **Move selected…** `BulkRoutineDialog`; when `0` classes are selected, politely announces `"Select at least one class first"`.
  - **Read-only viewers:** `M` is completely inert and never enters move mode or focuses move controls.

### Global workbench shortcuts, WCAG 2.1.4 guard and Shortcuts dialog (D-4, D-5)

- **Input & modal suppression:**
  - Single-character shortcuts NEVER fire when:
    - focus is inside `<input>`, `<textarea>`, `<select>`, `[contenteditable="true"]`, or an element with `role="combobox"`, `role="textbox"`, `role="searchbox"`, or `role="listbox"`;
    - any native modal `<dialog open>` is open (`BulkRoutineDialog`, `ConfirmDialog`, narrow-viewport `ClassPanel` drawer/sheet, or `ShortcutsDialog`);
    - `Ctrl`, `Meta`, or `Alt` is pressed;
    - `selection.view !== "day"`; or
    - the user turned off **"Enable single-key shortcuts"** in the `?` dialog.
  - `Ctrl+Z` / `Cmd+Z` NEVER fires when focus is inside an editable field or when any modal `<dialog open>` is open, and only calls `event.preventDefault()` when `canManageRoutine && notice?.undo && !pending`.
  - Browser navigation shortcuts (`Alt+ArrowLeft`, `Alt+ArrowRight`, `Ctrl+T`, `Ctrl+W`, `F5`, etc.) are NEVER intercepted.
- **Shortcut table (`view=day`):**

| Shortcut | Audience | Behavior |
| --- | --- | --- |
| `ArrowUp` / `ArrowDown` / `ArrowLeft` / `ArrowRight` | All roles | Move focus within the active desktop grid (`Batches`, `Teachers`, or `Rooms`), or step slots in Keyboard Move mode |
| `Home` / `End` | All roles | Jump to first / last interactive item in the current grid row |
| `Ctrl+Home` / `Ctrl+End` (`Cmd` on macOS) | All roles | Jump to first / last interactive item in the current grid |
| `Enter` / `Space` | All roles | Open focused class in `ClassPanel` (or add class in empty slot for coordinators); toggle selection in `Select to move`; commit in Keyboard Move mode |
| `/` | All roles | Focus the toolbar `Find` input (and select existing text). Pressing `Esc` in `Find` clears a non-empty query first, or returns focus to the grid if already empty |
| `[` / `]` | All roles | Switch to previous / next teaching day tab (or cycle target day during Keyboard Move mode) |
| `1` / `2` / `3` | All roles | Switch row mode to `Batches` (`1`), `Teachers` (`2`), or `Rooms` (`3`) |
| `W` | All roles | Toggle `Show warnings` |
| `A` | All roles | Open / focus **Needs attention** (`aside` tab on `>= 1400 px`; modal sheet on `< 1400 px`) |
| `?` | All roles | Open / close the **Keyboard shortcuts** reference `<dialog>` |
| `Esc` | All roles | Layered dismiss: (1) close Shortcuts dialog → (2) cancel Keyboard Move mode → (3) close docked `ClassPanel` and restore focus to trigger → (4) exit `Select to move` mode → (5) clear `Where does it fit?` highlight |
| `M` | Coordinators only | Start inline Keyboard Move on a focused `Batches` class card; jump to `Move to a free time` in `Teachers`/`Rooms`; or open `Move selected…` when in `Select to move` with classes selected |
| `S` | Coordinators only | Toggle `Select to move` bulk selection mode (`RB-02C`) |
| `C` | Coordinators only | Open `Copy classes` dialog (`RB-02C`) |
| `Ctrl+Z` / `Cmd+Z` | Coordinators only | Trigger **Undo** on the active workbench notice (when outside text inputs and dialogs) |

- **Docked `ClassPanel` focus-on-open (D-5):**
  - Opening `ClassPanel` (`edit` or `new`) moves focus to `headingRef` (`tabIndex={-1}`, or `#move-heading` when opened via `M` from `Teachers`/`Rooms`) on mount unless a stale alert is already receiving focus (`alertRef`).
  - Pressing `Esc` closes the panel immediately — whether focus is on the heading, inside a form field, or back on the grid — and returns focus to `trigger.current` if connected (else the active roving item in the grid).
- **Keyboard shortcuts `<dialog>` (`shortcuts-dialog.tsx`):**
  - Triggered by a compact **`Shortcuts`** button in the `view=day` toolbar (with subtle `?` `<kbd>` badge, `.no-print`) or by pressing `?`.
  - Native `<dialog>` (`max-w-xl`), grouped cleanly into **Grid navigation**, **View & jump**, and (rendered only when `canManageRoutine === true`) **Editing & bulk actions**.
  - Contains the WCAG 2.1.4 toggle checkbox: **"Enable single-key shortcuts (`/` `[` `]` `1`–`3` `W` `A`…)"** (persisted in `localStorage` key `routine-builder.single-key-shortcuts`, defaulting to `true` with safe `try/catch` for restricted storage). Note clarifies that arrow keys, `Home`/`End`, `Enter`, `Esc`, and the toolbar `Shortcuts` button remain active even when single-key shortcuts are off.
  - Responsive at `1440 px`, `390 px`, and `320 px` (`0 px` page-wide horizontal overflow, `0` WCAG 2.1 A/AA `axe-core` violations, `Esc` restores focus to trigger).

## Acceptance criteria

| ID | Observable condition | Verification method |
| --- | --- | --- |
| AC-01 | `src/lib/routine-keyboard.ts` passes `scripts/verify-db-free.ts`. Pure unit tests prove `navigateBatchGrid` (multi-slot `colSpan`, stacked clash cards inside one cell, vertical column affinity, unplanned & sparse read-only row skipping, `Home`/`End`, `Ctrl+Home`/`Ctrl+End`, edge clamping, `resolveActiveKey` fallback), `navigateResourceGrid` (chronological stepping, overlapping conflict lanes, vertical time-midpoint affinity, `Home`/`End`, `Ctrl+Home`/`Ctrl+End`), `stepKeyboardMove` (slot clamping, cross-day period-position and nearest-slot alignment), and `isEditableTarget` / `resolveWorkbenchShortcut` (editable suppression, dialog suppression, WCAG 2.1.4 single-key toggle, read-only viewer gating, `Ctrl/Cmd+Z` guard, never intercepting `Alt+Arrow`). | `scripts/verify-db-free.ts` and `scripts/verify-routine-keyboard.ts` (wired into `test:domain` and `test:routine`). |
| AC-02 | Roving `tabindex` on `Batches`, `Teachers`, and `Rooms` day grids: each grid has exactly one `tabIndex={0}` interactive descendant (`Tab` enters and exits each grid in one press); `ArrowRight`/`ArrowLeft`/`ArrowDown`/`ArrowUp`, `Home`/`End`, and `Ctrl+Home`/`Ctrl+End` move DOM focus accurately across cards, `+ Add class` cells, stacked clash cards, OD/maintenance links, and free gaps without losing focus when filters or selection mode hide items. | Compiled Edge review script `scripts/review-routine-keyboard.ts --check` (desktop `1440 px` assertions on `document.activeElement` and `tabIndex` counts). |
| AC-03 | Docked `ClassPanel` focus lifecycle: pressing `Enter` on a focused class card opens `ClassPanel` and moves focus into `ClassPanel` (heading); pressing `Esc` immediately closes the panel and returns focus to the triggering grid card. Opening `+ Add class` by keyboard works identically. | Compiled Edge review script + compatibility check with `tests/ux/routine-builder.spec.ts` patterns. |
| AC-04 | Inline Keyboard Move (`M`): pressing `M` on a `Batches` class card enters Keyboard Move mode with visual + polite live-region preview; `ArrowLeft`/`ArrowRight` previews same-day slots (showing both `Fits` and `Can't move here` blocker reasons), `[`/`]` previews another teaching day, `Enter` commits via `moveMeetingAction` with `RB-02B` revision increment and `Undo`, `Ctrl+Z` undoes it cleanly, and `Esc` cancels with zero writes. When another coordinator edits the class before `Enter`, the `RB-02B` stale refusal notice appears with actor attribution and refreshes the grid. In `Teachers`/`Rooms` mode, `M` opens `ClassPanel` focused on **Move to a free time**. | Compiled Edge review script (including two-coordinator stale keyboard-move flow on disposable PostgreSQL 17.11). |
| AC-05 | Global workbench shortcuts & WCAG 2.1.4 toggle: `/`, `[`, `]`, `1`, `2`, `3`, `W`, `A`, `?`, `Esc`, and coordinator-only `S`, `C`, `M` (in selection mode → **Move selected…**), and `Ctrl+Z` work as specified; single-key shortcuts never fire while typing in `Find` or `ClassPanel` inputs or when a modal `<dialog>` is open; turning off **"Enable single-key shortcuts"** in the `?` dialog suppresses single-key shortcuts while keeping grid arrow keys, `Enter`, `Esc`, and the `Shortcuts` button active. | Compiled Edge review script `scripts/review-routine-keyboard.ts --check`. |
| AC-06 | Read-only viewer isolation: a read-only viewer (`canManageRoutine === false`) can navigate `Batches`, `Teachers`, and `Rooms` grids with arrow keys, open class details with `Enter`/`Esc`, and use view shortcuts (`/`, `[`, `]`, `1`–`3`, `W`, `A`, `?`); pressing `M`, `S`, `C`, or `Ctrl+Z` performs zero actions and triggers zero server requests; the `?` Shortcuts dialog omits coordinator editing shortcuts. | Compiled Edge read-only viewer pass in `scripts/review-routine-keyboard.ts --check`. |
| AC-07 | Accessibility, responsive layout and print/export parity: `0 px` page-wide horizontal overflow at `1440 px`, `390 px`, and `320 px` (including the Shortcuts dialog and Keyboard Move bar), `0` `axe-core` WCAG 2.1 A/AA violations across all captures, keyboard controls hidden in print (`.no-print`), and `/routine/export` CSV + publication snapshots/fingerprints unchanged. | Compiled Edge captures, `axe-core` checks, and CSV check in `scripts/review-routine-keyboard.ts --check`. |
| AC-08 | Zero schema changes and zero new server actions. `npx tsc --noEmit`, `npm run lint`, all `npm run test:domain` scripts (including `verify-routine-keyboard.ts`), default `npm run build`, and affected safety groups on PGlite and PostgreSQL 17.11 pass on disposable data with institutional storage untouched. | CLI suite, both-adapter safety run, and verification record. |

## Owner decisions

Approved as recommended on 17 December 2026 (`"Approve as recommended"`; see [plan.md](plan.md#approval-record)):

| ID | Topic | Recommended option | Alternative(s) |
| --- | --- | --- | --- |
| **D-1** | **Scope of `RB-02D` (`L5`) — final slice of `#33`** | Deliver roving-`tabindex` arrow-key navigation across `Batches`, `Teachers`, and `Rooms` day grids, inline Keyboard Move mode (`M`), global workbench shortcuts, docked `ClassPanel` focus-on-open, and the `?` Keyboard Shortcuts `<dialog>` with zero schema changes and zero new server actions. Completing `RB-02D` finishes `#33` locally. Exclude `Week` view table editing, custom key remapping, and cross-row teacher/room reassignment. | (a) Arrow keys on `Batches` grid only, omitting `Teachers`/`Rooms`. *Leaves `RB-02A` resource views with 80–150+ Tab stops and inconsistent keyboard behavior.* (b) Add custom user-remappable keybindings persisted in the database. *Requires a schema migration for little institutional benefit over a clean default map + WCAG 2.1.4 toggle.* |
| **D-2** | **Grid ARIA & roving `tabindex` strategy** | Keep semantic `<table>` (`Batches`) and `role="list"` (`Teachers`/`Rooms`) with **roving `tabindex`** (exactly one `tabIndex={0}` stop per grid, `tabIndex={-1}` on all other interactive grid items), deterministic 2D/timeline arrow-key navigation with column/time affinity, and edge clamping (no silent wrapping). | (a) Convert `<table>` to ARIA `role="grid"` / `role="gridcell"`. *Conflicts with `aria-hidden` break columns, multi-card clash cells, and `Other departments` divs, risking screen-reader table breakage and `axe-core` ARIA-children errors.* (b) Keep all 30–150 buttons in the Tab order and add arrow keys on top. *Fails to solve keyboard Tab fatigue when reaching the side panel or footer.* |
| **D-3** | **Inline Keyboard Move (`M`) vs modifier chords** | Use one-handed **`M` Keyboard Move mode** on focused `Batches` class cards (`ArrowLeft`/`ArrowRight` step slots with live `previewMove`, `[`/`]` cycle days, `Enter` commits via `moveMeetingAction` + `RB-02B` revision + `Undo`, `Esc` cancels). On `Teachers`/`Rooms`, `M` opens `ClassPanel` focused on **Move to a free time**. In `Select to move` mode with `>= 1` selected, `M` opens **Move selected…**. | (a) `Alt+ArrowLeft`/`Alt+ArrowRight` to nudge classes. *Directly conflicts with Windows/Edge/Chrome browser Back and Forward navigation.* (b) Rely solely on `ClassPanel`'s `"Move to a free time"` list with no grid-level move. *Misses `UX-01 Amendment A`'s goal of pairing `L5` with `L2` drag-and-drop on the grid.* |
| **D-4** | **Single-key shortcuts & WCAG 2.1.4 toggle** | Bind the compact set (`/` Find, `[`/`]` prev/next day, `1`/`2`/`3` rows, `W` warnings, `A` Needs attention, `?` Shortcuts, `Esc` dismiss; coordinator-only `M`, `S`, `C`, `Ctrl/Cmd+Z`), suppress them inside all inputs/comboboxes/dialogs, and include an **"Enable single-key shortcuts"** checkbox in the `?` dialog (persisted in `localStorage`) so speech-input users can turn them off while keeping arrow keys, `Enter`, `Esc`, and `Ctrl+Z`. | (a) Require `Alt+Shift+<key>` for every shortcut. *Harder to remember and conflicts across browsers/OSes.* (b) Single-key shortcuts with no off-switch. *Fails WCAG 2.1 SC 2.1.4 (Level A) for voice-dictation users.* |
| **D-5** | **Docked `ClassPanel` focus-on-open & read-only parity** | Move focus into `ClassPanel`'s heading on open so `Tab` enters fields immediately and `Esc` closes the docked panel on the first press, returning focus to the exact grid item. Read-only viewers get full arrow-key grid navigation and view shortcuts, while edit shortcuts (`M`, `S`, `C`, `Ctrl+Z`) are inert and omitted from their `?` dialog. | (a) Leave focus on the grid card when clicking/pressing `Enter` in docked mode. *Forces keyboard users to Tab out of the grid to edit a class and breaks immediate `Esc` dismissal.* |

## Decisions and sources

- Parent issue: [#33 RB-02](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33). Last read on 11 December 2026 during [RB-02A](../RB-02A/verification.md) and updated on 13 December 2026 after `RB-02B`/`RB-02C`; not re-read.
- Deferred design origin: [UX-01 Amendment A](../UX-01/amendment-a-routine-builder.md#recommendations) (`L5`, paired with `L2`).
- Preserved contracts: [RB-02A](../RB-02A/spec.md) (teacher/room row modes and read-only enforcement), [RB-02B](../RB-02B/spec.md) (meeting optimistic revisions and stale actor attribution), [RB-02C](../RB-02C/spec.md) (`Copy classes` and `Select to move` bulk workflows), [UX-01 Amendment A](../UX-01/amendment-a-routine-builder.md) (`tests/ux/routine-builder.spec.ts` selectors and `Esc` focus return), [WCAG 2.1 SC 2.1.4](https://www.w3.org/WAI/WCAG21/Understanding/character-key-shortcuts.html) (Character Key Shortcuts).
- No institutional decision (`D-01`–`D-07`) is newly required or changed by RB-02D.
