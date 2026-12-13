/**
 * Pure domain tests for RB-02C (#33 L3) copy day/batch pattern and bulk move.
 */
import assert from "node:assert/strict";
import {
  MAX_BULK_CLASSES,
  dedupeMeetingIds,
  mapTimeToDay,
  periodIndexRun,
  previewBulkMove,
  previewCopyPattern,
  selectCopyCandidates,
  shiftTime,
  staleBulkMessage,
  type CoverageSnapshot,
} from "../src/lib/routine-bulk";
import type { EngineContext, WorkbenchRoom, WorkbenchTeacher } from "../src/lib/routine-workbench";
import type { MeetingView } from "../src/lib/serialize";
import { legacyTimeGrid } from "../src/lib/time-grid-legacy";
import type { DayPlan, TimeGrid } from "../src/lib/time-grid";

const teachers: WorkbenchTeacher[] = [
  { id: 1, shortCode: "MHR", fullName: "Md. Hasan", homeDepartmentCode: "CSE", designation: "Lecturer", status: "active" },
  { id: 2, shortCode: "AKS", fullName: "A. Karim", homeDepartmentCode: "CSE", designation: "Lecturer", status: "active" },
  { id: 3, shortCode: "RIA", fullName: "R. Islam", homeDepartmentCode: "CSE", designation: "Lecturer", status: "active" },
  { id: 4, shortCode: "OLD", fullName: "Former Teacher", homeDepartmentCode: "CSE", designation: "Lecturer", status: "inactive" },
];

const rooms: WorkbenchRoom[] = [
  { id: 10, code: "NB-504", building: "NB", roomType: "classroom", capabilities: ["theory"], capacity: 50, owningDepartmentCode: "CSE", isActive: true },
  { id: 11, code: "NB-505", building: "NB", roomType: "classroom", capabilities: ["theory"], capacity: 50, owningDepartmentCode: "CSE", isActive: true },
  { id: 12, code: "LAB-2", building: "NB", roomType: "lab", capabilities: ["computer"], capacity: 35, owningDepartmentCode: "CSE", isActive: true },
  { id: 13, code: "NB-409", building: "NB", roomType: "classroom", capabilities: ["theory"], capacity: 50, owningDepartmentCode: "CSE", isActive: false },
];

const baseGrid = legacyTimeGrid([
  { name: "Jumu'ah Break", scope: "institution", stream: null, dayOfWeek: 6, startMinutes: 780, endMinutes: 840 },
]);

const windows = [
  { id: 1, termId: 1, batchId: null, stream: "HSC", dayOfWeek: 0, startMinutes: 570, endMinutes: 945, note: null },
  { id: 2, termId: 1, batchId: null, stream: "HSC", dayOfWeek: 1, startMinutes: 540, endMinutes: 795, note: null },
  { id: 3, termId: 1, batchId: null, stream: "HSC", dayOfWeek: 2, startMinutes: 540, endMinutes: 795, note: null },
  { id: 4, termId: 1, batchId: null, stream: "HSC", dayOfWeek: 3, startMinutes: 540, endMinutes: 885, note: null },
  { id: 5, termId: 1, batchId: null, stream: "DIPLOMA", dayOfWeek: 6, startMinutes: 540, endMinutes: 960, note: null },
  { id: 6, termId: 1, batchId: null, stream: "DIPLOMA", dayOfWeek: 0, startMinutes: 720, endMinutes: 960, note: null },
];

function mkMeeting(overrides: Partial<MeetingView> & { id: number; teachingGroupId: number; courseCode: string; dayOfWeek: number; startMinutes: number; endMinutes: number }): MeetingView {
  return {
    courseTitle: `${overrides.courseCode} Title`,
    courseType: "theory",
    courseCredits: 3,
    requiredRoomCapability: null,
    owningDepartmentCode: "CSE",
    deliveryMode: "single",
    isException: false,
    exceptionNote: null,
    customTimeLabel: null,
    highlightColor: null,
    pendingReconciliation: false,
    teachers: [{ id: 1, shortCode: "MHR", fullName: "Md. Hasan", homeDepartmentCode: "CSE", designation: "Lecturer", isExternalCse: false, role: "instructor" }],
    rooms: [{ id: 10, code: "NB-504", building: "NB", roomType: "classroom", capabilities: ["theory"], capacity: 50 }],
    audiences: [{ batchId: 101, batchLabel: "27A", stream: "HSC", semester: 4, studentCount: 30, countStatus: "verified" }],
    externalAudienceLabel: null,
    externalStudentCount: null,
    ...overrides,
  };
}

