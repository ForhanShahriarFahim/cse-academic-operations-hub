# RB-02C — Inspection and verification record

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · [Specification](spec.md) · [Implementation plan](plan.md) · [Workflow sketches](mockups/index.html)

Verified revision: Implementation checkpoints `4ee5282` (T-03), `9481d9a` (T-04), `1670298` (T-05), and `e98dd20` (T-06 contrast & fixture fix) on `codex/rb-02c` (base `main` `8c39a1f`) · 13 December 2026, Asia/Dhaka

## Inspection and review findings, 13 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/rb-02c` was created from local `main` (`8c39a1f`, after the RB-02B merge). Three pre-existing unrelated working-tree changes (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) remained untouched and unstaged throughout.
- **GitHub.** No GitHub read or write in this session. Issue #33's `L3` scope comes from the 11 December 2026 read recorded in [RB-02A verification](../RB-02A/verification.md) and from [UX-01 Amendment A](../UX-01/amendment-a-routine-builder.md#recommendations).
- **Real defects caught and fixed during implementation & verification:**
  1. **`axe-core` WCAG 2.1 AA color-contrast findings in `BulkRoutineDialog`:** the initial compiled Edge review caught 4 `color-contrast` violations on the Copy preview dialog — `--color-clay` (`#b43a1f`) on `--color-clay-tint` (`#f7e4dc`) in the `Blocked` badge/pill (~4.36:1) and `text-muted` inside `opacity-75` skipped rows (~3.9:1). Fixed by using `#8e2813` (>6.5:1) on `bg-clay-tint` badges/alert headings and solid `bg-wash/75` at 100% opacity for skipped rows, rebuilt with `npm run build`, and re-verified (`0` axe violations across all desktop and mobile captures).
  2. **Safety harness `freshTermActions` arity registration:** registered `copyRoutinePatternAction`, `bulkMoveMeetingsAction`, and `undoCopiedMeetingsAction` in `scripts/safety/children/fresh-term-actions.ts` so active-term context injection matches `TermWriteProvider` / `useTermActions()`.
  3. **Review fixture batch count verification:** verified `batchA`'s placement count in `scripts/review-routine-bulk.ts` so chained Monday moves evaluate cleanly without synthetic unverified-count noise.

## Acceptance evidence

