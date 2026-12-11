import assert from "node:assert/strict";
import { analyzeSchedule } from "../src/lib/conflicts";
import type { MaintenanceContext } from "../src/lib/room-maintenance";
import {
  assignLanes,
  commonBlockingBreaks,
  dayPeriodPresets,
  filterRoomRows,
  filterTeacherRows,
  formatDurationMinutes,
  parseBuilderRowMode,
  parseResourceDay,
  projectRoomRows,
  projectTeacherRows,
  resourceBlockersByDay,
  resourceDays,
  resourceFitsForGroup,
} from "../src/lib/routine-resource-projection";
import type { EngineContext, GroupTemplate, WorkbenchRoom, WorkbenchTeacher } from "../src/lib/routine-workbench";
import type { ExternalCommitmentView, MeetingView } from "../src/lib/serialize";
import { EMPTY_GRID } from "../src/lib/time-grid";
import { legacyTimeGrid } from "../src/lib/time-grid-legacy";

const teachers: WorkbenchTeacher[] = [
  { id: 1, shortCode: "FSF", fullName: "Dr. Farhan Rahman", homeDepartmentCode: "CSE", designation: "Associate Professor", status: "active" },
  { id: 2, shortCode: "MHR", fullName: "Mahmudul Hasan", homeDepartmentCode: "CSE", designation: "Assistant Professor", status: "active" },
  { id: 3, shortCode: "RKA", fullName: "Rashedul Karim", homeDepartmentCode: "EEE", designation: "Lecturer", status: "on_leave" },
  { id: 4, shortCode: "UT", fullName: "Upcoming Teacher", homeDepartmentCode: "CSE", designation: null, status: "vacancy" },
  { id: 5, shortCode: "OLD", fullName: "Retired Faculty", homeDepartmentCode: "CSE", designation: "Professor", status: "inactive" },
  { id: 6, shortCode: "SI", fullName: "Unresolved SI", homeDepartmentCode: "CSE", designation: null, status: "unresolved" },
];

const rooms: WorkbenchRoom[] = [
  { id: 10, code: "NB-406", building: "New Building", roomType: "lab", capabilities: ["computer", "theory"], capacity: 40, owningDepartmentCode: "CSE", isActive: true },
  { id: 11, code: "NB-407", building: "New Building", roomType: "lab", capabilities: ["computer", "theory"], capacity: 40, owningDepartmentCode: "CSE", isActive: true },
  { id: 12, code: "NB-505", building: "New Building", roomType: "lab", capabilities: ["computer", "microprocessor", "networking", "theory"], capacity: null, owningDepartmentCode: "CSE", isActive: true },
  { id: 13, code: "NB-508", building: "New Building", roomType: "classroom", capabilities: ["theory"], capacity: 50, owningDepartmentCode: "CSE", isActive: true },
  { id: 14, code: "NB-201", building: "Old Building", roomType: "classroom", capabilities: ["theory"], capacity: 35, owningDepartmentCode: "EEE", isActive: true },
  { id: 15, code: "NB-199", building: "Old Building", roomType: "classroom", capabilities: ["theory"], capacity: 30, owningDepartmentCode: "CSE", isActive: false },
];

function mkMeeting(overrides: Partial<MeetingView> & Pick<MeetingView, "id" | "dayOfWeek" | "startMinutes" | "endMinutes" | "courseCode">): MeetingView {
  return {
    teachingGroupId: overrides.id,
    courseTitle: `Course ${overrides.courseCode}`,
    courseType: "theory",
    courseCredits: 3,
    requiredRoomCapability: null,
    owningDepartmentCode: "CSE",
    deliveryMode: "fixed",
    isException: false,
    exceptionNote: null,
    customTimeLabel: null,
    highlightColor: null,
    pendingReconciliation: false,
    teachers: [],
    rooms: [],
    audiences: [{ batchId: 100, batchLabel: "27B", stream: "HSC", semester: 5, studentCount: 30 }],
    externalAudienceLabel: null,
    externalStudentCount: null,
    ...overrides,
  };
}

