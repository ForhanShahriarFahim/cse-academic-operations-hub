/** TASK-01A database-free rules: roll-calls not taken, the past-slot start, roll-call state, Now and Next (AC-02, AC-03, AC-05). */
import assert from "node:assert/strict";
import { addDays, type ClassChange, type GroupInfo, type ScheduleContext } from "../src/lib/class-changes";
import { dhakaMinutes, heldOn, leaveInWindow, limited, nowAndNext, rollCallState, rollCallsNotTaken, slotDate, slotKeyOf, startableSlot, type SessionRef } from "../src/lib/my-day";
import type { LeaveSpan } from "../src/lib/leave-span";
import type { MeetingView } from "../src/lib/serialize";
import type { CalendarEntry } from "../src/lib/calendar-records";

// Fixtures (synthetic). 2027-01-12 is a Tuesday (weekday 3); 2027-01-19 the next Tuesday.
const TUE = "2027-01-12", NEXT_TUE = "2027-01-19";
const teacher = (id: number, code: string) => ({ id, shortCode: code, fullName: `Teacher ${code}`, status: "active" });
const teachers = [teacher(1, "ARH"), teacher(2, "MKS"), teacher(3, "NHR")];
const rooms = [{ id: 11, code: "R-302", building: "S", roomType: "classroom", capabilities: ["theory"], capacity: 40, isActive: true }];
function meeting(id: number, group: number, day: number, start: number, end: number, teacherIds: number[]): MeetingView {
  return {
    id, teachingGroupId: group, dayOfWeek: day, startMinutes: start, endMinutes: end, courseCode: `CSE ${group}`, courseTitle: `Course ${group}`, courseType: "theory",
    courseCredits: 3, requiredRoomCapability: null, owningDepartmentCode: "CSE", deliveryMode: "in_person", isException: false, exceptionNote: null,
    customTimeLabel: null, highlightColor: null, pendingReconciliation: false,
    teachers: teacherIds.map(t => ({ id: t, shortCode: teachers.find(x => x.id === t)!.shortCode, fullName: "", homeDepartmentCode: "CSE", designation: null, isExternalCse: false, role: "instructor" })),
    rooms: [{ id: 11, code: "R-302", building: "S", roomType: "classroom", capabilities: ["theory"], capacity: 40 }],
    audiences: [{ batchId: 100 + group, batchLabel: String(group), stream: "HSC", semester: 3, studentCount: 30 }], externalAudienceLabel: null, externalStudentCount: null,
  };
}
const m1 = meeting(1, 21, 3, 540, 615, [1]);   // Tue 09:00–10:15 ARH
const m2 = meeting(2, 22, 3, 840, 915, [1]);   // Tue 14:00–15:15 ARH
const m3 = meeting(3, 23, 3, 660, 735, [2]);   // Tue 11:00–12:15 MKS
const groups: GroupInfo[] = [m1, m2, m3].map(m => ({ id: m.teachingGroupId, courseCode: m.courseCode, courseTitle: m.courseTitle, courseType: "theory",
  requiredRoomCapability: null, audiences: m.audiences, externalAudienceLabel: null, externalStudentCount: null, teacherIds: m.teachers.map(t => t.id) }));
