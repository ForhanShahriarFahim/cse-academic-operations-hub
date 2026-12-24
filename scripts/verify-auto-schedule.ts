/** RUT-06B: suggested placements use printed periods, different days and light days, and never cause a blocker. */
import assert from "node:assert/strict";
import { classesClash, suggestSchedule, type AutoScheduleGroup } from "../src/lib/auto-schedule";
import { analyzeSchedule } from "../src/lib/conflicts";
import type { MeetingView } from "../src/lib/serialize";
import type { TimeGrid } from "../src/lib/time-grid";

type Input = Parameters<typeof suggestSchedule>[0];
const teacher = (id: number) => ({ id, shortCode: `T${id}`, fullName: `Teacher ${id}`, homeDepartmentCode: "CSE", designation: null, isExternalCse: false, role: "instructor" });
const room = (id: number, lab = false, capacity: number | null = null, extra: string[] = []) => ({ id, code: `R${id}`, building: "NB", roomType: lab ? "lab" : "classroom", capabilities: [...(lab ? ["computer"] : []), ...extra, "theory"], capacity });
const batch = (batchId: number, stream: "HSC" | "DIPLOMA" = "HSC", studentCount: number | null = 30) => ({ batchId, batchLabel: `${batchId}B`, stream, semester: 1, studentCount, countStatus: "verified" as const });
const group = (id: number, change: Partial<AutoScheduleGroup> = {}): AutoScheduleGroup => ({
  teachingGroupId: id, courseCode: `CSE-${100 + id}`, courseTitle: "Synthetic", courseType: "theory", courseCredits: 3, owningDepartmentCode: "CSE", requiredRoomCapability: null, deliveryMode: "fixed", pendingReconciliation: false,
  externalAudienceLabel: null, externalStudentCount: null, audiences: [batch(1)], teachers: [teacher(id)], expectedWeeklyMinutes: 60, requiredMeetings: 1, scheduledMeetings: 0, scheduledMinutes: 0, status: "unscheduled", ...change,
});
// Saturday: 75-minute periods. Sunday and Monday: 60-minute periods, with prayer after the third.
const grid: TimeGrid = {
  patterns: [
    { id: 1, name: "Long", periods: [{ start: 570, end: 645 }, { start: 645, end: 720 }], breaks: [] },
    { id: 2, name: "Short", periods: [{ start: 540, end: 600 }, { start: 600, end: 660 }, { start: 660, end: 720 }, { start: 765, end: 825 }], breaks: [{ name: "Prayer", start: 720, end: 765, blocksClasses: true }] },
  ],
  dayPlans: [[0, 1], [1, 2], [2, 2]].map(([dayOfWeek, patternId], index) => ({ id: index + 1, stream: "HSC", batchId: null, dayOfWeek, patternId, reason: null })),
} as unknown as TimeGrid;
const windows = (["HSC", "DIPLOMA"] as const).flatMap((stream) => [0, 1, 2].map((dayOfWeek, index) => ({ id: index, termId: 1, batchId: null, stream, dayOfWeek, startMinutes: 540, endMinutes: 840, note: null })));
const base = (groups: AutoScheduleGroup[], change: Partial<Input> = {}): Input => ({ meetings: [], groups, rooms: [room(1), room(2)], externals: [], breaks: [], windows, grid, ...change });
const placedAs = (input: Input, plan: ReturnType<typeof suggestSchedule>): MeetingView[] => plan.suggestions.map((item, index) => ({
  ...input.groups.find((row) => row.teachingGroupId === item.teachingGroupId)!, id: -1 - index, dayOfWeek: item.dayOfWeek, startMinutes: item.startMinutes, endMinutes: item.endMinutes,
  rooms: [input.rooms.find((row) => row.id === item.roomId)!], isException: false, exceptionNote: null, customTimeLabel: null, highlightColor: null,
}));
const blockers = (input: Input, plan: ReturnType<typeof suggestSchedule>) => analyzeSchedule({ ...input, meetings: [...input.meetings, ...placedAs(input, plan)] }).filter((issue) => issue.severity === "blocker" && issue.meetingIds.some((id) => id < 0));
const slots = (plan: ReturnType<typeof suggestSchedule>) => plan.suggestions.map((item) => [item.dayOfWeek, item.startMinutes, item.endMinutes, item.offPeriod]);

