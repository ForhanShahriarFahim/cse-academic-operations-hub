# TASK-01A — My day: the teacher agenda from the schedule and outstanding actions

[Issue #41](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/41) · Approved by the owner · 10 December 2026, Asia/Dhaka

[Implementation plan](plan.md) · [Inspection record](verification.md) · [Desktop and phone sketches](mockups/index.html) · Builds on: [RUT-05A](../RUT-05A/spec.md), [ATT-03B](../ATT-03B/spec.md), [LEAVE-01A](../LEAVE-01A/spec.md), [GOV-01A](../GOV-01A/spec.md) · Delivery sequence: [row 25](../../plans/LOCAL_DELIVERY_2026-10-26.md)

Issue #41 asks for a teacher's day that is "not a basic to-do list". It names five parts:

- **My day:** one timeline with today's classes from the effective schedule, tasks and deadlines, phone first;
- **tasks the portal creates:** attendance not taken for a class that was held, marks due, an extra-load claim to submit, a leave request waiting for the approver;
- **personal tasks** with due dates, priority, recurrence, checklists and notes;
- **assigned duties** from the head or a coordinator to one or many teachers, with completion tracking;
- **views:** Today, Upcoming, By course and Done history.

The issue's own note says the value is "the link to classes, attendance and assigned duties". This slice, TASK-01A, delivers that link: My day and the actions the portal can already work out from records it holds. It needs no migration. Personal tasks, assigned duties, By course and Done history need stored tasks and are TASK-01B, so #41 stays open (D-1).

## Problem and inspected baseline

Inspected on `codex/task-01a` at local `main` `4cf4ed8`. Issue #41 was read on 10 December 2026: open, no comments.

- **No one place says what to do today.** The pieces exist on four pages:
  - **Dashboard** (`src/app/(portal)/page.tsx`) is a routine-readiness page for planners. Its Today panel lists every class of the weekday from the *published weekly routine*, for everyone. It ignores class changes, closures and leave. It also carries the leave notice (`dashboardLeave`: applications to decide and the user's own next leave) and the routine review notice (`overviewNotice`).
  - **Attendance › My classes** (`src/app/(portal)/attendance/page.tsx`) lists today's classes from the schedule for the date (`attendanceAgenda`, routine then calendar then class changes) with **Start roll-call** or **Open roll-call**. It shows today only. A slot link (`?slot=`) works only for today's classes.
  - **My routine** (`src/app/(portal)/my-routine/page.tsx`) lists changes in the next 14 days and, for the past 14 days, make-ups and covered classes with **Record as extra load** (`pastTeacherChanges`, `claimableChange`).
  - **Leave** shows "N of M classes arranged" for approved leave (`affectedClasses` in `src/lib/leave.ts`) on the application and on Who is away.
- **A missed roll-call is invisible.** Nothing lists a held class that has no attendance session. `exactSlotSession` (`src/lib/attendance-selection.ts`) already decides whether a session belongs to a routine slot or a make-up, and `todayAttendanceSessions` reads one date's sessions.
- **Unsubmitted roll-calls are counted per group only.** `getAttendanceData` counts draft and reopened sessions (`isUnsubmitted`) for the open group. No list spans a teacher's groups.
- **No deadline data exists.** ATT-04 computes attendance marks, but no due date for marks is recorded anywhere. The term calendar holds holidays, class suspensions and midterm and final periods only (`ENTRY_KINDS` in `src/lib/calendar-records.ts`).
- **Extra-load claims have no submit step.** A teacher records extra-load classes (`extra_load_classes`). Claim review and payment status are GOV-01B, not yet built.
- **No task storage exists.** The schema has no task, duty or reminder table.
- **Accounts and teachers are separate.** `actor.teacherId` links an account to a teacher record. Planners, approvers and administrators may have no teacher record. The navigation already hides My routine from unlinked accounts (`linkedTeacher` in `src/components/nav.tsx`).
- **The day is Dhaka's.** `dhakaToday` (`src/lib/room-lifecycle.ts`) gives the civil date. The week starts on Saturday and classes run on all seven days.

## Proposed delivery (TASK-01A)

A new page, **My day** (`/my-day`), first in the navigation for everyone with portal access (D-2). It has three parts:

1. **Needs your action.** Actions the portal works out from its records for this person, each with one button to the page that does it (D-3, D-4).
2. **Today.** A timeline of the person's classes on the schedule for today, with roll-call state, their own leave and the term calendar (D-5).
3. **Next 7 days.** The coming days, one block per day: classes, changes, leave and calendar entries (D-6).

Attendance accepts a **Start roll-call** link for a class held in the last 14 days, so a missed roll-call opens the existing form filled in for that date and class.

## Required behavior

### Who sees My day

- **Everyone with portal access** (`view_internal_portal`) sees My day in the navigation and can open it.
- **My day is personal.** It shows only the signed-in person's own day and actions. No one can open another person's My day (D-5).
- **Accounts not linked to a teacher record** see Needs your action (for example leave to decide) and no Today or Next 7 days. A note explains that classes appear when an administrator links the account to a teacher record in People & access.

### Needs your action (D-3, D-4)

Each kind of action shows only when it applies to the person, from their own capabilities. Each item has a short description and one button. Groups are shown in the order below. A group with more than 5 items shows the first 5 and "Show all N". When nothing applies: "Nothing needs your action."

| Action | Shown to | Item | Button |
| --- | --- | --- | --- |
| **Roll-call not taken** | A linked teacher with `take_attendance` | A class they taught or covered in the last 14 days, including today's classes that have ended, with no roll-call (D-4) | **Start roll-call**: Attendance, filled in for that date and class |
| **Roll-call not submitted** | A linked teacher with `take_attendance` | A draft or reopened session of a group they are assigned to, or of a class they cover, any date in the active term | **Open roll-call** |
| **Extra load to record** | A linked teacher with `submit_extra_load` | A make-up they taught or a class they covered in the last 14 days that `claimableChange` accepts | **Record as extra load** (`/extra-load?change=`) |
| **Leave to decide** | Holders of `approve_leave` for the department | A pending application they can decide: teacher, leave type and dates. Never the reason or attachments | **Decide** (the application) |
| **Leave classes to arrange** | Holders of `manage_routine` for the department | Approved leave that has started or starts in the next 14 days and has classes not arranged: teacher, dates, "2 of 5 classes arranged". As the coordinator audience sees it: no type or reason | **Arrange** (the application) |
| **Routine to approve or publish** | As GOV-01A's notice (`overviewNotice`) | The routine draft awaiting this person's approval, or the approved draft ready to publish | **Review** or **Open** (Publications) |

Two information lines follow, without buttons in this group, for a linked teacher:

- "Your leave application for \<dates\> is waiting for a decision." (own pending application, linked);
- "Your approved leave on \<dates\> has \<N\> classes not arranged yet. The routine coordinator arranges them." (own approved leave that has started or starts in the next 14 days).

### Roll-call not taken (D-4)

A class appears when all of these hold:

- **It was on the schedule.** On the date, the schedule for the date (`scheduleOn`: routine, then calendar, then class changes) has the class with status scheduled. Cancelled classes and classes on a closure do not appear.
- **This teacher held it.** They teach it, or cover it as a substitute. A class handed to a substitute does not appear for the routine teacher. A make-up appears for its teacher.
- **They have attendance access to the group** (assigned, or covering a recorded change), as Attendance already decides.
- **It has ended.** The date is before today, or it is today and its end time has passed in Dhaka.
- **It is recent.** The date is within the last 14 days, on or after the start of the active term.
- **The teacher was not on approved leave** that overlaps the class (a full day, or a half day that overlaps it), as LEAVE-01A's affected classes decide. Those classes appear under the coordinator's Leave classes to arrange instead.
- **It has no roll-call.** No session that is not voided matches it under the existing `exactSlotSession` rule: the session recorded for that routine class or make-up, or one with exactly the same group, date and times.

There is no dismiss button in this slice. A class that was not held stops appearing once a class change records it as cancelled, or after 14 days (D-4).

### Start roll-call for a past class

- **Start roll-call** opens Attendance with the group and a slot for that date. The slot key already carries the date (`date.entryKey.start.end`).
- Attendance accepts a slot for any date in the last 14 days, not only today, when the same rules as above make it startable for this teacher. The form is filled in with that date and class, as ATT-03B does for today. A slot outside the window, for another teacher's class, or no longer on the schedule shows the existing "This attendance session or routine slot is unavailable" message.
- Nothing else in the roll-call changes: creating, saving, submitting and every ATT-03A/ATT-03B rule stay as they are. The page writes nothing until the teacher presses Create.

### Today (D-5)

For a linked teacher, today's classes in time order from `attendanceAgenda` (the schedule for the date):

- **Each class:** the time, course code and title, the audience, the room, and a tag when it is a make-up, a class they cover, a class covered by someone else, or cancelled (with the reason category) or closed.
- **Roll-call state:** "Roll-call not started", "Draft" (a reopened session reads Draft too), "Submitted", "Locked", or "No roll-call for you" when someone else covers it. Cancelled and closed classes show their reason and no button. The button is **Start roll-call** or **Open roll-call**, as on Attendance.
- **Now and next.** The class in progress is marked "Now"; otherwise the next class is marked "Next". This follows the time at which the page was loaded; there is no live clock.
- **Above the list:**
  - a term calendar entry for today (a holiday, a class suspension, or a midterm or final period);
  - the teacher's own leave today, approved or pending, with the type;
  - "From the published routine" or "From the working draft", as Attendance says.
- **Empty and outside states:** "No classes for you today." When today is outside the active term: "Today is outside the \<term\> term." (Without exactly one active term the portal already shows its term error page, so My day has no state of its own for it.)

### Next 7 days (D-6)

For a linked teacher, the 7 days after today, one block per date:

- the classes on the schedule for that date, compactly (time, course code, room), with the same tags as Today;
- the teacher's own leave on that date (approved, or pending labelled);
- the term calendar entries on that date;
- a day with nothing reads "No classes".

Links below: **My routine** (the weekly routine and its print) and **Week view** (the teacher's own Week panel from LEAVE-01B).

### Dashboard and navigation

- **My day** is the first navigation item, above Dashboard, for everyone with portal access (D-2).
- The Dashboard is unchanged, except that its Today panel has a "Your classes in My day" link for a linked teacher. Sign-in still lands on the Dashboard.

### Privacy, permissions and integrity

- **Read only.** My day writes nothing. Each button leads to an existing page, which checks permissions on the server as it does today.
- **The same reductions as the source pages.** Leave items pass through LEAVE-01A's `visibleViews`, so a coordinator sees no type and nobody sees a reason or an attachment on My day. Routine review items follow `overviewNotice`. Attendance items follow `attendanceDirectory`.
- **One schedule.** Today, Next 7 days and Roll-call not taken all come from `scheduleOn` for each date, so they agree with Attendance, My routine, the teacher Week panel and Who is away.
- **Unchanged outputs.** Publication snapshots, fingerprints, the public routine, archive, routine CSV, official package, teacher routine A4, change notices, extra load, leave and attendance outputs are unchanged. No schema change.

### States

Every state works at desktop, 390 px and 320 px, with keyboard access, labels, focus, announced loading and no page-wide overflow:

- a linked teacher with classes, a make-up, a class they cover, a class covered by someone else, a cancelled class and a closure;
- before the first class, during a class (Now) and after the last;
- a holiday or class suspension today, and the teacher on leave today;
- nothing needs action;
- more than 5 items in a group (Show all);
- an approver, a coordinator, a viewer and an administrator not linked to a teacher;
- no published routine (working draft) and today outside the term;
- a past slot link that is out of the window, another teacher's, or no longer on the schedule.

## Out of scope (TASK-01B, later, or a decision for the institution)

- **TASK-01B:** personal tasks (due date and time, priority, recurrence, checklists, notes, links to a course, batch or class), assigned duties from the head or a coordinator to one or many teachers with completion tracking, and the By course and Done history views.
- **Marks due.** No due date for marks is recorded. It needs the institution's deadline and a place to record it, for example a calendar entry kind or an assigned duty in TASK-01B.
- **Dismissing a derived action**, reminders, email, SMS or push notifications, and a live clock.
- **Extra-load claim status** beyond recording classes (GOV-01B).
- Attendance review work (locking submitted sessions) and planner work already on the Dashboard (blockers, coverage, cross-department commitments).
- An agenda print or CSV, and one person viewing another's My day.
- Migrating the institutional database.

## Acceptance criteria

| ID | Observable condition | Verification method |
| --- | --- | --- |
| AC-01 | My day is first in the navigation for every role with portal access, opens for each, and shows only the signed-in person's own day. Unlinked accounts see their actions and the linking note, without Today or Next 7 days. | Safety group permission matrix; Edge review per role |
| AC-02 | Roll-call not taken lists exactly the classes D-4 describes. A class that is cancelled, closed, covered by someone else, on the teacher's approved leave, not yet ended, older than 14 days, before the term, or matched by a session that is not voided is not listed. A make-up and a covered class are listed for the teacher who held them. | Domain tests; both-adapter safety group |
| AC-03 | Start roll-call for a listed past class opens Attendance filled in with that date and class, and creating it removes the item. A slot outside 14 days, for another teacher's class, or no longer on the schedule is refused with the existing message. Nothing is written before Create. | Safety group; compiled Edge flow |
| AC-04 | Roll-call not submitted, Extra load to record, Leave to decide, Leave classes to arrange and Routine to approve or publish each list exactly what their source pages allow this person, and each button leads to the right record. Leave items carry no reason, attachment or, for a coordinator, type. | Domain tests; safety group permission matrix |
| AC-05 | Today and Next 7 days match `scheduleOn` for each date, consistent with Attendance, My routine, the teacher Week panel and Who is away, including make-ups, covers, cancellations, closures, leave and calendar entries. Now and Next follow the load time in Dhaka. | Domain tests; compiled Edge flow |
| AC-06 | My day writes nothing, and no schema, publication fingerprint or listed output changes. | Safety group (row counts and fingerprints before and after) |
| AC-07 | The listed states work at desktop, 390 px and 320 px with keyboard access, labels, focus, announcements and no page-wide overflow. | Compiled Edge review with axe |
| AC-08 | Typecheck, lint, domain tests, the default build, the new safety group and the ATT-03B, RUT-05A, LEAVE-01A and AUTH-02 groups pass, or an unavailable check is recorded as pending. No institutional database is opened or migrated. | Recorded commands and results |

## Owner decisions (approved as recommended on 10 December 2026)

| ID | Question | Recommendation |
| --- | --- | --- |
| D-1 | How is #41 split? | **TASK-01A** (this slice): My day with Today, Next 7 days and the actions the portal can work out, read only, no migration. **TASK-01B**: personal tasks and assigned duties in one stored task model (migration), with recurrence, checklists, completion tracking, and the By course and Done history views. #41 stays open until TASK-01B is accepted. *Alternatives:* include simple personal tasks (title, due date, done) in TASK-01A with a migration; or build assigned duties first, before personal tasks. |
| D-2 | Where does My day live? | A new page `/my-day`, first in the navigation for everyone with portal access. The Dashboard stays the sign-in page for planners and is otherwise unchanged; its Today panel links to My day. *Alternatives:* make My day the landing page after sign-in for linked teachers; or replace the Dashboard's Today panel with My day's timeline. |
| D-3 | Which actions does the portal list? | The six in the table: roll-calls not taken, roll-calls not submitted, extra load to record, leave to decide, leave classes to arrange, and the routine to approve or publish. Plus two information lines on the teacher's own leave. Each comes from the person's own capabilities and the same rules as its source page. *Alternatives:* add submitted roll-calls waiting to be locked for attendance reviewers; or leave planner work (leave classes to arrange, routine review) on the Dashboard only. |
| D-4 | What counts as a roll-call not taken, and for how long? | A class on the schedule for the date that this teacher taught or covered, has ended, is not on their approved leave, and has no matching session that is not voided, within the last 14 days of the active term (the window My routine uses). No dismiss button: recording a cancellation removes it, and it drops off after 14 days. *Alternatives:* every date since the term started; or a dismiss button with a reason, which needs a stored record (TASK-01B). |
| D-5 | Who can see a person's day? | Only that person. Coordinators and approvers keep using the teacher page's Week panel, Who is away and the attendance ledger. *Alternative:* let coordinators open any teacher's My day, read only. |
| D-6 | How far ahead does Upcoming look? | The 7 days after today, rolling, one block per date. The Saturday-to-Friday week stays on the teacher's Week panel. *Alternatives:* 14 days, matching My routine's changes; or this week and next as Saturday-to-Friday weeks. |
| D-7 | What happens to "marks due" and "an extra-load claim to submit" from the issue? | Marks due is left out: no due date is recorded, and inventing one would mislead. The institution's deadline can be recorded later as a calendar entry kind or a TASK-01B assigned duty. Extra-load claims have no submit step until GOV-01B, so the action is the existing **Record as extra load** for classes that qualify. *Alternative:* show the midterm and final periods on the calendar as a reminder to finish marks, without a due date. |

## Sources

- Issue #41, read 10 December 2026 (open, no comments). Its proposed scope and note are quoted above.
- [Local delivery plan row 25](../../plans/LOCAL_DELIVERY_2026-10-26.md) (gate: effective schedule, attendance lifecycle and duties authority), [owner brainstorm triage](../../plans/owner-brainstorm-2026-09-30.md) (invigilation rosters as a possible TASK-01 extension), [roadmap](../../ROADMAP.md) (#41 depends on #39 and #10), [institutional decisions](../../decisions/INSTITUTIONAL_DECISIONS.md) (no agenda or deadline decisions recorded).
- Code: `src/app/(portal)/page.tsx`, `src/app/(portal)/attendance/page.tsx`, `src/app/(portal)/my-routine/page.tsx`, `src/lib/attendance-directory.ts`, `src/lib/attendance-selection.ts`, `src/lib/attendance-lifecycle.ts`, `src/lib/academic-operations.ts`, `src/lib/class-changes.ts`, `src/lib/class-change-store.ts`, `src/lib/leave.ts`, `src/lib/leave-data.ts`, `src/lib/publication-review-data.ts`, `src/lib/calendar-records.ts`, `src/lib/auth/policy.ts`, `src/components/nav.tsx`.