// 1. periodIndexRun & mapTimeToDay across same pattern, differing pattern, missing index, off-grid, closed day
{
  const satP = baseGrid.patterns.find((p) => p.name === "HSC Saturday")!.periods;
  assert.deepEqual(periodIndexRun(satP, 570, 645), [0, 0]);
  assert.deepEqual(periodIndexRun(satP, 570, 720), [0, 1]);
  assert.equal(periodIndexRun(satP, 580, 645), null);

  // HSC Saturday Period 1 (9:30–10:45) -> HSC Sunday Period 1 (9:00–10:00)
  const satClass = mkMeeting({ id: 1, teachingGroupId: 10, courseCode: "CSE-2401", dayOfWeek: 0, startMinutes: 570, endMinutes: 645 });
  const mappedDiff = mapTimeToDay({ meeting: satClass, targetDay: 1, grid: baseGrid, mode: "period_position", preferredStream: "HSC" });
  assert.equal(mappedDiff.ok, true);
  if (mappedDiff.ok) {
    assert.equal(mappedDiff.startMinutes, 540);
    assert.equal(mappedDiff.endMinutes, 600);
    assert.match(mappedDiff.note, /Period 1/);
  }

  // Exact time mode keeps 9:30–10:45
  const mappedExact = mapTimeToDay({ meeting: satClass, targetDay: 1, grid: baseGrid, mode: "exact_time", preferredStream: "HSC" });
  assert.equal(mappedExact.ok, true);
  if (mappedExact.ok) {
    assert.equal(mappedExact.startMinutes, 570);
    assert.equal(mappedExact.endMinutes, 645);
  }

  // HSC Sunday Period 1 (9:00–10:00) -> HSC Monday Period 1 (identical pattern -> same clock)
  const sunClass = mkMeeting({ id: 2, teachingGroupId: 11, courseCode: "CSE-2403", dayOfWeek: 1, startMinutes: 540, endMinutes: 600 });
  const mappedSame = mapTimeToDay({ meeting: sunClass, targetDay: 2, grid: baseGrid, mode: "period_position" });
  assert.equal(mappedSame.ok, true);
  if (mappedSame.ok) {
    assert.equal(mappedSame.startMinutes, 540);
    assert.equal(mappedSame.endMinutes, 600);
    assert.match(mappedSame.note, /same time/i);
  }

  // HSC Tuesday Period 5 (1:30–2:45, index 4) -> HSC Monday (only 4 periods) => blocked
  const tueP5 = mkMeeting({ id: 3, teachingGroupId: 12, courseCode: "CSE-2405", dayOfWeek: 3, startMinutes: 810, endMinutes: 885 });
  const missingIdx = mapTimeToDay({ meeting: tueP5, targetDay: 2, grid: baseGrid, mode: "period_position" });
  assert.equal(missingIdx.ok, false);
  if (!missingIdx.ok) assert.match(missingIdx.reason, /No Period 5 on Monday/);

  // Off-grid custom time keeps exact clock time
  const custom = mkMeeting({ id: 4, teachingGroupId: 13, courseCode: "CSE-2407", dayOfWeek: 1, startMinutes: 555, endMinutes: 630 });
  const mappedCustom = mapTimeToDay({ meeting: custom, targetDay: 2, grid: baseGrid, mode: "period_position" });
  assert.equal(mappedCustom.ok, true);
  if (mappedCustom.ok) {
    assert.equal(mappedCustom.startMinutes, 555);
    assert.equal(mappedCustom.endMinutes, 630);
    assert.match(mappedCustom.note, /custom time/i);
  }

  // Batch "No classes" exception on target day => blocked
  const closedGrid: TimeGrid = {
    patterns: baseGrid.patterns,
    dayPlans: [
      ...baseGrid.dayPlans,
      { id: 99, stream: "HSC", batchId: 101, dayOfWeek: 2, patternId: null, reason: "Field trip", updatedAt: null } satisfies DayPlan,
    ],
  };
  const mappedClosed = mapTimeToDay({ meeting: sunClass, targetDay: 2, grid: closedGrid, mode: "period_position" });
  assert.equal(mappedClosed.ok, false);
  if (!mappedClosed.ok) assert.match(mappedClosed.reason, /no classes planned on Monday/i);
}