const term = { id: 7, name: "Spring 2027", status: "active", startDate: "2027-01-02", endDate: "2027-04-30" };
const holiday: CalendarEntry = { id: 1, kind: "public_holiday", title: "Synthetic Day", startDate: "2027-01-26", endDate: "2027-01-26", regularClasses: null, source: "S", sourceUrl: null };
let changeId = 1;
const change = (v: Partial<ClassChange> & Pick<ClassChange, "kind" | "classDate" | "teachingGroupId" | "startMinutes" | "endMinutes">): ClassChange => ({
  id: changeId++, status: "active", meetingId: null, copy: null, substituteTeacherId: null, replacesChangeId: null, reasonCategory: null, note: "n",
  roomIds: [], teacherIds: [], recordedBy: "C", recordedAt: "2027-01-01T00:00:00Z", withdrawnBy: null, withdrawnAt: null, withdrawReason: null, ...v,
});
const copy = (m: MeetingView) => ({ source: "draft" as const, version: null, dayOfWeek: m.dayOfWeek, startMinutes: m.startMinutes, endMinutes: m.endMinutes, roomIds: [11], teacherIds: m.teachers.map(t => t.id) });
const ctxWith = (changes: ClassChange[] = [], leave: LeaveSpan[] = []): ScheduleContext => ({
  routine: { termStart: term.startDate, termEnd: term.endDate, termEffectiveFrom: null, published: null, draft: [m1, m2, m3], draftDates: {} },
  publishedVersion: null, term, teaching: { start: "2027-01-02", end: "2027-04-20" }, calendarEntries: [holiday], changes, groups, teachers, rooms, leave,
});
let sessionId = 1;
const session = (v: Partial<SessionRef> & Pick<SessionRef, "groupId" | "classDate">): SessionRef => ({
  id: sessionId++, status: "draft", startMinutes: null, endMinutes: null, meetingId: null, scheduleBasis: "routine", classChangeId: null, ...v,
});
const ARH = new Set([21, 22]);
const keys = (list: { date: string; entry: { key: string } }[]) => list.map(c => `${c.date}:${c.entry.key}`);

// AC-02: held, ended, no session → listed; today's classes only once ended.
let ctx = ctxWith();
assert.deepEqual(keys(rollCallsNotTaken(ctx, [], 1, ARH, NEXT_TUE, 600)), [`${TUE}:r2`, `${TUE}:r1`], "today's 09:00 class has not ended at 10:00; last Tuesday's two are listed, newest first");
assert.deepEqual(keys(rollCallsNotTaken(ctx, [], 1, ARH, NEXT_TUE, 615)), [`${NEXT_TUE}:r1`, `${TUE}:r2`, `${TUE}:r1`], "a class counts as ended at its exact end minute");
assert.deepEqual(keys(rollCallsNotTaken(ctx, [], 1, ARH, NEXT_TUE, 614)).includes(`${NEXT_TUE}:r1`), false, "one minute before the end it is not listed");
assert.deepEqual(keys(rollCallsNotTaken(ctx, [], 2, new Set([23]), TUE, 900)), [`${TUE}:r3`, "2027-01-05:r3"], "another teacher sees only their own class, this week and last");
assert.deepEqual(keys(rollCallsNotTaken(ctx, [], 1, new Set([21]), TUE, 1000)), [`${TUE}:r1`, "2027-01-05:r1"], "only groups with attendance access");

// Window: the last 14 days of the term only.
assert.deepEqual(keys(rollCallsNotTaken(ctx, [], 1, ARH, addDays(TUE, 13), 0)), [`${NEXT_TUE}:r2`, `${NEXT_TUE}:r1`, `${TUE}:r2`, `${TUE}:r1`], "13 days back is inside the window");
assert.deepEqual(keys(rollCallsNotTaken(ctx, [], 1, ARH, addDays(TUE, 14), 0)), [`${NEXT_TUE}:r2`, `${NEXT_TUE}:r1`], "14 days back is outside the window");
assert.deepEqual(heldOn(ctx, "2027-01-01", 1, ARH), [], "dates before the term are ignored");

// Matching sessions: routine link, exact times, voided ignored.
assert.deepEqual(rollCallsNotTaken(ctx, [session({ groupId: 21, classDate: TUE, meetingId: 1 })], 1, ARH, NEXT_TUE, 0).map(c => c.entry.key), ["r2"], "routine-linked session matches");
assert.deepEqual(rollCallsNotTaken(ctx, [session({ groupId: 21, classDate: TUE, scheduleBasis: "unrecorded", startMinutes: 540, endMinutes: 615 })], 1, ARH, NEXT_TUE, 0).map(c => c.entry.key), ["r2"], "exact-time session matches");
assert.deepEqual(rollCallsNotTaken(ctx, [session({ groupId: 21, classDate: TUE, meetingId: 1, status: "voided" })], 1, ARH, NEXT_TUE, 0).map(c => c.entry.key), ["r2", "r1"], "a voided session does not count");
assert.deepEqual(rollCallsNotTaken(ctx, [session({ groupId: 21, classDate: NEXT_TUE, meetingId: 1 })], 1, ARH, NEXT_TUE, 0).map(c => c.entry.key), ["r2", "r1"], "a session on another date does not count");

