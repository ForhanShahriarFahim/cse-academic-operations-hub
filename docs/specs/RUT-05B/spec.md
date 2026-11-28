# RUT-05B — Free teachers and rooms by date, change notices and extra-load links

[Issue #39](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/39) · Proposed · awaiting the owner's decisions · 28 November 2026, Asia/Dhaka

[Implementation plan](plan.md) · [Inspection record](verification.md) · [Desktop, phone and print sketches](mockups/index.html) · Previous slice: [RUT-05A](../RUT-05A/spec.md) · Delivery sequence: [row 23](../../plans/LOCAL_DELIVERY_2026-10-26.md)

RUT-05B is the second and last planned slice of #39. RUT-05A records cancellations, make-ups and substitutes, and it builds one schedule for a date. RUT-05B uses that schedule to answer four questions:

- Which teachers are free at this time on this date?
- Which rooms are free?
- When can this class group have its make-up?
- What notice goes on the board?

It also lets a teacher record a make-up or a covered class as extra load through the existing extra-load rules. Once RUT-05B is accepted, #39 can close.

## Problem and inspected baseline

Inspected on local `main` at `8649b25`. Issue #39 was read on 28 November 2026 (open). It asks for the schedule for a date to drive "who is free" and "rooms free on a date", and for make-ups and substitutes to create extra-load records "where policy allows".

- **Coordinators pick blind.** The substitute dialog (`src/components/class-changes/class-changes-view.tsx:273`) lists every active teacher in a plain menu. The make-up dialog lists every active room (`:300`). A clash is shown only after a choice, when the live check runs (`checkClassChangeAction`, `src/lib/class-change-actions.ts:58`). Finding a free teacher or room means trying them one at a time.
- **The checks already exist.** `teacherClashes` and the room part of `checkMakeup` (`src/lib/class-changes.ts:361`, `:395`) check one chosen teacher or room against the schedule for a date. They cover verified external teaching, maintenance, verified physical room commitments and room fit. Search can reuse the same rules, so search and save cannot disagree.
- **Room gaps are per room.** ROM-01B's gap search (`roomGapResults`, `src/lib/room-occupancy.ts:129`) finds free windows for one room at a time. Nothing searches all rooms for one time.
- **Make-up times are typed by hand.** The make-up form takes start and end times. The batch's periods and class hours (`src/lib/time-grid.ts`) are used only to warn afterwards.
- **No notice exists.** Changes are visible only on the Class changes page, My routine and Today. Nothing prints them for a notice board, and the public routine is unchanged by design (RUT-05A D-8).
- **Extra load is separate.** `createExtraLoadClassAction` (`src/lib/academic-actions.ts:74`) lets a teacher with `submit_extra_load` record one extra class for themselves. It requires a class group assigned to that teacher, and a workload above the threshold in force on the class date (SET-01B). A substitute is not assigned to the covered group, so today the form refuses their class. `extra_load_classes` has no link to a class change, so one make-up could be recorded twice, and a change could be withdrawn after it was claimed.
- **Leave is not recorded.** LEAVE-01 (#40) will add leave and "who is on leave". Until then, "free" can only mean "not teaching and not committed elsewhere".
- **GOV-01B is not started.** Claim review and payment status remain a later slice of #15. RUT-05A D-7 deferred extra-load links "once GOV-01B is settled". D-6 below asks whether to add them now or wait.

## Proposed delivery

1. **Who is free.** For a date and a time, list every active teacher as free or busy, with the reason (what they teach, or which verified commitment). The substitute dialog uses this list, with free teachers first.
2. **Free rooms.** For a date and a time, list every active room as free, free but needing confirmation (seats or capability), or unavailable, with the reason. The make-up dialog uses this list.
3. **Suggested make-up times.** For a class group, a date and a length, list start times on the batch's periods when the batch is free within class hours. Each time shows how many of the group's teachers and suitable rooms are free. Choosing one fills the form.
4. **Change notices.** An A4 notice of the changes for one date, or for up to 14 days, filtered by batch or teacher, with one page per batch if asked. A CSV holds the same rows.
5. **Extra-load links.** On My routine, a teacher's held make-ups and covered classes get **Record as extra load**. It opens the existing form, already filled in, and stores which change it came from.

## Required behavior

### One availability rule (D-1, D-2)

`availabilityAt(ctx, schedule, env, window)` is a database-free function in `src/lib/class-changes.ts`. It takes a date, start and end, and optionally a class group and the change being edited. It returns a verdict for every active teacher and every active room. It is built from the same functions that `checkMakeup` and `checkSubstitute` use, so a teacher or room shown as free cannot then fail the save check for the same reason. Domain tests check this.

**Teachers (D-1)**

| Verdict | When |
| --- | --- |
| Busy | Teaching an overlapping scheduled class on that date (routine, make-up or covering), or a verified external teaching commitment overlaps. The reason names the class or the department and the time. |
| Free | Otherwise |

- Cancelled and closed classes do not make a teacher busy.
- Inactive teachers are not listed.
- The list says "Leave is not recorded in the portal yet". LEAVE-01 will add leave to this verdict later.
- Free teachers are ordered as follows:
  1. teachers assigned to the class group, when a group is given;
  2. teachers who teach the same course in another group this term;
  3. everyone else.

  Within each tier, fewer classes that day come first, then the short code. Each row shows "N classes that day" and the next class before and after the window, so a coordinator can avoid back-to-back pressure. There is no recorded daily teaching limit, so none is enforced.

**Rooms (D-2)**

| Verdict | When |
| --- | --- |
| Unavailable | Booked by an overlapping scheduled class, under maintenance at that time, inactive, or reserved by a verified physical external commitment |
| Needs confirmation | Free, but seats are fewer than the known audience, or a required capability is missing (the "Use this room anyway" confirmation) |
| Free | Otherwise |

- Without a class group, room fit is not judged. Optional seat and capability filters apply instead, as in the ROM-01B gap search.
- Free rooms are ordered by fit, then by the smallest capacity that seats the audience, then by code. Unknown capacity comes last, with "Seats unknown".

**Dates**

- A date outside the term returns no results and the message "Choose a date within \<term\>".
- On a closure, or outside teaching dates, results are shown under a warning naming the calendar entry. The save still needs "Hold this class anyway".
- A past date is allowed for looking back.

### Suggested make-up times (D-3)

`makeupSlots(ctx, schedule, env, { teachingGroupId, date, durationMinutes })` lists candidate starts:

- **Candidate starts.** Starts are the period starts of each audience batch's time-grid pattern for that weekday. Without periods, every 30 minutes inside the class hours.
- **A start is offered only when:**
  - the window fits inside every audience batch's class hours;
  - it crosses no blocking break;
  - no audience batch has another scheduled class then (the same batch rule as `checkMakeup`).
- **Each start shows:**
  - free assigned teachers ("2 of 2 teachers free", with codes);
  - the number of free rooms that fit;
  - the best room.

  A start with no free assigned teacher or no free room is still listed, marked "No teacher free" or "No room free", so the coordinator can see why. Starts with everything free come first, then by time.
- **Lengths.** The default length is the cancelled class's length, or the group's routine class length. It can be changed in 5-minute steps from 30 to 240 minutes.
- **Choosing a start** fills the start, end, teachers and best room in the make-up form. The live check then runs as in RUT-05A. A suggestion is never saved without that check and the usual confirmations.

### Screens

- **Class changes › Find free** (`/routine/changes/free`). Choose a date, start, end and optionally a class group, seats and capability. Two lists follow: **Teachers** (Free first, then Busy, collapsible) and **Rooms** (Free, Needs confirmation, then Unavailable). A coordinator can go from a free room to **Add make-up here** with the date, time and room filled in. The page link carries its query, so a search can be shared.
- **Substitute dialog.** The plain menu becomes a searchable list from `availabilityAt` for that class's time.
  - Free teachers come first, with the tier label ("Teaches this course"), and can be chosen.
  - Busy teachers are listed below and cannot be chosen, with the reason.
- **Make-up dialog.**
  - **Suggest times** opens the slot list for the chosen group and date.
  - The room menu lists rooms in the order and with the verdicts of `availabilityAt`. Unavailable rooms cannot be chosen, and needs-confirmation rooms say why.
  - The extra-teacher menu shows only free teachers.
- **Change notice** (`/routine/changes/notice`).
  - **Choices:** a date or a range of 1–14 days; all changes, or one batch, or one teacher; "One page per batch".
  - **Screen preview:** the same rows as the print. **Print** and **Download CSV** are offered.
  - **Rows (D-4)** are grouped by date, then batch, then time. Each row shows the kind (Cancelled, Make-up, Substitute), course code and title, batch, the routine time and room, the new time and room or the substitute teacher, and the reason category.
  - **Left out:** the note, who recorded it, withdrawn changes and Needs review changes. When Needs review changes exist in the range, the screen warns "N changes need review and are not on this notice" with a link. The print shows nothing about them.
  - **Print:** A4 portrait, with the institution heading, department, term, "Class change notice", the date or range, "Printed \<date and time\> (Asia/Dhaka)" and a reference line (the latest change id and the number of changes included). It ends with a blank "Routine coordinator" signature cell. Repeated table headings and no clipped rows across pages.
  - **Empty range:** the screen says "No class changes in this range" and the print says the same.
- **My routine › Changes in the next 14 days** keeps its list. RUT-05B adds a **Past 14 days** tab, because extra load is recorded after the class. Held make-ups and covered classes in that tab get **Record as extra load** (D-6).

### Extra-load links (D-6, if approved as recommended)

- **When it is offered.** **Record as extra load** is offered on a make-up the teacher taught, or a class they covered as substitute, when:
  - the change is active and not Needs review;
  - its date is today or earlier;
  - the teacher holds `submit_extra_load` for themselves;
  - no extra-load record is already linked to that change for that teacher.

  Otherwise the row says why ("Recorded as extra load", "Available after the class date").
- **The form.** It opens the existing extra-load form with the teacher, class group, date, start and end filled in. It carries the change id, and shows "From make-up on Tue 2 Dec" or "Covering CSE 3101 for TCR". The teacher can still edit the notes, but not the linked fields.
- **Server rules.** The existing rules are unchanged: the term date, and the workload threshold in force on that date (SET-01B D-2). The threshold is the "where policy allows" of #39, so a teacher at or below it is refused with the existing message. On top of these, the server checks under the term policy lock and the class-change lock that:
  - the change is active, its date is not in the future, and the teacher taught it on that date according to the schedule;
  - no other extra-load record links the same change and teacher.

  A covered class is accepted even though the substitute is not assigned to the group. The existing "assigned course" rule is relaxed only for a linked substitute change.
- **Storage.** The record stores `class_change_id`. The extra-load list and the teacher's A4 print show "Make-up" or "Substitute" next to the class. Payment amounts and the top sheet are unchanged: one record still counts as one class.
- **Withdrawing a change** with a linked extra-load record is refused: "Remove the extra-load record first". This is the same rule as attendance sessions in RUT-05A D-6. Deleting the extra-load record (the existing `extra_load.delete`) frees the change again.
- **Manual records.** Extra-load records entered by hand, without a change, behave exactly as before.

### Who can do what (D-5)

| Action | Capability | Rule |
| --- | --- | --- |
| Find free, Suggest times, Change notice (view, print, CSV) | `view_internal_portal` | Read-only. It shows the same internal routine information as Class changes. Notes are never shown on notices. |
| Use a suggestion to record a change | `manage_routine` | Unchanged from RUT-05A. The server rechecks everything. |
| Record as extra load from a change | `submit_extra_load` for oneself | Existing extra-load scope (`actor.teacherId`). System administrators keep their existing scope. |

### Integrity, audit and storage

- **No schema change** for search, suggestions or notices. They are computed from data that is already read.
- **Forward-only migration `0027`** (only if D-6 is approved as recommended):
  - adds `extra_load_classes.class_change_id`, a nullable foreign key to `class_changes`;
  - adds a partial unique index on (`class_change_id`, `teacher_id`) where the change id is not null.

  It changes no existing row.
- **Audit.** The existing `extra_load.create` audit event includes `class_change_id` in its after-image. Withdrawing a change rereads the links inside the class-change transaction.
- **Unchanged outputs.** Publication snapshots, fingerprints, GOV-01A requests, the public routine, archive, routine CSV, official package and teacher routine A4 output are unchanged. Search, suggestions and notices write nothing.

### States

Every screen covers these states at desktop, 390 px and 320 px, with keyboard access, labels, focus and announced results:

- empty date, closed date, past date, date outside the term;
- no free teacher, no free room, no slot;
- invalid filters, a range over 14 days;
- a denied extra-load link, a refused claim (threshold), already recorded;
- an out-of-date page (`stale`), Needs review excluded.

## Out of scope

- Leave and "who is on leave" (LEAVE-01 / #40). The availability rule leaves a place for it.
- Notifications, email or SMS of changes; changes on the public routine; teacher-submitted change requests.
- Suggesting several dates, automatic choice of a substitute, or recording changes without a coordinator.
- Swaps of two classes, changes spanning several dates, and room-only or time-only moves (unchanged from RUT-05A).
- Extra-load claim review, approval and payment status (GOV-01B / #15).
- Migrating the institutional database.

## Acceptance criteria

| ID | Observable condition | Verification method |
| --- | --- | --- |
| AC-01 | `availabilityAt` returns the teacher and room verdicts, reasons and ordering described, using the schedule for that date (cancellations free a slot, make-ups and substitutes occupy one). A teacher or room it reports free passes the matching `checkMakeup` or `checkSubstitute` item for the same placement. | Domain tests, including a parity test over fixtures |
| AC-02 | `makeupSlots` offers only starts on the batch's periods (or 30-minute steps) inside class hours, outside blocking breaks and free for every audience batch. It reports free teachers and rooms per start and orders them as described. Choosing a start still runs the full check. | Domain tests; compiled Edge flow |
| AC-03 | Find free, the substitute list and the make-up room and teacher menus show the same verdicts for the same date and time. Busy and unavailable entries cannot be chosen and say why. | Projection parity test; compiled Edge flow |
| AC-04 | The change notice's screen, A4 print and CSV hold the same rows for the same choices. They exclude notes, withdrawn and Needs review changes, warn on screen about Needs review, and reject ranges over 14 days. The A4 print has the heading, date or range, printed time, reference line, signature cell and per-batch page breaks when chosen, with no clipping. | Domain tests; CSV and print parity; A4 captures |
| AC-05 | (D-6) Record as extra load is offered only under the listed conditions. The server refuses a future date, an inactive or Needs review change, a teacher who did not teach it, a duplicate link and a workload at or below the threshold, with no write. A covered class is accepted for its substitute. Withdrawing a change with a linked extra-load record is refused, and deleting that record allows it. Manual records are unchanged. | Domain tests; both-adapter safety group, including two concurrent claims of one change |
| AC-06 | (D-6) Forward-only migration `0027` changes no existing row. Its foreign key and unique index hold. Backup, restore and reapply succeed on populated PGlite and PostgreSQL copies. Extra-load totals, payment amounts and the top sheet are unchanged for existing records. | Both-adapter migration evidence; before and after totals |
| AC-07 | Search, suggestions and notices write nothing. Publication snapshots, fingerprints, public, archive, routine CSV, official package and teacher routine A4 outputs are unchanged. | Before and after fingerprints |
| AC-08 | Permissions follow the table above on every server entry point. Read-only pages are denied to users without `view_internal_portal`. | Safety group permission matrix |
| AC-09 | The listed states work at desktop, 390 px and 320 px with keyboard access, labels, focus, announcements and no page-wide overflow. | Compiled Edge review with axe |
| AC-10 | Typecheck, lint, domain tests, the default build and the affected safety groups pass, or an unavailable check is recorded as pending. No institutional database is opened or migrated. | Recorded commands and results |

## Owner decisions

The owner approves or amends each decision before implementation.

| ID | Question | Recommendation |
| --- | --- | --- |
| D-1 | What makes a teacher "free"? | Not teaching an overlapping scheduled class that date and no verified external teaching then. Leave is added by LEAVE-01 later. Order free teachers by: assigned to the group, then teaches the course, then others, with fewer classes that day first. No daily limit, because none is recorded. |
| D-2 | What makes a room "free"? | The same rules as the RUT-05A make-up check: not booked, no maintenance, active, no verified physical commitment. Seats or capability problems need confirmation rather than hiding the room. Order by fit, then smallest adequate capacity. |
| D-3 | Should the portal suggest make-up times? | Yes, for one class group on one date: period starts (or 30-minute steps) inside class hours where every audience batch is free, each showing free teachers and rooms. Suggestions fill the form. They never save on their own. |
| D-4 | What does a printed notice show? | Kind, course, batch, routine time and room, new time and room or substitute, and the reason category, for one date or up to 14 days, filterable by batch or teacher, optionally one page per batch, with a CSV of the same rows. Notes, recorder names, withdrawn and Needs review changes are left out. The public routine stays unchanged. |
| D-5 | Who can search and print? | Everyone with `view_internal_portal`, read-only, like the Class changes page. Recording stays with `manage_routine`. |
| D-6 | Add extra-load links now, or wait for GOV-01B? | Add them now through the existing extra-load rules and threshold. Migration `0027` adds a stored link with one record per change and teacher, the substitute exception, and a refusal to withdraw a claimed change. GOV-01B later adds review and payment status to these same records. *Alternative:* leave extra-load links out, keep #39 open for them, and add them with GOV-01B. RUT-05B then needs no migration. |

## Sources

- Issue #39, read 28 November 2026; [RUT-05A specification](../RUT-05A/spec.md) and [verification](../RUT-05A/verification.md).
- [Roadmap row 7c](../../ROADMAP.md); [local delivery plan rows 22–24](../../plans/LOCAL_DELIVERY_2026-10-26.md); [owner brainstorm](../../plans/owner-brainstorm-2026-09-30.md).
- [GOV-01A](../GOV-01A/spec.md) (GOV-01B is out of scope), [SET-01B](../SET-01B/spec.md) (threshold by date), [ROM-01B](../ROM-01B/spec.md) (gap search).
- Code: `src/lib/class-changes.ts`, `src/lib/class-change-actions.ts`, `src/lib/class-change-store.ts`, `src/components/class-changes/class-changes-view.tsx`, `src/app/(portal)/routine/changes/page.tsx`, `src/lib/room-occupancy.ts`, `src/lib/time-grid.ts`, `src/lib/academic-actions.ts` (extra load), `src/app/(portal)/extra-load/`, `src/lib/auth/policy.ts`, `src/db/schema.ts`.