const tRef = (id: number) => {
  const t = teachers.find((x) => x.id === id)!;
  return { id: t.id, shortCode: t.shortCode, fullName: t.fullName, homeDepartmentCode: t.homeDepartmentCode, designation: t.designation, isExternalCse: t.homeDepartmentCode !== "CSE", role: "instructor" };
};
const rRef = (id: number) => {
  const r = rooms.find((x) => x.id === id)!;
  return { id: r.id, code: r.code, building: r.building, roomType: r.roomType, capabilities: r.capabilities, capacity: r.capacity };
};

// Saturday (day 0): cross-stream merged class, HSC/Diploma teacher overlap, unassigned teacher, UT class, custom evening class
const mergedSat = mkMeeting({
  id: 101, dayOfWeek: 0, startMinutes: 570, endMinutes: 645, courseCode: "CSE-2201",
  teachers: [tRef(1)], rooms: [rRef(10)],
  audiences: [
    { batchId: 100, batchLabel: "27B", stream: "HSC", semester: 5, studentCount: 20 },
    { batchId: 200, batchLabel: "21B", stream: "DIPLOMA", semester: 5, studentCount: 15 },
  ],
});
const hscClash = mkMeeting({
  id: 102, dayOfWeek: 0, startMinutes: 720, endMinutes: 795, courseCode: "CSE-3200",
  courseType: "sessional", requiredRoomCapability: "computer",
  teachers: [tRef(1)], rooms: [rRef(11)],
  audiences: [{ batchId: 101, batchLabel: "25B", stream: "HSC", semester: 7, studentCount: 30 }],
});
const dipClash = mkMeeting({
  id: 103, dayOfWeek: 0, startMinutes: 780, endMinutes: 840, courseCode: "CSE-2401",
  teachers: [tRef(1)], rooms: [rRef(13)],
  audiences: [{ batchId: 201, batchLabel: "22B", stream: "DIPLOMA", semester: 4, studentCount: 25 }],
});
const utClass = mkMeeting({
  id: 104, dayOfWeek: 0, startMinutes: 645, endMinutes: 720, courseCode: "CSE-1101",
  teachers: [tRef(4)], rooms: [rRef(13)],
  audiences: [{ batchId: 102, batchLabel: "29B", stream: "HSC", semester: 1, studentCount: 30 }],
});
const noTeacherNoRoom = mkMeeting({
  id: 105, dayOfWeek: 0, startMinutes: 1020, endMinutes: 1080, courseCode: "CSE-4999",
  teachers: [], rooms: [],
  audiences: [{ batchId: 101, batchLabel: "25B", stream: "HSC", semester: 7, studentCount: 30 }],
});
const wednesdayCustom = mkMeeting({
  id: 106, dayOfWeek: 4, startMinutes: 600, endMinutes: 660, courseCode: "CSE-3199",
  teachers: [tRef(2)], rooms: [rRef(10)],
  audiences: [{ batchId: 100, batchLabel: "27B", stream: "HSC", semester: 5, studentCount: 20 }],
});

const meetings = [mergedSat, hscClash, dipClash, utClass, noTeacherNoRoom, wednesdayCustom];

const externals: ExternalCommitmentView[] = [
  {
    id: 501, kind: "teaching", completenessLevel: "A", counterpartDepartment: "EEE",
    teacherId: 2, teacherShortCode: "MHR", teacherName: "Mahmudul Hasan",
    roomId: 13, roomCode: "NB-508", // roomId ignored for teaching-only OD!
    courseLabel: "EEE-1102", audienceLabel: "EEE-10B", dayOfWeek: 0, startMinutes: 600, endMinutes: 675,
    credits: 3, verificationStatus: "pending", source: null, lastVerifiedAt: null, notes: null,
    effectiveFrom: "2026-08-15", effectiveTo: "2026-09-30",
  },
  {
    id: 502, kind: "room_reservation", completenessLevel: "C", counterpartDepartment: "CE",
    teacherId: 1, teacherShortCode: "FSF", teacherName: "Dr. Farhan Rahman", // teacherId ignored for room_reservation!
    roomId: 11, roomCode: "NB-407",
    courseLabel: null, audienceLabel: "CE-12B", dayOfWeek: 0, startMinutes: 780, endMinutes: 870,
    credits: null, verificationStatus: "verified", source: null, lastVerifiedAt: null, notes: null,
  },
];