| Criterion | Status | Method and observed evidence |
| --- | --- | --- |
| **AC-01** | **Passed** | `scripts/verify-db-free.ts` guards `src/lib/routine-bulk.ts` (zero `@/db` imports); `scripts/verify-routine-bulk.ts` passes all domain tests (period-position mapping across identical/differing patterns, missing target period index, off-grid custom times, batch `no_classes` exception, period/minute shifts, canonical merged deduplication, D-3 weekly-requirement default-unchecked logic, combined `analyzeSchedule` chained shifts, intra-batch conflict blocking, `MAX_BULK_CLASSES = 60` guard, and zero `"term"`/`"context"` words in `staleBulkMessage`). |
| **AC-02** | **Passed** | Both-adapter `RB-02C bulk copy and move` safety group (PGlite + PostgreSQL 17.11): `copyRoutinePatternAction` atomically copies classes at `revision = 1`, clears source `isException`/`exceptionNote`, preserves `co_teacher` and `segment` room roles, calls `retainAssignedRooms` (`isDraft -> false`), writes per-meeting `meeting.copy` and term-level `meeting.copy_pattern` audits, refuses inactive teachers and intra-batch overlaps with zero writes, and rolls back completely on injected `T-04` audit insert failure. |
| **AC-03** | **Passed** | Both-adapter `RB-02C` safety group (PGlite + PostgreSQL 17.11): `bulkMoveMeetingsAction` atomically executes a chained same-day shift (`BULK-101` P1→P2 + `BULK-102` P2→P3, proven blocked one-by-one), increments each moved meeting's `revision` by 1, writes per-meeting `meeting.move` (`after.revision`, `detail.bulkMove = true`) and `meeting.bulk_move` summary audits, and rolls back completely on injected `T-04` audit insert failure. |
| **AC-04** | **Passed** | Both-adapter `RB-02C` safety group + PostgreSQL 17.11 real concurrent barrier races: stale Copy source and stale single-class edit after a Bulk Move return `stale` naming the coordinator and Asia/Dhaka time (zero `"term"`/`"context"` wording); real PostgreSQL simultaneous double-copy (caught by under-lock `assertNoTargetDayOverlapsUnderLock`) and single-move vs bulk-move at row-lock barriers commit exactly one winner and roll back the contender with zero duplicates or partial moves. |
| **AC-05** | **Passed** | Both-adapter `RB-02C` safety group + compiled Edge review: Undo Bulk Move restores prior slots when unchanged and refuses atomically (zero partial revert) if another coordinator changed any class in between; `undoCopiedMeetingsAction` removes all copied classes when unchanged at `revision = 1` and refuses atomically (zero partial delete) if any copied class was edited or has recorded attendance (`BUG-27`). |
| **AC-06** | **Passed** | Both-adapter `RB-02C` safety group (`null` anonymous -> `unauthenticated`, viewer/teacher/out-of-department coordinator -> `forbidden`, zero domain audits; historical-term meeting ID -> `stale / not_active_term`), `T-03`, `AUTH-02`, plus compiled Edge read-only viewer check (zero `Copy classes` or `Select to move` controls). |
| **AC-07** | **Passed** | Compiled Edge review (`scripts/review-routine-bulk.ts --check` on disposable PostgreSQL 17.11): Flow 1 (Copy Sat→Sun, default-unchecked `1/1` lab, `Merged` badge, `Exclude blocked (1)`, Copy 2 classes, `View Sunday`, `Undo`), Flow 2 (`Select to move` canonical merged dedup on Saturday, chained `+1 period` bulk shift + `Undo` on Monday, and `Teachers` row mode selection), Flow 3 (two-coordinator stale bulk-move refusal alert naming MHR & Dhaka time + `Escape` close). |
| **AC-08** | **Passed** | Compiled Edge review at `1440 px`, `390 px`, and `320 px`: keyboard focus verified moving onto `role="alert"` on stale refusal (`activeElement.role === "alert"`), `Escape` closes dialog cleanly, `0 px` page-wide horizontal overflow (`scrollWidth <= innerWidth`) and `0` `axe-core` WCAG 2.1 A/AA violations across all 6 visually inspected captures (`01`–`06`). |
| **AC-09** | **Passed** | Zero schema changes; `MeetingView` and publication fingerprints proven byte-identical before/after Copy + Undo and Bulk Move + Undo (`RB-02C` safety group); `/routine/export?stream=HSC&view=week` returns 200 UTF-8 BOM CSV with no `revision` column; `npx tsc --noEmit`, `npm run lint`, all 39 `npm run test:domain` scripts, default Next.js 16.3.4 Turbopack `npm run build`, and 21 affected both-adapter safety groups passed with institutional PGlite metadata untouched. |

## Checks run

1. **Typecheck, lint & domain tests (final code `e98dd20`):**
   - `npx tsc --noEmit` — passed (`0` errors).
   - `npm run lint` (`eslint .`) — passed (`0` errors, `0` warnings).
   - `npm run test:domain` — all **39** scripts passed, including `scripts/verify-db-free.ts` (guarding `routine-bulk`) and `scripts/verify-routine-bulk.ts`.
2. **Production build (final code `e98dd20`):**
   - `npm run build` (default Next.js 16.3.4 Turbopack) — passed cleanly (`Compiled successfully`, TypeScript passed, all routes built; only the pre-existing `src/db/target.ts` Turbopack tracing warning).
