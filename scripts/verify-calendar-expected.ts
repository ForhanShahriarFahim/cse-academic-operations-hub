/** CAL-01B database-free expected class counts and day-swap schedule integration (AC-02, AC-06, AC-07). */
import assert from "node:assert/strict";
import { routineClassesOn, type RoutineSource } from "../src/lib/attendance-schedule";
import {
  computeExpectedClassCounts,
  expectedCountsCsv,
  filterExpectedRows,
  parseExpectedFilters,
  summarizeTeachingRange,
  type ExpectedChangeInput,
  type ExpectedGroupInput,
  type ExpectedSlot,
} from "../src/lib/calendar-expected";
import type { CalendarEntry, CalendarTerm, TeachingRange } from "../src/lib/calendar-records";
import { scheduleOn, type ScheduleContext } from "../src/lib/class-changes";
import { affectedClasses, countLeaveDays } from "../src/lib/leave";

// Two-week teaching window: Sat 2027-01-09 through Fri 2027-01-22 (14 days: 2 of each weekday).
const term: CalendarTerm = { id: 1, name: "Spring 2027", status: "active", startDate: "2027-01-01", endDate: "2027-06-30" };
const teaching: TeachingRange = { start: "2027-01-09", end: "2027-01-22", source: "Circular 01", sourceUrl: null };

// Entries:
// - Sun 2027-01-10: public_holiday (closes regular classes)
// - Thu 2027-01-14: day_swap -> follows Sunday (1)
// - Tue 2027-01-19: midterm (continue — classes stay open)
const entries: CalendarEntry[] = [
  { id: 1, kind: "public_holiday", title: "Winter Holiday", startDate: "2027-01-10", endDate: "2027-01-10", regularClasses: null, followsWeekday: null, source: "Notice 1", sourceUrl: null },
  { id: 2, kind: "day_swap", title: "Follows Sunday schedule", startDate: "2027-01-14", endDate: "2027-01-14", regularClasses: null, followsWeekday: 1, source: "Notice 2", sourceUrl: null },
  { id: 3, kind: "midterm", title: "Midterms", startDate: "2027-01-19", endDate: "2027-01-19", regularClasses: "continue", followsWeekday: null, source: "Notice 3", sourceUrl: null },
];

const groups: ExpectedGroupInput[] = [
  { id: 10, courseCode: "CSE-2101", courseTitle: "Data Structures", courseType: "theory", audience: "HSC-27B + DIP-21B", streams: ["HSC", "DIPLOMA"], teacherCodes: ["ARH"] },
  { id: 20, courseCode: "CSE-2102", courseTitle: "Data Structures Lab", courseType: "sessional", audience: "HSC-27B", streams: ["HSC"], teacherCodes: ["ARH", "MFR"] },
  { id: 30, courseCode: "CSE-4200", courseTitle: "Thesis & Project", courseType: "theory", audience: "DIP-21B", streams: ["DIPLOMA"], teacherCodes: ["MKH"] },
];

// Slots:
// Group 10 (merged): Sun (1) 10:45-12:00 (75 min), Tue (3) 09:30-10:45 (75 min)
// Group 20 (lab):    Thu (5) 14:30-17:00 (150 min)
// Group 30:          unscheduled (0 slots)
const draftSlots: ExpectedSlot[] = [
  { id: 101, teachingGroupId: 10, dayOfWeek: 1, startMinutes: 645, endMinutes: 720, roomIds: [1], teacherIds: [1] },
  { id: 102, teachingGroupId: 10, dayOfWeek: 3, startMinutes: 570, endMinutes: 645, roomIds: [1], teacherIds: [1] },
  { id: 201, teachingGroupId: 20, dayOfWeek: 5, startMinutes: 870, endMinutes: 1020, roomIds: [1], teacherIds: [1] },
];
const routine: RoutineSource<ExpectedSlot> = {
  termStart: term.startDate,
  termEnd: term.endDate,
  termEffectiveFrom: null,
  published: { from: "2027-01-09", to: "2027-01-22", meetings: draftSlots },
  draft: draftSlots,
  draftDates: {},
};

// 1. Missing teaching dates refuses to guess.
const unready = computeExpectedClassCounts({ term, teaching: null, calendarEntries: entries, routine, publishedVersionNumber: 2, groups, changes: [], sessions: [] });
assert.equal(unready.ready, false);
assert.equal(unready.rows.length, 0);

// 2. Teaching-range summary.
const summary = summarizeTeachingRange(term, teaching, entries)!;
assert.equal(summary.totalDays, 14);
assert.equal(summary.suspendedDays, 1);
assert.equal(summary.openDays, 13);
assert.equal(summary.examContinueDays, 1);
assert.equal(summary.daySwapDays, 1);

