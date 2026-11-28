# RUT-05B — Implementation plan

[Issue #39](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/39) · Approved · 28 November 2026, Asia/Dhaka

Branch `codex/rut-05b` from local `main` at `8649b25`. [Specification and decisions](spec.md) · [Inspection record](verification.md) · [Workflow sketches](mockups/index.html)

## Proposed approach

- **Rules.** Extend the database-free `src/lib/class-changes.ts`:
  - `availabilityAt` returns teacher and room verdicts, built from the same helpers as `teacherClashes` and the `checkMakeup` room checks;
  - `makeupSlots` returns candidate starts from the time-grid periods and class hours;
  - `noticeRows` returns rows from the schedule for each date in the range.

  Domain tests cover each rule, plus a parity test: anything `availabilityAt` reports free passes the save check for the same placement.
- **Reads.** Add a read-only server action for availability and slots, used by both dialogs. It is guarded by `view_internal_portal` and reuses `loadClassChangeState`. Add page loaders for `/routine/changes/free` and `/routine/changes/notice`, and a CSV route that uses `noticeRows`.
- **Screens.**
  - Find free page.
  - Substitute list and make-up room and teacher menus ordered by verdict, with busy entries disabled and explained.
  - Suggest times panel.
  - Change notice screen, A4 print (`@page` portrait with repeated headings) and CSV.
  - My routine "Past 14 days" tab.

  These reuse the paper, ink, pine and gold components, the confirm dialog and the ATT-02 feedback and focus rules.
- **Extra load (if D-6 is approved as recommended).**
  - Forward-only migration `0027` adds `extra_load_classes.class_change_id` and its partial unique index.
  - `createExtraLoadClassAction` accepts an optional change id. Under the term policy lock and the class-change lock it checks the change, its date, that the teacher taught it, and that no duplicate exists. It relaxes the assigned-group rule only for a linked substitute.
  - `withdrawClassChangeAction` refuses while a linked record exists.
  - The extra-load list and the teacher A4 print label linked rows.

## Approval record

- 28 November 2026, owner: "Start RUT-05B", in reply to the question of which item to inspect and specify next. This starts RUT-05B inspection and specification from local `main`. It does not approve implementation.
- 28 November 2026, owner: "Approve as recommended", in reply to "Approve D-1–D-6 as recommended?". D-1–D-6 are accepted unchanged, including D-6 (extra-load links now, with migration `0027`). Implementation of T-03–T-07 is authorized. Institutional migration and the out-of-scope items are not authorized.
- 28 November 2026, owner: "Accept and merge", in reply to "Accept RUT-05B and merge it into local main?". This accepts delivery `b792e89` (T-03–T-07) and authorizes T-08. With D-6 delivered, #39 can close at the next agreed GitHub synchronization.

## Tasks

- [x] T-01 — Inspect issue #39, the RUT-05A code, the room gap search, the time grid and the extra-load flow. Present this specification, D-1–D-6 and the sketches.
- [x] T-02 — Record and commit the owner's decisions and implementation approval.
- [x] T-03 — Add `availabilityAt`, `makeupSlots` and `noticeRows` with domain tests and the parity test. Covers AC-01, AC-02 and the rules of AC-04.
- [x] T-04 — Build Find free, the substitute and make-up dialog changes and Suggest times. Covers AC-03 and part of AC-09.
- [x] T-05 — Build the change notice screen, A4 print and CSV. Covers AC-04 and part of AC-09.
- [x] T-06 — (D-6) Add migration `0027`, the linked extra-load action, the withdraw refusal, the My routine "Past 14 days" tab and the labels on extra-load outputs. Covers AC-05 and AC-06.
- [x] T-07 — Verify on disposable data:
  - both adapters and migration recovery;
  - output fingerprints;
  - a new safety group;
  - the affected safety groups (RUT-05A, ATT-03B, ROM-01B, ROM-01C, CAL-01, GOV-01A, SET-01B, BUG-LOAD-BASIS);
  - compiled Edge review at desktop, 390 px and 320 px, plus A4 captures, as a coordinator, a teacher and a substitute.

  Record the evidence and a runnable owner review. Covers AC-01–AC-10.
- [x] T-08 — Record owner acceptance and merge into local `main`. If D-6 is approved, #39 can then close at the next agreed GitHub synchronization. Otherwise #39 stays open for the extra-load links.

## Verification and delivery

Run typecheck, lint, domain tests and the default build with disposable configuration. Add a SAFE-01 group for both adapters covering:

- the read-only permission matrix for Find free, slots, notice and CSV;
- (D-6) migration from a populated `0026` database with existing rows and totals unchanged;
- (D-6) linked claims: allowed, threshold-refused, future date, wrong teacher, Needs review, duplicate, two concurrent claims of one change, the substitute exception, withdraw refusal and release after delete;
- (D-6) backup, restore and reapply;
- before and after fingerprints of publication, public, archive, routine CSV, official package and teacher routine A4 outputs.

Extend the UX review fixture with a busy day: a substitute candidate list, a no-free-room time and a multi-batch make-up. Review compiled Edge with keyboard and axe, and capture the A4 notice. If the default Turbopack build fails, report its actual result and the isolated Webpack result, as in earlier deliveries.

## Current checkpoint and exact handoff

- **28 November — merged.** Local `main` has RUT-05B at `bd7c815`. Nothing was pushed.
- **28 November — accepted by the owner.** "Accept and merge" covers delivery `b792e89`. The branch is merged into local `main` next.
- **28 November — delivered for review.** T-03–T-07 are done and verified on `codex/rut-05b` ([verification](verification.md)). **Next:** the owner inspects and accepts it (T-08), then the branch merges into local `main`. #39 can close at the next agreed GitHub synchronization. To look at it on synthetic data, run `npm run build`, then `npx tsx scripts/review-attendance.ts --rut-05b` and open the printed sign-in link (port 3211).
- **28 November — approved.** The owner approved D-1–D-6 as recommended. T-03 starts on `codex/rut-05b`.
- **28 November — specification presented.** T-01 is done on `codex/rut-05b`. The specification, D-1–D-6 and the sketches await the owner's decisions. No code, schema or database has changed. **Next:** the owner approves or amends D-1–D-6 (notably D-6: extra-load links now with migration `0027`, or later with GOV-01B). Record the actual approval (T-02) before any code.

> RUT-05B is complete. The next session starts from local `main`. The owner chooses LEAVE-01 / #40 (next in the delivery sequence: private leave decisions, balances and affected classes) or another item, with inspection and specification only. Nothing new is authorized. Migrating the institutional database to `0022`–`0027` remains a separate, backed-up, owner-approved operation.