// D-2: a whole period of the closest length; two in a row for a longer class; no jump over the prayer break.
assert.deepEqual(slots(suggestSchedule(base([group(1)]))), [[1, 540, 600, false]]);
assert.deepEqual(slots(suggestSchedule(base([group(1, { expectedWeeklyMinutes: 75 })]))), [[0, 570, 645, false]]);
assert.deepEqual(slots(suggestSchedule(base([group(1, { expectedWeeklyMinutes: 150 })]))), [[0, 570, 720, false]]);
assert.deepEqual(slots(suggestSchedule(base([group(1, { expectedWeeklyMinutes: 120 })]))), [[1, 540, 660, false]]);
assert.deepEqual(slots(suggestSchedule(base([group(1, { expectedWeeklyMinutes: 135, requiredMeetings: 2 })]))), [[0, 570, 645, false], [1, 540, 600, false]], "75 + 60 is exactly 135");
// Within 15 minutes a period still counts; beyond that another time is used and marked.
assert.deepEqual(slots(suggestSchedule(base([group(1, { expectedWeeklyMinutes: 90 })]))), [[0, 570, 645, false]]);
assert.deepEqual(slots(suggestSchedule(base([group(1, { expectedWeeklyMinutes: 30 })]))), [[0, 540, 570, true]]);

// D-3: a course on different days, then the lightest day of the batch.
assert.deepEqual(new Set(suggestSchedule(base([group(1, { expectedWeeklyMinutes: 180, requiredMeetings: 3 })])).suggestions.map((item) => item.dayOfWeek)).size, 3);
const spread = suggestSchedule(base([1, 2, 3, 4].map((id) => group(id))));
assert.deepEqual(spread.suggestions.map((item) => item.dayOfWeek), [1, 2, 1, 2]);
// Four classes on three days: one day has to repeat, and every class still gets a time.
const repeated = suggestSchedule(base([group(1, { expectedWeeklyMinutes: 240, requiredMeetings: 4 })]));
assert.equal(repeated.suggestions.length, 4); assert.equal(new Set(repeated.suggestions.map((item) => item.dayOfWeek)).size, 3);

// Rooms: a lab for a sessional, a classroom before a lab for theory, special labs last, enough seats.
const rooms = [room(3, true, null, ["networking"]), room(4, true), room(5), room(6, false, 20)];
assert.equal(suggestSchedule(base([group(1, { courseType: "sessional", requiredRoomCapability: "computer" })], { rooms })).suggestions[0].roomCode, "R4");
assert.equal(suggestSchedule(base([group(1)], { rooms })).suggestions[0].roomCode, "R5");
assert.equal(suggestSchedule(base([group(1)], { rooms: [room(6, false, 20)] })).skipped[0].reason, "room");

// Reservations, maintenance, breaks, closed days and placed classes are all respected.
const reservation = { id: 1, kind: "room_reservation", completenessLevel: "C", counterpartDepartment: "EEE", teacherId: null, teacherShortCode: null, teacherName: null, roomId: 1, roomCode: "R1", courseLabel: null, audienceLabel: null, dayOfWeek: 1, startMinutes: 540, endMinutes: 720, credits: null, verificationStatus: "verified", source: null, lastVerifiedAt: null, notes: null } as Input["externals"][number];
assert.deepEqual(slots(suggestSchedule(base([group(1)], { rooms: [room(1)], externals: [reservation] }))), [[1, 765, 825, false]]);
const outage = { termStart: "2027-01-01", termEnd: "2027-06-30", meetingDates: {}, entries: [{ id: 1, roomId: 1, startDate: "2027-02-01", endDate: "2027-02-28", weekdays: [1], startMinutes: 0, endMinutes: 1440, reason: "Repair", cancelled: false }] } as unknown as Input["maintenance"];
assert.equal(suggestSchedule(base([group(1)], { rooms: [room(1)], maintenance: outage })).suggestions[0].dayOfWeek, 2);
const closed = { ...grid, dayPlans: [...grid.dayPlans, { id: 9, stream: "HSC", batchId: 1, dayOfWeek: 1, patternId: null, reason: "Field work" }] } as unknown as TimeGrid;
assert.equal(suggestSchedule(base([group(1)], { grid: closed })).suggestions[0].dayOfWeek, 2);

// Reasons, and how many weekly classes stay without a time.
const refused = suggestSchedule(base([group(1, { teachers: [], requiredMeetings: 2 }), group(2, { expectedWeeklyMinutes: null }), group(3, { audienceSelectable: false }), group(4, { permitted: false, owningDepartmentCode: "ENG" }), group(5, { deliveryMode: "teacher_managed" }), group(6, { scheduledMeetings: 1 })]));
assert.deepEqual([refused.suggestions, refused.skipped.map((item) => [item.teachingGroupId, item.reason, item.count])], [[], [[1, "teacher", 2], [2, "minutes", 1], [3, "inactive", 1], [4, "permission", 1]]]);
const full = suggestSchedule(base(Array.from({ length: 14 }, (_, index) => group(index + 1))));
assert.ok(full.skipped.length > 0 && full.skipped.every((item) => item.reason === "time")); assert.deepEqual(blockers(base(Array.from({ length: 14 }, (_, index) => group(index + 1))), full), []);