// 2. shiftTime (period steps and minutes, bounds & off-grid errors)
{
  const sunP1 = mkMeeting({ id: 2, teachingGroupId: 11, courseCode: "CSE-2403", dayOfWeek: 1, startMinutes: 540, endMinutes: 600 });
  const plus1 = shiftTime({ meeting: sunP1, grid: baseGrid, shift: { kind: "period_step", delta: 1 } });
  assert.equal(plus1.ok, true);
  if (plus1.ok) assert.deepEqual([plus1.startMinutes, plus1.endMinutes], [600, 660]);

  const minus1 = shiftTime({ meeting: sunP1, grid: baseGrid, shift: { kind: "period_step", delta: -1 } });
  assert.equal(minus1.ok, false);

  const plus60 = shiftTime({ meeting: sunP1, grid: baseGrid, shift: { kind: "minutes", delta: 60 } });
  assert.equal(plus60.ok, true);
  if (plus60.ok) assert.deepEqual([plus60.startMinutes, plus60.endMinutes], [600, 660]);

  const outOfRange = shiftTime({ meeting: sunP1, grid: baseGrid, shift: { kind: "minutes", delta: -180 } });
  assert.equal(outOfRange.ok, false);

  const custom = mkMeeting({ id: 4, teachingGroupId: 13, courseCode: "CSE-2407", dayOfWeek: 1, startMinutes: 555, endMinutes: 630 });
  const customStep = shiftTime({ meeting: custom, grid: baseGrid, shift: { kind: "period_step", delta: 1 } });
  assert.equal(customStep.ok, false);
  if (!customStep.ok) assert.match(customStep.reason, /shift by minutes/i);
}

// 3. selectCopyCandidates: canonical merged dedup & D-3 weekly requirement defaults
{
  const merged = mkMeeting({
    id: 10,
    teachingGroupId: 20,
    courseCode: "CSE-2401",
    dayOfWeek: 1,
    startMinutes: 540,
    endMinutes: 600,
    audiences: [
      { batchId: 101, batchLabel: "27A", stream: "HSC", semester: 4, studentCount: 25, countStatus: "verified" },
      { batchId: 102, batchLabel: "27B", stream: "HSC", semester: 4, studentCount: 20, countStatus: "verified" },
    ],
  });
  const labDone = mkMeeting({
    id: 11,
    teachingGroupId: 21,
    courseCode: "CSE-2402",
    courseType: "sessional",
    dayOfWeek: 1,
    startMinutes: 600,
    endMinutes: 720,
    teachers: [{ id: 2, shortCode: "AKS", fullName: "A. Karim", homeDepartmentCode: "CSE", designation: "Lecturer", isExternalCse: false, role: "instructor" }],
    rooms: [{ id: 12, code: "LAB-2", building: "NB", roomType: "lab", capabilities: ["computer"], capacity: 35 }],
  });

  const coverage = new Map<number, CoverageSnapshot>([
    [20, { teachingGroupId: 20, requiredMeetings: 2, scheduledMeetings: 1, expectedWeeklyMinutes: 120, scheduledMinutes: 60, status: "partial" }],
    [21, { teachingGroupId: 21, requiredMeetings: 1, scheduledMeetings: 1, expectedWeeklyMinutes: 120, scheduledMinutes: 120, status: "scheduled" }],
  ]);

  const allCandidates = selectCopyCandidates({ meetings: [merged, labDone], stream: "HSC", sourceDay: 1, batchId: null, coverageByGroup: coverage });
  assert.equal(allCandidates.length, 2, "merged class appears exactly once");
  assert.equal(allCandidates[0].isMerged, true);
  assert.equal(allCandidates[0].defaultSelected, true, "1/2 group starts checked");
  assert.equal(allCandidates[1].alreadyMetRequirement, true);
  assert.equal(allCandidates[1].defaultSelected, false, "1/1 lab starts unchecked (D-3)");

  const batchCandidates = selectCopyCandidates({ meetings: [merged, labDone], stream: "HSC", sourceDay: 1, batchId: 101, coverageByGroup: coverage });
  assert.deepEqual(batchCandidates[0].otherBatches, ["HSC-27B"]);
}