// Cancelled, closed, covered, covering, make-up.
const cancel = change({ kind: "cancel", classDate: TUE, teachingGroupId: 21, meetingId: 1, startMinutes: 540, endMinutes: 615, copy: copy(m1), reasonCategory: "other" });
const sub = change({ kind: "substitute", classDate: TUE, teachingGroupId: 22, meetingId: 2, startMinutes: 840, endMinutes: 915, copy: { ...copy(m2), replacedTeacherIds: [1] }, substituteTeacherId: 3 });
const makeup = change({ kind: "makeup", classDate: "2027-01-14", teachingGroupId: 21, startMinutes: 600, endMinutes: 675, roomIds: [11], teacherIds: [1], replacesChangeId: cancel.id });
ctx = ctxWith([cancel, sub, makeup]);
assert.deepEqual(keys(rollCallsNotTaken(ctx, [], 1, ARH, NEXT_TUE, 0)), [`2027-01-14:m${makeup.id}`], "cancelled and covered classes are not listed; the make-up is");
assert.deepEqual(keys(rollCallsNotTaken(ctx, [], 3, new Set([22]), NEXT_TUE, 0)), [`${TUE}:r2`], "the substitute is asked for the class they covered");
assert.deepEqual(rollCallsNotTaken(ctx, [session({ groupId: 21, classDate: "2027-01-14", scheduleBasis: "class_change", classChangeId: makeup.id })], 1, ARH, NEXT_TUE, 0), [], "a make-up matches the session made for it");
assert.deepEqual(rollCallsNotTaken(ctxWith(), [], 1, ARH, "2027-01-27", 0).some(c => c.date === "2027-01-26"), false, "no class on a public holiday");

// Approved leave: full day and the half that overlaps the class.
assert.deepEqual(rollCallsNotTaken(ctxWith([], [{ requestId: 1, teacherId: 1, firstDate: TUE, lastDate: TUE, half: null }]), [], 1, ARH, NEXT_TUE, 0), [], "a full day of leave");
assert.deepEqual(rollCallsNotTaken(ctxWith([], [{ requestId: 1, teacherId: 1, firstDate: TUE, lastDate: TUE, half: "first" }]), [], 1, ARH, NEXT_TUE, 0).map(c => c.entry.key), ["r2"], "morning leave leaves the afternoon class");
assert.deepEqual(rollCallsNotTaken(ctxWith([], [{ requestId: 1, teacherId: 2, firstDate: TUE, lastDate: TUE, half: null }]), [], 1, ARH, NEXT_TUE, 0).length, 2, "another teacher's leave does not count");