const maintenance: MaintenanceContext = {
  termStart: "2026-07-01",
  termEnd: "2026-12-31",
  entries: [
    // Active-term Saturday maintenance on NB-505
    { id: 701, roomId: 12, startDate: "2026-08-15", endDate: "2026-08-29", weekdays: [0], startMinutes: 600, endMinutes: 720, reason: "Projector repair", revision: 1, cancelled: false },
    // Outside-term maintenance: must NOT show
    { id: 702, roomId: 10, startDate: "2025-01-01", endDate: "2025-01-15", weekdays: [0], startMinutes: 570, endMinutes: 645, reason: "Old term", revision: 1, cancelled: false },
    // Cancelled maintenance: must NOT show
    { id: 703, roomId: 10, startDate: "2026-08-15", endDate: "2026-08-29", weekdays: [0], startMinutes: 570, endMinutes: 645, reason: "Cancelled", revision: 1, cancelled: true },
  ],
  meetingDates: Object.fromEntries(meetings.map((m) => [m.id, { effectiveFrom: null, effectiveTo: null }])),
};

const breakRules = [
  { id: 1, name: "Jumu'ah", scope: "stream", stream: "DIPLOMA", dayOfWeek: 6, startMinutes: 780, endMinutes: 840 },
];
const grid = legacyTimeGrid(breakRules);
const windows = [
  { id: 1, termId: 1, batchId: null, stream: "HSC", dayOfWeek: 0, startMinutes: 570, endMinutes: 945, note: null },
  { id: 2, termId: 1, batchId: null, stream: "DIPLOMA", dayOfWeek: 0, startMinutes: 720, endMinutes: 960, note: null },
];
const issues = analyzeSchedule({ meetings, externals, breaks: breakRules, windows, grid, maintenance });
const context: EngineContext = { meetings, externals, breaks: breakRules, windows, grid, maintenance };

// 1. URL mode & resource day parsing (AC-01)
assert.equal(parseBuilderRowMode({}, "day"), "batches");
assert.equal(parseBuilderRowMode({ rows: "teachers" }, "day"), "teachers");
assert.equal(parseBuilderRowMode({ rows: "rooms" }, "day"), "rooms");
assert.equal(parseBuilderRowMode({ rows: "teachers" }, "week"), "batches", "week view normalizes rows to batches");
assert.equal(parseBuilderRowMode({ rows: "bogus" }, "day"), "batches");

const days = resourceDays(grid, meetings, externals);
assert.deepEqual(days, [0, 1, 2, 3, 4, 6], "includes both streams' teaching days plus Wednesday custom meeting");
assert.equal(parseResourceDay({ day: "6" }, days, 0), 6, "preserves Diploma Friday in Teacher/Room modes");
assert.equal(parseResourceDay({ day: "5" }, days, 0), 0, "invalid day falls back cleanly");
assert.ok(resourceBlockersByDay(issues, days)[0] >= 2, "counts cross-stream Saturday blockers");

// 2. Presets and common blocking breaks (AC-02)
const satPresets = dayPeriodPresets(grid, 0);
assert.ok(satPresets.some((p) => p.start === 570 && p.end === 645 && p.label.includes("HSC")));
assert.ok(satPresets.some((p) => p.start === 780 && p.end === 840 && p.label.includes("Diploma")));
assert.deepEqual(commonBlockingBreaks(grid, 0), [], "Saturday has no shared break across HSC and Diploma");
assert.deepEqual(commonBlockingBreaks(grid, 6), [{ name: "Jumu'ah", start: 780, end: 840 }], "Friday shares Jumu'ah break");

