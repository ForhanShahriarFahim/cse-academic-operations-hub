# RB-02B — Inspection and verification record

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · [Specification](spec.md) · [Implementation plan](plan.md) · [Workflow sketches](mockups/index.html)

Verified revision: Implementation checkpoints `e4352db` (T-03), `d5cb41a` (T-04), and `e22ec5b` (T-05 + Edge review script) on `codex/rb-02b` (base `main` `0d4f4a5`) · 13 December 2026, Asia/Dhaka

## Inspection, 13 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/rb-02b` was created from local `main` (`0d4f4a5`, after the CAL-01B merge). Three pre-existing unrelated working-tree changes (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) were preserved untouched and unstaged throughout.
- **GitHub.** No GitHub read or write in this session. Issue #33's `L6` scope comes from the 11 December 2026 read recorded in [RB-02A verification](../RB-02A/verification.md) and [UX-01 Amendment A](../UX-01/amendment-a-routine-builder.md#recommendations).
- **Real defects caught and fixed during implementation & verification:**
  1. `guardAction("manage_routine", { kind: "meeting", meetingId })` returned `permission: forbidden` when a meeting had already been deleted by another coordinator (`resourceContext` returned `null`). Added `guardMeetingManage(meetingId)` in `src/lib/actions.ts` to verify base `manage_routine` first (still denying anonymous/viewer/teacher immediately with zero DB reads), return `"missing"` when the row is gone, and enforce department-scoped checks whenever the row exists.
  2. `moveMeetingAction` now explicitly runs `isInActiveTerm("meeting", meetingId)` so cross-term moves return `stale(..., "not_active_term")` consistently with every other id-based action (`scripts/safety/history.check.ts` exemption removed).
  3. During the compiled Edge two-coordinator run, **Use the saved version** was initially clickable during the brief window before `router.refresh()` delivered the refreshed `existing` prop. Disabled **Use the saved version** while `waitingForRefresh` is true (matching **Review my edit again**), rebuilt cleanly, and re-verified.

## Acceptance evidence