// A term without periods still gets suggestions, all marked.
const bare = suggestSchedule(base([group(1)], { grid: null }));
assert.deepEqual([bare.suggestions.length, bare.suggestions[0].offPeriod], [1, true]);

// FIX-03: off-period search covers the full time-grid day (7:00 AM to 9:00 PM), not just 8:00 AM to 6:00 PM.
// Evening 2-hour lab (120m) on a 90-minute evening period grid (17:30-19:00, 19:00-20:30) with daytime full.
const eveningGrid: TimeGrid = {
  patterns: [{ id: 10, name: "Dip Sat", periods: [{ start: 1050, end: 1140 }, { start: 1140, end: 1230 }], breaks: [], updatedAt: null }],
  dayPlans: [{ id: 10, stream: "DIPLOMA", batchId: null, dayOfWeek: 0, patternId: 10, reason: null, updatedAt: null }],
};
const eveningWindows = [{ id: 10, termId: 1, batchId: null, stream: "DIPLOMA", dayOfWeek: 0, startMinutes: 1050, endMinutes: 1230, note: null }];
const eveningLab = group(90, { courseType: "sessional", requiredRoomCapability: "computer", audiences: [batch(10, "DIPLOMA")], expectedWeeklyMinutes: 120, requiredMeetings: 1 });
const eveningPlan = suggestSchedule(base([eveningLab], { grid: eveningGrid, windows: eveningWindows, rooms: [room(10, true)] }));
assert.deepEqual(slots(eveningPlan), [[0, 1050, 1170, true]], "2-hour lab in 17:30-20:30 window is suggested off-period");
assert.deepEqual(blockers(base([eveningLab], { grid: eveningGrid, windows: eveningWindows, rooms: [room(10, true)] }), eveningPlan), []);

// Early-morning class in a 7:00-8:30 AM permitted window with no periods.
const earlyWindows = [{ id: 11, termId: 1, batchId: null, stream: "HSC", dayOfWeek: 1, startMinutes: 420, endMinutes: 510, note: null }];
const earlyClass = group(91, { expectedWeeklyMinutes: 90, requiredMeetings: 1 });
const earlyPlan = suggestSchedule(base([earlyClass], { grid: null, windows: earlyWindows, rooms: [room(11)] }));
assert.deepEqual(slots(earlyPlan), [[1, 420, 510, true]], "early-morning 7:00-8:30 AM window is suggested");
assert.deepEqual(blockers(base([earlyClass], { grid: null, windows: earlyWindows, rooms: [room(11)] }), earlyPlan), []);

// Random terms: the whole conflict checker finds no blocker, any subset is safe, and the quick pair test equals the checker.
let seed = 11; const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
let count = 0;
for (let round = 0; round < 60; round++) {
  const groups = Array.from({ length: 12 }, (_, index) => { const sessional = next(3) === 0, meetings = 1 + next(3); return group(index + 1, {
    courseType: sessional ? "sessional" : "theory", requiredRoomCapability: sessional ? "computer" : null, audiences: next(4) ? [batch(1 + next(3))] : [batch(1), batch(4, "DIPLOMA")], teachers: [teacher(1 + next(5))], requiredMeetings: meetings, expectedWeeklyMinutes: meetings * (45 + 15 * next(5)),
  }); });
  const input = base(groups, { rooms: [room(1), room(2, false, 40), room(3, true), room(4, true, null, ["networking"])], externals: [reservation], maintenance: next(2) ? outage : undefined });
  const plan = suggestSchedule(input), views = placedAs(input, plan); count += views.length;
  assert.deepEqual(blockers(input, plan), [], `round ${round}`);
  assert.deepEqual(suggestSchedule(input), plan, "the same facts give the same suggestions");
  for (let index = 0; index < 40; index++) {
    const [a, b] = [views[next(views.length)], { ...views[next(views.length)], id: 999, dayOfWeek: next(3), startMinutes: 540 + 15 * next(16) }]; b.endMinutes = b.startMinutes + 60;
    const pair = analyzeSchedule({ ...input, meetings: [a, b] }).some((issue) => issue.severity === "blocker" && issue.meetingIds.length === 2);
    assert.equal(classesClash(a, b), pair);
  }
}
console.log(`Suggested placements: period, day, room, refusal and conflict rules verified, with ${count} random placements.`);