// 3. Lane packing (AC-02)
const packed = assignLanes([
  { kind: "meeting", key: "a", start: 720, end: 795, meeting: hscClash, status: "blocker", merged: false },
  { kind: "meeting", key: "b", start: 780, end: 840, meeting: dipClash, status: "blocker", merged: false },
  { kind: "meeting", key: "c", start: 840, end: 900, meeting: mergedSat, status: "clear", merged: false },
]);
assert.equal(packed.laneCount, 2, "overlapping 720-795 and 780-840 take 2 lanes");
assert.equal(packed.items.find((i) => i.key === "a")?.lane, 0);
assert.equal(packed.items.find((i) => i.key === "b")?.lane, 1);
assert.equal(packed.items.find((i) => i.key === "c")?.lane, 0, "adjacent 840 reuses lane 0 (half-open)");

// 4. Teacher rows projection (AC-02, AC-03)
const tProj = projectTeacherRows({ day: 0, teachers, meetings, externals, issues, grid });
assert.ok(tProj.axis && tProj.axis.start <= 540 && tProj.axis.end >= 1080, "axis expands to custom 17:00-18:00 class");
assert.equal(tProj.rows[0].unassigned, true, "pinned No teacher assigned row first");
assert.equal(tProj.rows[0].classCount, 1);

const fsf = tProj.rows.find((r) => r.code === "FSF")!;
assert.equal(fsf.classCount, 3, "mergedSat counted once + hscClash + dipClash");
assert.equal(fsf.externalCount, 0, "room_reservation OD never appears on teacher row");
assert.equal(fsf.laneCount, 2, "HSC/Diploma overlap stacks into 2 lanes");
assert.equal(fsf.totalMinutes, 75 + 75 + 60);
assert.ok(fsf.clashCount >= 1);
const mergedItem = fsf.items.find((i) => i.kind === "meeting" && i.meeting.id === 101);
assert.ok(mergedItem && mergedItem.kind === "meeting" && mergedItem.merged === true);
assert.ok(fsf.freeGaps.some((g) => g.start === 645 && g.end === 720), "10:45-12:00 gap preserved");

const mhr = tProj.rows.find((r) => r.code === "MHR")!;
assert.equal(mhr.externalCount, 1, "teaching OD shows on MHR");

const ut = tProj.rows.find((r) => r.code === "UT")!;
assert.equal(ut.defaultVisible, true, "UT visible because it holds a class today");
assert.equal(ut.assignable, false, "UT is not assignable");
assert.deepEqual(ut.freeGaps, []);

const oldTeacher = tProj.rows.find((r) => r.code === "OLD")!;
assert.equal(oldTeacher.defaultVisible, false, "unreferenced inactive teacher hidden from default Active scope");
const unresolvedSi = tProj.rows.find((r) => r.code === "SI")!;
assert.equal(unresolvedSi.defaultVisible, false, "unreferenced unresolved teacher hidden from default Active scope");

// 5. Teacher filters & Free during parity (AC-04)
const tActive = filterTeacherRows(tProj, { scope: "active", department: "all", freePresetKey: "", query: "" }, context);
assert.ok(tActive.rows.some((r) => r.code === "FSF") && tActive.rows.some((r) => r.code === "UT"));
assert.ok(!tActive.rows.some((r) => r.code === "OLD" || r.code === "SI"));

const tFreeAt12 = filterTeacherRows(tProj, { scope: "active", department: "all", freePresetKey: "720-795", query: "" }, context);
assert.ok(!tFreeAt12.rows.some((r) => r.code === "FSF"), "FSF is busy at 12:00-13:15");
assert.ok(!tFreeAt12.rows.some((r) => r.code === "UT" || r.unassigned), "UT and unassigned never reported free");
assert.ok(tFreeAt12.rows.some((r) => r.code === "MHR") && tFreeAt12.rows.some((r) => r.code === "RKA"));

const tFreeAt10 = filterTeacherRows(tProj, { scope: "active", department: "all", freePresetKey: "570-645", query: "" }, context);
assert.ok(!tFreeAt10.rows.some((r) => r.code === "MHR"), "MHR blocked by EEE teaching OD 10:00-11:15");
assert.ok(!tFreeAt10.rows.some((r) => r.code === "FSF"), "FSF teaching CSE-2201 9:30-10:45");
assert.ok(tFreeAt10.rows.some((r) => r.code === "RKA"));

