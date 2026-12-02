# LEAVE-01B — Leave attachments, printable form, month calendar and teacher week view

[Issue #40](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/40) · Approved by the owner · 2 December 2026, Asia/Dhaka

[Implementation plan](plan.md) · [Inspection record](verification.md) · [Desktop, phone and print sketches](mockups/index.html) · Builds on: [LEAVE-01A](../LEAVE-01A/spec.md), [CAL-01](../CAL-01/spec.md), [RUT-05A](../RUT-05A/spec.md) · Delivery sequence: [row 24](../../plans/LOCAL_DELIVERY_2026-10-26.md)

LEAVE-01A delivered applying, deciding, balances, privacy, affected classes and Who is away. LEAVE-01A D-8 left four parts of #40 for this slice:

- **attachments**, for example a medical certificate;
- **a printable application**, "if the university still needs a paper copy";
- **a department leave calendar** for a month;
- **a week view on each teacher's page.**

With LEAVE-01B, every item in #40's proposed scope is delivered locally, and #40 can close at the next agreed GitHub synchronization. The open institutional questions (leave types, the registrar step, the official paper form) stay open.

## Problem and inspected baseline

Inspected on `codex/leave-01b` at local `main` `5ceb845`. Issue #40 was read on 2 December 2026: open, no comments.

- **No file storage exists.** The only upload (STU-01A/B student rosters) is parsed in memory and discarded, with a 256 KiB limit (`src/lib/student-roster-actions.ts:119`). No table stores bytes, and no route serves a stored file.
- **Backups cover the database only.** The PGlite cold backup copies the data directory and the PostgreSQL procedure is `pg_dump` ([database recovery](../../operations/DATABASE_RECOVERY.md)). Production is planned on hosted PostgreSQL (DEP-01), where the application's file system is not durable. A file kept outside the database would not be in any backup.
- **Server actions accept at most 1 MB by default** (`node_modules/next/dist/docs/01-app/02-guides/server-actions.md:83`). `next.config.ts` does not change it. A 2 MB attachment cannot reach a server action without `serverActions.bodySizeLimit`.
- **Printable pages follow one pattern.** These are authenticated internal A4 copies with a screen-only back link, a `PrintButton`, an institution header and a printed-at footer: the calendar (`src/app/(portal)/terms/[id]/calendar/print/page.tsx`), the change notice, the roll-call and extra load. The roll-call print is served `Cache-Control: private, no-store` (`next.config.ts`).
- **The application page** (`src/app/(portal)/leave/[id]/page.tsx`) has the summary, affected classes, actions and history. It already reduces what it shows by audience (`audienceFor`, `viewFor`): `full`, `coordinator` or `public`.
- **Teachers have a designation** (`teachers.designation`), which a paper form needs. No university leave form is in `docs/source/`. #40 lists "whether a paper form must be printed" as open.
- **Who is away already builds days.** `awayOn` and `awayCell` (`src/lib/leave.ts:350`) give leave, classes and closures for each teacher and date, from `scheduleOn` and the approved leave spans. A month calendar and a week view can be built from them without a new rule.
- **The week starts on Saturday** (`DAY_NAMES` in `src/lib/time.ts`). Classes run on all seven days.
- **The teacher page** (`src/app/(portal)/teachers/[id]/page.tsx`) shows the canonical weekly schedule, not dates, and one LEAVE-01A "Leave:" line (`teacherLeaveLine`). My routine shows dated changes for the next days but not leave.

## Proposed delivery (LEAVE-01B)

1. **Attachments.** The applicant or recorder adds up to 3 PDF, JPEG or PNG files (2 MB each) to an application, at Apply or later. They are stored in the database, private to the full audience, and downloaded, never shown inline (D-1–D-3).
2. **Printable application.** An A4 copy of one application for its full audience, with the decision and blank signature lines. It is the portal's own layout, not the university's official form (D-4).
3. **Month calendar.** **Leave › Calendar** shows a month from Saturday to Friday, with approved leave, holidays and closures on each day, and an A4 landscape print (D-5).
4. **Teacher week view.** A **Week** panel on each teacher's page shows Saturday to Friday for a chosen week: leave, classes on the schedule for each date (with cancellations, make-ups and substitutes), and closures (D-6).

## Required behavior

### Attachments (D-1, D-2, D-3)

- **Files allowed.**
  - PDF, JPEG or PNG, identified by their first bytes, not by the file name or browser type. A file whose content does not match is refused: "This file is not a PDF, JPEG or PNG".
  - Up to 2 MB each (2,097,152 bytes) and 3 per application.
  - Empty files are refused.
  - The stored name is the original base name, trimmed to 120 characters, with path separators and control characters removed.
- **Who adds.** The applicant, the person who recorded the application, and holders of `manage_leave` for the teacher's department. Approvers add nothing; they only read.
- **When.** An attachment can be added:
  - on the Apply form;
  - while the application is pending;
  - after approval, including after the leave has ended, for example a medical certificate brought back afterwards.

  Rejected, withdrawn and cancelled applications take no new attachments.
- **Removing.** While the application is pending, its uploader or the applicant can remove an attachment, with a confirm dialog. After a decision, attachments stay as evidence. Nobody can remove them in the portal (D-2).
- **Retention.** An attachment is kept as long as its application, which is never deleted. There is no automatic deletion. A retention period is an institutional decision for later.
- **Storage.** A new table holds the bytes, the name, the checked type, the size, a SHA-256 checksum, the uploader and the time. They are in every database backup and restore without a new procedure (D-1).
- **Upload transport.** Server actions accept up to 3 MB, so one 2 MB file and its form fields fit. Next.js's own origin check stays in force. The size and type checks run on the server before anything is written (D-7).
- **Download.** An authenticated route `/leave/[id]/attachments/[attachmentId]` returns the file:
  - only to the application's full audience (D-6 of LEAVE-01A);
  - with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and `Cache-Control: private, no-store`;
  - with the checked type, never one taken from the request.

  Anyone else gets "not found", so the route does not reveal whether a file exists.
- **Privacy (D-3).** Attachments and their names are visible only to the applicant, the recorder, approvers and managers of the department, and system administrators. Routine coordinators and other users see no attachment, no name and no count. Attachments never appear in Who is away, the calendar, the week view, balances or the balance CSV, or class change notices.
- **Audit.** `leave.attach` and `leave.detach` are written in the same transaction as the change. They record the name, size, type and checksum, never the content. They are readable as LEAVE-01A leave audit rows are. The application's History shows them.
- **Concurrency.** Adding and removing hold the LEAVE-01A per-teacher advisory lock and check the count and the application status inside the transaction. Two concurrent uploads can never leave 4 files.

### Printable application (D-4)

- **Who prints.** Only the application's full audience: the applicant, the recorder, approvers, managers and system administrators. Everyone else gets "not found".
- **Where.** **Print application** on the application page opens `/leave/[id]/print`. It follows the existing A4 pattern: back link and Print on screen only, served `private, no-store`.
- **What it shows:**
  - the institution and department header and "Leave application — internal copy";
  - the teacher's name, short code, designation and department;
  - the leave type, the dates or half day, and the day count with its breakdown;
  - the reason and the note on arrangements;
  - the balance for that type and year when it was printed;
  - the affected classes and their arrangements on that day;
  - the attachment names, if any (the files themselves are not printed);
  - the status, with the decider and time, and the decision comment;
  - "Recorded by \<name\> for \<teacher\>" when someone else recorded it;
  - signature lines for "Applicant" and "Head of Department", left blank;
  - the printed time in Asia/Dhaka.
- **Pending, rejected, withdrawn or cancelled** applications print with their status at the top, for example "Pending — not decided". The form never shows a decision that has not been made.
- **It is not the official form.** The footer says "Printed from the department portal. Not the university's official form unless the office adopts it." If the office later supplies its own form, a separate change can match it.

### Month calendar (`/leave/calendar`, D-5)

- **Choices.** A month (`?month=YYYY-MM`), opening on the current month in Asia/Dhaka, with Previous, This month and Next. Search by teacher code or name narrows the names shown.
- **Layout.** Weeks run Saturday to Friday. Days outside the month are dimmed. Each day shows:
  - its date;
  - a holiday, closure or exam entry from the term calendar, in words;
  - the teachers on approved leave that day, by code, with "½" and "AM" or "PM" for a half day. More than 4 names end with "+ N more", which opens that day's Who is away.
- **Each day links to Who is away** for that date.
- **Privacy.** Everyone with `view_internal_portal` sees approved leave as "On leave", with no type, reason or attachment. Pending leave is also shown, dashed and labelled "Pending", but only to approvers and managers of that department and to routine coordinators. This is the same audience that sees pending leave in LEAVE-01A D-6.
- **Phone.** Below 640 px the grid becomes a list of days that have leave or a calendar entry, in date order. Days with neither are left out, and the empty month says "No leave or calendar entries in December 2026".
- **Print.** **Print month** gives an A4 landscape copy of the grid. The print shows approved leave only, whoever prints it, and says so. Search does not apply to the print.
- **Data.** The page link carries its query. Nothing is written.

### Teacher week view (D-6)

- **Where.** A **Week** panel on `/teachers/[id]`, above the weekly schedule, for real teachers only. It does not appear for vacancies and unresolved codes.
- **Choices.** `?week=YYYY-MM-DD`, moved to the Saturday on or before it. It opens on the current week, with Previous week, This week and Next week.
- **Each of the 7 days shows:**
  - leave: "On leave" or "On leave (morning)" or "(afternoon)". The type is added only for the full audience. Pending leave is shown, labelled "Pending", only to the audiences that may see it (LEAVE-01A D-6);
  - the closure or holiday from the term calendar, if any;
  - the classes on the schedule for that date, with time, course, audience and room. Cancelled classes are struck through and say "Cancelled". Make-ups say "Make-up". A class given to a substitute says "Substitute: \<code\>". A class this teacher covers says "Covering for \<code\>";
  - "No classes" or "No term schedule for this date".
- **Who sees it.** Anyone who can open the teacher page, which needs `view_internal_portal`.
- **Phone.** The 7 days stack, each with its date as a heading. On desktop they are 7 columns.
- **Links.** A teacher's own **My leave** links to their week. Each leave line links to the application if the viewer may open it.
- **The weekly schedule panel and the LEAVE-01A "Leave:" line stay.** The routine print does not change.

### Screens and navigation

- **Leave tabs.** A new **Calendar** tab, for everyone, between Who is away and Leave types.
- **Application page.**
  - An **Attachments** section for the full audience: the list (name, type, size, uploader, time), Download, Remove while pending, and Add file while allowed.
  - **Print application** in the actions area for the full audience.
- **Apply form.** An optional **Attachments** field (up to 3 files). The files are sent with the application in one action. If one is refused, nothing is saved, and the form keeps its values and names the file.
- **Teacher page.** The Week panel.

### Integrity and storage

- **Forward-only migration `0029`:**
  - `leave_attachments`:
    - `request_id` (foreign key to `leave_requests`);
    - file name, content type, byte size, SHA-256 and content (`bytea`);
    - uploaded by and at;
    - removed by and at (null while it is kept).

    Check constraints cover the content type (`application/pdf`, `image/jpeg`, `image/png`), the size (1 to 2,097,152 bytes), the content length (equal to the size while kept, empty once removed) and the removal fields (both present or both null).

  It changes no existing row. A removed attachment keeps its row, name, size and checksum for history, and its content is cleared.
- **`next.config.ts`** sets `serverActions.bodySizeLimit` to `"3mb"` (D-7). The application enforces 2 MB per file and 3 files per application.
- **Unchanged outputs.** Publication snapshots, fingerprints, the public routine, archive, routine CSV, official package, teacher routine A4, change notices, extra load and the balance CSV are unchanged.

### States

Every screen covers these states at desktop, 390 px and 320 px, with keyboard access, labels, focus, announced results and no page-wide overflow:

- no attachments, and the limit of 3 reached;
- a refused file (too large, wrong type, empty);
- a stale add or remove;
- removal refused after a decision;
- attachments hidden from a coordinator and a viewer;
- print as each status, and print refused for a coordinator or viewer;
- a month with no leave, and a month that crosses two terms or lies outside every term;
- a day with more than 4 people on leave;
- pending leave shown to an approver and hidden from a viewer, in both the calendar and the week view;
- a week across a month or year end;
- a week outside the term;
- a vacancy or unresolved teacher page (no Week panel).

## Out of scope (later, or a decision for the institution)

- The university's official leave form layout, a registrar step, delegation and approvers outside the department.
- Types that require an attachment, virus scanning, image previews in the page and a retention period with automatic deletion.
- Exporting the calendar as iCal or CSV, and email, SMS or push notifications.
- Retiring the manual On leave status (LEAVE-01A D-9 stays as decided).
- Carry-over, accrual and leave for staff who are not teachers.
- Migrating the institutional database.

## Acceptance criteria

| ID | Observable condition | Verification method |
| --- | --- | --- |
| AC-01 | Only PDF, JPEG and PNG files whose first bytes match are stored. Files over 2 MB, empty files, a fourth file and files on rejected, withdrawn or cancelled applications are refused with no write. Names are cleaned. | Domain tests; both-adapter safety group |
| AC-02 | Add and remove follow D-2: the right people add while pending or approved; removal only while pending, by the uploader or applicant; refused after a decision. Each success writes one audit event (name, size, type, checksum, no content) in the same transaction. Stale and concurrent changes never exceed 3 files. | Domain tests; both-adapter safety group (concurrency) |
| AC-03 | The download route returns the exact stored bytes, with the checked type, `attachment` disposition, `nosniff` and `no-store`, to the full audience only. Everyone else gets "not found". Attachments and names appear on no other screen, CSV, notice or audit view outside that audience. | Safety group permission matrix; Edge review per role |
| AC-04 | The printable application shows the fields listed, the true status and decision, blank signature lines and the "not the official form" footer. It is refused to coordinators and viewers, served `private, no-store`, and fits A4 portrait. | Compiled Edge A4 review; safety group |
| AC-05 | The month calendar shows approved leave, half days and term calendar entries on the right dates, Saturday to Friday. Pending leave is shown only to approvers, managers and coordinators. Days with more than 4 names end in "+ N more". It matches Who is away for each date. The print has approved leave only and fits A4 landscape. | Domain tests; compiled Edge flow and A4 review |
| AC-06 | The teacher week view shows 7 dated days with leave, closures and classes from the schedule for each date, including cancelled, make-up, substitute and covering classes, consistent with Who is away. Pending leave and the type follow the privacy rules. | Domain tests; compiled Edge flow |
| AC-07 | Forward-only migration `0029` changes no existing row and its constraints hold. Backup, restore and reapply succeed on populated PGlite and PostgreSQL copies that contain attachments, and the restored bytes match their checksums. Publication fingerprints and the listed outputs are unchanged. | Both-adapter migration evidence; before and after fingerprints |
| AC-08 | The listed states work at desktop, 390 px and 320 px with keyboard access, labels, focus, announcements and no page-wide overflow. | Compiled Edge review with axe |
| AC-09 | Typecheck, lint, domain tests, the default build, the new safety group and the LEAVE-01A, RUT-05A, CAL-01 and AUTH-02 groups pass, or an unavailable check is recorded as pending. No institutional database is opened or migrated. | Recorded commands and results |

## Owner decisions (approved as recommended on 2 December 2026)

| ID | Question | Recommendation |
| --- | --- | --- |
| D-1 | Where are attachments stored, and which files are allowed? | In the database, in a new `leave_attachments` table. Then every existing PGlite backup and PostgreSQL dump includes them, and hosted deployment needs no file store. PDF, JPEG or PNG only, checked by content, 2 MB each and 3 per application. *Alternatives:* a folder on disk (not recommended: no backup covers it, and hosted servers lose it); larger or more files; or no stored files, only a note such as "Medical certificate held by the office". |
| D-2 | When can attachments be added and removed, and how long are they kept? | Added by the applicant, the recorder or a leave manager at Apply, while pending, or after approval (for certificates brought back afterwards). Removed only while pending, by the uploader or applicant. After a decision they stay as evidence. They are kept as long as the application, with no automatic deletion until the institution sets a retention period. *Alternative:* allow a leave manager to remove an attachment after a decision, with a reason. |
| D-3 | Who sees attachments? | The application's full audience only (applicant, recorder, approvers, managers, system administrators), as with the reason. Coordinators and others see nothing, not even the count. Files are downloaded, never shown inline. *Alternative:* show coordinators "1 attachment" without the name. |
| D-4 | What is the printable application? | A portal A4 copy for the full audience, with the details, decision, blank signature lines for the applicant and the Head of Department, and a footer saying it is not the official form unless the office adopts it. *Alternative:* wait until the office supplies its official form and match it, leaving print out of this slice. |
| D-5 | What does the month calendar show, and to whom? | Approved leave for everyone with portal access, as "On leave" by teacher code, with half days and term calendar entries. Pending leave is shown, labelled, only to approvers, managers and coordinators. The A4 landscape print has approved leave only. Phones get a list of days. *Alternative:* approved leave only for everyone, including approvers. |
| D-6 | What does the teacher week view show? | Saturday to Friday for a chosen week on the teacher's page: leave (type only for the full audience; pending only for those allowed), closures, and the classes on the schedule for each date with changes marked. Visible to everyone with portal access, like Who is away. *Alternative:* show only the leave in the week, without the classes. |
| D-7 | How do files reach the server? | Raise `serverActions.bodySizeLimit` to 3 MB, so uploads use a normal server action with Next.js's own origin check, and enforce 2 MB per file in the application. *Alternative:* a separate upload route with its own origin check, leaving the 1 MB action limit as it is. |

## Sources

- Issue #40, read 2 December 2026 (open, no comments). Its proposed scope names "an optional attachment", "a department leave calendar and a week view on each teacher's page", and an "optional printable application if the university still needs a paper copy".
- [LEAVE-01A specification](../LEAVE-01A/spec.md) (D-6 privacy, D-8 deferral), [local delivery plan row 24](../../plans/LOCAL_DELIVERY_2026-10-26.md), [database recovery](../../operations/DATABASE_RECOVERY.md), [institutional decisions](../../decisions/INSTITUTIONAL_DECISIONS.md) (no leave decisions recorded).
- Code: `src/lib/leave.ts`, `src/lib/leave-data.ts`, `src/lib/leave-store.ts`, `src/lib/leave-actions.ts`, `src/app/(portal)/leave/`, `src/app/(portal)/teachers/[id]/page.tsx`, `src/app/(portal)/terms/[id]/calendar/print/page.tsx`, `src/lib/student-roster-actions.ts`, `src/lib/time.ts`, `src/db/schema.ts`, `next.config.ts`.
- Next.js 16 docs in `node_modules/next/dist/docs/`: `01-app/02-guides/server-actions.md` (1 MB default limit, origin check) and `03-api-reference/05-config/01-next-config-js/serverActions.md` (`bodySizeLimit`).
