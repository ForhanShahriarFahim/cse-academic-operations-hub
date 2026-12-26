# User guide

The main workflows, the clash rules and the pages, for coordinators, teachers and approvers. Setup and commands are in the [development guide](DEVELOPMENT.md); hosting is in the [deployment runbook](operations/DEPLOYMENT.md).

## Core workflows

### Maintain the course catalog

Open **Courses & offerings** to search the global catalog, filter Active/Inactive/All, and open a course. System and academic administrators in global/CSE scope can add a course, edit an unused definition, correct a used title after reviewing its all-term impact, and inspect change history. Enter academic credits explicitly; workload is assigned separately per teaching group.

Recorded use freezes code and academic fields. Deactivation refuses unresolved teaching/planning obligations and unsupported snapshot evidence, retains all history, and prevents new manual/automatic class assignments. Reactivation creates no offering or group. Term offerings and class groups are managed separately, as described below. Catalog access works without an active term; scheduling completeness remains a separate active-term report.


### Maintain term offerings

Open a term's **Term offerings** from **Courses & offerings** or from the term page (`/terms/<id>/offerings`). It works for a draft term being prepared and for the active term; completed terms are read-only. Every internal viewer sees each cohort's offerings and the comparison with the previous term. System and academic administrators in global/CSE scope can use **Start from previous term**, which proposes what the source term offered at the same stream and curriculum semester and creates only the ticked, missing offerings. It never changes an existing offering in any term.

Individual changes need a reason: cancel and restore in either term, remove only in a draft. An offering that already belongs to a class group cannot be cancelled or removed here. Adding a course outside the cohort's curriculum semester needs an explicit tick and a reason. Offering a course freezes its academic fields in the catalog and keeps it active; an offered cohort cannot be graduated until its offerings are cancelled or the term is completed. Teachers, class groups and timetable are not created by this workflow.


### Build and publish a routine

1. Set the term's teaching days, periods, breaks, class hours and any batch exceptions in **Days & periods** (copy them from an earlier term to start), and confirm academic policy in **Settings**.
2. Add or move classes in **Routine Builder**, copy an earlier term's class times with **Copy from earlier term**, or choose from **Suggest placements**.
3. Review blockers and advisories in **Validation**.
4. Resolve every blocker.
5. In **Publications**, submit the draft for approval. A different person approves it, and then it is published as a new version that never changes.
6. Open the **Public routine viewer**, choose HSC or Diploma and Day or Week, then optionally narrow to one batch.
7. Share, print/save as PDF, or download the approved CSV snapshot. The draft export is always labeled `DRAFT — NOT OFFICIAL`.

### Take attendance

1. Select a course/teaching group.
2. Add students individually or import a CSV roster.
3. Create a Midterm-phase or Final-phase attendance session.
4. Mark everyone present, then adjust individual exceptions.
5. Save and review Midterm, Final, semester percentage, and attendance marks.

Attendance supports Present, Absent, Late, and Excused. Late counts as attended; Excused is excluded from the denominator. Defaults are 10 attendance marks for theory and 5 for sessional/lab courses.

### Record extra class load

1. Select a teacher whose assigned credits are above the configured threshold.
2. Select one of that teacher's assigned course groups.
3. Enter the class date and exact time.
4. Print the detailed teacher sheet for a selected period.
5. Add offline/manual teacher totals when needed.
6. Print the combined departmental top sheet.

The default policy is 3 catalog credits for theory and 1 catalog credit for sessional. A sessional course counts as 2 workload credit-hours; extra load begins above 15 assigned workload credit-hours, at Tk 200 per class. Policy values are term-configurable. Signature cells remain blank for signing after printing.

## Conflict engine

The server validates half-open minute intervals, `[start, end)`. A class ending at 11:00 does not conflict with one beginning at 11:00.

Publication blockers include:

- Teacher, room, or student-audience double-booking.
- Duplicate overlapping physical events for one teaching group.
- External teacher or room conflicts.
- Break overlap.
- Class outside its stream/batch permitted window.
- Sessional placement in a non-lab room.
- Missing room capability.
- Known room-capacity violation.

Advisories include approved exceptions, unknown audience sizes, tight cross-building transitions, and source-reconciliation items.

## Room model

- Rooms 406, 407, and 408 are computer labs and may host theory when free.
- Room 505 is computer-capable and adds microprocessor and networking capabilities; it may also host theory.
- Sessional courses still require a lab and any specialist capability declared by the course.

