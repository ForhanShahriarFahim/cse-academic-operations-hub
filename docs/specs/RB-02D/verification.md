# RB-02D — Inspection and verification record

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · [Specification](spec.md) · [Implementation plan](plan.md) · [Workflow sketches](mockups/index.html)

Verified revision: Implementation checkpoints `fb6c7f1` (T-03) and `d66455d` (T-04) plus `scripts/review-routine-keyboard.ts` (T-05) on `codex/rb-02d` (base `main` `99aa507`) · 17 December 2026, Asia/Dhaka

## Inspection and review findings, 17 December 2026 (Asia/Dhaka)

- **Git:** Branch `codex/rb-02d` was created from `main` (`99aa507`, after the accepted `RB-02C` merge and GitHub sync). Three pre-existing unrelated unstaged working-tree edits (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) remained untouched and unstaged throughout.
- **GitHub:** No GitHub read or write in this session. Issue `#33`'s `L5` scope comes from the 11 December 2026 read recorded in [RB-02A verification](../RB-02A/verification.md) and [UX-01 Amendment A](../UX-01/amendment-a-routine-builder.md#recommendations).
- **Defects caught and fixed during implementation & verification:**
  1. **React 19 `react-hooks/refs` compliance in `grid.tsx` and `resource-grid.tsx`:** initial `eslint` check caught ref-map access inside `.map()` render callbacks. Replaced per-item callback refs with declarative `data-nav-key` attributes, `data-grid-region="true"`, and `useState`-backed `preferredSlot` / `preferredMinute`, yielding `0` ESLint errors and `0` warnings.
  2. **Nested `Escape` event safety with `AvailabilityPicker`:** checking `event.defaultPrevented` at the top of the `window` `keydown` handler ensures pressing `Escape` inside an open teacher/room combobox closes only the listbox (not the docked `ClassPanel`), and pressing `Escape` inside `Find` clears the query before returning focus to the grid.
  3. **Review script dialog matcher:** adjusted `scripts/review-routine-keyboard.ts` to match `BulkRoutineDialog`'s actual heading (`Move 1 selected class`), after which the full compiled Edge review passed cleanly.

## Acceptance evidence

| Criterion | Status | Method and observed evidence |
| --- | --- | --- |
| **AC-01** | **Passed** | `scripts/verify-db-free.ts` guards `src/lib/routine-keyboard.ts` (zero `@/db` imports); `scripts/verify-routine-keyboard.ts` (wired into `test:domain` and `test:routine`) passes all domain assertions (`navigateBatchGrid` spans/stacked clashes/affinity/unplanned rows/`Home`/`End`/`Ctrl+Home`/`Ctrl+End`/clamping/`resolveActiveBatchKey`, `navigateResourceGrid` chronological/conflict lanes/midpoint affinity, `startKeyboardMove`/`stepKeyboardMoveSlot`/`stepKeyboardMoveDay`, and `isEditableTarget`/`resolveWorkbenchShortcut` editable/modal suppression, WCAG 2.1.4 single-key toggle, read-only viewer gating, and zero `Alt+Arrow` interception). |
| **AC-02** | **Passed** | Compiled Edge review (`scripts/review-routine-keyboard.ts --check` at `1440 px`): asserted exactly `1` `[data-nav-key][tabindex="0"]` stop per grid across `Batches`, `Teachers`, and `Rooms`; verified `ArrowRight`/`ArrowLeft`/`ArrowDown`/`ArrowUp`, stacked clash cell traversal (`CSE-2405` ↔ `CSE-2407`), `Home`/`End`, and `Ctrl+Home`/`Ctrl+End` against `document.activeElement`. |
| **AC-03** | **Passed** | Compiled Edge review (`1440 px`): pressing `Enter` on focused `CSE-2401` opened docked `ClassPanel` and moved focus directly to `<aside><h2>` (`CSE-2401`); pressing `Escape` immediately closed the panel (`Needs attention` visible) and returned focus to `CSE-2401`. |
| **AC-04** | **Passed** | Compiled Edge review (two coordinators on disposable PostgreSQL 17.11): `M` on `CSE-2401` opened `Keyboard move`, `ArrowRight` showed clay `Can't move here` with disabled `Move here`, next `ArrowRight` showed pine `Fits · Press Enter to move`, `]`/`[` previewed Sunday and returned to Saturday, `Enter` moved via `moveMeetingAction`, `Ctrl+Z` undid cleanly, and a concurrent edit by `MHR` before `Enter` produced the `RB-02B` stale refusal naming `MHR` and Asia/Dhaka time. In `Teachers` view, `M` opened `ClassPanel` focused on `#move-heading` (`Move to a free time`). |
| **AC-05** | **Passed** | Compiled Edge review: verified `/` (`Find` focus, typing `mc` suppressed `M`/`C`, first `Esc` cleared query, second `Esc` returned focus to grid), `]`/`[` day switch, `1`/`2`/`3` row switch, `W` warnings toggle, `A` Needs attention focus, `S` + `Space` + `M` (`Move 1 selected class` dialog), `C` (`Copy classes` dialog), `?` (`Keyboard shortcuts` dialog), and turning off **Enable single-key shortcuts** suppressed `/` and `W` while keeping grid `ArrowRight` and `Esc` active. |
| **AC-06** | **Passed** | Compiled Edge read-only viewer pass (`1440 px`): verified roving `tabindex === 1`, grid arrow traversal, `M`/`S`/`C`/`Ctrl+Z` producing zero move/selection/dialog state, and `?` Shortcuts dialog omitting `Editing & bulk actions`. |
| **AC-07** | **Passed** | Compiled Edge review at `1440 px`, `390 px`, and `320 px`: `0 px` page-wide horizontal overflow (`scrollWidth <= innerWidth`), `0` `axe-core` WCAG 2.1 A/AA violations across all 7 visually inspected captures (`01`–`07`), `.no-print` on all keyboard chrome/dialogs, and `/routine/export?stream=HSC&view=week` returned HTTP 200 UTF-8 BOM CSV with `CSE-2401` and no `revision` column. |
| **AC-08** | **Passed** | Zero schema changes and zero new server actions; `npx tsc --noEmit`, `npm run lint`, all **40** `npm run test:domain` scripts, default Next.js 16.3.4 Turbopack `npm run build`, and 13 affected safety groups across PGlite and PostgreSQL 17.11 passed with institutional PGlite metadata untouched. |

