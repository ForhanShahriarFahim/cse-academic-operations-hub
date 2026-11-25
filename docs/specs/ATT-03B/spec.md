# ATT-03B — Routine-linked sessions and a faster roll-call

[Issue #10](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/10) · Approved by the owner · 25 November 2026, Asia/Dhaka

[Implementation plan](plan.md) · [Inspection evidence](verification.md) · [Desktop and phone sketches](mockups/index.html) · Builds on [ATT-03A](../ATT-03A/spec.md)

## Problem and inspected baseline

A teacher creates an attendance session by typing a date, phase and optional times, even when the class is on the weekly routine. Nothing records whether a session was the scheduled class or an extra one, so a makeup class looks the same as a regular one. Holidays and exam days are not checked. The Today card opens the class but leaves the form blank. On the roll-call, every student starts **Absent** and is changed one dropdown at a time. A typical class is mostly present, so marking takes many taps and is awkward on a phone. [Inspection evidence](verification.md)

ATT-03A delivered the session lifecycle. Issue #10 still needs the routine link and the unscheduled reason. ATT-03A D-1 also placed the owner's 30 September roll-call notes in this slice.

## Proposed delivery

1. **Start from the routine.** When a teacher picks a date, the form lists that group's routine classes on that weekday. Choosing one fills the time and links the session to that class. The Today card opens the form already filled in, so starting a roll-call is one press.
2. **Explain anything else.** A session that is not a routine class is **unscheduled** and needs a kind and a reason.
3. **Check the calendar.** The form says what the CAL-01 calendar records for the date: a holiday or suspension, outside teaching dates, or an ordinary teaching day. On a day without regular classes, the teacher must confirm before creating. The phase (midterm or final) is suggested from the recorded midterm exam dates.
4. **Mark faster.** New sessions start with everyone **Present**. Each student has four large status buttons. The roll-call has a search box and a live count of present, absent, late and excused students, and warns before unsaved marks are lost.

The attendance lifecycle, permissions, counting rules, duplicate guard, ledger, marks and printed outputs stay as they are, except where stated below.

## Required behavior

### Schedule basis

Every new session records one **schedule basis**:

| Basis | Meaning | Stored |
| --- | --- | --- |
| Routine class | Held in a slot of the weekly routine | Link to the routine class (`meeting_id`) |
| Unscheduled | Makeup, extra or moved class, or another reason | Kind and reason; no link |
| Not recorded | Created before ATT-03B | Neither; existing rows only |

- **Routine choices for a date.** The form offers the group's routine classes that apply on the chosen date. It uses the same source as the Today card, evaluated for that date. The published routine applies when it is in force on that date. Otherwise it is the working draft, with each class's effective dates. The weekday must match the date, and only classes of this teaching group are offered. Earlier published routine versions are not consulted (D-2).
- **Linking.** Choosing a routine class sets the session's start and end to that class's time. The time fields become read-only. To record a different time, the teacher chooses **Unscheduled**. The server re-checks that the class exists, belongs to the group and applies on that date at the time of creation. A stale or forged link is refused and creates nothing.
- **Later routine changes.** The session keeps its own date and time. If the class is moved later, the session still shows the time it was held. A routine class that has linked attendance cannot be deleted. The routine already enforces this and shows the dates; the teacher changes its time instead.
- **Unscheduled.** The teacher chooses a kind: *Makeup for a missed class*, *Extra class*, *Moved from its routine time* or *Other*. A reason of 3–300 characters is required, and the same plain-text rules as ATT-03A reasons apply. Times stay optional, as today.
- **Changing the basis.** While a session is a draft or reopened, a taker may change its basis, link, kind or reason, and its time when unscheduled. **Edit details** uses the ATT-03A revision check and writes one audit event with before and after values. A change that would create a duplicate of another active session is refused. Submitted, locked and voided sessions show these details read-only. Sessions with basis "not recorded" can be given a basis the same way while editable. Nothing is filled in automatically (D-3).
- **Display.** The session chip and roll-call header state the basis in words, for example "Routine · Tue 9:30–11:00" or "Unscheduled · Makeup — missed 14 Jan for exam duty". The Today card's match also accepts a session linked to that routine class.

### Calendar check and phase suggestion

- After a date is chosen, the form shows that date's calendar status in words, with any holidays or exams on that date.
- If the status is **regular classes suspended** or **outside teaching dates**, Create is disabled until the teacher ticks "Hold this class anyway". The server repeats the check. Dates outside the term are still refused, as today, with no override. A request without the confirmation is refused with the same message and creates nothing. If teaching dates have not been recorded, the form says so but does not ask for confirmation.
- **Phase suggestion.** If the term calendar records a midterm exam, dates before its first day suggest **Midterm** and dates after its last day suggest **Final**. Dates inside the exam period, or a term with no midterm entry, get no suggestion. The teacher can always change the phase. The form names the source, for example "Suggested from the calendar: midterm exams 2–8 Mar". The server does not enforce the suggestion.
- The calendar is read-only here, and its permissions are unchanged.

### Starting from the Today card

- **Start roll-call** on a Today slot with no matching session opens the group with the create form filled: today's date, that routine class, its time, the suggested phase, and the signed-in teacher if assigned. Focus goes to **Create and open roll-call**. Nothing is written until the teacher presses it (D-6).
- After a session is created, its roll-call opens straight away. This applies to every creation, not only from Today.
- **Open roll-call** on a Today slot that already has its session behaves as today.

### Faster roll-call

- **Present by default.** New sessions record every captured student as Present. Existing sessions are not changed. A draft counts in summaries exactly as ATT-03A D-4 says, so an untouched draft now counts everyone present. The panel's "not yet submitted" count remains, and the draft header says "Everyone starts as Present — mark exceptions, then submit" (D-4).
- **Status buttons.** Each student row has four buttons: **P Present**, **A Absent**, **L Late** and **E Excused**. They are a labelled radio group with a letter and word, at least 44 px tall, operable by arrow keys, and the selected one is shown by shape and weight as well as colour. At phone widths the student's ID and name sit above the buttons, with no horizontal page scroll at 320 px. Read-only sessions show the status as text, as today.
- **Order.** Students stay in student-ID order with a serial number. The portal has no separate roll number, and student ID is used as the roll number (D-5).
- **Search.** A search box filters rows by student ID or name, ignoring case and spaces. Filtering only hides rows. Marks for hidden students are kept and saved. The box states how many of how many students are shown, and offers **Clear**.
- **Live count.** A summary bar shows "Present n · Absent n · Late n · Excused n" for the whole session, plus "n unsaved changes". It updates on every mark. Screen readers hear a polite announcement only after marking pauses. On phones the bar and Save/Submit stay pinned to the bottom of the screen.
- **Bulk marks.** **Mark all present** stays. **Mark the rest absent**, which marks students not yet changed in this edit as Absent, is not added (D-4).
- **Unsaved changes.** With unsaved marks or details, switching session, opening another group or leaving the page asks first. Cancelling keeps the marks.

### Permissions, audit and integrity

- Creating sessions, editing details and marking keep the existing `take_attendance` authority. The ATT-03A lifecycle rules apply unchanged. Reviewers can edit details only when they can save marks.
- The create audit event records the basis, link, kind, reason and calendar confirmation. A details edit records before and after values. Reasons follow the ATT-03A rule: no student marks, grades or contact details.
- Forged group, class, date or basis values write nothing. The duplicate guard, the per-group create lock and the term-context checks are unchanged.

## Out of scope

- Separate roll numbers, photos, QR or self check-in, and offline marking.
- Linking unscheduled sessions to extra-load honorarium records (`extra_load_classes`), and any payment effect.
- Showing schedule basis in the ATT-05 ledger, CSV or print, and in attendance marks (D-7).
- Earlier published routine versions, CAL-01 day swaps, and any automatic lock or reminder.
- Backfilling the basis of existing sessions, and migrating the institutional database.

## Acceptance criteria

| ID | Observable condition | Verification method |
| --- | --- | --- |
| AC-01 | For a chosen date, the form offers exactly the group's routine classes that apply on that date. A linked session stores the class and its time. Creating with a stale, foreign or wrong-weekday class is refused and writes nothing. | Pure routine-for-date tests (published, draft, effective dates, weekday) and server actions on both adapters. |
| AC-02 | Unscheduled sessions require a kind and a valid reason. Routine sessions refuse a reason. Existing sessions read as "not recorded" with unchanged rows. Details edits work only while draft or reopened, check the revision and duplicates, and write one audit event with before and after values. | Domain validation tests, server actions and audit assertions on both adapters. |
| AC-03 | Calendar status and phase suggestions match `lookupDate` and the recorded midterm dates. Creating on a suspended or outside-teaching date without confirmation is refused. With confirmation it succeeds and is audited. | Domain tests on calendar fixtures and server actions on both adapters. |
| AC-04 | Start roll-call from Today opens a prefilled form that writes nothing until pressed. One press creates a linked session and opens its roll-call. Today matches a linked session. | Compiled browser flow and a regression of the ATT-01 Today groups. |
| AC-05 | New sessions start all Present, and existing sessions are unchanged. Status buttons, search, live counts and the unsaved-changes guard behave as specified, including saving marks for students hidden by search. | Component-level browser checks and both adapters for the create default. |
| AC-06 | Summary fingerprints for existing sessions, the duplicate guard, the ATT-03A lifecycle, the routine delete guard, and the ledger and marks outputs are unchanged. | Before and after fingerprints and the BUG-ATT-MARKS, ATT-01, ATT-03A, ATT-04, ATT-05 and CAL-01 safety groups. |
| AC-07 | Forward-only migration `0024` adds the basis columns with constraints, and existing rows become "not recorded" with nothing else changed. Backup, restore and reapply succeed. | Populated synthetic PGlite and PostgreSQL databases, with fingerprints of the other tables. |
| AC-08 | At desktop, 390 px and 320 px, the form, status buttons and pinned bar are keyboard-operable and labelled, announce results and state status in words. There is no page-wide overflow and no axe violations. | Compiled Edge review with keyboard checks and axe. |
| AC-09 | Typecheck, lint, domain tests, the default build and the affected safety groups pass, or an unavailable check is recorded as pending. No institutional database is opened or migrated. | Recorded command results and diff review. |

## Owner decisions (approved as proposed on 25 November 2026)

| ID | Proposed decision |
| --- | --- |
| D-1 | Record a schedule basis on every new session: a routine class link, or unscheduled with a kind (Makeup, Extra, Moved, Other) and a 3–300 character reason. A linked session takes the class's time. To use a different time, the teacher chooses Unscheduled. |
| D-2 | Offer routine classes from the routine in force on the chosen date, using the Today card's rule (published if in force, otherwise the working draft with effective dates). Do not consult earlier published versions. |
| D-3 | Keep existing sessions as "not recorded", with no automatic matching. A taker can set the basis while a session is draft or reopened. |
| D-4 | Start new sessions with everyone Present, as the owner's 30 September note asks. Keep "Mark all present", and do not add "Mark the rest absent". This changes what an untouched draft counts as; the not-yet-submitted count stays visible. |
| D-5 | Use student ID order as the roll-number order. Add no roll-number field. |
| D-6 | The Today card prefills the form but does not create a session until the teacher presses Create. This avoids accidental sessions from a stray tap. |
| D-7 | Show the schedule basis on the attendance screen only. Adding it to the ATT-05 ledger, CSV and print is a later change, so the outputs accepted in ATT-05 stay unchanged in this slice. |
| D-8 | Calendar closures and dates outside teaching dates warn and need an explicit "Hold this class anyway", rather than blocking. Makeup classes on such days stay possible and are audited. |

[Product requirements](../../PRODUCT_REQUIREMENTS.md#att-03--attendance-session-lifecycle) · [Local sequence](../../plans/LOCAL_DELIVERY_2026-10-26.md)