| Criterion | Status | Method and observed evidence |
| --- | --- | --- |
| **AC-01** | **Passed** | Both-adapter `RB-02B meeting revisions` safety group (PGlite + PostgreSQL 17.11): populated `0034 → 0035` upgrade preserves every other table byte-identically and every existing `meetings` column/row count, initializes every existing class to `revision = 1`, is idempotent on repeat migrate, and enforces `meetings_revision_ck` (`revision > 0`). |
| **AC-02** | **Passed** | Both-adapter `RB-02B` safety group: `createMeetingAction` starts at revision `1`; `updateMeetingAction` and `moveMeetingAction` increment `revision` by `1` and record `before.revision` / `after.revision` in `audit_events`; `savePatternAction` (`moveClasses: true` -> `applyMoves`) increments moved classes' revision by `1`. |
| **AC-03** | **Passed** | Both-adapter `RB-02B` safety group + `scripts/verify-meeting-revision.ts`: invalid (`0`, `-1`, `1.5`, `NaN`, `undefined`), stale, and missing revisions return `outcome.kind === "stale"` (`changed` / `missing`) with zero writes to `meetings`, `meeting_teachers`, `meeting_rooms` or `audit_events`. Actor display name and Asia/Dhaka time are reported when `after.revision === current.revision` (or `meeting.delete` for missing classes), and generic period-change wording is used after `applyMoves` so earlier editors are never falsely blamed. Zero messages match `/term|context/i`. |
| **AC-04** | **Passed** | PostgreSQL 17.11 real concurrent row-lock barrier races in `RB-02B`: `updateMeetingAction` vs `updateMeetingAction` and `deleteMeetingAction` vs `updateMeetingAction` on the same revision commit exactly one winner, refuse the contender as `stale` (`changed` / `missing`), preserve teacher/room rows, and leave zero orphan records. PGlite runs the equivalent serial sequence. |
| **AC-05** | **Passed** | Both-adapter `RB-02B` safety group (Undo succeeds when unchanged, refused with `"after your edit. Their change is kept."` after another coordinator's edit) + compiled Edge two-coordinator review (`scripts/review-routine-concurrency.ts --check`: Flow 5 verifies Undo refusal notice and preserved winner edit; `workbench.tsx` sends displayed revision on drag-and-drop moves and refreshes grid on stale refusal). |
| **AC-06** | **Passed** | `scripts/verify-meeting-revision.ts` (`placementChanges`, `placementsDiffer`, `formatPlacementSummary`) + compiled Edge two-coordinator review: Flow 1 (stale save keeps FSF's entries, shows `Saved now` vs `Your edit` with `· Changed`, disables Save, **Review my edit again** -> **Save my version** commits), Flow 2 (**Use the saved version** reloads MHR's values), Flow 3 (focus event triggers `"This class changed since you opened it."`), Flow 4 (removed class shows actor/time, plain-text entries, `Needs attention` note and **Close** without auto-recreating). |
| **AC-07** | **Passed** | Compiled Edge review at `1440 px`, `390 px`, and `320 px`: keyboard focus verified moving onto `role="alert"` on stale refusal; `0 px` page-wide horizontal overflow (`scrollWidth <= innerWidth`) and `0` `axe-core` WCAG 2.1 A/AA violations across all desktop and mobile captures (`01`–`07`), visually inspected. |
| **AC-08** | **Passed** | Both-adapter `RB-02B` (asserts `!("revision" in meeting)` on `MeetingView` and snapshot, and proves `candidateFrom(data).fingerprint` is identical before edit and after Undo at `revision = 3`), `T-03`, `GOV-01A`, `AUTH-02`, plus compiled Edge viewer check (read-only viewer sees `"View only"`, zero edit/delete controls, `/routine/export` returns 200 UTF-8 BOM CSV with no `revision` column). |
| **AC-09** | **Passed** | `scripts/verify-db-free.ts` guards `src/lib/meeting-revision.ts`; `npx tsc --noEmit`, `npm run lint`, all 38 `npm run test:domain` scripts, default Next.js 16.3.4 Turbopack `npm run build`, and 25 affected safety groups across PGlite and PostgreSQL 17.11 passed on disposable synthetic data with default PGlite directory metadata unchanged (`present`; never opened). |

## Checks run

1. **Typecheck, lint & domain tests:**
   - `npx tsc --noEmit` — passed (`0` errors).
   - `npm run lint` (`eslint .`) — passed (`0` errors, `0` warnings).
   - `npm run test:domain` — all **38** scripts passed, including `scripts/verify-db-free.ts` (with `meeting-revision`) and `scripts/verify-meeting-revision.ts`.
2. **Production build:**
   - `npm run build` (default Next.js 16.3.4 Turbopack) — passed cleanly (`Compiled successfully`, TypeScript passed, all routes built; only the pre-existing `src/db/target.ts` Turbopack tracing warning).
3. **Both-adapter safety suite (`SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin`):**
   - Passed **25** affected groups: `RB-02B meeting revisions` (PGlite + PostgreSQL 17.11), `T-01 isolation`, `T-03 two-term history`, `T-04 audit atomicity`, `AUTH-02 accounts` (PGlite + PostgreSQL 17.11), `ROM-01A rooms` (PGlite + PostgreSQL 17.11), `ROM-01B lifecycle` (PGlite + PostgreSQL 17.11), `ROM-01C maintenance` (PGlite + PostgreSQL 17.11), `GOV-01A publication review` (PGlite + PostgreSQL 17.11), `TCH-01 teacher records` (PGlite + PostgreSQL 17.11), `ATT-03B attendance schedule` (PGlite + PostgreSQL 17.11), `BUG-27 blocked deletes` (PGlite + PostgreSQL 17.11), `BUG-28 active terms` (PGlite + PostgreSQL 17.11), and `SET-01A workspace` (PGlite + PostgreSQL 17.11). Default PGlite directory metadata verified unchanged before and after every run (`present`; never opened).
   - **Disclosure of unrun checks:** The remaining **63** untouched older safety groups (out of 88 total) were not rerun because `RB-02B` does not touch their schemas, modules, or callers (`CAL-01B`, `CERT-01`, `LEAVE-01`, `TASK-01`, `GOV-01B`, `CRS-01`, `BAT-01`, `STU-01`, `OD-01`, etc.); `tests/ux/routine-builder.spec.ts` (`npm run test:ux`) was not run separately because `scripts/review-routine-concurrency.ts --check` verified the compiled production build directly on disposable PostgreSQL 17.11.
4. **Compiled Edge two-coordinator, mobile, viewer, CSV & axe review:**
   - `node node_modules/tsx/dist/cli.mjs scripts/review-routine-concurrency.ts --check` — passed completely (`0 px` overflow at `1440 px`, `390 px`, and `320 px`, `0` WCAG 2.1 A/AA axe violations, focus assertion on `role="alert"`, read-only viewer check, UTF-8 BOM CSV parity).
   - Visually inspected all 7 captures in `.tmp/rb-02b/browser/` (`01-stale-save-desktop-1440.png` through `07-stale-mobile-320.png`).

## Owner review command

Run on disposable synthetic PostgreSQL 17.11 (never opens the institutional database):

```powershell
$env:SAFE01_PG_BIN = "F:\AI\tools\pgsql-17.11\pgsql\bin"
npx tsx scripts/review-routine-concurrency.ts --serve
```

- Sign-in helper: `http://localhost:3271` (open **FSF** in a normal window and **MHR** in an InPrivate/second window, plus **Read-only Viewer**).
- Routine builder: `http://localhost:3270/routine?stream=HSC&view=day&day=0`
- Suggested live checks: open `CSE-2401` in both windows, save as MHR, save as FSF (compare **Saved now** vs **Your edit**, try **Review my edit again** -> **Save my version**, and **Use the saved version**); open `CSE-2403` and edit without saving in FSF, save in MHR, return focus to FSF tab; delete `CSE-2405` in MHR while open in FSF; save then Undo `CSE-2407` after MHR edits it.