// AC-03: starting from a slot.
ctx = ctxWith();
const slot = slotKeyOf(TUE, { key: "r1", startMinutes: 540, endMinutes: 615 });
assert.equal(slot, `${TUE}.r1.540.615`);
assert.equal(slotDate(slot), TUE);
assert.equal(slotDate("2027-01-12.x1.1.2"), null);
assert.equal(slotDate(42), null);
assert.equal(startableSlot(ctx, slot, 1, ARH, NEXT_TUE)?.entry.key, "r1", "a past class in the window can start");
assert.equal(startableSlot(ctx, slotKeyOf(NEXT_TUE, { key: "r1", startMinutes: 540, endMinutes: 615 }), 1, ARH, NEXT_TUE)?.date, NEXT_TUE, "today's class can start before it ends");
assert.equal(startableSlot(ctx, slot, 1, ARH, addDays(TUE, 14)), null, "outside the window");
assert.equal(startableSlot(ctx, slotKeyOf("2027-01-26", { key: "r1", startMinutes: 540, endMinutes: 615 }), 1, ARH, "2027-01-26"), null, "not after today and not on a holiday");
assert.equal(startableSlot(ctx, slotKeyOf(NEXT_TUE, { key: "r1", startMinutes: 540, endMinutes: 615 }), 1, ARH, TUE), null, "a future date");
assert.equal(startableSlot(ctx, slot, 2, new Set([21, 23]), NEXT_TUE), null, "another teacher's class");
assert.equal(startableSlot(ctx, `${TUE}.r1.540.600`, 1, ARH, NEXT_TUE), null, "times must match the schedule");
assert.equal(startableSlot(ctxWith([cancel]), slot, 1, ARH, NEXT_TUE), null, "cancelled since");
assert.equal(startableSlot(ctx, slot, null, ARH, NEXT_TUE), null, "unlinked account");

// AC-05: roll-call state and Now / Next.
const entry = heldOn(ctx, TUE, 1, ARH)[0].entry;
assert.equal(rollCallState([], TUE, entry, "teaching").state, "not_started");
assert.equal(rollCallState([session({ groupId: 21, classDate: TUE, meetingId: 1, status: "reopened" })], TUE, entry, "teaching").state, "draft");
assert.equal(rollCallState([session({ groupId: 21, classDate: TUE, meetingId: 1, status: "submitted" })], TUE, entry, "teaching").state, "submitted");
assert.equal(rollCallState([session({ groupId: 21, classDate: TUE, meetingId: 1, status: "locked" })], TUE, entry, "teaching").state, "locked");
assert.equal(rollCallState([session({ groupId: 21, classDate: TUE, meetingId: 1, status: "voided" })], TUE, entry, "teaching").state, "not_started");
assert.equal(rollCallState([], TUE, entry, "covered").state, "none");
const day = [{ key: "a", startMinutes: 540, endMinutes: 615, live: true }, { key: "b", startMinutes: 660, endMinutes: 735, live: true }, { key: "c", startMinutes: 700, endMinutes: 800, live: false }];
assert.deepEqual(nowAndNext(day, 500), { now: null, next: "a" });
assert.deepEqual(nowAndNext(day, 540), { now: "a", next: null });
assert.deepEqual(nowAndNext(day, 615), { now: null, next: "b" }, "a class has ended at its end minute");
assert.deepEqual(nowAndNext(day, 720), { now: "b", next: null }, "cancelled or covered classes are never Now");
assert.deepEqual(nowAndNext(day, 800), { now: null, next: null });

// Lists and windows.
assert.deepEqual(limited([1, 2, 3, 4, 5, 6, 7], false), { shown: [1, 2, 3, 4, 5], hidden: 2 });
assert.deepEqual(limited([1, 2, 3, 4, 5, 6, 7], true).hidden, 0);
assert.deepEqual(limited([1, 2, 3], false), { shown: [1, 2, 3], hidden: 0 });
assert.equal(leaveInWindow({ firstDate: "2027-01-10", lastDate: "2027-01-12" }, TUE), true, "started and not over");
assert.equal(leaveInWindow({ firstDate: "2027-01-25", lastDate: "2027-01-26" }, TUE), true, "starts on the 14th day");
assert.equal(leaveInWindow({ firstDate: "2027-01-26", lastDate: "2027-01-27" }, TUE), false, "starts after the window");
assert.equal(leaveInWindow({ firstDate: "2027-01-05", lastDate: "2027-01-11" }, TUE), false, "over");
assert.equal(dhakaMinutes(new Date("2027-01-12T03:20:00Z")), 9 * 60 + 20, "Dhaka is UTC+6");
assert.equal(dhakaMinutes(new Date("2027-01-12T18:05:00Z")), 5, "after midnight in Dhaka");

console.log("TASK-01A My day rules: roll-calls not taken, past-slot start, roll-call state, Now and Next, windows — all passed.");
