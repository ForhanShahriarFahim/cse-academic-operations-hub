# LEAVE-01A — Implementation plan

[Issue #40](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/40) · Approved · 1 December 2026, Asia/Dhaka

Branch `codex/leave-01` from local `main` at `29d39b5`. [Specification and decisions](spec.md) · [Inspection record](verification.md) · [Workflow sketches](mockups/index.html)

## Proposed approach

- **Rules.** Add the database-free `src/lib/leave.ts`:
  - parsing of applications and types;
  - `countLeaveDays` (D-3), using `lookupDate` and the term calendars;
  - `leaveYear`, `balances` and the lifecycle transitions with their refusals;
  - `privacyView`, which reduces a request to what one actor may see (D-6);
  - `affectedClasses`, from `scheduleOn` and `teacherDay`;
  - `awayOn` and `awayGrid`.

  Domain tests cover each rule.
- **Free-teacher rule.** Extend `ScheduleContext` (or `PlacementEnv`) with approved leave as `{ teacherId, firstDate, lastDate, half }`. Add the `teacher_on_leave` check to `teacherItem` in `src/lib/class-changes.ts`. The existing RUT-05B parity test is extended with leave fixtures. Replace `LEAVE_NOTE`.
- **Storage.** Forward-only migration `0028`, as in the specification, plus `class_changes.leave_request_id`. Add `src/lib/leave-store.ts` for transactional writes: a per-teacher advisory lock, the overlap check, the `updated_at` guard and atomic audit events. The leave audit summaries are hidden from actors who may not see reasons.
- **Permissions.** Add `apply_leave`, `approve_leave` and `manage_leave` to `src/lib/auth/policy.ts` and the role labels. Server actions are guarded by `action-guard`, with department scope and the self-decision rule.
- **Screens.** Under `src/app/(portal)/leave/`:
  - My leave and Apply;
  - To decide;
  - All leave;
  - Balances, with its CSV route;
  - Leave types;
  - the application page `[id]`;
  - Who is away (`away`).

  Also:
  - the Dashboard notices;
  - the teacher page leave line;
  - the nav item;
  - Class changes accepts `?leave=<id>&meeting=<id>&date=<date>&kind=cancel|substitute` to open the existing dialog prefilled. The class-change actions accept and verify an optional `leaveRequestId`: the leave must be pending or approved, for a teacher of that class, covering that date.

  Reuse the paper, ink, pine and gold components, the confirm dialog, and the ATT-02 feedback and focus rules.

## Approval record

- 1 December 2026, owner: "Start LEAVE-01", in reply to "Do you want to start LEAVE-01, with inspection and specification only?". This starts LEAVE-01 inspection and specification from local `main`. It does not approve implementation.
- 1 December 2026, owner: "Approve as recommended", in reply to "Do you approve D-1 to D-9 as recommended, or do you want to change any?". D-1–D-9 are accepted unchanged, including migration `0028` and leaving attachments for LEAVE-01B. Implementation of T-03–T-07 is authorized. Institutional migration and the out-of-scope items are not authorized.
- 2 December 2026, owner: "Accept and merge", in reply to "Do you accept LEAVE-01A so I can merge it into local `main` (T-08)?". This accepts delivery `b1a5a60` (T-03–T-07) and authorizes T-08. #40 stays open for LEAVE-01B.

## Tasks

- [x] T-01 — Inspect issue #40, the teacher status, the free-teacher rule, the calendar, class changes, permissions and file handling. Propose the LEAVE-01A slice, the specification, D-1–D-9 and the sketches.
- [x] T-02 — Record and commit the owner's decisions and implementation approval.
- [x] T-03 — Add `src/lib/leave.ts` (counting, leave year, balances, lifecycle, privacy, affected classes, who is away) with domain tests. Covers AC-01, AC-02 and the rules of AC-03, AC-05, AC-06 and AC-08.
- [x] T-04 — Add the leave check to the free-teacher rule, the save checks and slots, with the extended parity test. Covers AC-07.
- [x] T-05 — Add migration `0028`, the capabilities, the store and the server actions: types, apply, record, approve, reject, withdraw, cancel, and the leave link on class changes. Covers AC-03, AC-04 and AC-09.
- [x] T-06 — Build the Leave screens, Who is away, the application page, the Dashboard notices, the teacher page line and the prefilled Class changes links. Covers AC-05, AC-06, AC-08 and AC-10.
- [x] T-07 — Verify on disposable data:
  - both adapters and migration recovery;
  - output fingerprints;
  - a new safety group (permission and privacy matrix, lifecycle, concurrency, migration);
  - the affected safety groups (RUT-05A, RUT-05B, CAL-01, TCH-01, AUTH-02 roles, GOV-01A);
  - a compiled Edge review at desktop, 390 px and 320 px as a teacher, an approver, a coordinator and a viewer.

  Record the evidence and a runnable owner review. Covers AC-01–AC-11.
- [x] T-08 — Record owner acceptance and merge into local `main` (`be3d5e9`, `dc012de`, 2 December 2026). #40 stays open for LEAVE-01B.

## Verification and delivery

- **Code checks.** Run typecheck, lint, domain tests and the default build with disposable configuration.
- **New SAFE-01 group, on both adapters:**
  - the permission and privacy matrix for every server entry point, page and CSV;
  - the lifecycle refusals with no write;
  - two concurrent overlapping applications;
  - the self-decision refusal;
  - the stale-decision guard;
  - migration from a populated `0027` database with existing rows unchanged;
  - backup, restore and reapply.
- **Affected groups.** Rerun the RUT-05A, RUT-05B, CAL-01, TCH-01, GOV-01A and AUTH-02 safety groups.
- **Edge review.** Compile and review the listed states, roles and widths with axe.
- **Publications.** Compare publication fingerprints before and after.

Do not open, back up, migrate or reset the institutional database. Applying `0022`–`0028` to it remains a separate, backed-up, owner-approved operation.

## Risks

- **Privacy leaks through side channels.** Audit summaries, CSVs, dashboard counts and class-change notes could expose reasons. Mitigation: one `privacyView` projection used by every reader, and a projection matrix test.
- **Calendar gaps.** Dates outside every term count as ordinary days. Mitigation: the form discloses this, and the stored count is fixed at decision time.
- **Rules may change.** The institution may later give different rules. D-1 keeps types and allowances as data, so a change needs no code. D-2 and D-3 are explicit decisions and can be revisited.

## Current checkpoint and exact handoff

- **2 December — merged.** Local `main` has LEAVE-01A at `dc012de`. Nothing was pushed. **Next:** The next session starts from local `main`. The owner chooses LEAVE-01B (the rest of #40: attachments, the printable leave form, the month calendar and the teacher week view) or the next item in the delivery sequence, with inspection and specification only. Nothing new is authorized. Migrating the institutional database to `0022`–`0028` remains a separate, backed-up, owner-approved operation.
- **2 December — accepted by the owner.** "Accept and merge" covers delivery `b1a5a60`. The branch is merged into local `main` next.
- **Branch and base.** `codex/leave-01` from local `main` `29d39b5`.
- **Done.** T-01–T-07 are committed on the branch: rules and tests (`a1ec223`), storage and actions (`4ff80f7`), screens (`d2ef03f`) and verification (the T-07 checkpoint). The evidence is in [verification.md](verification.md).
- **Uncommitted, not part of LEAVE-01.** `output/perf-01/verified-*.json` was modified before this session. It is left untouched.
- **Owner review.** Run `npm run build`, then run `npx tsx scripts/review-attendance.ts --leave-01a --serve` with `SAFE01_PG_BIN` set. Open `http://localhost:3221/as/teacher?to=/leave/apply`. Replace `teacher` with `approver`, `coordinator`, `viewer` or `admin` to switch roles. It runs on a disposable database.
- **Next.** The owner inspects the delivery and accepts it or asks for changes. T-08 (merge into local `main`) happens only after actual acceptance. #40 stays open for LEAVE-01B. Migrating the institutional database to `0022`–`0028` remains a separate, backed-up, owner-approved operation.
