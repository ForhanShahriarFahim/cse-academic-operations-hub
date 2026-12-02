# LEAVE-01A — Leave applications, decisions, balances and who is away

[Issue #40](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/40) · Approved by the owner · 1 December 2026, Asia/Dhaka

[Implementation plan](plan.md) · [Inspection record](verification.md) · [Desktop, phone and print sketches](mockups/index.html) · Builds on: [CAL-01](../CAL-01/spec.md), [RUT-05A](../RUT-05A/spec.md), [RUT-05B](../RUT-05B/spec.md) · Delivery sequence: [row 24](../../plans/LOCAL_DELIVERY_2026-10-26.md)

Issue #40 asks for four things:

- teachers apply for leave;
- an approver decides;
- the portal keeps a balance for each teacher;
- anyone can check who is on leave, teaching or free on a day.

This is too much for one reviewable delivery. **LEAVE-01A** is the first slice. It covers applying, deciding, cancelling, balances, privacy, affected classes and a "Who is away" lookup. It also feeds approved leave into the free-teacher rule that RUT-05B left a place for. **LEAVE-01B** comes later: attachments, a printable application form, a month calendar and the week view on each teacher's page (D-8). #40 stays open until LEAVE-01B.

## Problem and inspected baseline

Inspected on `codex/leave-01` at local `main` `29d39b5`. Issue #40 was read on 1 December 2026: open, no comments.

- **"On leave" is a manual switch with no dates.** TCH-01 added `teachers.status = 'on_leave'`, set by **Set on leave** and **Back from leave** (`src/lib/teacher-records.ts:154`, `src/components/teachers/teacher-actions-menu.tsx:53`). It records neither dates nor reason, type or approver. The teacher list counts on-leave teachers as Active (`src/app/(portal)/teachers/page.tsx:16`).
- **The free-teacher rule ignores leave.** `teacherItem` (`src/lib/class-changes.ts:363`) treats any status other than `active` as "not an active teacher". So a teacher switched to On leave by hand disappears from Find free and from the substitute list on every date, not only while away. A teacher on dated leave stays "Free". Find free shows `LEAVE_NOTE`, "Leave is not recorded in the portal yet" (`:576`).
- **The schedule for a date already exists.** `scheduleOn` (`src/lib/class-changes.ts:183`) gives the classes a teacher teaches on a date: routine, then calendar closures, then make-ups and substitutes. `teacherDay` (`:246`) filters it for one teacher. Affected classes can be listed from this without a new rule.
- **Changes are already recorded.** RUT-05A records cancellations, make-ups and substitutes, and its reason category `teacher_unavailable` already exists (`:19`). Nothing links a change to a reason such as leave.
- **The calendar is per term.** CAL-01 holds teaching dates, holidays, closures and exams for each term (`src/lib/calendar-records.ts`). There is no year-wide calendar. Classes run on all seven days: the source routine has Friday and Saturday programmes (`docs/source/CSE_SUMMER_2026_ROUTINE_V1_6.md:15`), so there is no department weekend to skip.
- **Separate approval already has a pattern.** GOV-01A (routine requests) and SET-01B (policy proposals) store requests in their own table, refuse self-approval and audit every step. The `department_approver` role exists with `approve_publication` only (`src/lib/auth/policy.ts:5`).
- **No file storage exists.** Uploads are parsed in memory and discarded (`src/lib/student-roster-actions.ts`). An attachment needs a storage, size, retention and backup decision (D-8).
- **No institutional leave rules are on record.** The repository has no leave types, allowances or approval chain (`docs/decisions/INSTITUTIONAL_DECISIONS.md`, `docs/source/`). Issue #40 lists them as open questions. The portal must not invent them, so types and allowances are entered by an administrator (D-1).

## Proposed delivery (LEAVE-01A)

1. **Leave types and allowances.** An administrator sets each leave type, its yearly allowance (or no limit), and whether half days are allowed. All later changes are kept in history.
2. **Apply.** A teacher applies for themselves:
   - type;
   - first and last date, or one half day;
   - reason;
   - an optional note on arrangements.

   Before sending, they see the day count, their balance and their affected classes. An administrator can record an application for a teacher without an account.
3. **Decide.** An approver approves, or rejects with a comment. Nobody decides their own leave. The applicant can withdraw a pending application, or cancel approved leave before it starts.
4. **Balances.** For each teacher and leave year: allowance, taken, approved upcoming, pending and remaining, by type.
5. **Affected classes.** Each application lists the classes on the schedule for its dates. A routine coordinator can open Class changes, already filled in, to cancel a class or give it a substitute. The change records the leave it came from.
6. **Who is away.** For a date, or up to 14 days, each teacher is shown as *On leave*, *Teaching* (with times) or *Free*. Approved leave also makes a teacher busy in Find free, the substitute list and the save checks.

## Required behavior

### Leave types and the leave year (D-1, D-2)

- **A leave type has:**
  - a name of 2–60 characters, unique within the department;
  - a yearly allowance in days, a multiple of 0.5 from 0.5 to 365, or **No limit**;
  - **Half days allowed** (yes or no);
  - active or retired.
- **Editing a type.** A changed allowance applies to the leave year that contains its effective date, and to later years. Earlier years keep the allowance they had. A type with applications cannot be deleted, only retired. Retired types cannot be chosen for new applications, but stay on existing ones and in balances.
- **Nothing is preloaded.** Until an administrator adds a type, Apply says "Leave types are not set up yet" and names who can set them up. The migration adds no types and no allowances (D-1).
- **The leave year** is the calendar year, 1 January to 31 December, Asia/Dhaka (D-2). An application must lie within one leave year. A range across 31 December is refused: "Apply for each year separately".
- **No carry-over.** Unused days are not carried into the next year. Carry-over is a later decision, if the institution needs it.

### Counting days (D-3)

- **What counts.** Every date in the range counts as one day, except a public or university holiday that the term calendar records for that date (CAL-01 kinds `public_holiday` and `university_holiday`). A half day counts 0.5.
- **Dates outside every term.** These count as ordinary days, because no calendar covers them. The form says "No term calendar covers \<dates\>; they are counted".
- **The form shows the breakdown,** for example "5 days: 7 dates, less 2 holidays (21 Feb, 26 Mar)".
- **The count is stored on the application when it is sent and when it is decided.** A later calendar correction does not change a decided application. The application's page shows "The calendar changed after this was decided" when a recount would differ.
- **Half days.** A half day is the first half (before 13:00) or the second half (from 13:00) of one date (D-4). Only types with **Half days allowed** offer it.

### Applying

- **Who.** A teacher whose portal account is linked to their teacher record (`actor.teacherId`) applies for themselves with `apply_leave`. A holder of `manage_leave` can record an application for any teacher in their department. It shows "Recorded by \<name\> for \<teacher\>" (D-5).
- **The form asks for:**
  - the leave type;
  - the first date and the last date, or one date with a half;
  - a reason of 3–500 characters;
  - an optional note on arrangements of up to 300 characters.

  The note on arrangements, for example "TCR has agreed to cover CSE 3101", is visible to routine coordinators. The reason is not.
- **The live preview** shows:
  - the day count and its breakdown;
  - the balance for that type and year: allowance, taken, approved upcoming, pending and remaining after this application;
  - the affected classes, described below.
- **Refused, with nothing saved:**
  - a last date before the first date;
  - a range longer than 90 dates;
  - a range across years;
  - a retired type;
  - half days not allowed for the type;
  - a reason that is too short or too long;
  - dates that overlap the teacher's own pending or approved leave ("You already have leave on 3–4 Dec");
  - a teacher who is not active or on leave (inactive teachers and placeholders cannot apply).
- **The balance is a warning, not a refusal.** If the application would exceed the remaining allowance, the form says "This is 2 days more than your remaining 3" and still sends it. The approver sees the same warning and decides (D-3). Types with **No limit** show only the days taken.
- **Past dates are allowed.** An application for past dates, recorded afterwards, is allowed and marked "Recorded after the leave".

### Deciding (D-5)

- **Who decides.** Holders of `approve_leave` for the teacher's home department. Nobody decides an application for their own teacher record ("You cannot decide your own leave"). This holds even when someone else recorded it for them. There is no fallback approver: if the only approver is the applicant, the application waits.
- **Approve.** An optional comment of up to 500 characters.
- **Reject.** A comment of 3–500 characters is required.
- **What the decider sees:**
  - the teacher;
  - the type, dates and day count;
  - the reason;
  - the note on arrangements;
  - the balance;
  - the affected classes and whether each is already arranged;
  - the teacher's other leave that year.
- **Unarranged classes do not block approval.** The decider sees "3 classes not arranged yet", and arranging them is the routine coordinator's job.
- **Stale page.** A decision on an application that changed since the page loaded is refused with the usual out-of-date message (the `updated_at` guard).
- **Decisions are final.** To change approved leave, the applicant cancels it and applies again.

### Withdrawing and cancelling

- **Withdraw.** The applicant, or whoever recorded the application, can withdraw it while it is pending.
- **Cancel approved leave.**
  - The applicant can cancel it before its first date, with an optional reason.
  - After the first date, only a holder of `approve_leave` (not the teacher themselves) can cancel it, and a reason of 3–500 characters is required. This is for leave recorded in error, or for a teacher who returned early.

  A cancelled application no longer counts towards the balance.
- **Class changes made for the leave stay.** Cancelling leave does not withdraw them. The application lists them under "Class changes made for this leave stay in place. Review them on Class changes".

### Balances

- **For each teacher, type and leave year:**
  - allowance in force;
  - taken (approved leave that has started);
  - approved upcoming (approved, not started);
  - pending;
  - remaining (allowance − taken − approved upcoming).

  Pending days are shown but not subtracted. A half day shows as 0.5.
- **Who sees which balances:**
  - a teacher sees their own balances on **My leave**;
  - approvers and leave managers see every teacher's balances in their department on **Leave › Balances**, with a CSV of the same rows.

  Balances show day counts only, never reasons.

### Privacy (D-6)

| Who | Sees |
| --- | --- |
| The applicant, and the person who recorded it | Everything about their own application |
| Holders of `approve_leave` or `manage_leave` for the teacher's department | Everything, including the reason |
| Routine coordinators (`manage_routine`) | Type "Leave", dates, half, status, the note on arrangements and the affected classes. Not the leave type or the reason. |
| Everyone else with `view_internal_portal` | "On leave" for approved leave on a date, with the dates. No type, reason, note or pending applications. |
| The public routine | Nothing. It is unchanged. |

- **The reason and comments never appear in:**
  - audit summaries shown to non-approvers;
  - CSVs other than the approver's balance CSV, which has no reasons at all;
  - Who is away;
  - class change notices.

  The audit after-image stores the reason, so only `approve_leave`, `manage_leave` and system administrators may read leave audit rows.
- **Pending leave is visible only** to the applicant, the recorder, the deciders and routine coordinators. Coordinators see it so they can plan cover, without the type or reason. Pending leave does not make anyone busy.

### Affected classes (D-7)

- **Which classes.** For each date of an application (or the half), the classes the teacher teaches on the schedule for that date (`scheduleOn` and `teacherDay`), plus any class they are booked to cover. Cancelled and closed classes are listed as already not held.
- **Each row shows:**
  - the date, time, course, audience and room;
  - its arrangement: *Not arranged*, *Cancelled* (with the make-up if one exists), *Substitute: \<code\>* or *Closed (\<calendar entry\>)*.

  Rows are read live, so a change recorded later shows at once.
- **Arranging a class.** A routine coordinator (`manage_routine`) sees **Cancel this class** and **Find a substitute** on each *Not arranged* row of an approved or pending application. Each opens the existing RUT-05A dialog on Class changes for that class and date, with:
  - the reason category *Teacher unavailable*;
  - the note "On leave", which the coordinator can edit;
  - the leave link.

  The RUT-05A and RUT-05B checks run unchanged. Nothing is cancelled or substituted automatically.
- **The link to the leave.** A change made this way stores `leave_request_id`. Class changes and the notice show the reason category only, never the leave type or reason. The link lets the leave page show "Arranged" and lets Who is away count arranged classes.
- **Teachers and approvers** see the same rows and arrangements, but without the action buttons. A teacher can describe what they arranged in the note on arrangements.

### Leave in the free-teacher rule

- **Approved leave makes a teacher busy.** `teacherItem` gains one check, before the class check. A teacher on approved leave that overlaps the window (all day, or the matching half) gets:
  - the blocker `teacher_on_leave`, "\<code\> is on leave";
  - no type and no reason.

  This flows unchanged into:
  - `availabilityAt` (Find free, the substitute list, the make-up teacher menu);
  - `checkSubstitute` and `checkMakeup`, so a substitute or make-up teacher on leave is refused at save;
  - `makeupSlots`' "N of M teachers free".
- **`LEAVE_NOTE` is replaced** by "Approved leave is included. Pending applications are not."
- **The manual On leave status (TCH-01) is unchanged.** It still makes a teacher unassignable, as today. The teacher's page says:
  - "Status On leave is set by hand and has no dates";
  - when dated leave exists, "Approved leave: \<dates\>".

  LEAVE-01A neither sets nor clears the manual status (D-9).

### Who is away (`/leave/away`)

- **Choices.** A date, or a range of 1–14 days, and optionally the teacher's department. It opens on today.
- **One date.** Every active teacher, in three groups:
  - **On leave** (all day or which half);
  - **Teaching** (each class with its time, using the schedule for that date);
  - **Free**.

  Search by code or name. A teacher on half-day leave who also teaches in the other half shows under On leave with "(morning)" and also lists their classes.
- **A range.** A compact grid of teachers by dates. Each cell is "Leave", "½ Leave", the number of classes or blank. The grid has a sticky teacher column and date heading, scrolls horizontally inside its own box on a phone, and uses words as well as colour.
- **For coordinators** (`manage_routine`), On leave rows also show "2 of 3 classes arranged", linked to the application's affected classes.
- **Outside term.** On dates outside the term, Teaching is replaced by "No term schedule for this date". Leave is still shown.
- **Data.** The page link carries its query. Nothing is written.

### Screens

- **Navigation.** One new **Leave** item for anyone with `apply_leave`, `approve_leave`, `manage_leave` or `view_internal_portal`. It holds these tabs:
  - **My leave**, for linked teachers: balances, applications and Apply;
  - **To decide**, for approvers: pending applications, oldest first, with the count in the tab;
  - **All leave**, for approvers and managers: filter by teacher, type, status and year;
  - **Balances**, for approvers and managers;
  - **Who is away**, for everyone;
  - **Leave types**, for managers.
- **Application page** (`/leave/[id]`): the summary, balance, affected classes, decision panel or actions, and history (sent, recorded by, approved or rejected with comment, withdrawn or cancelled, with times in Asia/Dhaka). What it shows depends on the privacy table.
- **Dashboard.** Approvers with pending applications see "N leave applications to decide". Teachers see their next approved leave and any pending application. This follows the GOV-01A Overview notice pattern. There is no email or push.
- **Teacher page.** A small "Leave" line with the current or next approved leave, visible under the privacy table. The full week view is LEAVE-01B.

### Who can do what (D-5)

New capabilities:

| Capability | Granted to roles | Use |
| --- | --- | --- |
| `apply_leave` | teacher, system_administrator | Apply, withdraw and cancel one's own leave (linked teacher record only) |
| `approve_leave` | department_approver, system_administrator | Decide, cancel started leave, see reasons and balances for their department |
| `manage_leave` | academic_administrator, system_administrator | Leave types and allowances, record for a teacher, see reasons and balances. Cannot decide unless they also hold `approve_leave`. |

- **Unchanged.** `manage_routine` still arranges classes, and `view_internal_portal` still reads Who is away.
- **Server checks.** Every server entry point checks the capability and department scope, and the self-decision rule.
- **Existing role holders gain the new capabilities** through the role table, with no data change. The owner may assign `department_approver` to the department head in People & access.

### Integrity, audit and storage

- **Forward-only migration `0028`:**
  - `leave_types`: department, name, half-days flag, status and timestamps;
  - `leave_allowances`: type, effective year, days or null for no limit; unique (type, year);
  - `leave_requests`:
    - teacher, type, first and last date, half (`null`, `first`, `second`);
    - day count, reason, arrangements note;
    - status (`pending`, `approved`, `rejected`, `withdrawn`, `cancelled`);
    - applicant user, recorder user, decider user, decision comment, decided at;
    - cancel reason, cancelled by and at, `updated_at`.

    Check constraints cover the half (one date only), the date order, the status fields that must be present, and the count (a multiple of 0.5, at least 0).
  - `class_changes.leave_request_id`: a nullable foreign key.

  It changes no existing row.
- **Overlap guard.** Within one transaction holding a per-teacher advisory lock, a new or approved application may not overlap another pending or approved application for that teacher. A database exclusion constraint is not used, because PGlite and PostgreSQL must behave the same. A both-adapter safety test with two concurrent applications checks the lock.
- **Audit.** These events are audited atomically: `leave.apply`, `leave.record`, `leave.approve`, `leave.reject`, `leave.withdraw`, `leave.cancel`, `leave_type.create`, `leave_type.update`, `leave_type.retire` and `leave_allowance.set`. Leave audit rows are readable only as in the privacy table.
- **Unchanged outputs.** Publication snapshots, fingerprints, GOV-01A requests, the public routine, archive, routine CSV, official package, teacher routine A4, change notices and extra load are unchanged. Class changes gain only the optional link.

### States

Every screen covers these states at desktop, 390 px and 320 px, with keyboard access, labels, focus, announced results and no page-wide overflow:

- no leave types set up;
- no applications;
- nothing to decide;
- the balance exceeded (warning);
- an overlap refusal;
- a self-decision refusal;
- a stale decision;
- a range across years;
- a half day not allowed;
- dates outside every term;
- a date outside the term in Who is away;
- a teacher not linked to an account;
- denied pages and actions;
- a range over 14 days in Who is away.

## Out of scope (LEAVE-01B or later)

- Attachments (D-8), the printable application form, the department month calendar and the week view on each teacher's page.
- An approval chain with more than one step (for example head, then registrar), delegation, and approvers outside the department.
- Carry-over, encashment, accrual, gender- or service-length-specific entitlements, and leave counted in hours.
- Email, SMS or push notifications.
- Automatically cancelling, substituting or rescheduling classes, or changing the manual On leave status.
- Leave for staff who are not teachers, and leave on the public routine.
- Migrating the institutional database.

## Acceptance criteria

| ID | Observable condition | Verification method |
| --- | --- | --- |
| AC-01 | Day counting follows D-3: holidays recorded in the term calendar are excluded, dates outside every term count, a half day counts 0.5, and the breakdown text matches. A range across years, over 90 dates, or a half day on a type without half days is refused. | Domain tests |
| AC-02 | Balances give allowance (by effective year), taken, approved upcoming, pending and remaining as described, for limited and unlimited types, after approve, reject, withdraw and cancel. Exceeding the balance warns and does not refuse. | Domain tests; safety group |
| AC-03 | Apply, record, approve, reject, withdraw and cancel follow the lifecycle and permission rules. Self-decision, deciding outside one's department, rejecting without a comment, a stale decision, and a teacher cancelling started leave are refused with no write. Each successful step writes one audit event in the same transaction. | Domain tests; both-adapter safety group |
| AC-04 | Two concurrent overlapping applications for one teacher leave at most one pending or approved. Non-overlapping ones both succeed. | Both-adapter safety group (concurrency) |
| AC-05 | Privacy follows D-6 on every screen, CSV, audit view and server action. Reasons and comments reach only the applicant, recorder, approvers and managers. Coordinators see the note on arrangements and classes but not the type or reason. Others see only "On leave". Pending leave is invisible to others. | Safety group permission and projection matrix; Edge review per role |
| AC-06 | Affected classes match `scheduleOn` for the dates and half, with live arrangements. Cancel and Find a substitute open the RUT-05A dialog prefilled, and the saved change stores `leave_request_id`. Nothing is changed automatically. | Domain tests; compiled Edge flow |
| AC-07 | Approved leave makes a teacher busy (`teacher_on_leave`) in `availabilityAt`, `checkSubstitute`, `checkMakeup` and `makeupSlots` for overlapping windows, honouring halves. Pending, rejected, withdrawn and cancelled leave do not. The RUT-05B parity test still holds. | Domain tests, including the parity test |
| AC-08 | Who is away shows On leave, Teaching (with times) and Free for a date, and the grid for up to 14 days, consistent with Find free for the same date and time. Ranges over 14 days are refused. | Domain tests; compiled Edge flow |
| AC-09 | Forward-only migration `0028` changes no existing row. Its constraints hold. Backup, restore and reapply succeed on populated PGlite and PostgreSQL copies. Publication fingerprints and the listed outputs are unchanged. | Both-adapter migration evidence; before and after fingerprints |
| AC-10 | The listed states work at desktop, 390 px and 320 px with keyboard access, labels, focus, announcements and no page-wide overflow. | Compiled Edge review with axe |
| AC-11 | Typecheck, lint, domain tests, the default build and the affected safety groups pass, or an unavailable check is recorded as pending. No institutional database is opened or migrated. | Recorded commands and results |

## Owner decisions (approved as recommended on 1 December 2026)

| ID | Question | Recommendation |
| --- | --- | --- |
| D-1 | Which leave types and allowances? | None are preloaded. An administrator (`manage_leave`) enters the department's own types, yearly allowances (or no limit) and half-day rule, with effective-year history. The portal does not guess university rules. *Alternative:* the owner gives the list now and the migration seeds it. |
| D-2 | What is the leave year? | The calendar year, January–December, with no carry-over. An application stays within one year. *Alternative:* the academic or financial year (July–June), if the university's leave register uses it. |
| D-3 | How are days counted, and is the balance a hard limit? | Every date counts except public and university holidays recorded in the term calendar. There is no weekend exclusion, because classes run on all seven days. A half day counts 0.5. Exceeding the balance warns but does not refuse; the approver decides. *Alternatives:* count every calendar date; or count only dates on which the teacher has classes; and/or refuse over-balance applications. |
| D-4 | How do half days work? | One date only, first half (before 13:00) or second half (from 13:00), offered only on types that allow it. The half decides which classes are affected and when the teacher is busy. *Alternative:* the applicant enters a start and end time. |
| D-5 | Who approves, and who may record? | One step: a holder of the new `approve_leave` (the `department_approver` role, meant for the department head) for the teacher's department. No self-decision and no fallback. Academic administrators hold `manage_leave` (types, recording for a teacher) without deciding. The registrar step and delegation wait (#40 open question). |
| D-6 | Who sees what? | As in the privacy table: reason and comments for the applicant, recorder, approvers and managers only. Routine coordinators see the note on arrangements and the classes, not the type or reason. Everyone else sees "On leave" for approved leave only. Nothing goes public. |
| D-7 | How are affected classes handled? | Listed live from the schedule for each date. Coordinators arrange each one through the existing RUT-05A dialogs, prefilled and linked to the leave (`class_changes.leave_request_id`). Nothing is automatic, and approval does not wait for arrangements. Cancelling leave leaves the changes in place for review. |
| D-8 | What waits for LEAVE-01B? | Attachments (they need a storage, size, retention and backup decision), the printable application form, the month calendar and the week view on each teacher's page. #40 stays open. *Alternative:* store attachments now in the database (PDF or image, 2 MB maximum, private, kept with the application). This adds storage and backup risk to this slice. |
| D-9 | What happens to the manual "On leave" status? | It is kept unchanged as an undated, long-term status, and LEAVE-01A neither sets nor clears it. The teacher page shows both. Whether to retire the manual status is a later decision once dated leave is in use. *Alternative:* set and clear it automatically from approved leave. Not recommended: it would make the teacher unassignable on every date. |

## Sources

- Issue #40, read 1 December 2026 (open, no comments).
- [Roadmap row 7b](../../ROADMAP.md); [local delivery plan row 24](../../plans/LOCAL_DELIVERY_2026-10-26.md); [owner brainstorm](../../plans/owner-brainstorm-2026-09-30.md); [institutional decisions](../../decisions/INSTITUTIONAL_DECISIONS.md) (no leave decisions recorded).
- [TCH-01 D-4](../TCH-01/spec.md) (manual On leave status), [CAL-01](../CAL-01/spec.md) (holidays), [RUT-05A](../RUT-05A/spec.md) (class changes, D-4), [RUT-05B](../RUT-05B/spec.md) (availability, D-1), [GOV-01A](../GOV-01A/spec.md) and [SET-01B](../SET-01B/spec.md) (separate approval).
- Code: `src/lib/class-changes.ts`, `src/lib/class-change-actions.ts`, `src/lib/calendar-records.ts`, `src/lib/teacher-records.ts`, `src/lib/auth/policy.ts`, `src/components/nav.tsx`, `src/app/(portal)/teachers/`, `src/app/(portal)/routine/changes/`, `src/db/schema.ts`, `docs/source/CSE_SUMMER_2026_ROUTINE_V1_6.md`.
