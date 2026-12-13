# RB-02B — Implementation plan

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · Accepted and merged locally · 13 December 2026, Asia/Dhaka

Branch `codex/rb-02b` from local `main` at `0d4f4a5`. [Specification and decisions](spec.md) · [Inspection record](verification.md) · [Workflow sketches](mockups/index.html)

## Inspection and proposed approach

- **Schema (D-1).** Migration `drizzle/0035_meeting-revisions.sql`, additive and idempotent:
  - `ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "revision" integer NOT NULL DEFAULT 1;`
  - drop and re-add `meetings_revision_ck CHECK ("revision" > 0)`.
  - Add the journal entry and `revision` in `src/db/schema.ts`. No backfill is needed beyond the default.
- **Pure module `src/lib/meeting-revision.ts`.** Register it in `scripts/verify-db-free.ts`, and add tests in `scripts/verify-meeting-revision.ts` (wired into `test:domain` and `test:routine`). It provides:
  - `parseExpectedRevision(value)`.
  - `placementChanges(saved, mine, lookups)`: a field-by-field comparison of day and time, teachers, rooms and exception, with display labels.
  - `staleMessage({ kind, actor, at, intent })`: wording for changed, removed and Undo, with Dhaka time formatting and the generic fallback.
- **Server (D-2, D-5)** in `src/lib/actions.ts`:
  - `updateMeetingAction(id, update, expectedRevision, context?)`, `moveMeetingAction(id, day, start, end, expectedRevision, context?)` and `deleteMeetingAction(id, expectedRevision, context?)`.
  - Each action rejects a missing or invalid revision, checks active-term scope (`isInActiveTerm`, adding the explicit check to `moveMeetingAction` as well so historical-term moves still return `not_active_term`), checks early against `data.meetingRevisions`, and then locks the row `for update` inside the transaction and compares again. Moves get the row lock they lack today, and deleting a missing row now rolls back with `stale(..., "missing")` instead of writing an empty `meeting.delete` audit. The update is a compare-and-set (`where id = ? and revision = ?`) that writes `revision + 1`. A mismatch throws a typed `MeetingChanged` error, caught as `stale(...)` after rollback, so nothing (including the audit) is written.
  - The who/when lookup reads the latest `audit_events` row with `entity = 'meeting'` and `entity_id = id`, using `actorDisplayName` and `at`. For `changed`, it names the actor only when `after.revision === current.revision` (so a later bulk period change never blames an earlier editor); for `missing`, it uses `action = 'meeting.delete'`. It runs only for `manage_routine` callers who reach the stale branch. Messages intentionally avoid the words `term` and `context` so `TermWriteProvider`'s global term-switch banner is never triggered.
  - `applyMoves` (`src/lib/time-grid-actions.ts`) writes `revision = revision + 1`.
  - `src/lib/data.ts` adds `meetingRevisions: Record<number, number>`, built from the meetings query that is already loaded. It is not added to `MeetingView` (`serialize.ts`), so snapshots and fingerprints cannot change.
  - Update `term-write-context.tsx` to the new signatures.
- **UI (D-3, D-4)** in `src/components/routine-workbench/`:
  - `workbench.tsx` passes `meetingRevisions` to the panel and drag handler. Undo closures expect the displayed revision + 1 (valid because the atomic `revision = revision + 1` compare-and-set guarantees the committed revision). A stale drag move result produces the error notice and calls `router.refresh()`.
  - `class-panel.tsx`:
    - store `openedRevision`, and add a stale state from the server result (`outcome.kind === "stale"`).
    - add a `<RevisionConflict>` block showing the Saved now / Your edit comparison (a `<dl>` or table, with the word "Changed" on rows that differ).
    - add **Use the saved version**, which remounts the panel through a new key that includes the revision.
    - add **Review my edit again**, which adopts the fresh revision and keeps the values. Save then reads **Save my version**.
    - add a removed state with Close.
    - add the "changed since you opened it" notice when `meetingRevisions[id] > openedRevision`.
    - refresh once on `visibilitychange`/`focus` while there are unsaved edits.
  - Consult the installed Next.js 16 guides in `node_modules/next/dist/docs/` for `router.refresh()` and Server Function return values before coding.
- **Callers to update:** `scripts/safety/audit.check.ts` and the safety children (`action-probe`, `active-term-scenarios`, `attendance-schedule-scenarios`, `delete-scenarios`, `room-lifecycle-scenarios`, `room-maintenance-scenarios`, `room-scenarios`, `teacher-scenarios`, `term-scenario`, `term-workspace-scenarios`).
- **New safety group `RB-02B meeting revisions`** (PGlite and PostgreSQL 17.11) covers:
  - migration catalog, defaults, reapply and populated-copy parity.
  - increments, refusals with unchanged rows and audit, missing class, Undo refusal and period-change increments.
  - a real concurrent update/update and update/delete race on PostgreSQL.
- **Compiled review script `scripts/review-routine-concurrency.ts`** (`--check` / `--serve`): two Edge browser contexts as two coordinators on disposable PostgreSQL. It covers the stale save, both recovery actions, the removed state, the focus notice, Undo refusal and drag refusal, with captures at 1440/390/320 px, keyboard focus, axe, a read-only viewer, and CSV/publication parity.

## Approval record

