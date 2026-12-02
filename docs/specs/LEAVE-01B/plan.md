# LEAVE-01B — Implementation plan

[Issue #40](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/40) · Approved · 2 December 2026, Asia/Dhaka

Branch `codex/leave-01b` from local `main` at `5ceb845`. [Specification and decisions](spec.md) · [Inspection record](verification.md) · [Workflow sketches](mockups/index.html)

## Proposed approach

- **Rules.** Extend the database-free `src/lib/leave.ts`, or add `src/lib/leave-files.ts`:
  - `sniffType` (PDF `%PDF-`, JPEG `FF D8 FF`, PNG signature), `cleanFileName` and the size and count limits;
  - `attachRefusal` and `detachRefusal` (D-2), using the LEAVE-01A actor and audience;
  - `monthGrid(month)`: Saturday-first weeks with the dates outside the month marked;
  - `calendarDays` and `teacherWeek`, built on `awayOn` and the schedule for each date, with the pending-visibility rule as an input.

  Domain tests in `scripts/verify-leave.ts` cover each rule.
- **Storage.** Forward-only migration `0029` adds `leave_attachments`, as in the specification. Drizzle uses a `bytea` custom type, checked on both PGlite and PostgreSQL. `leave-store.ts` gains the attachment reads (metadata only for lists, bytes only in the download route). Writes hold the per-teacher advisory lock and audit atomically.
- **Actions.**
  - `applyLeaveAction` accepts `FormData` with up to 3 files. Checks run before the transaction, and the application and its files are written together.
  - `addLeaveAttachmentAction` and `removeLeaveAttachmentAction` use the `updated_at` guard.
  - `next.config.ts` sets `serverActions.bodySizeLimit: "3mb"` (D-7).
- **Routes and screens.**
  - `src/app/(portal)/leave/[id]/attachments/[attachmentId]/route.ts`: the download, with the full-audience check and the response headers.
  - `src/app/(portal)/leave/[id]/print/page.tsx`: the A4 application, plus a `private, no-store` header in `next.config.ts`.
  - `src/app/(portal)/leave/calendar/page.tsx` with its print styles, and the Calendar tab in `LeaveTabs`.
  - The Week panel on `src/app/(portal)/teachers/[id]/page.tsx` and the "My week" link on My leave.
  - Reuse the paper, ink, pine and gold components, `PrintButton`, `PrintedAt`, the confirm dialog and the ATT-02 feedback and focus rules.

## Approval record

- 2 December 2026, owner: "Go for the next task". The local delivery plan names LEAVE-01B as next (row 24). This starts LEAVE-01B inspection and specification from local `main`. It does not approve implementation.
- 2 December 2026, owner: "Approve as recommended", in reply to "Do you approve D-1 to D-7 as recommended, or do you want to change any?". D-1–D-7 are accepted unchanged, including migration `0029` and the 3 MB server-action limit. Implementation of T-03–T-06 is authorized. Institutional migration and the out-of-scope items are not authorized.
- 2 December 2026, owner: "Accept and merge", in reply to "Do you accept LEAVE-01B for merging into local `main`?". This accepts delivery `1056d7a` (T-03–T-06) and authorizes T-07.

## Tasks

- [x] T-01 — Inspect issue #40, file handling, backups, the upload limit, print patterns, the leave helpers and the teacher page. Propose the specification, D-1–D-7 and the sketches.
- [x] T-02 — Record and commit the owner's decisions and implementation approval.
- [x] T-03 — Add the rules (file checks, attach and detach refusals, month grid, calendar days, teacher week) with domain tests. Covers AC-01, AC-02 and the rules of AC-05 and AC-06.
- [x] T-04 — Add migration `0029`, the store, the actions, the upload limit and the download route. Covers AC-01–AC-03 and AC-07.
- [x] T-05 — Build the attachments section, the Apply field, the printable application, the month calendar and its print, and the teacher Week panel. Covers AC-03–AC-06 and AC-08.
- [x] T-06 — Verify on disposable data:
  - a new safety group (attachment permission matrix, limits, concurrency, download headers, print access, migration with backup, restore and reapply including attachment bytes);
  - the LEAVE-01A, RUT-05A, CAL-01 and AUTH-02 groups;
  - publication fingerprints before and after;
  - a compiled Edge review at desktop, 390 px and 320 px as a teacher, an approver, a coordinator and a viewer, and the A4 portrait and landscape prints.

  Record the evidence and a runnable owner review. Covers AC-01–AC-09.
- [x] T-07 — Record owner acceptance and merge into local `main`. #40 is then complete locally and closes at the next agreed GitHub synchronization.

## Verification and delivery

- **Code checks.** Run typecheck, lint, domain tests and the default build with disposable configuration.
- **Safety.** Run the new SAFE-01 group and the affected groups on both adapters (`SAFE01_PG_BIN` for PostgreSQL).
- **Edge review.** Extend `scripts/review-attendance.ts --leave-01a` (or add `--leave-01b`) with attachments, a month with leave and a populated week. Compile and review the listed states, roles, widths and prints with axe.

Do not open, back up, migrate or reset the institutional database. Applying `0022`–`0029` to it remains a separate, backed-up, owner-approved operation.

## Risks

- **Database size.** Each attachment adds up to 2 MB to the database and every backup. At 3 files per application, 100 applications a year add at most about 600 MB, and usually far less. Mitigation: the limits in D-1, and sizes shown in the list. A retention period can be added later.
- **Unsafe files.** A file could carry harmful content. Mitigation: only three types, checked by content; always downloaded, never shown inline; `nosniff`; only the full audience can fetch it. Virus scanning is out of scope.
- **Privacy leaks.** File names can reveal medical details. Mitigation: names follow the reason's audience, and the projection matrix test covers every reader.
- **Body limit.** Raising the action limit to 3 MB applies to every server action. Mitigation: every other action already validates its fields, and 3 MB is small. D-7 offers a separate route instead.

## Current checkpoint and exact handoff

- **2 December — merged.** Local `main` has LEAVE-01B at `7938a3c`; typecheck and domain tests pass there. Nothing was pushed. **Next:** The next session starts from local `main`. #40 is complete locally and closes at the next agreed GitHub synchronization. The owner chooses the next item in the delivery sequence (row 25, TASK-01 / #41: a teacher agenda linked to effective classes and outstanding actions) or another, with inspection and specification only. Nothing new is authorized. Migrating the institutional database to `0022`–`0029` remains a separate, backed-up, owner-approved operation.
- **2 December — accepted by the owner.** "Accept and merge" covers delivery `1056d7a`. The branch is merged into local `main` next.
- **2 December — implemented and verified.** T-03–T-06 are done on `codex/leave-01b`: domain tests, typecheck, lint, the build, every safety group on both adapters (74 groups), and the compiled Edge review (`--leave-01b`). The review led to two fixes: the contrast of the calendar's outside-month dates, and the search field at 390 px. Evidence and a runnable owner review are in [verification.md](verification.md). **Next:** the owner inspects the delivery and decides on acceptance. T-07 merges into local `main` only after acceptance. Nothing is pushed.
- **2 December — approved.** The owner approved D-1–D-7 as recommended. T-03–T-06 are authorized on `codex/leave-01b`. **Next:** implement and verify T-03–T-06, then present the delivery for acceptance.
- **2 December — specified.** The owner said "Go for the next task". The specification, D-1–D-7, this plan and the sketches are on `codex/leave-01b` from local `main` `5ceb845`. **Next:** the owner's decisions on D-1–D-7. T-02 records them before any implementation. Nothing is implemented or pushed.
- **Uncommitted, not part of LEAVE-01B.** `output/perf-01/verified-*.json` was modified before this session. It is left untouched.
- Migrating the institutional database to `0022`–`0028` remains a separate, backed-up, owner-approved operation.