// 3. Expected counts with day_swap, closure, non-double-subtracted cancel, makeup outside teaching range, voided session exclusion.
const changes: ExpectedChangeInput[] = [
  // Cancel on ALREADY-CLOSED Sunday holiday 2027-01-10 -> MUST NOT double-subtract!
  { id: 1, kind: "cancel", status: "active", classDate: "2027-01-10", teachingGroupId: 10, meetingId: 101, startMinutes: 645, endMinutes: 720, copy: { dayOfWeek: 1, startMinutes: 645, endMinutes: 720, roomIds: [1], teacherIds: [1] } },
  // Cancel on OPEN Tuesday 2027-01-19 -> subtracts 1.
  { id: 2, kind: "cancel", status: "active", classDate: "2027-01-19", teachingGroupId: 10, meetingId: 102, startMinutes: 570, endMinutes: 645, copy: { dayOfWeek: 3, startMinutes: 570, endMinutes: 645, roomIds: [1], teacherIds: [1] } },
  // Make-up held on 2027-01-25 (outside regular teaching range, inside term) -> adds 1!
  { id: 3, kind: "makeup", status: "active", classDate: "2027-01-25", teachingGroupId: 10, meetingId: null, startMinutes: 600, endMinutes: 675, copy: null },
  // Withdrawn cancel -> ignored.
  { id: 4, kind: "cancel", status: "withdrawn", classDate: "2027-01-17", teachingGroupId: 10, meetingId: 101, startMinutes: 645, endMinutes: 720, copy: { dayOfWeek: 1, startMinutes: 645, endMinutes: 720, roomIds: [1], teacherIds: [1] } },
];

const sessions = [
  { id: 1, teachingGroupId: 10, status: "submitted" },
  { id: 2, teachingGroupId: 10, status: "draft" },
  { id: 3, teachingGroupId: 10, status: "voided" }, // excluded!
  { id: 4, teachingGroupId: 20, status: "locked" },
];

const report = computeExpectedClassCounts({ term, teaching, calendarEntries: entries, routine, publishedVersionNumber: 2, groups, changes, sessions });
assert.equal(report.ready, true);
assert.equal(report.routineBasis, "Published routine v2");

// Group 10:
// Sundays: Jan 10 (holiday -> closed), Jan 17 (open) + Thu Jan 14 (swapped to Sun -> open) = 3 Sunday slots
// Tuesdays: Jan 12 (open), Jan 19 (midterm continue -> open, cancelled by change) = 2 Tuesday slots
// Total routineOccurrences = 5, closedByCalendar = 1, calendarExpected = 4, cancelledByChange = 1 (Jan 10 NOT double-subtracted!), makeupCount = 1 -> effectiveExpected = 4.
// Minutes: 4 * 75 = 300 min = 5.0 h.
// Recorded sessions: 2 (voided excluded: 1 submitted, 1 draft).
const g10 = report.rows.find((r) => r.groupId === 10)!;
assert.equal(g10.routineOccurrences, 5);
assert.equal(g10.closedByCalendar, 1);
assert.equal(g10.calendarExpected, 4);
assert.equal(g10.cancelledByChange, 1);
assert.equal(g10.makeupCount, 1);
assert.equal(g10.effectiveExpected, 4);
assert.equal(g10.expectedHours, "5.0");
assert.equal(g10.recordedSessions, 2);
assert.equal(g10.submittedLockedSessions, 1);
assert.equal(g10.draftReopenedSessions, 1);
assert.equal(g10.swappedDates.length, 1);
assert.equal(g10.swappedDates[0].date, "2027-01-14");

// Group 20 (Thu slot): Jan 14 swapped away to Sun, Jan 21 open -> routineOccurrences = 1, closed = 0, effectiveExpected = 1 (2.5 h).
const g20 = report.rows.find((r) => r.groupId === 20)!;
assert.equal(g20.routineOccurrences, 1);
assert.equal(g20.effectiveExpected, 1);
assert.equal(g20.expectedHours, "2.5");
assert.equal(g20.recordedSessions, 1);

// Group 30 (unscheduled): 0 across the board, still present.
const g30 = report.rows.find((r) => r.groupId === 30)!;
assert.equal(g30.weeklySlots, 0);
assert.equal(g30.effectiveExpected, 0);

