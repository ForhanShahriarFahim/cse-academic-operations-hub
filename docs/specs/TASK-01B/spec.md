# TASK-01B — Personal tasks, assigned duties, By course and Done history

[Issue #41](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/41) · Approved by the owner · 10 December 2026, Asia/Dhaka

[Implementation plan](plan.md) · [Inspection record](verification.md) · [Desktop and phone sketches](mockups/index.html) · Builds on: [TASK-01A](../TASK-01A/spec.md) (My day), [RUT-05A](../RUT-05A/spec.md) (the schedule for a date), [LEAVE-01A](../LEAVE-01A/spec.md) (audited department workflows) · Delivery sequence: [row 25](../../plans/LOCAL_DELIVERY_2026-10-26.md)

Issue #41 names five parts. TASK-01A delivered My day: today's classes, the next 7 days and the actions the portal works out from its records. Its decision D-1 left the rest to this slice:

- **personal tasks** with due dates, priority, recurrence, checklists and notes, optionally linked to a course, batch or class;
- **assigned duties** from the head or a coordinator to one or many teachers (exam committee, result submission, invigilation), with a due date and who has completed it;
- **views:** Upcoming, By course and Done history, with Today in My day.

The issue's note sets the bar: a to-do list alone would be weaker than a phone app. The value is the link to classes and to duties the department tracks. This slice therefore ties tasks to the schedule for a date (a task on a class, a task before each class of a course) and gives the person who assigns a duty one place to see who has done it.

When TASK-01B is accepted, #41 is complete.

## Problem and inspected baseline

Inspected on `codex/task-01b` from local `main` `afb17ac`. Issue #41 was read on 10 December 2026: open, no comments, unchanged since 30 September.

- **No task storage exists.** The schema has no task, duty, checklist or reminder table. The last migration is `0029_leave-attachments`.
- **My day is read only** (`src/app/(portal)/my-day/page.tsx`, `src/lib/my-day-data.ts`). It has Needs your action, Today and Next 7 days, built from `scheduleOn` (`src/lib/class-changes.ts`). Unlinked accounts see Needs your action only.
- **Accounts and teachers are separate.** `portal_users.teacher_id` links an account to a teacher record. Administrators and approvers may have none. Teachers may have no account.
- **No role can assign work.** `ROLE_CAPABILITIES` (`src/lib/auth/policy.ts`) has no capability for assigning duties. "The head" is the department approver; "a coordinator" is the routine coordinator. Capabilities are scoped by department through `hasCapability`.
- **Audit is per record.** `auditedChange` (`src/lib/auth/audit.ts`) writes the change and its audit event in one transaction. Leave history reads `audit_events` for one `leave_request`. There is no general audit browser.
- **Courses link through teaching groups.** A teacher's classes in a term come from the routine and class changes (`teacherDay`, `attendanceDirectory`). Batches have no department.
- **The day is Dhaka's.** `dhakaToday` gives the civil date and `dhakaMinutes` the time. The week runs Saturday to Friday and classes run on all seven days.
- **"Marks due" has no deadline** (TASK-01A D-7). An assigned duty can now carry it: "Submit CSE-3101 marks by 20 December" assigned to that course's teachers.

## Proposed delivery (TASK-01B)

1. **Tasks** (`/tasks`), a new page for everyone with portal access, after My day in the navigation. One list of the person's personal tasks and the duties assigned to them, in three views: **Upcoming**, **By course** and **Done**.
2. **Personal tasks**: add, edit, tick done, reopen and delete. Due date and optional time, priority, notes, a checklist, a link to a course, batch or class, and recurrence (D-3, D-4, D-5).
3. **Duties** (`/duties`), a new page for those who assign them (D-6). Create a duty for one or many teachers of the department, then see who has done it, record completion for someone, edit, close or cancel. Every step is audited (D-7).
4. **My day** gains a **Tasks** card: what is overdue or due today, with **Done** buttons. Tasks on a class appear on that class in Today. Next 7 days shows what is due each day. Needs your action gains **Duties due** for assignees and **Duties past due** for those who assign them (D-8).

## Required behavior

### Who can do what

| Person | Personal tasks | Duties assigned to them | Duties page |
| --- | --- | --- | --- |
| Anyone with portal access (`view_internal_portal`) | Their own only: add, edit, done, reopen, delete | — | — |
| An account linked to a teacher record | As above, plus links to their own courses and classes | See, mark done with a note, undo while the duty is open | — |
| Holders of the new `assign_duties` capability for a department (D-6) | As above | As above | Create, edit, close, cancel, record completion, see progress and history for that department's duties |

- **Personal tasks are private (D-2).** Only the owner sees them, in every view. Administrators cannot open them in the portal. They are not written to the audit log; the record keeps its own created, updated and completed times.
- **Duties are department records.** Assignees see the duty, who assigned it, the due date, and the names of fellow assignees with done or not done. Completion notes are seen by the assignee who wrote them and by holders of `assign_duties` for the department, not by other assignees.
- **Every write is checked on the server** for the signed-in person and, for duties, the department. A stale form (the task was deleted, the duty was cancelled or edited meanwhile) is refused with a message and the current state.

### Personal tasks (D-3)

A personal task belongs to the portal account, so accounts without a teacher record can keep tasks too.

| Field | Rule |
| --- | --- |
| Title | Required, 2–120 characters |
| Due | Optional date; optional time on that date (Dhaka). A time needs a date |
| Priority | High, Normal (default) or Low |
| Notes | Optional, up to 2,000 characters, plain text |
| Checklist | Up to 20 items of up to 120 characters, in order, each ticked separately. Ticking an item saves at once |
| Link | Optional, one of: a course, a batch, or a class (D-4) |
| Repeats | Optional (D-5) |

- **Done.** Ticking a task done records the time. A task with unticked checklist items can still be done; the Done history shows "3 of 5 checklist items". Reopening clears the time and returns it to Upcoming.
- **Overdue.** A task with a time is overdue once the time has passed. A task with a date only is overdue from the next day.
- **Delete.** The owner can delete a personal task after confirming. It is removed with its checklist. A done task can be deleted from Done history the same way. A repeating task asks "Delete this one" or "Delete this and stop repeating".
- **Limits.** Up to 500 open personal tasks per account, to keep pages fast; adding the 501st is refused with a message.

### Links to a course, batch or class (D-4)

- **Course:** one of the course groups the linked teacher teaches or covers in the active term, shown as course code, title and audience (for example "CSE-3101 · Database Systems · 22B"). Accounts not linked to a teacher can choose any course group of the active term.
- **Batch:** any batch with a placement in the active term.
- **Class:** one class on the schedule for a date (`scheduleOn`) that the linked teacher teaches or covers, from today to the end of the term. Choosing a class sets the due date and time to the class's start unless the person changes them.
  - The task appears on that class in My day's Today and in Next 7 days.
  - If the class is later cancelled, closed or handed to a substitute, the task keeps its link and shows the class's new state ("Class cancelled"). Nothing is moved automatically.
- **A link never grants access.** It is a label and a filter. A link to a course group from a past term reads with that term's name in Done history.

### Repeating tasks (D-5)

| Repeats | Next due date |
| --- | --- |
| Every day | The next day |
| Every week on chosen days (Saturday to Friday) | The next chosen weekday |
| Every month | The same day of the next month, or its last day when the month is shorter |
| Before each class of a course | The start of the next class of the linked course group on the schedule for a date that this teacher teaches or covers. Cancelled and closed classes are skipped; make-ups count |

- A repeating task needs a due date, except "Before each class", which takes the next class as its first due date. "Before each class" needs a course link and a linked teacher.
- An optional **Until** date ends the series. "Before each class" also ends at the end of the active term.
- **Only one occurrence is open at a time.** Ticking it done creates the next one with the same title, priority, notes, link and checklist (all unticked), due on the next date after the later of the completed due date and today. Nothing is created ahead. If there is no next date before Until or the end of the term, the series ends and the done task says "Last in this series".
- Reopening a done occurrence of a series removes the next one while it is unchanged (an immediate Undo). If the next one has been edited or ticked since, reopening is refused with a message, so a series never has two open occurrences. *(Amended during implementation, 10 December: the proposal kept the next one, which would have left two open.)*
- Editing an occurrence applies to it and to the occurrences created from it when it is done. *(Amended during implementation, 10 December: the proposed "This one / This and later ones" choice is dropped. Only one occurrence is ever open and the next is copied from it, so a "this one only" edit would need a stored series template, which the approved migration does not have. Moving one occurrence's due date is done by editing it; skipping one is "Delete this one".)*

### Assigned duties (D-6, D-7)

A duty belongs to one department and, optionally, the active term.

| Field | Rule |
| --- | --- |
| Title | Required, 3–120 characters, for example "Invigilation, Block B, 14 December" |
| Description | Optional, up to 2,000 characters |
| Due | Required date; optional time |
| Link | Optional course group or batch of the active term |
| Assignees | 1–200 teachers |

- **Choosing assignees.** Teachers of the department (home department) with status active or on leave, searchable by name and short code, plus two shortcuts: **All teachers of the department** and **Teachers of a course** (the teachers of a course group in the active term, from the routine). Vacancy, unresolved and inactive records are not offered. A teacher on approved leave on the due date is marked "On leave" in the picker, not excluded.
- **Teachers without a portal account** can be assigned. The duty page marks them "No portal account", and an assigner records completion for them.
- **Assignees mark it done** from Tasks or My day, with an optional note (up to 300 characters), and can undo while the duty is open. An assigner can **Record as done** for any assignee, with an optional note; the record shows "Recorded by \<name\>".
- **Progress.** The duty page shows "5 of 8 done", each assignee with their state, done time, note and who recorded it, and the overdue assignees first after the due date.
- **Editing.** Title, description, due and link can change while the duty is open. Assignees see "Changed \<date\>" on the duty. Assignees can be added; an assignee can be removed only while not done.
- **Close.** An assigner closes a duty when it no longer needs completions. Assignees who had not finished read "Closed, not done". A closed duty can be reopened.
- **Cancel.** An assigner cancels a duty that should not have been given, with a reason (3–300 characters). It leaves every assignee's lists, stays on the Duties page under Cancelled and keeps its history. Duties are never deleted.
- **History.** Each duty shows its audit history: created, edited (before and after), assignees added or removed, done, undone, recorded for someone, closed, reopened and cancelled, with who and when.
- **The Duties page** lists the department's duties as Open, Past due, Closed and Cancelled, newest due first, with progress. Holders of `assign_duties` see every duty of their departments, not only their own (D-6).

### Tasks page views

All three views list personal tasks and assigned duties together. A duty carries a "Duty" tag and "from \<assigner\>". Priority shows as a word and a mark, not colour alone.

- **Upcoming** (the default): open items in sections **Overdue**, **Today**, **Next 7 days**, **Later** and **No due date**, by due date and time, then priority. Each row shows the title, due, link, checklist progress ("2 of 5") and a **Done** button.
- **By course:** open items grouped by their linked course group, then batches, then "Not linked". Each course heading shows the next class from the schedule for a date ("Next class: Sunday 14 Dec, 10:00").
- **Done:** done personal tasks and the duties the person completed (or that were recorded for them), newest first, 25 per page, filtered by course and by month. Each row has **Reopen** (personal tasks; duties while open) and the done time. Closed and cancelled duties appear here with their state.
- **Search** across titles in all three views.
- **Add task** opens a form page (`/tasks/new`); on a phone it is a full page with the essentials first (title, due, priority) and the rest under "More".
- A task or duty opens its own page (`/tasks/[id]`, `/tasks/duties/[id]`) with all fields, the checklist and, for a duty, fellow assignees and the duty's own history entries that concern this person.

### My day (D-8)

- **Tasks card**, for everyone: overdue and due today, personal tasks and duties together, with **Done**. "Nothing due today" when empty, and a link **All tasks**. On a phone the "On this page" bar gains **Tasks**.
- **Today:** a task linked to one of today's classes shows under that class ("Task: Bring lab kits") with its done state.
- **Next 7 days:** each date lists what is due that day after its classes ("Due: Mark quiz 2").
- **Needs your action** gains two groups, placed after Leave classes to arrange:

| Action | Shown to | Item | Button |
| --- | --- | --- | --- |
| **Duties due** | Assignees | An open duty not done, overdue or due in the next 7 days | **Open** (the duty) |
| **Duties past due** | Holders of `assign_duties` | An open duty of their department past its due date with assignees not done: "3 of 8 not done" | **Open** (the duty page) |

- **Done buttons are the only writes on My day.** They post to the same server actions as Tasks and return to My day at the same place with an announcement ("Marked done. Undo").

### Privacy, permissions and integrity

- **Server checks on every action:** a personal task only by its owner; a duty completion only by its assignee or a holder of `assign_duties` for its department; duty changes only by holders of `assign_duties` for its department.
- **Audited atomically** through `auditedChange`: every duty change. Personal tasks are not audited (D-2).
- **Stale writes are refused** using the record's update time: editing a task or duty that changed since the form was opened shows "This changed since you opened it" with the current values.
- **Unchanged:** routine publication snapshots, fingerprints, the public routine, archive, routine CSV, official package, A4 prints, change notices, attendance, extra load and leave. Workload counts are unchanged: duties are not teaching load.
- **Forward-only migration `0030`**, additive: new tables only, no existing row changed. Applying it to the institutional database is a separate, backed-up, owner-approved operation.

### States

Every state works at desktop, 390 px and 320 px, with keyboard access, labels, focus, announced results and no page-wide overflow:

- no tasks; only personal tasks; only duties; more than one page of Done history;
- overdue, due today with a time that has passed, due later, no due date; each priority;
- a checklist partly ticked; a repeating task completed (the next one appears) and the last of a series;
- a task on a class that was then cancelled or handed to a substitute;
- an unlinked account (no course or class links, no "Before each class");
- a duty assigned to a teacher without an account; recorded by an assigner; closed with assignees not done; cancelled;
- a stale edit refused; a validation error on each field; the 500-task limit;
- a teacher, a coordinator and an approver who assign duties, a viewer, an unlinked administrator.

## Out of scope (later, or a decision for the institution)

- **Reminders and notifications** by email, SMS or push, and a live clock. There is no mail provider yet.
- **Sharing a personal task** or assigning a task to a person outside the department.
- **Invigilation rosters** generated from an exam timetable (a possible later extension), duty templates and duties that repeat.
- **Counting duties as workload** or extra load, and duty reports beyond the Duties page (CSV or A4 print of progress).
- **Files on tasks or duties.**
- **Calendar export** (iCal) and drag-and-drop reordering.
- **Marks due as a computed deadline.** It is recorded as a duty when the department sets one.
- Migrating the institutional database.

## Acceptance criteria

| ID | Observable condition | Verification method |
| --- | --- | --- |
| AC-01 | Tasks is in the navigation for everyone with portal access, Duties for holders of `assign_duties`. Each person sees only their own personal tasks and the duties assigned to them; a URL for another person's task, or another department's duty, is refused. | Safety group permission matrix; Edge review per role |
| AC-02 | Personal tasks can be added, edited, ticked done, reopened and deleted with every field rule above; overdue follows Dhaka time; the 500 limit holds; no audit event is written for them. | Domain tests; both-adapter safety group |
| AC-03 | Links to a course, batch and class offer only what D-4 allows for the person. A class-linked task shows on that class in My day and keeps its link and the class's new state after a cancellation or substitution. | Domain tests; safety group; compiled Edge flow |
| AC-04 | Each repeat kind creates exactly the next occurrence on done, skips cancelled and closed classes for "Before each class", honours Until and the term end, and never keeps two open occurrences. | Domain tests (dates across month ends, Saturday-to-Friday weeks, make-ups, closures) |
| AC-05 | A duty can be created for chosen teachers and through both shortcuts, marked done and undone by an assignee, recorded for someone, edited, closed, reopened and cancelled, with progress and history correct and every change audited in the same transaction. | Both-adapter safety group; Edge flow |
| AC-06 | Upcoming, By course and Done list exactly the person's items in the order and sections above, with search and paging. | Domain tests; Edge review |
| AC-07 | My day shows the Tasks card, class-linked tasks in Today, due items in Next 7 days, and the Duties due and Duties past due groups to the right people; its Done buttons work and announce the result. Everything TASK-01A delivered is unchanged. | Safety group; TASK-01A group; Edge flow |
| AC-08 | Stale and unauthorized writes are refused with a message. Migration `0030` applies to a populated PGlite copy and PostgreSQL, changes no existing row, and no publication fingerprint or listed output changes. | Safety group (row counts and fingerprints before and after) |
| AC-09 | The listed states work at desktop, 390 px and 320 px with keyboard access, labels, focus, announcements and no page-wide overflow. | Compiled Edge review with axe |
| AC-10 | Typecheck, lint, domain tests, the default build, the new safety group and the TASK-01A, LEAVE-01A, RUT-05A and AUTH-02 groups pass, or an unavailable check is recorded as pending. No institutional database is opened or migrated. | Recorded commands and results |

## Owner decisions (approved as recommended on 10 December 2026)

| ID | Question | Recommendation |
| --- | --- | --- |
| D-1 | Is the rest of #41 one slice? | **Yes, as TASK-01A's D-1 planned:** personal tasks, assigned duties and the views in TASK-01B, one migration, and #41 closes on acceptance. *Alternative:* split into TASK-01B (personal tasks and the views) and TASK-01C (assigned duties), two smaller reviews and two migrations. |
| D-2 | Who can see a personal task? | **Only its owner**, everywhere in the portal; personal tasks are not audited, so their text never enters the audit log. *Alternatives:* audit them like other records (administrators with database access could read the text); or let a department head see teachers' tasks. |
| D-3 | What does a personal task hold? | Title, optional due date and time, priority (High, Normal, Low), notes, a checklist of up to 20 items, one link and an optional repeat; up to 500 open tasks per account. Owned by the account, so unlinked accounts can use tasks. *Alternatives:* no priority (sort by due only); or owned by the teacher record, so unlinked accounts get no tasks. |
| D-4 | What can a task link to? | **One** course group the teacher teaches or covers this term, a batch of this term, or one class on the schedule for a date from today to the term end. A class link shows the task on that class in My day. *Alternatives:* several links per task; or course and batch only, without class links. |
| D-5 | How do tasks repeat? | Every day, every week on chosen days, every month, or **before each class of the linked course** (from the schedule for a date: make-ups count, cancellations and closures are skipped). One open occurrence at a time; done creates the next. *Alternatives:* drop "Before each class" (calendar repeats only); or create the occurrences ahead, for example for the whole term. |
| D-6 | Who assigns duties? | A new capability **`assign_duties`**, scoped to the department, for the department approver (the head), the routine coordinator, the academic administrator and the system administrator. Every holder sees and manages all duties of the department, so work continues when the creator is away. *Alternatives:* department approver and administrators only; or each assigner manages only the duties they created. |
| D-7 | How is a duty completed and ended? | Each assignee marks done with an optional note and can undo while the duty is open; an assigner can record it for someone (needed for teachers without an account). An assigner closes or cancels the duty with a reason; duties are never deleted, and every step is audited. Assignees see fellow assignees' names and states, not their notes. *Alternatives:* require the assigner to confirm each completion; or hide fellow assignees. |
| D-8 | How does My day show tasks? | A Tasks card (overdue and due today) with Done buttons for everyone, class-linked tasks under the class in Today, due items in Next 7 days, and the Duties due and Duties past due groups in Needs your action. *Alternatives:* list tasks only on the Tasks page and keep My day read only; or put overdue personal tasks in Needs your action too. |

## Sources

- Issue #41, read 10 December 2026 (open, no comments). Its proposed scope and note are quoted above.
- [TASK-01A specification](../TASK-01A/spec.md) (D-1 split, D-7 marks due), [local delivery plan row 25](../../plans/LOCAL_DELIVERY_2026-10-26.md), [owner brainstorm triage](../../plans/owner-brainstorm-2026-09-30.md) (invigilation rosters as a possible later TASK-01 extension), [roadmap](../../ROADMAP.md), [institutional decisions](../../decisions/INSTITUTIONAL_DECISIONS.md) (D-06 separation of duties; no task or duty decisions recorded).
- Code: `src/app/(portal)/my-day/page.tsx`, `src/lib/my-day.ts`, `src/lib/my-day-data.ts`, `src/lib/class-changes.ts`, `src/lib/attendance-directory.ts`, `src/lib/leave-store.ts`, `src/lib/auth/policy.ts`, `src/lib/auth/audit.ts`, `src/components/nav.tsx`, `src/db/schema.ts`, `drizzle/0028_leave.sql`.