3. **Both-adapter safety suite (`SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin`):**
   - Passed **21** affected groups: `RB-02C bulk copy and move` (PGlite + PostgreSQL 17.11), `RB-02B meeting revisions` (PGlite + PostgreSQL 17.11), `T-01 isolation`, `T-03 two-term history`, `T-04 audit atomicity`, `AUTH-02 accounts` (PGlite + PostgreSQL 17.11), `ROM-01A rooms` (PGlite + PostgreSQL 17.11), `ROM-01B lifecycle` (PGlite + PostgreSQL 17.11), `ROM-01C maintenance` (PGlite + PostgreSQL 17.11), `GOV-01A publication review` (PGlite + PostgreSQL 17.11), `BUG-27 blocked deletes` (PGlite + PostgreSQL 17.11), and `SET-01A workspace` (PGlite + PostgreSQL 17.11). Default PGlite directory metadata verified unchanged before and after every run (`present`; never opened).
   - **Disclosure of unrun checks:** The remaining **69** untouched older safety groups (out of 90 total) were not rerun because `RB-02C` adds no schema changes and does not touch their modules or callers (`CAL-01/01B`, `CERT-01A/B`, `LEAVE-01A/B`, `TASK-01A/B`, `GOV-01B`, `CRS-01A–D`, `BAT-01A/B`, `STU-01`, `OD-01A/B`, `ATT-03/04/05`, `RUT-05A/B`, etc.); `tests/ux/routine-builder.spec.ts` (`npm run test:ux`) was not run separately because `scripts/review-routine-bulk.ts --check` verified the compiled production build directly on disposable PostgreSQL 17.11.
4. **Compiled Edge desktop, two-coordinator, mobile, viewer, CSV & axe review:**
   - `node node_modules/tsx/dist/cli.mjs scripts/review-routine-bulk.ts --check` — passed completely (`0 px` overflow at `1440 px`, `390 px`, and `320 px`, `0` WCAG 2.1 A/AA axe violations, focus assertion on `role="alert"`, `Escape` close, read-only viewer isolation, UTF-8 BOM CSV parity).
   - Visually inspected all 6 captures in `.tmp/rb-02c/browser/` (`01-copy-preview-desktop-1440.png` through `06-move-mobile-320.png`).

## Owner review command

Run on disposable synthetic PostgreSQL 17.11 (never opens the institutional database):

```powershell
$env:SAFE01_PG_BIN = "F:\AI\tools\pgsql-17.11\pgsql\bin"
npx tsx scripts/review-routine-bulk.ts --serve
```

- Sign-in helper: `http://localhost:3273` (open **FSF** in a normal window and **MHR** in an InPrivate/second window, plus **Read-only Viewer**).
- Routine builder: `http://localhost:3272/routine?stream=HSC&view=day&day=0` (Saturday for Copy classes & canonical merged selection) and `http://localhost:3272/routine?stream=HSC&view=day&day=2` (Monday for chained `+1 period` bulk shift and two-coordinator stale refusal).
- Suggested live checks:
  1. On Saturday, open **Copy classes** (`Saturday -> Sunday`, `Match period position`): see `CSE-2402` unchecked by default (`1/1`), `CSE-2403` badged `Merged`, and `CSE-2405` blocked on Sunday Period 3; click **Exclude blocked (1)** -> **Copy 2 classes to Sunday** -> **View Sunday** -> **Undo**.
  2. On Saturday, click **Select to move** and click merged `CSE-2403` — both batch rows highlight while the bar counts `1 class selected`.
  3. On Monday, click **Select to move**, pick `CSE-2501` and `CSE-2503`, open **Move selected…**, choose **Shift by periods (same day)** `+1 period` -> **Move 2 classes** -> **Undo** (and try the same in **Teachers** rows).
  4. Open **Move selected…** on Monday in FSF's window, edit `CSE-2501` in MHR's window, then submit in FSF's window to see the `RB-02B` stale bulk-move refusal naming MHR and Asia/Dhaka time.
  5. Open **Read-only Viewer** to confirm zero bulk controls appear.