## Checks run

1. **Typecheck, lint & domain tests (final code `d66455d`):**
   - `node node_modules/typescript/bin/tsc --noEmit` — passed (`0` errors).
   - `npm run lint` (`eslint .`) — passed (`0` errors, `0` warnings).
   - `npm run test:domain` — all **40** scripts passed, including `scripts/verify-db-free.ts` (guarding `routine-keyboard`) and `scripts/verify-routine-keyboard.ts`.
2. **Production build (final code `d66455d`):**
   - `npm run build` (default Next.js 16.3.4 Turbopack) — passed cleanly (`Compiled successfully`, TypeScript passed, all routes built; only the pre-existing `src/db/target.ts` Turbopack tracing warning).
3. **Compiled Edge desktop, two-coordinator, mobile, viewer, CSV & axe review:**
   - `node node_modules/tsx/dist/cli.mjs scripts/review-routine-keyboard.ts --check` (disposable PostgreSQL 17.11) — passed completely (`0 px` overflow at `1440 px`, `390 px`, and `320 px`, `0` WCAG 2.1 A/AA axe violations across all 7 captures).
   - Visually inspected all 7 captures in `.tmp/rb-02d/browser/`:
     - `01-batches-panel-focus-1440.png`
     - `02-keyboard-move-1440.png`
     - `03-teachers-roving-1440.png`
     - `04-shortcuts-dialog-1440.png`
     - `05-viewer-shortcuts-1440.png`
     - `06-shortcuts-mobile-390.png`
     - `07-shortcuts-mobile-320.png`
4. **Both-adapter safety suite (`SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin`):**
   - Passed **13** affected groups: `RB-02C bulk copy and move` (PGlite + PostgreSQL 17.11), `RB-02B meeting revisions` (PGlite + PostgreSQL 17.11), `T-01 isolation`, `T-03 two-term history`, `T-04 audit atomicity`, `AUTH-02 accounts` (PGlite + PostgreSQL 17.11), `GOV-01A publication review` (PGlite + PostgreSQL 17.11), and `BUG-27 blocked deletes` (PGlite + PostgreSQL 17.11). Default PGlite directory metadata verified unchanged (`present`; never opened).
   - **Disclosure of unrun checks:** The remaining **77** untouched older safety groups (out of 90 total) were not rerun because `RB-02D` adds zero schema changes and zero server-action changes (`CAL-01/01B`, `CERT-01A/B`, `LEAVE-01A/B`, `TASK-01A/B`, `GOV-01B`, `CRS-01A–D`, `BAT-01A/B`, `STU-01`, `OD-01A/B`, `ATT-03/04/05`, `RUT-05A/B`, `ROM-01A/B/C`, `SET-01A`, etc.); `tests/ux/routine-builder.spec.ts` (`npm run test:ux`) was not run separately because `scripts/review-routine-keyboard.ts --check` verified the compiled production build directly on disposable PostgreSQL 17.11.

## Owner review command

Run on disposable synthetic PostgreSQL 17.11 (never opens the institutional database):

```powershell
$env:SAFE01_PG_BIN = "F:\AI\tools\pgsql-17.11\pgsql\bin"
npx tsx scripts/review-routine-keyboard.ts --serve
```

- Sign-in helper: `http://localhost:3275` (open **FSF** in a normal window, **MHR** in an InPrivate/second window for the stale `M`-move race, and **Read-only Viewer** to verify viewer isolation).
- Routine builder: `http://localhost:3274/routine?stream=HSC&view=day&day=0`
- Suggested live checks:
  1. Press `Tab` into the `Batches` grid (enters in one stop), navigate with `↑`/`↓`/`←`/`→`, `Home`/`End`, `Ctrl+Home`/`Ctrl+End` — including stepping vertically through the stacked clash cell (`CSE-2405` / `CSE-2407`) on `HSC-21B` Period 3.
  2. Press `Enter` on `CSE-2401` to see focus land on the docked `ClassPanel` heading, then press `Esc` immediately to return focus to `CSE-2401`.
  3. On `CSE-2401`, press `M` → `→` (blocked on P2) → `→` (fits on P3) → `]`/`[` (cross-day Sunday preview) → `Enter` (moves) → `Ctrl+Z` (undoes). Repeat `M` → `→` → `→`, edit `CSE-2401` in MHR's window, then press `Enter` in FSF's window to see the `RB-02B` stale move refusal.
  4. Press `2` (`Teachers`) and `3` (`Rooms`) to test timeline arrow traversal and `M` jumping straight to **Move to a free time**; press `1` to return to `Batches`.
  5. Test `/` (`Find` + `Esc` clear/return), `[`/`]` (day switch), `W` (warnings), `A` (Needs attention), `S` + `Space` + `M` (bulk move), `C` (copy classes), and `?` (Keyboard shortcuts dialog + toggling **Enable single-key shortcuts** off/on).
  6. Open **Read-only Viewer** to verify arrow navigation and view shortcuts work while `M`/`S`/`C`/`Ctrl+Z` stay inert and omitted from `?`.