// AUDIT-01 A6: a cancellation whose class changed room or teacher since is not applied, as on the schedule (RUT-05A D-3).
for (const facts of [{ roomIds: [2] }, { teacherIds: [1, 2] }]) {
  const stale = changes.map((c) => c.id === 2 ? { ...c, copy: { ...c.copy!, ...facts } } : c);
  const row = computeExpectedClassCounts({ term, teaching, calendarEntries: entries, routine, publishedVersionNumber: 2, groups, changes: stale, sessions }).rows.find((r) => r.groupId === 10)!;
  assert.deepEqual([row.cancelledByChange, row.effectiveExpected], [0, 5]);
}

// 4. Filters and CSV parity.
const filters = parseExpectedFilters({ stream: "DIPLOMA", type: "theory", q: "2101" });
const filtered = filterExpectedRows(report.rows, filters);
assert.deepEqual(filtered.map((r) => r.groupId), [10]);
const csv = expectedCountsCsv(report, filtered);
assert.ok(csv.startsWith("\uFEFF"));
assert.ok(csv.includes('"CSE-2101","Data Structures","theory","HSC-27B + DIP-21B","ARH","2","5","1","4","1","1","4","5.0","2","Published routine v2"'));

// 5. Downstream day-swap integration: routineClassesOn, scheduleOn, leave count & affectedClasses.
assert.deepEqual(routineClassesOn(routine, "2027-01-14", undefined, 1).classes.map((c) => c.id), [101]);
const schedCtx: ScheduleContext = {
  routine: {
    ...routine,
    published: {
      from: "2027-01-09",
      to: "2027-01-22",
      meetings: [
        { id: 101, teachingGroupId: 10, courseCode: "CSE-2101", courseTitle: "Data Structures", courseType: "theory", requiredRoomCapability: null, dayOfWeek: 1, startMinutes: 645, endMinutes: 720, rooms: [{ id: 1, code: "NB-407" }], teachers: [{ id: 1, shortCode: "ARH", fullName: "A. Rahman" }], audiences: [{ batchId: 1, batchLabel: "27B", stream: "HSC", studentCount: 40 }], externalAudienceLabel: null, externalStudentCount: null, exceptionNote: null, highlight: null } as never,
        { id: 201, teachingGroupId: 20, courseCode: "CSE-2102", courseTitle: "DS Lab", courseType: "sessional", requiredRoomCapability: "computer", dayOfWeek: 5, startMinutes: 870, endMinutes: 1020, rooms: [{ id: 2, code: "NB-505" }], teachers: [{ id: 2, shortCode: "MFR", fullName: "M. Rahman" }], audiences: [{ batchId: 1, batchLabel: "27B", stream: "HSC", studentCount: 40 }], externalAudienceLabel: null, externalStudentCount: null, exceptionNote: null, highlight: null } as never,
      ],
    },
    draft: [],
  },
  publishedVersion: 2,
  term,
  teaching,
  calendarEntries: entries,
  changes: [],
  groups: [],
  teachers: [{ id: 1, shortCode: "ARH", fullName: "A. Rahman", status: "active" }, { id: 2, shortCode: "MFR", fullName: "M. Rahman", status: "active" }],
  rooms: [{ id: 1, code: "NB-407", building: "NB", roomType: "classroom", capabilities: ["theory"], capacity: 50, isActive: true }, { id: 2, code: "NB-505", building: "NB", roomType: "lab", capabilities: ["computer"], capacity: 40, isActive: true }],
};
const swappedDay = scheduleOn(schedCtx, "2027-01-14");
assert.equal(swappedDay.calendarWeekday, 5, "physical weekday is Thursday");
assert.equal(swappedDay.weekday, 1, "effective weekday is Sunday");
assert.equal(swappedDay.daySwap?.id, 2);
assert.deepEqual(swappedDay.entries.map((e) => e.meetingId), [101], "Sunday class runs on Thursday; Thursday lab does not");
assert.equal(swappedDay.entries[0].dayOfWeek, 1, "entry preserves routine dayOfWeek for RoutineCopy");

// Leave on swapped Thursday still counts as 1 working day, and ARH's swapped class appears in affectedClasses!
const leaveDays = countLeaveDays("2027-01-14", "2027-01-14", null, [{ term, entries }]);
assert.equal(leaveDays.days, 1, "day_swap is a working teaching day for leave counting");
const aff = affectedClasses(schedCtx, { id: 99, teacherId: 1, firstDate: "2027-01-14", lastDate: "2027-01-14", half: null });
assert.equal(aff.rows.length, 1, "ARH's swapped Sunday class is flagged as affected on Thursday");
assert.equal(aff.rows[0].entry.meetingId, 101);

console.log("CAL-01B expected class counts & day-swap schedule integration passed.");