The room directory supports add/edit and editor-only Changes history (ROM-01A). System and academic administrators and routine coordinators with global or CSE scope can edit, including shared/unknown-owner rooms. Blank seats and owner remain unknown; protected source facts and legacy capability tokens are retained. Edits assess active assignments in every term, preserve room IDs and saved publications, and refuse stale or newly unsafe changes. ROM-01B adds all-term, today-inclusive Dhaka lifecycle checks, reasoned deactivate/reactivate actions, conservative never-assigned-draft deletion, active-only assignment choices and weekly occupancy/gap reporting. Existing rooms become retained under migration 0011; first assignment permanently retains new portal drafts. Weekly gaps remain planning information with explicit OD/configuration uncertainty. ROM-01C adds finite dated maintenance, a fresh all-term impact confirmation, retained corrections/cancellation history, placement/publication guards and a selected-date occupancy/print basis. One overlapping occurrence blocks a recurring placement; holidays and single-date class changes remain outside this slice. Records: [ROM-01A](specs/ROM-01A/verification.md), [ROM-01B](specs/ROM-01B/verification.md), [ROM-01C](specs/ROM-01C/verification.md).

## Application routes

| Route | Purpose |
|---|---|
| `/login` | Email/password sign-in, Google when configured, and setup notice |
| `/set-password` | Choose a password from a one-time setup or reset link |
| `/account` | My account: change password, sign-in methods, access, devices |
| `/access` | Administrator-managed invitations, roles, teacher links, and suspension |
| `/` | Dashboard for signed-in staff; the About page for everyone else |
| `/about`, `/privacy`, `/terms-of-use` | Public information pages |
| `/my-day` | A teacher's classes, roll-calls, tasks and duties for today and the next 7 days |
| `/tasks`, `/duties` | Personal tasks, and duties assigned to teachers |
| `/my-routine` | The signed-in teacher's individual routine (accounts linked to a teacher record) |
| `/routine` | Manual exact-time builder plus Day/Week, batch filter, print, and draft CSV |
| `/routine/export` | URL-addressed draft routine CSV export |
| `/routine/changes` | Dated changes: cancel a class, add a make-up or a substitute, find a free teacher or room, and print a notice |
| `/routine/contacts` | Class representatives and query contacts printed with the routine |
| `/routine/periods` | Days & periods: per-term period patterns, stream days, class hours and batch exceptions |
| `/routine/copy-term` | Copy class times from an earlier term, after review, with Undo |
| `/routine/auto` | Suggested placements for classes without a time: choose, place, undo |
| `/conflicts` | Blockers and advisory warnings |
| `/attendance` | Roster, CSV import, attendance, and summaries |
| `/attendance/ledger`, `/attendance/roster` | Attendance ledger, and the group roster, with print views |
| `/students` | Student directory with CSV and Excel import |
| `/leave` | Applications, decisions, balances, who is away and the month calendar |
| `/certificates` | Templates, single and bulk issue, signatures and the register |
| `/extra-load` | Extra-class ledger, honorarium, and print center |
| `/teachers` | Teacher directory: Active, On leave, Inactive and Placeholder codes, with load against each teacher's limit |
| `/teachers/new`, `/teachers/[id]/edit` | Add or edit a teacher record; `?resolve=1` records who an unresolved routine code is (coordinators and administrators) |
| `/teachers/[id]` | One teacher: profile, workload, schedule, allocations and, for editors, the Changes list and status actions |
| `/teachers/[id]/deactivate`, `/teachers/[id]/delete` | Confirmation pages that list the active-term work to reassign, or why a used record cannot be deleted |
| `/teachers/[id]/routine` | One teacher's individual routine: published or working draft, phone agenda, A4 print |
| `/teachers/routines` | Choose teachers and print their individual routines in one run (`/teachers/routines/print`) |
| `/workload` | Credits, workload units, and contact minutes |
| `/rooms` | Room capabilities and occupancy |
| `/rooms/new`, `/rooms/[id]/edit` | Add/edit directory fields with assigned-use checks (CSE-scoped room editors) |
| `/rooms/[id]` | Current details; editors also see lifecycle/deletion controls, all-term evidence and paged Changes history |
| `/rooms/[id]/maintenance` | Internal dated outages; CSE-scoped room managers can create/correct/cancel after fresh impact review; all history is retained |
| `/rooms/[id]/occupancy` | Weekly or active-term selected-date agenda, exact union utilization/gaps after dated maintenance and A4 internal planning print |
| `/batches` | Batch and term-semester placements |
| `/courses` | Catalog, offerings, and coverage |
| `/terms` | Terms, setup, activation, rollover, class groups and the academic calendar |
| `/terms/[id]/offerings` | Term offerings per cohort, comparison with the previous term, changes and history |
| `/od` | External teaching and room commitments |
| `/publications` | Immutable version publication and history |
| `/settings` | Term policy and pending decisions |
| `/routine/official` | Internal compact official routine/appendix print package |
| `/public/routine` | Public Day/Week viewer, batch filter, and printable immutable routine |
| `/public/routine/official` | Published compact official routine/appendix print package |
| `/public/routine/export` | URL-addressed published-snapshot CSV export |
| `/api/health` | Database health and mode |