- **13 December 2026, owner:** "Go for the next task". Every numbered item in the local delivery plan was done, so the owner was asked to choose. They chose "RB-02 L6: warn before saving over a class someone else changed at the same time … (small, protects data)". This authorizes T-01 (`e04a1e9`).
- **13 December 2026, owner:** `"Approve as recommended"`. D-1–D-5 in [spec.md](spec.md#owner-decisions) are approved as recommended, authorizing T-02–T-06 on `codex/rb-02b` (including additive idempotent migration `0035_meeting-revisions`). Remote GitHub pushes, issue closure, and institutional database operations remain unauthorized.
- **13 December 2026, owner:** `"accept"`. Owner accepted delivery `463efc6` on `codex/rb-02b`, authorizing T-07 (recording acceptance and merging into local `main`). Parent issue #33 stays open for remaining `L3`/`L5` slices; remote GitHub push/sync and institutional database operations remain separate and unauthorized.

## Tasks

- [x] T-01: Inspect the meeting schema, the four meeting actions, period-change moves, automatic scheduling, snapshot/fingerprint construction, the Routine builder panel, Undo and drag paths, existing revision/stale patterns and the safety callers. Create `codex/rb-02b` and propose `spec.md` (D-1–D-5, AC-01–AC-09), `plan.md`, `verification.md` and `mockups/index.html`. (`e04a1e9`)
- [x] T-02: Record and commit the owner's decisions on D-1–D-5 (`"Approve as recommended"`, 13 December 2026) and the implementation approval before any code changes. (`2510428`)
- [x] T-03: Migration `0035`, schema/journal, `src/lib/meeting-revision.ts` and `scripts/verify-meeting-revision.ts` (register in `verify-db-free.ts`, `test:domain`, `test:routine`). Covers AC-01 and AC-09. Depends on T-02. (`e4352db`)
- [x] T-04: Server checks and increments in `actions.ts` and `time-grid-actions.ts`, `meetingRevisions` in `data.ts`, the new signatures in `term-write-context.tsx`, updates to all safety callers, and the new `RB-02B` safety group. Covers AC-02–AC-05 and AC-08. Depends on T-03. (`d5cb41a`)
- [x] T-05: Workbench and panel: revision plumbing, conflict comparison, recovery actions, removed state, the changed-since-opened notice with focus refresh, Undo and drag refusal. Covers AC-05–AC-07. Depends on T-04. (`e22ec5b`)
- [x] T-06: Verify on disposable synthetic data:
  - `npx tsc --noEmit`, `npm run lint`, `npm run test:domain` (all 38 scripts) and default `npm run build`;
  - 25 affected safety groups on PGlite and PostgreSQL 17.11 (`RB-02B`, `T-01`, `T-03`, `T-04`, `AUTH-02`, `ROM-01A/B/C`, `GOV-01A`, `TCH-01`, `ATT-03B`, `BUG-27`, `BUG-28`, `SET-01A`; remaining 63 untouched groups disclosed);
  - `scripts/review-routine-concurrency.ts --check` (two Edge contexts on disposable PostgreSQL 17.11, `0 px` overflow at 1440/390/320 px, `0` axe WCAG 2.1 A/AA violations, 7 visually inspected captures, read-only viewer & UTF-8 BOM CSV parity);
  - recorded full evidence and the owner review command in [verification.md](verification.md).
  Covers AC-01–AC-09. Depends on T-05. (`e22ec5b`, `463efc6`)
- [x] T-07: Owner accepted delivery (`"accept"`, 13 December 2026); recorded acceptance and merged `codex/rb-02b` into local `main` (parent issue #33 stays open for `L3`/`L5`; no remote push). Depends on T-06.

## Verification and delivery

- Planning verification (T-01): relative links and anchors, static HTML/CSS review and a headless Edge render of `mockups/index.html` at 1440, 390 and 320 px, plus `git diff --check`. No application code or database commands are run in T-01.
- Final checks (T-06) are listed in T-06. Never touch institutional storage, run `db:reset` on it, or push without authorization. Applying `0035` to the institutional database is a separate, backed-up, owner-approved operation together with `0022`–`0034`.

## Current checkpoint and exact handoff

- **Status:** **Accepted and merged locally** (`"accept"`, 13 December 2026). Parent issue #33 stays open for remaining `L3`/`L5` slices; nothing is pushed.
- **Branch / base:** `codex/rb-02b` (from local `main` `0d4f4a5`) merged into local `main`. Completed checkpoints: T-01 (`e04a1e9`), T-02 (`2510428`), T-03 (`e4352db`), T-04 (`d5cb41a`), T-05/review script (`e22ec5b`), T-06 (`463efc6`), T-07 (this acceptance record and local merge into `main`). Three pre-existing unrelated unstaged working-tree edits (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) remain untouched and unstaged.
- **Next session handoff:** Start from local `main`. The owner selects the next bounded item for inspection and specification only (such as remaining `RB-02 / #33` slices `L3` copy/bulk move or `L5` keyboard grid navigation, an external-gate item `AUTH-01 / #1`, `RUT-03 / #3`, `DEP-01 / #19`, an owner-requested GitHub synchronization, or a separate backed-up owner-approved institutional migration `0022`–`0035`). Nothing new is authorized yet.