// 4. previewCopyPattern: combined analyzeSchedule (existing clash, maintenance, inactive teacher, clear exception, same-day warning)
{
  const m1 = mkMeeting({
    id: 20, teachingGroupId: 30, courseCode: "CSE-2401", dayOfWeek: 1, startMinutes: 540, endMinutes: 600,
    isException: true, exceptionNote: "Sunday exception",
  });
  const m2 = mkMeeting({
    id: 21, teachingGroupId: 31, courseCode: "CSE-2403", dayOfWeek: 1, startMinutes: 600, endMinutes: 660,
    teachers: [{ id: 2, shortCode: "AKS", fullName: "A. Karim", homeDepartmentCode: "CSE", designation: "Lecturer", isExternalCse: false, role: "instructor" }],
    rooms: [{ id: 11, code: "NB-505", building: "NB", roomType: "classroom", capabilities: ["theory"], capacity: 50 }],
  });
  const m3Inactive = mkMeeting({
    id: 22, teachingGroupId: 32, courseCode: "CSE-2405", dayOfWeek: 1, startMinutes: 660, endMinutes: 720,
    teachers: [{ id: 4, shortCode: "OLD", fullName: "Former Teacher", homeDepartmentCode: "CSE", designation: "Lecturer", isExternalCse: false, role: "instructor" }],
    rooms: [{ id: 11, code: "NB-505", building: "NB", roomType: "classroom", capabilities: ["theory"], capacity: 50 }],
  });
  // Existing meeting on Tuesday Period 2 (10:00–11:00) using AKS -> blocks m2 copy
  const tueBlocker = mkMeeting({
    id: 23, teachingGroupId: 33, courseCode: "CSE-3101", dayOfWeek: 3, startMinutes: 600, endMinutes: 660,
    teachers: [{ id: 2, shortCode: "AKS", fullName: "A. Karim", homeDepartmentCode: "CSE", designation: "Lecturer", isExternalCse: false, role: "instructor" }],
    rooms: [{ id: 10, code: "NB-504", building: "NB", roomType: "classroom", capabilities: ["theory"], capacity: 50 }],
    audiences: [{ batchId: 102, batchLabel: "27B", stream: "HSC", semester: 4, studentCount: 30, countStatus: "verified" }],
  });
  // Same group 30 already meets on Tuesday Period 4 (non-overlapping -> advisory warning)
  const tueSameGroup = mkMeeting({
    id: 24, teachingGroupId: 30, courseCode: "CSE-2401", dayOfWeek: 3, startMinutes: 720, endMinutes: 795,
    teachers: [{ id: 3, shortCode: "RIA", fullName: "R. Islam", homeDepartmentCode: "CSE", designation: "Lecturer", isExternalCse: false, role: "instructor" }],
    rooms: [{ id: 11, code: "NB-505", building: "NB", roomType: "classroom", capabilities: ["theory"], capacity: 50 }],
  });

  const coverage = new Map<number, CoverageSnapshot>([
    [30, { teachingGroupId: 30, requiredMeetings: 2, scheduledMeetings: 2, expectedWeeklyMinutes: 135, scheduledMinutes: 135, status: "scheduled" }],
    [31, { teachingGroupId: 31, requiredMeetings: 2, scheduledMeetings: 1, expectedWeeklyMinutes: 120, scheduledMinutes: 60, status: "partial" }],
    [32, { teachingGroupId: 32, requiredMeetings: 2, scheduledMeetings: 1, expectedWeeklyMinutes: 120, scheduledMinutes: 60, status: "partial" }],
  ]);

  const context: EngineContext = {
    meetings: [m1, m2, m3Inactive, tueBlocker, tueSameGroup],
    externals: [],
    breaks: [],
    windows,
    grid: baseGrid,
  };
  const candidates = selectCopyCandidates({ meetings: context.meetings, stream: "HSC", sourceDay: 1, coverageByGroup: coverage });

  const allChecked = previewCopyPattern({
    sourceDay: 1,
    targetDay: 3,
    stream: "HSC",
    candidates,
    selectedIds: new Set([20, 21, 22]),
    mappingMode: "period_position",
    teachers,
    rooms,
    coverageByGroup: coverage,
    context,
  });

  assert.equal(allChecked.summary.blocked, 2, "m2 (AKS double-booked) and m3 (inactive teacher) blocked");
  assert.equal(allChecked.canApply, false);
  const rowM1 = allChecked.rows.find((r) => r.sourceMeetingId === 20)!;
  assert.equal(rowM1.status, "warning", "m1 has same-day + exceeds weekly requirement warnings");
  assert.ok(rowM1.warnings.some((w) => /Already meets on Tuesday/.test(w.title)));
  assert.ok(rowM1.warnings.some((w) => /Exceeds weekly requirement/.test(w.title)));

  // Excluding blocked leaves m1 ready/warning -> canApply true
  const excluded = previewCopyPattern({
    sourceDay: 1,
    targetDay: 3,
    stream: "HSC",
    candidates,
    selectedIds: new Set([20]),
    mappingMode: "period_position",
    teachers,
    rooms,
    coverageByGroup: coverage,
    context,
  });
  assert.equal(excluded.summary.blocked, 0);
  assert.equal(excluded.canApply, true);
  assert.equal(excluded.operations.length, 1);
}

