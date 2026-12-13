# RB-02B — Warn before saving over someone else's class change

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · Approved for implementation (`"Approve as recommended"`) · 13 December 2026, Asia/Dhaka

[Implementation plan](plan.md) · [Inspection record](verification.md) · [Desktop and phone sketches](mockups/index.html) · Parent amendment: [UX-01 Amendment A](../UX-01/amendment-a-routine-builder.md#recommendations) (`L6`) · Previous slice: [RB-02A](../RB-02A/spec.md) · Delivery sequence: [RB-02 / #33](../../plans/LOCAL_DELIVERY_2026-10-26.md)

**RB-02B** is the second independently scoped slice of issue #33 (`L6`: concurrent-edit warning). Today, when two coordinators (or one coordinator in two tabs) have the same class open in the Routine builder, the later save silently replaces the earlier one, and **Undo** can silently reverse someone else's later work. RB-02B gives every class a revision number, refuses a save, move, delete or undo that was based on an older version of the class, keeps the coordinator's entered values, shows who changed the class and what is different, and lets the coordinator either take the saved version or deliberately review and re-save their own. `L3` (copy and bulk moves) and `L5` (keyboard grid navigation) remain separate slices, so #33 stays open.

## Problem and inspected baseline

Inspected on branch `codex/rb-02b` from local `main` (`0d4f4a5`). Issue #33 was last read on 11 December 2026 (open; `L6` described as "warning when another coordinator changed the same class first"); it was not re-read because nothing suggests it changed.

- **No version on classes.** `meetings` (`src/db/schema.ts:460`) has no `revision` or `updated_at` column. UX-01 Amendment A deferred `L6` because it "needs a version or `updatedAt` check on classes (a schema change)".
- **Last writer wins silently.**
  - `updateMeetingAction` (`src/lib/actions.ts:233`) locks the row (`for update`) but only to check it still exists; it then overwrites day, times, teachers, rooms and the exception note with whatever the panel sent.
  - `moveMeetingAction` (`src/lib/actions.ts:168`) takes no row lock and overwrites the day and times.
  - `deleteMeetingAction` (`src/lib/actions.ts:321`) deletes whatever is currently stored, even if someone changed the class after the coordinator looked at it.
  - The panel (`src/components/routine-workbench/class-panel.tsx`) copies the class into local state when it opens and never notices newer data.
- **Undo can destroy later work.** Undo closures resend the earlier values (`updateMeetingAction(id, previous)`, `moveMeetingAction(id, back…)` in `class-panel.tsx:216/409` and `workbench.tsx:347`). If another coordinator changed the class in between, Undo silently overwrites their change.
- **Other writers.** Changing class periods can move classes in bulk (`applyMoves`, `src/lib/time-grid-actions.ts:83`, audited as `period_pattern`/`day_plan`). Automatic scheduling (`academic-actions.ts:651`) and class creation only insert. No other code updates `meetings`, `meeting_teachers` or `meeting_rooms`.
- **Established pattern.** Rooms (`ROM-01A/B`), room maintenance, courses, term calendars and extra-load claims already use an integer `revision` with a compare-and-set update and the shared `stale(message, "changed" | "missing")` result (`src/lib/action-result.ts`). Several forms already show "Your entries are kept. Nothing was saved."
- **Publications must not change.** Publication snapshots store `MeetingView` objects directly (`buildSnapshot`, `src/lib/serialize.ts:209`) and their content fingerprint decides whether the draft differs from the published routine. A revision number must therefore stay **out of** `MeetingView`, snapshots, CSV and official outputs.
- **Callers to update.** The four actions are called from `class-panel.tsx`, `workbench.tsx`, `term-write-context.tsx`, `audit.check.ts` and ten safety scenario files (about 23 call sites).
- **Dependencies.** `UX-01` (#18), `RB-02A`, `ROM-01A/B/C`, `GOV-01A` and `CAL-01B` are merged on local `main`. No external gate blocks RB-02B.

## Outcome and scope

- **Outcome:** a coordinator can no longer unknowingly overwrite, move, delete or undo over a class that someone else changed after it was opened. Nothing is saved in that case; their entered values stay in the panel, and they see what changed, who changed it and when (where the record says), with two clear ways forward.
- **Included:**
  - Additive, idempotent migration `0035_meeting-revisions`: `meetings.revision integer not null default 1`, check `revision > 0`. Existing classes start at revision 1.
  - Compare-and-set revision checks in `updateMeetingAction`, `moveMeetingAction` and `deleteMeetingAction` (each requires an expected revision); revision increments in those actions and in period-change moves (`applyMoves`).
  - The Routine builder sends the revision it displayed with every save, panel move, drag-and-drop move, delete and Undo.
  - The panel's stale state (comparison, who/when, "Use the saved version", "Review my edit again"), the "removed by someone else" state, a non-blocking "changed since you opened it" notice, and Undo refusal.
  - A pure, database-free module `src/lib/meeting-revision.ts` (expected-revision parsing, field-by-field change summary and wording) with domain tests.
- **Excluded:**
  - `L3` (copy day/batch pattern, bulk move, cross-row drag) and `L5` (arrow-key grid navigation, shortcuts).
  - Live presence ("X is editing this class"), locks that block others from opening a class, background polling, and merging two people's edits automatically.
  - Revision checks on other records (teachers, rooms, groups, OD commitments already have their own rules or are out of scope), and on class creation and automatic scheduling (they only add classes; the existing clash and room locks still apply).
  - Any change to `MeetingView`, publication snapshots or fingerprints, `/routine/export`, `/routine/official`, `/public/routine`, dated class changes (`RUT-05`) or attendance.
  - Applying `0035` (or `0022`–`0034`) to the institutional database. That stays a separate, backed-up, owner-approved operation.

## Required behavior

### Revisions (D-1)

- Each class has `revision`, starting at 1. Any change that alters its day, times, teachers, rooms or exception note increments it by exactly 1 in the same transaction as the change: panel saves, moves (panel or drag), and class moves caused by a period change.
- The revision lives in a separate `meetingRevisions` map that `getPortalData()` returns beside `meetings`. It is never added to `MeetingView`, so snapshots, fingerprints, comparisons and exports stay byte-identical.
- Audit `before`/`after` for `meeting.update` and `meeting.move` include the revision. `meeting.delete` records the deleted row (which includes the revision).

### Server checks (D-2)

- `updateMeetingAction`, `moveMeetingAction` and `deleteMeetingAction` each take an `expectedRevision`. A missing, non-integer or non-positive value is refused as stale: "Reload the Routine builder before changing this class." (This also protects tabs that were open before the upgrade.)
- Each action locks the class row (`select … for update`) inside its existing transaction, compares the stored revision with `expectedRevision`, and only then writes `revision = revision + 1`. Moves gain the row lock they lack today. Room locks, maintenance checks and the clash check keep their current order and rules.
- A quick check before the clash analysis returns the same stale answer early when the loaded class already differs, so the coordinator is not shown clash messages for a version they never saw.
- **Changed:** `stale(…, "changed")`. Nothing is written and no audit event is added. The message names who changed it and when (in Asia/Dhaka time) **only when** the latest `meeting.update`/`meeting.move` audit event for that class matches the stored revision (`after.revision === current.revision`), for example `"MHR (Routine coordinator) changed this class at 2:14 PM. Nothing was saved."` Otherwise (for example after a period-change move that incremented the revision without a `meeting.*` audit row) it says `"This class changed after you opened it (for example through a change to the class periods). Nothing was saved."`
- **Missing:** a class that no longer exists (checked after verifying active-term scope on all three actions so historical-term classes still return `not_active_term`) gives `stale(…, "missing")`, naming the actor and Dhaka time when a `meeting.delete` audit event exists: `"This class was removed from the working draft by NAME at TIME. Nothing was saved."` (or `"This class was removed from the working draft. Nothing was saved."` otherwise).
- **Stale wording vs term-switch banner:** class-revision stale messages intentionally avoid the words "term" and "context" so `TermWriteProvider` never mistakes a single-class conflict for an active-term switch.
- The check is based on the version, not on the person: a coordinator's own change in another tab is treated the same way.
- Two simultaneous saves based on the same revision: exactly one succeeds and the other is refused as stale (verified with a real PostgreSQL race).
- Period changes (`applyMoves`) keep working on the current stored classes without an expected revision. They are already a deliberate bulk action with its own review step, and they increment each moved class's revision so that open panels notice.

### What the coordinator sees (D-3, D-4, D-5)

- **Stale refusal in the panel (Save, Move to a free time, or Delete class).** The panel stays open with every entered value kept. A clay `role="alert"` box shows the server message and a compact comparison of **Saved now** against **Your edit** for day and time, teachers, rooms and approved exception. Only rows that differ are marked (with a "Changed" word, not just colour). The panel refreshes the page data in the background (`router.refresh()`) so the comparison and clash checks use the saved version. Two actions:
  - **Use the saved version** discards the coordinator's edits and reloads the panel from the saved class. Focus moves to the panel heading.
  - **Review my edit again** keeps the entered values, adopts the new revision, and re-runs the clash check against the saved data. The Save button reads **Save my version** and still needs a separate press. Nothing is saved automatically. (If the entered values already match the saved version, the panel says so and offers **Close**.)
- **Removed by someone else.** The panel says the class was removed, and by whom and when where known, with the coordinator's entered values listed as plain text so they can be noted down, and a **Close** button. The teaching group then appears as unplaced in **Needs attention**, where it can be added again on purpose. The class is not recreated automatically.
- **Changed since you opened it.** If newer page data arrives while the panel is open (after the coordinator's own change elsewhere, a manual refresh, or when the browser tab regains focus while the panel has unsaved edits), and the class's revision is now higher, a non-blocking gold notice appears above the Save button: `"This class changed since you opened it."` (without adding an extra audit query to `getPortalData()`). It offers the same **Saved now** vs **Your edit** comparison and the same two actions. Without unsaved edits, the panel simply updates to show the saved version.
- **Drag-and-drop moves.** Dragging a class on the grid or onto a day tab sends the displayed revision. A stale refusal shows the message in the workbench notice (`"CSE-2401 was not moved. …"`) and refreshes the grid (`router.refresh()`). There is no Undo for a refused move.
- **Undo.** Undo after a save or move expects the revision the change produced (displayed revision + 1). If someone changed the class again in the meantime, Undo is refused: "Could not undo: MHR changed this class at 2:16 PM after your edit. Their change is kept." Undo after a delete still re-adds the class as a new class through `createMeetingAction`, with the usual clash check.
- **Read-only viewers** never see edit controls (RB-02A) and are not affected.
- Wording is plain, the alert is announced, focus is never lost, the layout works at 1440, 390 and 320 px with no page-wide overflow, and status never relies on colour alone.

## Acceptance criteria

| ID | Observable condition | Verification method |
| --- | --- | --- |
| AC-01 | Migration `0035` adds `meetings.revision` (not null, default 1, check `> 0`) without changing existing rows' other columns. Every existing class reads revision 1. Re-applying is a no-op. Drizzle schema and journal match. | Both-adapter safety group on a populated synthetic copy (PGlite + PostgreSQL 17.11): catalog, row count and value parity before/after, reapply check. |
| AC-02 | Update, move and delete with the current revision succeed. Update and move increase the revision by exactly 1 and record it in audit `before`/`after`. A period change that moves classes increases each moved class's revision by 1. Creation and automatic scheduling start new classes at 1. | Both-adapter safety group. |
| AC-03 | Update, move or delete with an older, newer, missing or invalid revision returns a `stale` outcome (`changed`) and leaves `meetings`, `meeting_teachers`, `meeting_rooms` and `audit_events` unchanged. A removed class returns `stale` (`missing`). The message names the actor and Dhaka time when a newer `meeting.*` audit event exists, and uses the generic wording otherwise (for example after a period change). | Both-adapter safety group plus pure tests of the message builder. |
| AC-04 | Two concurrent updates (and update against delete) based on the same revision: exactly one commits and the other is refused as stale, with no lost teacher/room rows. | Real concurrent race on PostgreSQL 17.11. PGlite runs the same sequence serially. |
| AC-05 | Undo after one's own save or move succeeds when nothing else changed. After another coordinator's later change, Undo is refused with "Could not undo: …", and the other change stays intact. Panel moves and drag-and-drop send the displayed revision, and a stale move shows a notice and refreshes the grid. | Both-adapter safety group (action level) plus compiled Edge flow with two browser contexts. |
| AC-06 | In the panel: a stale save keeps the entered values, shows the Saved now / Your edit comparison with differing rows marked in words, and offers **Use the saved version** (panel reloads from saved data) and **Review my edit again** (values kept, clash check re-run against saved data, separate **Save my version** press). A removed class shows the removed state with Close. Newer data arriving while there are unsaved edits shows the "changed since you opened it" notice. | Pure tests of the change summary plus compiled Edge flows with two browser contexts. |
| AC-07 | The new states are keyboard-operable, announced (`role="alert"`/`status`), keep focus in the panel, and have 0 px page overflow at 1440, 390 and 320 px and 0 axe WCAG 2.1 A/AA violations. | Compiled Edge captures, keyboard checks and `axe-core`. |
| AC-08 | `MeetingView`, publication snapshots and content fingerprints, publication comparison, `/routine/export` CSV, `/routine/official` and `/public/routine` are unchanged for the same draft. Read-only viewers see no edit controls, and the raw actions still deny them. | `T-03`/`GOV-01A` regressions, CSV byte comparison before/after, `AUTH-02`, and a compiled viewer check. |
| AC-09 | `src/lib/meeting-revision.ts` passes `verify-db-free.ts`. `npx tsc --noEmit`, `npm run lint`, `npm run test:domain`, `npm run build` and the affected safety groups on PGlite and PostgreSQL pass on disposable synthetic data. Institutional storage is untouched. | CLI suite, both-adapter safety run and the verification record. |

## Owner decisions

Approved as recommended on 13 December 2026 (`"Approve as recommended"`; see [plan.md](plan.md#approval-record)):

| ID | Topic | Recommended option | Alternative(s) |
| --- | --- | --- | --- |
| **D-1** | **How a class's version is tracked** | Add an integer `revision` to `meetings` (migration `0035`, additive, default 1). Increment it in the same transaction as every change, and keep it out of `MeetingView` and publications. This matches the existing room, calendar and claim revisions. | (a) **No migration:** the browser sends the day, times, teachers, rooms and note it displayed, and the server compares them with the stored values. *This works without a schema change, but it is longer to send and compare, and it cannot see future fields or changes that end up with the same values.* (b) An `updated_at` timestamp. *Not recommended: clock precision and time-zone handling differ between PGlite and PostgreSQL.* (c) A database trigger that increments the revision. *Harder to read and test than the explicit pattern used elsewhere.* |
| **D-2** | **Which actions are checked** | Check saves, moves (panel and drag), deletes and Undo. Period changes increment revisions but are not checked against an expected revision. Creation and automatic scheduling are unchanged. | Also require an expected revision for period changes. *This would refuse a reviewed bulk change whenever any affected class had been edited since the review, with little benefit, because the period change already re-reads the current classes.* |
| **D-3** | **What happens after a refused save** | Save nothing and keep the entered values. Show **Saved now** against **Your edit**, with **Use the saved version** and **Review my edit again** (a second, explicit **Save my version**). A removed class is not recreated automatically. | (a) A simple "Reload the page" message. *Simpler, but the coordinator loses their edit.* (b) Offer **Overwrite anyway** in one press. *Too easy to destroy someone's change without looking at it.* (c) Merge fields automatically. *Unclear results for teachers and rooms.* |
| **D-4** | **Noticing a change before pressing Save** | No background polling. Show the "changed since you opened it" notice whenever newer page data arrives, and refresh once when the tab regains focus while the panel has unsaved edits. | (a) Detect only when saving. *Smallest change, but the coordinator may finish a long edit first.* (b) Poll every 60 seconds while a panel is open. *Repeats the full builder data load for every open tab.* (c) Live presence ("MHR is editing"). *Needs a real-time channel, which is out of scope.* |
| **D-5** | **Showing who changed it** | Show the name and Dhaka time from the latest `meeting.*` audit event to `manage_routine` holders, for example "MHR (Routine coordinator) changed this class at 2:14 PM". Use generic wording when no such event exists (for example after a period change). | Never name the person and always say "Someone changed this class". *More private, but less useful: coordinators would have to ask around to find out who changed the class.* |

## Decisions and sources

- Parent issue: [#33 RB-02](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33). Read on 11 December 2026 during [RB-02A](../RB-02A/verification.md) and not re-read.
- Deferred design origin: [UX-01 Amendment A](../UX-01/amendment-a-routine-builder.md#recommendations) (`L6`).
- Preserved contracts: [RB-02A](../RB-02A/spec.md) (row modes and read-only mode), [GOV-01A](../GOV-01A/spec.md) (publication review and fingerprints), [ROM-01A](../ROM-01A/spec.md) (revision/stale pattern), [SAFE-01 result contract](../../../src/lib/action-result.ts).
- No institutional decision (`D-01`–`D-07`) is newly required or changed by RB-02B.
