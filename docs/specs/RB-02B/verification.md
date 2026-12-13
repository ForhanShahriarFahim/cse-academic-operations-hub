# RB-02B — Inspection and verification record

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · [Specification](spec.md) · [Implementation plan](plan.md) · [Workflow sketches](mockups/index.html)

Status: inspection and planning only (T-01) · 13 December 2026, Asia/Dhaka

## Inspection, 13 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/rb-02b` was created from local `main` (`0d4f4a5`, after the CAL-01B merge). Three pre-existing unrelated working-tree changes (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) were left untouched and unstaged.
- **GitHub.** No GitHub read or write this session. Issue #33's `L6` wording comes from the 11 December 2026 read recorded in [RB-02A verification](../RB-02A/verification.md) and from [UX-01 Amendment A](../UX-01/amendment-a-routine-builder.md#recommendations).
- **Code inspected:**
  - `src/db/schema.ts`: `meetings`, `meeting_teachers`, `meeting_rooms`, `audit_events`, and the existing `revision` columns.
  - `src/lib/actions.ts`: create, move, update and delete actions.
  - `src/lib/time-grid-actions.ts` (`applyMoves`) and `src/lib/academic-actions.ts` (automatic scheduling inserts).
  - `src/lib/action-result.ts` (`stale` outcome) and `src/lib/room-lifecycle-transaction.ts` (revision compare pattern).
  - `src/lib/serialize.ts` (`MeetingView`, `buildSnapshot` schema 5), `src/lib/routine-publication.ts` (`candidateFrom` fingerprint) and `src/lib/data.ts` (meetings query).
  - `src/components/routine-workbench/class-panel.tsx` and `workbench.tsx` (save, move, delete, Undo, drag, panel key) and `src/components/term-write-context.tsx`.
  - Every writer of `meetings`/`meeting_teachers`/`meeting_rooms` in `src/`, plus the action callers in `scripts/safety/`.
- **Findings** (detailed in [spec.md](spec.md#problem-and-inspected-baseline)):
  - Saves are last-writer-wins.
  - Moves take no row lock.
  - Deletes ignore intervening changes.
  - Undo can overwrite later work.
  - Period changes move classes without an audit event on the class.
  - Snapshots embed `MeetingView`, so the revision must stay out of it.

## Planning checks (T-01)

- Documentation only: `spec.md`, `plan.md`, this record and `mockups/index.html`, plus pointer updates in the brief and the local delivery plan. No application code, test, schema or database change. No database command was run.
- Checks run (13 December 2026):
  - All relative links and markdown heading anchors across `docs/specs/RB-02B/*`, `docs/PROJECT_BRIEF.md` and `docs/plans/LOCAL_DELIVERY_2026-10-26.md` verified present.
  - `git diff --check docs/` clean (no trailing whitespace or conflict markers).
  - Headless Edge (Playwright) render and overflow check of `docs/specs/RB-02B/mockups/index.html` passed with `0 px` page-wide horizontal overflow at `1440 px` (`scrollWidth 1440`), `390 px` (`scrollWidth 390`), and `320 px` (`scrollWidth 320`); all three full-page captures visually inspected.

## Acceptance evidence

Pending: implementation is not authorized yet. AC-01–AC-09 are defined in [spec.md](spec.md#acceptance-criteria).
