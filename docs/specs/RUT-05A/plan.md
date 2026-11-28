# RUT-05A — Implementation plan

[Issue #39](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/39) · Approved · 28 November 2026, Asia/Dhaka

Branch `codex/rut-05a` from local `main` at `a8e5aa4`. [Specification and decisions](spec.md) · [Workflow sketches](mockups/index.html)

## Proposed approach

- **Storage.** Forward-only migration `0026`:
  - `class_changes` as in the specification, with check constraints per kind and partial unique indexes for one active change of each kind per occurrence;
  - `class_change_rooms` and `class_change_teachers` for make-ups;
  - `attendance_sessions.class_change_id` (nullable foreign key), and `class_change` added to the allowed schedule bases.

  No existing row is updated.
- **Rules.** A database-free module, `src/lib/class-changes.ts`, holds:
  - field parsing and the refusal rules for each kind;
  - `scheduleOn(date)`, built on `routineClassesOn`, CAL-01 `lookupDate` and the active changes;
  - the Needs review comparison against the stored copy;
  - date-level clash checks for teacher, room, batch, maintenance (`maintenanceOnDate`), verified room commitments, class hours and breaks, and capacity.

  Domain tests cover each rule.
- **Writes.** `src/lib/class-change-actions.ts` has `record` and `withdraw`. Each runs in the term write context and takes a per-term class-change advisory lock. It rereads the term, routine, calendar, maintenance and changes, rechecks everything, and writes the row and one audit event in one transaction. It returns the shared `ActionResult` (`invalid`, `conflict`, `stale`, `denied`).
- **Attendance.** `attendanceToday` and session creation read `scheduleOn`. Session creation accepts basis `class_change` with a change id, and allows the substitute for that occurrence. Cancel and withdraw refuse when a non-voided session is linked.
- **Reads and screens.** Add a loader for `/routine/changes`, the record and withdraw dialogs (reusing the confirm dialog, ATT-02 feedback and focus rules), the My routine "Changes in the next 14 days" list, and the room date check using `scheduleOn`.

## Approval record

- 28 November 2026, owner: "Start RUT-05", in reply to the question of which item to inspect next. This starts RUT-05 inspection and specification from local `main`. It does not approve implementation.
- 28 November 2026, owner: "Approve as recommended", in reply to "Approve D-1–D-8 as recommended?". D-1–D-8 are accepted unchanged and implementation of T-03–T-06 is authorized. Institutional migration and the out-of-scope items are not authorized.
- 28 November 2026, owner: "Accept and merge", in reply to "Do you accept RUT-05A for merging into local main?". This accepts delivery `68b61ba` and authorizes T-07. #39 stays open for RUT-05B.

## Tasks

- [x] T-01 — Inspect issue #39, CAL-01, ATT-03B, ROM-01C, GOV-01A and the routine, attendance, room and calendar code. Present this specification, D-1–D-8 and the sketches.
- [x] T-02 — Record and commit the owner's decisions and implementation approval.
- [x] T-03 — Add migration `0026`, `class-changes.ts` with domain tests, and the audited record and withdraw actions with the class-change lock. Covers AC-01–AC-03 and AC-07.
- [x] T-04 — Connect Today, attendance session creation, the substitute permission and the live-session refusals. Covers AC-04.
- [x] T-05 — Build Class changes, its forms and history, the My routine list and the room date check. Covers AC-05 and AC-08.
- [x] T-06 — Verify on disposable data: both adapters, migration recovery, output fingerprints, a new safety group, the affected safety groups (ATT-03B, ROM-01C, CAL-01, GOV-01A) and compiled Edge review at desktop, 390 px and 320 px with a coordinator, a teacher and a substitute. Record the evidence and a runnable owner review. Covers AC-01–AC-09.
- [x] T-07 — Record owner acceptance and merge into local `main`. #39 stays open for RUT-05B.

## Verification and delivery

Run typecheck, lint, domain tests and the default build with disposable configuration. Add a SAFE-01 group for both adapters covering:

- migration from a populated database, with existing rows unchanged;
- each kind with allowed and refused capabilities, field limits, refusals and audit events;
- clash blockers and confirmations, two concurrent bookings of one room, and stale pages;
- Needs review after a routine change and republication;
- attendance with basis `class_change`, the substitute's permission and live-session refusals;
- backup, restore and reapply;
- before and after fingerprints of publication, public, archive, CSV, official package and A4 outputs.

Extend the UX review fixture with dated changes and a substitute teacher account. Review compiled Edge with keyboard and axe. If the default Turbopack build fails, report its actual result and the isolated Webpack result, as in earlier deliveries.

## Current checkpoint and exact handoff

- **28 November — accepted and merged locally at `ffc09a9`.** Acceptance `4e28b8a` covers delivery `68b61ba`. The merged tree is identical to the verified branch. **Next:** the owner starts RUT-05B (free-teacher and free-room search by date, printed notices and extra-load links; the rest of #39) or LEAVE-01 / #40 (next in the delivery sequence), or chooses another item, from local `main` with inspection and specification only. Nothing new is authorized. Migrating the institutional database to `0022`–`0026` remains a separate, backed-up, owner-approved operation.
- **28 November — accepted by the owner.** "Accept and merge" covers delivery `68b61ba`.
- **28 November — delivered for inspection.** T-03–T-06 are done on `codex/rut-05a`. The [verification record](verification.md) covers the checks, both new safety groups, the affected groups on both adapters and the compiled Edge review. No institutional database was opened. **Next:** owner inspection, then T-07 (record acceptance and merge into local `main`). #39 stays open for RUT-05B.
- **28 November — approved.** The owner approved D-1–D-8 as recommended. T-03 starts on `codex/rut-05a`.
- **28 November — specification presented.** T-01 is done on `codex/rut-05a`. The specification, D-1–D-8 and the sketches await the owner's decisions. No code, schema or database has changed.

> RUT-05A is complete. The next session starts from local `main`: RUT-05B (free-teacher and free-room search by date, printed notices, extra-load links; the rest of #39) or another owner-chosen item, with inspection and specification only. Migrating the institutional database to `0022`–`0026` remains a separate, backed-up, owner-approved operation.