// 5. previewBulkMove: chained same-day shift (P1 -> P2 and P2 -> P3) passes cleanly; moving only P1 -> P2 clashes
{
  const p1 = mkMeeting({
    id: 50, teachingGroupId: 60, courseCode: "CSE-2401", dayOfWeek: 1, startMinutes: 540, endMinutes: 600,
    teachers: [{ id: 1, shortCode: "MHR", fullName: "Md. Hasan", homeDepartmentCode: "CSE", designation: "Lecturer", isExternalCse: false, role: "instructor" }],
    rooms: [{ id: 10, code: "NB-504", building: "NB", roomType: "classroom", capabilities: ["theory"], capacity: 50 }],
  });
  const p2 = mkMeeting({
    id: 51, teachingGroupId: 61, courseCode: "CSE-2403", dayOfWeek: 1, startMinutes: 600, endMinutes: 660,
    teachers: [{ id: 1, shortCode: "MHR", fullName: "Md. Hasan", homeDepartmentCode: "CSE", designation: "Lecturer", isExternalCse: false, role: "instructor" }],
    rooms: [{ id: 10, code: "NB-504", building: "NB", roomType: "classroom", capabilities: ["theory"], capacity: 50 }],
  });
  const context: EngineContext = { meetings: [p1, p2], externals: [], breaks: [], windows, grid: baseGrid };

  // Chained shift: both +1 period => ZERO clashes
  const chained = previewBulkMove({
    meetings: context.meetings,
    selectedIds: [50, 51],
    includedIds: new Set([50, 51]),
    target: { kind: "period_step", delta: 1 },
    rooms,
    context,
  });
  assert.equal(chained.summary.blocked, 0);
  assert.equal(chained.summary.ready, 2);
  assert.equal(chained.canApply, true);
  assert.deepEqual(chained.operations, [
    { meetingId: 50, dayOfWeek: 1, startMinutes: 600, endMinutes: 660 },
    { meetingId: 51, dayOfWeek: 1, startMinutes: 660, endMinutes: 720 },
  ]);

  // Moving only p1 +1 period while p2 stays at P2 => blocked
  const blocked = previewBulkMove({
    meetings: context.meetings,
    selectedIds: [50, 51],
    includedIds: new Set([50]),
    target: { kind: "period_step", delta: 1 },
    rooms,
    context,
  });
  assert.equal(blocked.summary.blocked, 1);
  assert.equal(blocked.canApply, false);

  // Zero-delta shift => unchanged, cannot apply
  const noop = previewBulkMove({
    meetings: context.meetings,
    selectedIds: [50],
    includedIds: new Set([50]),
    target: { kind: "minutes", delta: 0 },
    rooms,
    context,
  });
  assert.equal(noop.summary.unchanged, 1);
  assert.equal(noop.canApply, false);
}

