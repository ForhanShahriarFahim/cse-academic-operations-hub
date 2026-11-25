# ATT-03B — Inspection evidence and verification

[Issue #10](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/10) · [Specification](spec.md) · [Plan](plan.md) · [Sketches](mockups/index.html)

## Inspection, 25 November 2026 (Asia/Dhaka)

Branch `codex/att-03b` from local `main` at `47560d0`. This was a read-only inspection: no database was opened and no command changed data. GitHub issues #8 and #10 were read once with `gh issue view`.

| Source | Finding |
| --- | --- |
| Issue #10 body | Done items: duplicate detection (BUG-ATT-MARKS), and the lifecycle, reasons and void (ATT-03A). Still open: "Link sessions to scheduled meetings when possible; allow unscheduled or extra classes with a reason." |
| Issue #8, owner input 30 September 2026 | The owner asked for these: start from today's classes; everyone Present by default, tap to mark Absent or Late, large touch targets, roll-number order, search and a live present count; date and time suggested from the routine and the CAL-01 calendar. This was recorded as brainstorm input, not approved scope. ATT-03A D-1 assigned it to ATT-03B. |
| [Requirements ATT-03](../../PRODUCT_REQUIREMENTS.md#att-03--attendance-session-lifecycle) | Proposed: "Link sessions to a scheduled meeting whenever possible" and "Allow an unscheduled/extra class with an explicit reason." |
| `src/db/schema.ts` `attendance_sessions` | `meeting_id` (nullable, FK `meetings.id`) and `notes` have existed since the first schema. Neither is written by any code path, so every existing session has no meeting link and no reason. |
| `src/lib/academic-actions.ts` `createAttendanceSessionActionInTerm` | Creates a session from typed date, phase, optional teacher and optional times. Every captured student is inserted as **absent**. The duplicate key is term, group, date, start and end, and it ignores voided sessions. Creation is serialized by an advisory lock per group. |
| `src/lib/actions.ts` `deleteMeetingActionInTerm` | Deleting a routine class is already refused when any attendance session references it via `meeting_id` ("Attendance recorded … Keep the class, or change its time instead."). Moving or editing the class is allowed. Today this guard never fires, because nothing sets `meeting_id`. |
| `src/lib/attendance-directory.ts` `attendanceToday` | Today's slots come from the published snapshot when it is in force today, otherwise from the working draft with per-class effective dates. The calculation works only for today. |
| `src/app/(portal)/attendance/page.tsx` | A Today slot opens the group with `?slot=` and the message "Choose a dated session or create one". The create form is **not** prefilled from the slot. |
| `src/lib/calendar-records.ts` `lookupDate` | Classifies a date as outside the term, regular classes suspended (holiday, suspension, or an exam with classes suspended), no teaching dates recorded, outside teaching dates, or within teaching dates. Midterm and final exam entries carry dates. Nothing in attendance reads the calendar yet. |
| `src/components/attendance-manager.tsx` | The roll-call is a table with one `<select>` per student, in student-ID order (the `students.student_code` sort in `getAttendanceData`), plus a "Mark all present" button. There is no search, no live count, no unsaved-changes guard when switching sessions, and no layout for phone widths beyond table overflow. |
| `students` table | The schema has no roll-number field. Student ID (`student_code`) is the department's identifier, and the existing order already uses it. |
| `extra_load_classes` | Extra-load honorarium classes are a separate payment record with their own teacher, date and times. They are not linked to attendance sessions. |

## Verification

Pending. Implementation is not authorized yet.