// 6. Room rows projection & maintenance / OD rules (AC-02, AC-03, AC-04)
const rProj = projectRoomRows({ day: 0, rooms, meetings, externals, maintenance, issues, grid });
assert.equal(rProj.rows[0].unassigned, true, "pinned No room assigned row first");

const nb407 = rProj.rows.find((r) => r.code === "NB-407")!;
assert.equal(nb407.classCount, 1);
assert.equal(nb407.externalCount, 1, "CE room_reservation shows on NB-407");
assert.equal(nb407.laneCount, 2, "CSE-3200 and CE booking stack into 2 lanes");

const nb508 = rProj.rows.find((r) => r.code === "NB-508")!;
assert.equal(nb508.externalCount, 0, "teaching-only OD NEVER shows on Room row NB-508");

const nb505 = rProj.rows.find((r) => r.code === "NB-505")!;
assert.equal(nb505.maintenanceCount, 1, "active-term Saturday maintenance shows on NB-505");
assert.equal(nb505.capacity, null, "unknown seats stays null, never 0");

const nb406 = rProj.rows.find((r) => r.code === "NB-406")!;
assert.equal(nb406.maintenanceCount, 0, "past-term and cancelled maintenance excluded");

const nb199 = rProj.rows.find((r) => r.code === "NB-199")!;
assert.equal(nb199.defaultVisible, false, "unreferenced inactive room hidden from default Active scope");

const rFreeLabs10 = filterRoomRows(rProj, { typeFilter: "lab", scope: "active", freePresetKey: "570-645", query: "" }, context);
assert.deepEqual(rFreeLabs10.rows.map((r) => r.code), ["NB-407"], "NB-406 busy with class, NB-505 blocked by maintenance 10:00-12:00");

const rFreeLabs12 = filterRoomRows(rProj, { typeFilter: "lab", scope: "active", freePresetKey: "720-795", query: "" }, context);
assert.deepEqual(rFreeLabs12.rows.map((r) => r.code), ["NB-406", "NB-505"], "NB-505 with unknown seats is free (not 0 seats); NB-407 busy");

// 7. No-plan day with custom class (AC-02)
const wedProj = projectTeacherRows({ day: 4, teachers, meetings, externals, issues, grid });
assert.ok(wedProj.axis && wedProj.axis.start === 600 && wedProj.axis.end === 660, "no-plan day still renders custom meeting");
assert.equal(wedProj.rows.find((r) => r.code === "MHR")?.classCount, 1);

const emptyProj = projectTeacherRows({ day: 5, teachers, meetings, externals, issues, grid: EMPTY_GRID });
assert.equal(emptyProj.axis, null, "completely empty day has null axis");

// 8. Where does it fit? resource highlights (AC-05)
const unplacedLab: GroupTemplate = {
  teachingGroupId: 900, courseCode: "CSE-3109", courseTitle: "Lab Project", courseType: "sessional",
  courseCredits: 1, requiredRoomCapability: "computer", owningDepartmentCode: "CSE", deliveryMode: "fixed",
  isException: false, exceptionNote: null, customTimeLabel: null, highlightColor: null, pendingReconciliation: false,
  audiences: [{ batchId: 102, batchLabel: "29B", stream: "HSC", semester: 1, studentCount: 30 }],
  externalAudienceLabel: null, externalStudentCount: null,
};
const teacherFits = resourceFitsForGroup({ template: unplacedLab, teacherIds: [2], mode: "teachers", day: 0, grid, rooms, teachers, context });
assert.ok((teacherFits.get(2)?.length ?? 0) >= 2, "MHR has fitting slots on Saturday");
assert.ok(!teacherFits.get(2)!.some((f) => f.start === 570), "9:30-10:45 excluded due to MHR's OD 10:00-11:15");

const roomFits = resourceFitsForGroup({ template: unplacedLab, teacherIds: [2], mode: "rooms", day: 0, grid, rooms, teachers, context });
assert.ok(roomFits.has(10), "NB-406 fits");
assert.ok(!roomFits.has(13), "classroom NB-508 excluded for sessional computer lab");
assert.equal(formatDurationMinutes(135), "2h 15m");
assert.equal(formatDurationMinutes(120), "2h");

console.log("Routine resource projection verification passed.");