// 6. Intra-batch conflict: two custom classes shifted/mapped onto the same teacher/time
{
  const a = mkMeeting({ id: 70, teachingGroupId: 80, courseCode: "CSE-1101", dayOfWeek: 0, startMinutes: 570, endMinutes: 645 });
  // Off-grid class at 9:00–10:00 on Sat (different from Sat P1 9:30–10:45) -> maps to 9:00–10:00 on Sun (custom time kept), colliding with a mapped to Sun P1 (9:00–10:00)!
  const b = mkMeeting({
    id: 71, teachingGroupId: 81, courseCode: "CSE-1103", dayOfWeek: 0, startMinutes: 540, endMinutes: 600,
    audiences: [{ batchId: 102, batchLabel: "27B", stream: "HSC", semester: 4, studentCount: 25, countStatus: "verified" }],
  });
  const context: EngineContext = { meetings: [a, b], externals: [], breaks: [], windows, grid: baseGrid };
  const candidates = selectCopyCandidates({ meetings: context.meetings, stream: "HSC", sourceDay: 0, coverageByGroup: new Map() });
  const preview = previewCopyPattern({
    sourceDay: 0,
    targetDay: 1,
    stream: "HSC",
    candidates,
    selectedIds: new Set([70, 71]),
    mappingMode: "period_position",
    teachers,
    rooms,
    coverageByGroup: new Map(),
    context,
  });
  assert.equal(preview.summary.blocked, 2, "intra-batch collision blocks both colliding copies");
  assert.equal(preview.canApply, false);
}

// 7. Batch size limit (MAX_BULK_CLASSES) and dedupeMeetingIds
{
  assert.deepEqual(dedupeMeetingIds([3, 1, 3, -1, 0, 2.5, 2]), [3, 1, 2]);
  const many = Array.from({ length: MAX_BULK_CLASSES + 1 }, (_, i) =>
    mkMeeting({ id: 100 + i, teachingGroupId: 200 + i, courseCode: `CSE-${i}`, dayOfWeek: 1, startMinutes: 540, endMinutes: 600 }),
  );
  const context: EngineContext = { meetings: many, externals: [], breaks: [], windows, grid: baseGrid };
  const tooMany = previewBulkMove({
    meetings: many,
    selectedIds: many.map((m) => m.id),
    includedIds: new Set(many.map((m) => m.id)),
    target: { kind: "period_step", delta: 1 },
    rooms,
    context,
  });
  assert.equal(tooMany.canApply, false);
  assert.ok(tooMany.limitError);
}

// 8. staleBulkMessage invariant: NEVER mentions "term" or "context"
{
  const actor = { displayName: "MHR (Routine coordinator)", at: "2026-12-13T08:14:00.000Z" }; // 2:14 PM Asia/Dhaka
  const ops = ["copy", "move", "undo_move", "undo_copy"] as const;
  const kinds = ["invalid", "changed", "missing"] as const;
  for (const operation of ops) {
    for (const kind of kinds) {
      for (const a of [actor, null]) {
        const msg = staleBulkMessage({ operation, kind, courseCode: "CSE-2401", actor: a, batchSize: 3 });
        assert.ok(msg.length > 10);
        assert.equal(/term|context/i.test(msg), false, `stale message must never mention term/context: ${msg}`);
      }
    }
  }
  const named = staleBulkMessage({ operation: "move", kind: "changed", courseCode: "CSE-2401", actor, batchSize: 3 });
  assert.match(named, /MHR \(Routine coordinator\) changed CSE-2401 at 2:14 PM/);
  assert.match(named, /None of the 3 classes were moved/);
}

console.log("RB-02C routine-bulk pure checks passed.");
