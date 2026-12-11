# RB-02A — Routine builder teacher and room rows

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · Accepted and merged locally · 11 December 2026, Asia/Dhaka

[Implementation plan](plan.md) · [Inspection record](verification.md) · [Desktop, phone and print sketches](mockups/index.html) · Parent amendment: [UX-01 Amendment A](../UX-01/amendment-a-routine-builder.md#recommendations) · Delivery sequence: [RB-02 / #33](../../plans/LOCAL_DELIVERY_2026-10-26.md)

**RB-02A** is the first independently scoped slice of issue #33 (`L1`: teacher and room rows). It lets coordinators and internal portal viewers switch the Routine builder day grid from **Batches** to **Teachers** or **Rooms** to inspect every teacher's or room's full day at a glance, spot clashes, cross-department bookings, dated maintenance windows and free time, and edit or add classes through the existing validated side panel. Other `#33` follow-ups (`L3` copy/bulk moves, `L5` arrow-key grid navigation/shortcuts, `L6` concurrent-edit warnings) remain separate slices and keep `#33` open (`L4` compare-with-published was already delivered on `/publications` in [GOV-01A](../GOV-01A/spec.md)).

## Problem and inspected baseline

Inspected on branch `codex/rb-02a` from local `main` (`8b8f19b`). Issue #33 was read read-only on 11 December 2026: open, containing `L1` and `L3`–`L6` deferred from UX-01 Amendment A.

- **The builder is batch-rows only.** `src/components/routine-workbench/workbench.tsx`, `grid.tsx` and `agenda.tsx` render only batch rows filtered to one stream (`HSC` or `DIPLOMA`). A coordinator looking for when teachers are free on Saturday, where a room has gaps, or why a room/teacher clashes across HSC and Diploma must open individual teacher routines (`/teachers/[id]/routine`), individual room pages (`/rooms/[id]`), or probe availability one class at a time inside `ClassPanel`'s pickers.
- **Saturday patterns overlap across streams.** In `src/lib/time-grid-legacy.ts` and term-owned `timeGrid` (`src/lib/time-grid.ts`), HSC Saturday uses `9:30–10:45`, `10:45–12:00`, `12:00–1:15`, `2:30–3:45` while Diploma Saturday uses `12:00–1:00`, `1:00–2:00`, `2:00–3:00`, `3:00–4:00`. A teacher or room serves **both streams** on the same day. Filtering Teacher or Room rows by a single stream—or forcing Diploma times into HSC columns—would hide classes or distort overlaps and create dangerous false-free slots.
- **All required data is already loaded on `/routine`.** `getPortalData()` (`src/lib/data.ts:257`) already delivers every active-term `MeetingView` (both streams), every `TeacherRow` (status `active`, `on_leave`, `inactive`, `vacancy`, `unresolved`, home department), every `RoomRow` (`roomType`, `capabilities`, `capacity`, `owningDepartmentCode`, `isActive`), every active-term `ExternalCommitmentView` (`teaching`, `room_reservation`, `combined`, `unresolved_note`, with optional `effectiveFrom`/`effectiveTo`), active-term `MaintenanceContext` (`room_unavailability`), `timeGrid`, `windows`, `allocations`, `coverage`, and `analyzeSchedule` issues. No schema change or database migration is needed.
- **Unscheduled workload allocations are omitted from builder `teacherIds`.** In `src/app/(portal)/routine/page.tsx:60`, `groups[].teacherIds` currently reads only `coverage.teacherCodes` (teachers already attached to a scheduled `meeting`), omitting teachers allocated in `workload_allocations` for an unscheduled group (`data.allocations`). Combining both sources ensures prefilled teacher-row adding and `"Where does it fit?"` know every allocated teacher.
- **Read-only viewers currently see edit affordances on `/routine`.** `RoutinePage` calls `getPortalData()` (requiring `view_internal_portal`, granted to all 7 roles in `src/lib/auth/policy.ts`) without passing `can(actor, "manage_routine")` to `RoutineWorkbench`. Server actions (`createMeetingAction`, `updateMeetingAction`, `moveMeetingAction`, `deleteMeetingAction` in `src/lib/actions.ts`) already enforce `manage_routine` authoritatively, so read-only viewers see `+ Add class` and `Save changes` only to be denied after submitting.
- **Dependencies.** `UX-01` (#18), `RUT-04` (#34), `TCH-01` (#4), `ROM-01A/B/C` (#5), `OD-01A/B` (#13), `RUT-05A/B` (#39) and `GOV-01A` (#15) are merged on local `main`. No external gate blocks `RB-02A`.

## Outcome and scope

- **Outcome:** On `/routine`, switching **Rows** to `Teachers` or `Rooms` shows an accurate, cross-stream, exact-minute day schedule for every relevant teacher or room, with clashes, cross-department bookings, dated room maintenance, free windows, a `Free during` availability filter, full side-panel editing/adding (for `manage_routine` holders), responsive phone agendas, and a matching A4 landscape draft print.
- **Included:**
  - Pure, database-free resource projection module `src/lib/routine-resource-projection.ts` (registered in `scripts/verify-db-free.ts`) plus domain unit suite `scripts/verify-routine-resource-projection.ts`.
  - Toolbar **Rows** switcher (`Batches` | `Teachers` | `Rooms`, URL parameter `rows=batches|teachers|rooms`), cross-stream day tabs with cross-stream blocker counts, and mode-specific filters/search/`Free during` check.
  - Desktop exact-minute timeline grid (`resource-grid.tsx`), phone stacked `<details>` agenda (`resource-agenda.tsx`), and matching A4 landscape `DRAFT — NOT OFFICIAL` print (`resource-print.tsx`).
  - Side-panel integration: edit any clicked class, outline same-teacher/same-room/same-batch items, open `New class` prefilled with teacher or room and free-gap time (surfacing allocated unscheduled groups and compatible rooms), cross-stream `Needs attention` and teacher/room `"Where does it fit?"` highlights, and Undo.
  - Server-passed `canManageRoutine` read-only mode on `/routine` (keeping all server-action guards authoritative).
- **Excluded (deferred to separate slices):**
  - `#33` `L3` (copy day/batch pattern, bulk move, cross-row drag reassignment), `L5` (arrow-key cell navigation and global shortcuts), and `L6` (meeting revision/`updatedAt` concurrency warning).
  - Changes to `rows=batches`, `Week` document, `/routine/export` CSV schema, `/routine/official`, `/public/routine`, publication snapshots, or database schema/migrations.
  - Dated calendar/leave/class-change scheduling (owned by `RUT-05B` `/routine/changes/free` and `LEAVE-01`; `RB-02A` links there clearly rather than conflating weekly routine drafts with dated exceptions).

## Required behavior

### URL state and row modes (D-1, D-3)

- `rows` query parameter accepts `batches` (default), `teachers`, or `rooms`. Unknown values fall back cleanly to `batches`.
- When `view=week` is active, `rows` normalizes to `batches` (the official Week document); selecting `Teachers` or `Rooms` switches to `view=day`.
- Preserving `stream` and `batch` query values across switches lets a coordinator return to their previous `Batches` context cleanly.
- Existing `parseRoutineSelection` (`src/lib/routine-projection.ts`), `/routine/export`, `/routine/official` and `/public/routine` remain completely unchanged.

### Cross-stream exact-minute timeline & lane packing (D-1)

- **Day tabs in `Teachers` and `Rooms` mode:** show the ordered union of all teaching days configured across both HSC and Diploma in `source.timeGrid`, plus any weekday containing at least one scheduled meeting or timed blocking OD commitment (ordered in the academic week, Saturday `0` through Friday `6`). Each day tab badge shows the total count of `severity === "blocker"` issues on that day across **all** streams, OD commitments, and room maintenance.
- **Axis bounds:** for the selected day, the horizontal minute axis spans `[axisStart, axisEnd]` covering all configured periods/breaks on that day and every class, blocking OD commitment, and active-term weekday-matching maintenance window on that day, rounded outward to clean 30- or 60-minute clock marks (clamped to `[0, 1440]`). If no periods and no items exist on that day, show an explicit empty state with a link to `/routine/periods` (for `manage_routine` holders).
- **Exact positioning and non-overlapping lanes:**
  - Every card is positioned strictly from `startMinutes` and `endMinutes` on a uniform minute scale (minimum `132 px/hour` inside the horizontally scrollable `.table-region` so 60–75 minute classes remain crisp and legible without clipping).
  - Overlapping items in the same resource row (double-booked classes, OD conflicts, or maintenance overlaps) are packed deterministically by half-open interval `[start, end)` into stacked sub-lanes (`lane 0`, `lane 1`, …) so **no card ever hides another**.
  - A canonical merged class (e.g. `HSC-27B + DIP-21B`) appears **once** per assigned teacher row and **once** per assigned room row with a gold left edge and full audience label; daily class counts and minutes count each canonical meeting once.
  - A co-taught class appears in each assigned teacher's row; a multi-room class appears in each assigned room's row. Clicking any copy opens the same single `MeetingView`.
- **Break bands:** when every active period pattern on that day shares a blocking break interval (for example Friday's `1:00–2:00 PM` Jumu'ah break), draw a subtle hatched break band across the timeline and subtract it from computed free windows. When streams have differing schedules on that day (for example Saturday, where Diploma teaches during HSC's afternoon gap), do **not** paint one stream's gap as blocking the whole day.

### Row membership, badges, OD commitments and maintenance (D-2)

| Resource | Default visible rows (`Active`) | Special / edge rows | Cards rendered inside each row |
| --- | --- | --- | --- |
| **Teachers** | `status` in `active`, `on_leave` (badged `On leave`), CSE first then incoming other-department teachers (badged with `homeDepartmentCode`), sorted by `shortCode` | Any `inactive`, `vacancy` (`UT`), or `unresolved` (`SI`/`AS`/`MNI`/`HUH`) record that has `>= 1` class or blocking OD on the selected day (clearly badged and excluded from free-teacher results); pinned **`No teacher assigned`** clay row at top whenever any class today has `teachers.length === 0`; `Include inactive & placeholders` scope reveals unreferenced ones | Scheduled classes (course code, audience with stream, room(s), co-teachers, exact time, `Clash`/`Check` status); teacher-blocking OD commitments (`kind === "teaching" \|\| "combined"` with day & time, dashed clay style, `Pending` tag when unverified, effective dates when date-bounded, link to `/od`). Room-only OD rows (`room_reservation`) never appear on teacher rows |
| **Rooms** | `isActive === true` rooms, CSE first then other-department rooms (badged with `owningDepartmentCode`), sorted by building and natural room code, showing `Lab`/`Classroom`, known seats or `Seats unrecorded` (never `0`), and capability tags | Any `isActive === false` room with `>= 1` class, room-blocking OD, or active-term maintenance on the selected day (badged `Inactive` and excluded from free-room results); pinned **`No room assigned`** clay row at top whenever any class today has `rooms.length === 0`; `Include inactive` scope reveals unreferenced ones | Scheduled classes (course code, audience with stream, teacher(s), exact time, `Clash`/`Check` status); room-blocking OD reservations (`kind === "room_reservation" \|\| "combined"` with day & time, dashed clay style, `Pending` tag, effective dates, link to `/od` — `teaching`-only OD rows never appear); non-cancelled `room_unavailability` windows whose dates intersect the active term on that weekday (`maintenanceOverlap`), hatched clay/gold band showing date range (`15–29 Aug`), time, reason and link to `/rooms/[id]/maintenance` |

- **Weekly vs dated scope disclosure:** render a concise, plain-language note beneath the grid: *"Weekly draft pattern for the active term. Dated class changes and approved leave apply by date in Class changes → Find free."* linking to `/routine/changes/free`.

### Filtering, search and "Free during…" availability check (D-3)

- **Teachers filters:**
  - `Scope`: `Active` (default), `Teaching today` (`>= 1` class or OD), `Has clashes`, `Include inactive & placeholders`.
  - `Department`: `All departments`, `CSE`, `Other departments`.
  - `Free during`: `Any time` or any distinct period interval configured on that day across active patterns (labelled with stream, e.g., `9:30–10:45 AM (HSC)`, `12:00–1:00 PM (Diploma)`, `12:00–1:15 PM (HSC)`).
  - `Find`: filters visible rows matching teacher code/name, department, course code/title, room code, batch label, or OD counterpart department; displays live status `"Showing X of Y teachers"`.
- **Rooms filters:**
  - `Type / capability`: `All rooms`, `Classrooms`, `Labs`, `Computer`, `Microprocessor`, `Networking`, `Theory`.
  - `Scope`: `Active` (default), `Busy today`, `Has clashes or maintenance`, `Include inactive`.
  - `Free during`: `Any time` or any distinct period interval on that day.
  - `Find`: filters visible rows matching room code, building, capabilities, course code/title, teacher code, batch label, or OD counterpart department; displays live status `"Showing X of Y rooms"`.
- **`Free during` semantics:** uses the shared conflict-engine rules (`teacherAvailability` for assignable active/on-leave teachers; `roomAvailability` for active rooms, respecting room maintenance and blocking OD). When selected, the timeline highlights the exact `[start, end]` vertical band across the grid and filters rows to resources that are free during that interval. Inactive, placeholder (`UT`), and unresolved records are never reported as free. If filters match zero rows, show a helpful empty state with a one-click **Reset filters** button.

### Side panel editing, prefilled add, "Where does it fit?" and drag-and-drop (D-4)

- **Inspect & edit:** clicking any class card opens `ClassPanel` (`edit` mode), outlines all classes and OD bookings on that day sharing its teacher, room, or batch, and returns focus to the clicked card on `Esc` or Close. All edits, `"Move to a free time"`, deletions, and **Undo** run through the existing audited server actions (`updateMeetingAction`, `moveMeetingAction`, `deleteMeetingAction`, `createMeetingAction`).
- **Prefilled add from free gaps:**
  - On desktop, each assignable active teacher row and active room row renders subtle clickable free-gap targets covering contiguous free intervals inside the day's teaching span (typically 1–3 per row, keeping keyboard tab order lean; if `Free during` is active, clicking the highlighted band uses that exact period).
  - Clicking a free gap (or `+ Add a class` on phone) opens `ClassPanel` (`new` mode) prefilled with `day`, `start`, `end`, and `presetTeacherId` (from Teacher rows) or `presetRoomId` (from Room rows).
  - In `presetTeacherId` mode, the Teaching group selector prioritizes groups allocated to that teacher (including unscheduled `workload_allocations`, unplaced/partial first) followed by an `<optgroup>` for other active fixed groups, and retains the teacher in `teacherIds` when selecting a group.
  - In `presetRoomId` mode, the Teaching group selector prioritizes unplaced/partial groups compatible with that room's `roomType`/capabilities (`roomFit`) followed by other groups, and retains the room in `roomIds` when selecting a group.
- **Needs attention & "Where does it fit?":** in `Teachers` and `Rooms` mode, `AttentionList` lists all blocking clashes on the selected day across both streams and all unplaced/partial groups across both streams. Clicking `"Show <COURSE>"` selects the class and switches days if needed. Clicking `"Where does it fit?"` highlights fitting period bands directly on the group's allocated teacher row(s) or suitable free room row(s), and clicking a highlighted band opens `ClassPanel` (`new`) with `groupId`, teacher/room, and time prefilled.
- **Drag-and-drop:** dragging a class card onto a **day tab** moves the class to that day at the same time via `moveMeetingAction` with live pre-check and Undo (matching Batch rows). Cross-row vertical drag between teachers or rooms is intentionally not enabled in `RB-02A`.

### Authorization, read-only mode and privacy (D-5)

- `/routine` continues to require authentication (`view_internal_portal`; anonymous users redirect to `/login`).
- `RoutinePage` evaluates `canManageRoutine = await can(actor, "manage_routine")` on the server and passes it to `RoutineWorkbench`:
  - `routine_coordinator` and `system_administrator`: full editing, free-gap adding, day-tab drag, `Save changes`, `Delete class`, `Move to a free time`, and Undo.
  - Other authenticated internal roles (`read_only_viewer`, `teacher`, `department_approver`, `academic_administrator`, `accounts_officer`): full read-only inspection across `Batches`, `Teachers`, and `Rooms`, including filtering, `Free during`, clicking classes to inspect details/clashes in the side panel, and printing—with all edit/add/delete/move/drag controls omitted and a clear `"View only"` indicator.
- All server actions keep their authoritative `guardAction("manage_routine", ...)` checks untouched.
- Zero private phone numbers, emails, private leave reasons, or student personal data are passed to or rendered by `/routine`.

### Responsive phone agenda and A4 landscape print (D-6)

- **Phone / narrow screens (`< 1024px`, verified at `390px` and `320px`):** renders stacked `<details>` cards per visible teacher or room (`resource-agenda.tsx`), auto-expanded for rows with clashes (or when filtered to `<= 5` rows). Each card lists chronological classes (tapping opens the full-screen `ClassPanel` sheet), OD commitments, room maintenance windows, plain-language free windows (e.g. `Free: 10:45 AM–12:00 PM · 1:15–4:00 PM`), and `+ Add a class` when `canManageRoutine` and active/assignable. Page-wide horizontal overflow must remain `0 px`.
- **Print (`window.print()`):**
  - `rows=batches` prints `RoutineDocument` identically to before.
  - `rows=teachers` or `rows=rooms` prints `ResourcePrintDocument` (`print-only`, A4 landscape) built from the same `ResourceDayProjection` and active filters: university/department header, `DRAFT — NOT OFFICIAL` stamp, term name, weekday, active filter summary, Asia/Dhaka generation timestamp, compact multi-row schedule table (Resource, Scheduled classes & exact times, OD / Maintenance, Free windows, Status/Clashes) with repeating `<thead>` and clean page breaks, and zero interactive controls.
  - In `Print & export` menu while in Teacher/Room mode, CSV export is labelled `"Download routine CSV (batches)"` (calling unchanged `/routine/export`), and `"Official routine package"` remains unchanged.

## Acceptance criteria

| ID | Observable condition | Verification method |
| --- | --- | --- |
| AC-01 | Switching `Rows` between `Batches`, `Teachers`, and `Rooms` persists `rows=` in the URL, survives reload, normalizes `view=week` back to `rows=batches`, and leaves `rows=batches` grid, agenda, Week document, CSV, official package, and `/public/routine` unchanged. | Domain parser tests + compiled Edge flow + CSV/official regression check. |
| AC-02 | On Saturday (overlapping HSC and Diploma patterns), Teacher rows and Room rows display all active-term classes across both streams at exact minute positions; merged classes appear once per teacher/room with full audience; overlapping items pack into separate visible lanes with `Clash` (and optional `Check`) badges; off-grid custom-time classes and days without period plans never vanish. | `verify-routine-resource-projection.ts` + compiled Edge inspection on synthetic Saturday/Sunday/Friday/custom-time fixtures. |
| AC-03 | Teacher rows show teacher-blocking OD (`teaching`, `combined`, with effective dates and `Pending` tags) and exclude `room_reservation`; Room rows show room-blocking OD (`room_reservation`, `combined`) and active-term weekday-matching maintenance windows (with date range/reason) and exclude `teaching`-only OD; `UT`/unresolved/inactive records are badged, visible when referenced, excluded from free results, and unassigned classes appear in a pinned top row. | Domain tests + compiled Edge checks for OD, maintenance, `UT`, inactive and unassigned fixtures. |
| AC-04 | Scope, department, room type/capability, `Find`, and `Free during` filters return exact parity with `teacherAvailability`, `roomAvailability` and `roomFit`, highlight the checked time band, announce visible row counts, and offer Reset filters on empty results. | Domain parity tests against `routine-workbench.ts` + compiled Edge filter flows. |
| AC-05 | Clicking a class opens `ClassPanel` (`edit`), outlines same-teacher/room/batch items, and restores focus on `Esc`; clicking a free gap or `Free during` band opens `ClassPanel` (`new`) prefilled with teacher/room and time (including unscheduled allocated groups); `Needs attention` shows cross-stream clashes and `"Where does it fit?"` highlights fitting teacher/room slots; save, edit, day-tab drag, delete, and Undo commit and reverse through existing audited actions. | Compiled Edge end-to-end flows + both-adapter action/audit safety regressions. |
| AC-06 | Anonymous visitors redirect to `/login`; non-`manage_routine` internal roles view all three row modes cleanly in read-only mode without edit/add/drag controls while raw server actions still deny them; zero private phones, emails, leave reasons, or student PII leak into `/routine`. | Both-adapter auth/privacy safety checks + compiled Edge viewer & coordinator checks. |
| AC-07 | Desktop (`1440px`) and mobile (`390px`, `320px`) Teacher and Room views have `0 px` page overflow, readable contrast, non-color status markers, keyboard operability, accessible status announcements, and `0` axe WCAG 2.1 A/AA violations. | Compiled Edge multi-viewport captures + keyboard + `axe-core` audit. |
| AC-08 | Printing Teacher or Room day view produces an A4 landscape `DRAFT — NOT OFFICIAL` document matching the filtered screen projection (classes, exact times, OD, maintenance, free windows, Dhaka timestamp, repeating headers, no clipping); Batch print, `/routine/export` CSV and published outputs keep parity. | Native Edge A4 PDF render/visual inspection + archived output parity check. |
| AC-09 | `src/lib/routine-resource-projection.ts` passes `verify-db-free.ts`; `npx tsc --noEmit`, `npm run lint`, `npm run test:domain`, `npm run build` and affected safety groups across PGlite and PostgreSQL pass on disposable synthetic data with zero schema changes and institutional storage untouched. | CLI suite + both-adapter safety run + verification record. |

## Owner decisions

Approved as recommended on 11 December 2026 (`"Approve as recommended"`; see [plan.md](plan.md#approval-record)):

| ID | Topic | Recommended option | Alternative(s) |
| --- | --- | --- | --- |
| **D-1** | **Cross-stream timeline vs single-stream columns** | Show **all active-term classes across both HSC and Diploma** on one proportional exact-minute timeline with non-overlapping sub-lanes for clashes/OD/maintenance and cross-stream day tabs. Keep `Batches` mode unchanged. | Restrict Teacher/Room rows to the selected stream only *(not recommended: creates false-free illusions on Saturday when a teacher or room is teaching the other stream)*, or split into separate HSC/Diploma tables per day *(hides cross-stream clashes)*. |
| **D-2** | **Placeholders, inactive records, OD & dated maintenance visibility** | Default `Active` shows active & `on_leave` teachers / active rooms plus any `inactive`, `UT`, or `unresolved` record referenced on that day (clearly badged, never counted as free), plus a pinned `No teacher assigned` / `No room assigned` row when needed. Show blocking OD commitments and active-term weekday-matching room maintenance with explicit date ranges, plus a link to `/routine/changes/free` for dated leave/class changes. | Always show all inactive and placeholder rows by default *(adds clutter when scanning for available staff/rooms)*. |
| **D-3** | **Mode-specific filters & `Free during` check** | Replace `Stream`/`Batch` controls in Teacher/Room modes with mode-specific filters (`Scope`, `Department` or `Type / capability`, row-filtering `Find`, and a `Free during` period selector backed by `teacherAvailability`/`roomAvailability` that highlights the time band and filters to free resources). | Show all rows unfiltered with search dimming only *(harder to scan 42 teachers or find free labs at one period)*. |
| **D-4** | **Editing, prefilled add, "Where does it fit?" & drag boundary** | Click any card to edit in `ClassPanel`; click any free gap or highlighted `Free during` band to open `ClassPanel` (`new`) prefilled with that teacher/room and time (including unscheduled `workload_allocations`); extend `"Where does it fit?"` to highlight teacher/room rows; keep day-tab drag, and **exclude cross-row vertical drag** between teachers/rooms (keep teacher/room reassignment explicit in `ClassPanel` to protect co-taught/multi-room classes). | Also enable cross-row vertical drag to swap single-teacher or single-room assignments *(higher accidental-swap risk on dense rows; better evaluated alongside bulk moves in `#33` `L3`)*. |
| **D-5** | **Read-only mode on `/routine`** | Evaluate `can(actor, "manage_routine")` on the server and omit edit/add/delete/drag controls for non-coordinator internal viewers (while keeping full inspection, filtering, `Free during`, side-panel class details, and authoritative server-action guards). | Leave edit buttons visible for all internal roles and rely solely on server-action denial on submit *(poorer UX for read-only viewers, teachers and approvers)*. |
| **D-6** | **Print & export behavior** | Keep `rows=batches` print, `/routine/export` CSV, `/routine/official` and `/public/routine` byte-for-byte unchanged. Add a matching A4 landscape `DRAFT — NOT OFFICIAL` print sheet for `Teachers` and `Rooms` day views from the same projection, and label CSV `"Download routine CSV (batches)"` while in Teacher/Room mode. | Keep `Print this view` printing the Batch document even while viewing Teacher/Room rows *(screen and print would disagree)*, or add new Teacher/Room CSV export endpoints in this slice *(expands scope unnecessarily)*. |

## Decisions and sources

- Parent issue: [#33 RB-02](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) (inspected read-only 11 December 2026).
- Deferred design origin: [UX-01 Amendment A](../UX-01/amendment-a-routine-builder.md#recommendations) (`L1`).
- Preserved domain contracts: [PRODUCT_REQUIREMENTS.md](../../PRODUCT_REQUIREMENTS.md#5-routine-weekly-view-and-export), [RUT-04](../RUT-04/spec.md), [TCH-01](../TCH-01/spec.md), [ROM-01C](../ROM-01C/spec.md), [OD-01B](../OD-01B/spec.md), [RUT-05B](../RUT-05B/spec.md), [GOV-01A](../GOV-01A/spec.md).
- No institutional decision (`D-01`–`D-07`) is newly required or altered by `RB-02A`.
