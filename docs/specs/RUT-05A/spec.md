# RUT-05A — Dated class changes and the schedule for a date

[Issue #39](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/39) · Approved by the owner · 28 November 2026, Asia/Dhaka

[Implementation plan](plan.md) · [Desktop and phone sketches](mockups/index.html) · Delivery sequence: [row 23](../../plans/LOCAL_DELIVERY_2026-10-26.md)

RUT-05A is the first slice of #39. A routine coordinator can cancel one class on one date, add a make-up class, or give one class a substitute teacher. The weekly routine and its published versions never change. The portal then answers "what actually happens on this date?" for Today, attendance, and room checks. Free-teacher and free-room search by date, printed change notices and extra-load links are a later slice (RUT-05B, D-1), and #39 stays open for them.

## Problem and inspected baseline

Inspected on local `main` at `a8e5aa4`. Issue #39 was read on 28 November 2026 (open, no comments).

- **Only the weekly routine exists.** `routineClassesOn` (`src/lib/attendance-schedule.ts:42`) returns the routine classes for a date. It uses the published snapshot while it is in force, and otherwise the working draft and its class dates. Today (`attendanceToday`, `src/lib/attendance-directory.ts:139`) and the routine-linked attendance session (`src/lib/academic-actions.ts:244`) both use it. Nothing records that a class on one date is cancelled, moved or taught by someone else.
- **The calendar is not applied to the schedule.** CAL-01 records holidays, closures and exam periods, and ATT-03B asks for "Hold this class anyway" when a session is created on a closure. But Today still lists routine classes on a holiday, because nothing combines the calendar with the routine.
- **Workarounds lose meaning.** ATT-03B lets a teacher create an *unscheduled* session (kind `makeup`, `extra`, `moved` or `other`) with a reason. That records attendance, but no class change exists. The room, the teacher and the batch are not checked, and nobody else sees it.
- **Room checks by date ignore one-off use.** ROM-01B's "check a date" (`projectRoomOccupancy`, `src/lib/room-occupancy.ts:54`) and ROM-01C maintenance read weekly classes only.
- **The schema has unused hooks.** `meeting_teachers.role` allows `substitute`, but nothing uses it. `meetings.effective_from/to` are weekly, term-long bounds, not one-off changes. The only extra-load path is the manual form (`createExtraLoadClassAction`, `src/lib/academic-actions.ts:73`).
- **Who edits.** Only `manage_routine` holders (routine coordinator, system administrator) edit the routine. Teachers hold `take_attendance` and `submit_extra_load` only.
- **Dependencies.** CAL-01 (#38) is merged. GOV-01A's rule holds: publication content and its fingerprint must not change because of a dated change (D-8).

## Proposed delivery

1. **Record a change** from a class on a chosen date. Three kinds:
   - **Cancel.** The class does not happen on that date. A reason category and note are required.
   - **Make-up.** An extra occurrence of a class group on a date, time and room. It is either linked to a cancelled occurrence ("replaces Sun 9 Nov") or stands alone with a reason.
   - **Substitute.** Another teacher takes this one occurrence. Time, room and group stay as they are.
2. **Check before saving.** Every make-up and substitute is checked against the schedule for that date: teacher, room and batch overlaps, room maintenance, external commitments, calendar closures and class hours.
3. **See the schedule for a date.** A new **Routine › Class changes** page shows every class on the chosen date, with changes marked, and the list of upcoming changes. Today, the attendance form and the room date check all read the same schedule.
4. **Withdraw, never delete.** A change can be withdrawn with a reason. Every step is audited and kept in history.

## Required behavior

### The schedule for a date

`scheduleOn(date)` is one database-free projection used by every screen and recomputed by the server on every write:

1. Start with `routineClassesOn(date)`, so the published routine while it is in force, otherwise the draft (D-2).
2. Apply the calendar. On a closure, or outside teaching dates, every routine class is shown as **Closed: \<entry title\>**. It is not removed. Exam periods with "regular classes suspended" count as closures.
3. Apply active changes for that date. A cancelled class is shown struck through with its reason. A substitute replaces the teacher and keeps the original teacher visible ("Substitute for TCR"). Make-ups are added in time order and marked **Make-up**.

Each entry states its basis: *Routine*, *Make-up*, *Substitute* or *Cancelled*, plus *Closed* where the calendar applies. Status is shown in words, not only color.

### Occurrence identity

A routine occurrence is (routine class id, date). A change stores that pair together with a copy of the class as it was when recorded: weekday, start, end, rooms, teachers and the publication version it came from.

If the routine later changes so that the class no longer applies on that date, or its time, room or teachers differ from the copy, the change becomes **Needs review**. It is still listed but no longer applied silently. The schedule shows the routine class as it now is, with a warning. A coordinator either withdraws the change or records it again. Nothing is rewritten automatically (D-3).

### Change rules

| Kind | Required | Refused when |
| --- | --- | --- |
| Cancel | Occurrence in the schedule for that date; reason category (Teacher unavailable, Department event, Room unavailable, Other); note 3–300 characters | Already cancelled; a non-voided attendance session is linked to it (void it first); date outside the active term |
| Make-up | Class group; date in the active term; start and end on a 5-minute step; at least one room; teachers from the group's assigned teachers (a substitute may be chosen); either a linked cancelled occurrence of the same group or a reason 3–300 characters | Any blocker below; the linked cancellation is withdrawn or already has an active make-up |
| Substitute | Occurrence in the schedule for that date; a different active teacher; note 3–300 characters | The substitute is already teaching at an overlapping time that date; the occurrence is cancelled; it already has an active substitute |

At most one active change of each kind per occurrence. A cancelled occurrence cannot also have a substitute. All times are minutes on that civil date in Asia/Dhaka.

### Checks for make-up and substitute (D-5)

Checks use the schedule for that date, so a cancelled class frees its teacher, room and batch.

- **Blockers (no save):** teacher overlap; room overlap; batch overlap (any shared audience); room under ROM-01C maintenance at that time; room inactive; a verified physical external commitment in that room at that time and date; date outside the term.
- **Needs confirmation:** a closure or a date outside teaching dates ("Hold this class anyway", as in ATT-03B); a time outside the batch's class hours or across a break that blocks classes; room capacity below the known audience, or a missing room capability; a date already past.
- **Shown as information:** the batch's count is unknown, so capacity cannot be checked.

The server repeats every check inside the write transaction. A page that is out of date gets `stale` with no write.

### Attendance (D-6)

- **Today** lists the teacher's classes from the schedule for today. Cancelled and closed classes are shown with their reason and have no **Start roll-call** button. Make-ups appear with **Start roll-call**. A substitute sees the class they are covering, and the original teacher sees "Covered by …".
- A session started from a make-up records schedule basis `class_change` and the change id. The substitute may create and mark the session for that occurrence only, even though they are not assigned to the group. Lock, reopen and void are unchanged.
- Sessions from before RUT-05A, including ATT-03B *unscheduled* sessions, stay exactly as recorded. Withdrawing a make-up or a substitute is refused while a non-voided session is linked to it.

### Who can do what (D-4)

| Action | Capability | Rule |
| --- | --- | --- |
| Record, withdraw | `manage_routine` | Active term only; reason required to withdraw |
| View Class changes | `view_internal_portal` | Change notes are internal. The public routine shows nothing new |
| Start roll-call for a make-up or covered class | `take_attendance` | The assigned teachers of a make-up, or the substitute of that occurrence |

No second-person approval: changes are often needed on the same day. Every change is audited, and history is permanent.

### Integrity, audit and storage

- Forward-only migration `0026` adds `class_changes`: `term_id`, `kind`, `status` (`active`, `withdrawn`), `class_date`, `meeting_id` (null for a stand-alone make-up), the routine copy, `teaching_group_id`, `start_minutes` and `end_minutes`, `substitute_teacher_id`, `replaces_change_id`, `reason_category`, `note`, `revision`, and the recorded and withdrawn actors, times and reason. Make-up rooms and teachers are kept in two child tables. Check constraints keep each kind's fields consistent. Partial unique indexes enforce one active change of each kind per occurrence.
- It also adds `attendance_sessions.class_change_id` (nullable foreign key) and allows schedule basis `class_change`. No existing row changes.
- Each write runs in the term's write context. It takes a per-term class-change advisory lock, so two coordinators cannot book the same room or teacher at once. It rereads, rechecks, and writes the row and one audit event (`class_change.record`, `class_change.withdraw`) in one transaction.
- Publication snapshots, their fingerprints, GOV-01A requests, the public viewer, the archive, CSV, the official package, and teacher A4 prints are unchanged by any class change.

### Screens

- **Routine › Class changes** (`/routine/changes`) has a date picker that defaults to today. It shows the schedule for that date grouped by time, with teacher, batch and room filters. Each class row has **Cancel this class** and **Substitute**. **Add make-up** opens the make-up form. **Upcoming changes** lists the next 14 days and anything marked Needs review. **History** lists withdrawn changes.
- The record forms show the live check result next to **Save change**. Blockers explain what clashes, with a link to the clashing class. Confirmations are checkboxes in words.
- **My routine** adds "Changes in the next 14 days" for the signed-in teacher: their cancelled classes, make-ups and classes they cover. The weekly grid and its print stay as they are.
- **Rooms › check a date** uses the schedule for that date, so make-ups occupy the room and cancellations free it. The weekly view is unchanged.
- Every state (empty date, closed date, normal, blocked, needs confirmation, stale, denied, Needs review, withdrawn) works at desktop, 390 px and 320 px, with keyboard access, labels, focus and announced results.

## Out of scope (RUT-05B or later)

- Finding a free teacher or a free room by date. RUT-05A checks a chosen teacher or room, and does not search.
- Printed or exported change notices, and changes on the public routine.
- Creating extra-load records from make-ups or substitutes (D-7). The existing manual extra-load form is unchanged.
- Leave (LEAVE-01 / #40), notifications, teacher-submitted change requests and approval of changes.
- Room-only or time-only moves without a cancel and a make-up, swaps of two classes, and changes spanning several dates.
- Effective dates for routine versions (BUG-25 D-2).
- Migrating the institutional database.

## Acceptance criteria

| ID | Observable condition | Verification method |
| --- | --- | --- |
| AC-01 | `scheduleOn` combines routine, calendar and active changes as described. It shows closures, cancellations, substitutes and make-ups with their basis, ignores withdrawn changes and flags Needs review when the routine differs from the copy. | Domain tests with fixtures, including published-versus-draft dates |
| AC-02 | Only `manage_routine` holders record or withdraw. Each kind's required fields, length limits and refusals hold, with no write on refusal and one audit event on success. | Domain tests; both-adapter safety group with permission matrix |
| AC-03 | Make-up and substitute checks report the blockers, confirmations and information listed, using the schedule for that date (a cancelled class frees its slot). The server rechecks under the class-change lock, so two concurrent bookings of one room or teacher cannot both succeed. A stale page gets `stale`. | Domain tests; safety group with concurrent writers |
| AC-04 | Today and the attendance form follow the schedule. A make-up session records basis `class_change` and its change id. A substitute can create and mark only that occurrence's session. Cancelling with a non-voided session, or withdrawing a make-up or substitute with one, is refused. Existing sessions are unchanged. | Safety group; compiled Edge flow |
| AC-05 | Class changes, My routine "Changes in the next 14 days" and the room date check show the same schedule as Today for the same date. | Projection parity test; compiled Edge flow |
| AC-06 | Publication snapshots, fingerprints, GOV-01A requests, public routine, archive, CSV, official package and teacher A4 outputs are byte-identical before and after migration and after recording changes. | Before and after fingerprints |
| AC-07 | Forward-only migration `0026` changes no existing row. Its constraints and unique indexes hold. Backup, restore and reapply succeed on populated PGlite and PostgreSQL copies. | Both-adapter migration evidence |
| AC-08 | The listed screen states work at desktop, 390 px and 320 px with keyboard access, labels, focus, announcements and no page-wide overflow. | Compiled Edge review with axe |
| AC-09 | Typecheck, lint, domain tests, the default build and the affected safety groups pass, or an unavailable check is recorded as pending. No institutional database is opened or migrated. | Recorded commands and results |

## Owner decisions (approved as recommended on 28 November 2026)

| ID | Question | Recommendation |
| --- | --- | --- |
| D-1 | How is #39 split? | RUT-05A as specified here: cancel, make-up and substitute, the schedule for a date, and its use in Today, attendance, My routine and the room date check. RUT-05B covers free-teacher and free-room search, printed notices and extra-load links. |
| D-2 | Which routine do changes apply to? | The same routine Today uses: the published version while it is in force, otherwise the draft with class dates. Changes do not alter either one. |
| D-3 | What happens when the routine changes after a change was recorded? | The change keeps a copy of the class. If the class no longer matches, the change becomes Needs review and is not applied silently. A coordinator withdraws it or records it again. |
| D-4 | Who records changes, and is approval needed? | Holders of `manage_routine` only, with no second approver. Teachers see their changes and take attendance for make-ups and covered classes. Teacher-submitted requests come with LEAVE-01. |
| D-5 | Which clashes block a save? | Teacher, room and batch overlaps, maintenance, an inactive room, verified room commitments and dates outside the term block a save. Closures, class hours, breaks, capacity, capability and past dates need a confirmation. |
| D-6 | How does attendance use changes? | Cancelled and closed classes have no roll-call. Make-ups and covered classes do, with basis `class_change`, and the substitute is allowed for that occurrence only. A change with a live session cannot be cancelled or withdrawn. |
| D-7 | Should a make-up or substitute create extra-load records? | Not in RUT-05A. The extra-load threshold and claim review (GOV-01B) decide payment. RUT-05B can add a "record as extra load" link once GOV-01B is settled. |
| D-8 | Are changes part of the published routine? | No. They are internal operational records, kept out of snapshots and fingerprints, so recording a change never closes a GOV-01A request or changes a public output. |

## Sources

- Issue #39, read 28 November 2026.
- [Roadmap row 7c](../../ROADMAP.md); [local delivery plan row 23](../../plans/LOCAL_DELIVERY_2026-10-26.md); [owner brainstorm](../../plans/owner-brainstorm-2026-09-30.md).
- [CAL-01](../CAL-01/spec.md), [ATT-03B](../ATT-03B/spec.md), [ROM-01C](../ROM-01C/spec.md), [GOV-01A](../GOV-01A/spec.md).
- Code: `src/lib/attendance-schedule.ts`, `src/lib/attendance-directory.ts`, `src/lib/academic-actions.ts`, `src/lib/room-occupancy.ts`, `src/lib/room-maintenance.ts`, `src/lib/calendar-records.ts`, `src/lib/term-publication.ts`, `src/lib/auth/policy.ts`, `src/db/schema.ts`.
