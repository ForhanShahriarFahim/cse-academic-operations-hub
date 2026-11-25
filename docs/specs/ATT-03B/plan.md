# ATT-03B — Implementation plan

[Issue #10](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/10) · Approved · 25 November 2026, Asia/Dhaka

Branch `codex/att-03b` from local `main` at `47560d0`. [Specification and decisions](spec.md) · [Inspection evidence](verification.md) · [Workflow sketches](mockups/index.html)

## Proposed approach

- **Storage.** Forward-only migration `0024` adds three columns to `attendance_sessions`:
  - `schedule_basis`: text, not null, default `unrecorded`, checked against `routine`, `unscheduled` and `unrecorded`.
  - `unscheduled_kind`: text, nullable, checked against `makeup`, `extra`, `moved` and `other`.
  - `unscheduled_reason`: text, nullable.

  Check constraints make the basis and its fields consistent. `routine` needs `meeting_id` and no kind or reason. `unscheduled` needs a kind and a reason and no `meeting_id`. `unrecorded` has none of them. The defaults turn existing rows into `unrecorded`, and nothing else is written. The existing `meeting_id` foreign key and the routine delete guard are reused.
- **Rules.** A database-free module holds three pieces. *routine classes for a date* generalizes `attendanceToday` to any date and group. *calendar check and phase suggestion* builds on `lookupDate` and the midterm entries. *basis validation* checks the kind and the reason. Domain tests cover all three.
- **Writes.** `createAttendanceSessionAction` accepts the basis fields and the calendar confirmation. Under the existing per-group create lock, it re-derives the routine class and the calendar status before the duplicate check, and inserts every captured student as `present`. A new `details` command in `changeAttendanceSessionAction` edits the basis and time of draft or reopened sessions with the ATT-03A revision check, the duplicate check and one audit event. The Today match accepts a linked session.
- **Reads.** The attendance loader adds the basis fields, the linked class label, the term calendar entries and teaching range, and the routine classes for the group. Suggestions for a newly chosen date are computed on the client from those data, and the server recomputes them on write.
- **Interface.** The create form gains a date-driven routine picker, an unscheduled panel, the calendar notice with its confirmation, and the phase hint, and opens the new roll-call after creation. The Today card's **Start roll-call** opens the prefilled form. The roll-call gains status button groups, search, the live count bar (pinned on phones), the unsaved-changes guard and **Edit details**. The ATT-02 feedback and ATT-03A dialog and focus rules are reused.

## Approval record

- 25 November 2026, owner: "ATT-03B / #10", in reply to the choice between ATT-03B and GOV-01. This starts ATT-03B inspection and specification from local `main`. It does not approve implementation.
- 25 November 2026, owner: "Approve D-1–D-8". D-1–D-8 are accepted unchanged and implementation of T-03–T-06 is authorized. Institutional migration and the out-of-scope items are not authorized.

## Tasks

- [x] T-01 — Inspect issue #10, the owner's 30 September notes, the ATT-03A records and the current session, routine and calendar code. Present this specification, its decisions and the sketches.
- [x] T-02 — Record and commit the owner's decisions and implementation approval.
- [x] T-03 — Add migration `0024`, the routine-for-date, calendar and basis rules, the create changes (basis, confirmation, Present default) and the audited `details` command. Covers AC-01–AC-03, AC-06 and AC-07.
- [x] T-04 — Add the create form, the Today prefill, opening the roll-call after creation, and Edit details. Covers AC-01–AC-04 and AC-08.
- [x] T-05 — Add the status buttons, search, live counts, the pinned phone bar and the unsaved-changes guard. Covers AC-05 and AC-08.
- [x] T-06 — Verify on disposable data: both adapters, migration recovery, summary fingerprints, the affected safety groups and compiled Edge review at desktop, 390 px and 320 px. Record the evidence and a runnable owner review. Covers AC-01–AC-09.
- [x] T-07 — Record owner acceptance and merge into local `main`. Close #10 at the next agreed GitHub synchronization. On 25 November 2026 the owner replied "Accept and merge" in the Claude Code session to delivery `24eacc7`. This authorizes the local merge into `main`. It does not authorize pushing, closing #10 on GitHub or migrating the institutional database.

## Verification and delivery

Run typecheck, lint, domain tests and the default build with disposable configuration. Add domain tests for routine-for-date, calendar status, phase suggestion and basis validation. Add a SAFE-01 group for both adapters covering:

- migration from a populated database;
- linked and unscheduled creation, forged or stale links, and the calendar confirmation;
- the Present default and details edits with revision, duplicate and audit checks;
- backup, restore and reapply, and summary fingerprints.

Re-run the BUG-ATT-MARKS, ATT-01, ATT-03A, ATT-04, ATT-05 and CAL-01 groups. Review compiled Edge with keyboard and axe. If the default Turbopack build fails, report its actual result and the isolated Webpack result, as in earlier deliveries.

## Current checkpoint and exact handoff

- **25 November — accepted and merged locally at `5c748bc`.** Acceptance `b21f805` covers delivery `24eacc7`. The merged tree is identical to the verified branch. **Next:** the owner starts GOV-01 / #15 (next in the delivery sequence) or chooses another item; its inspection and specification start from local `main`. Nothing new is authorized. Migrating the institutional database to `0022`–`0024` stays a separate, backed-up, owner-approved operation, and #10 closes at the next agreed GitHub synchronization.
- **25 November — delivered for owner inspection.** T-03–T-06 are implemented and verified on `codex/att-03b`. The [verification record](verification.md#verification-25-november-2026-asiadhaka) maps the evidence to AC-01–AC-09 and gives the runnable owner review. The delivery awaits owner inspection and acceptance.

> ATT-03B is complete locally. Start the next item (GOV-01 / #15 in the delivery sequence, or the owner's choice) from local `main` with inspection and specification only. Close #10 at the next agreed GitHub synchronization. Migrating the institutional database to `0022`–`0024` stays a separate, backed-up, owner-approved operation.
