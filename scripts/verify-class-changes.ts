/** RUT-05A database-free rules: schedule for a date, Needs review, parsing, refusals and placement checks (AC-01–AC-03, AC-05). */
import assert from "node:assert/strict";
import {
  blockers, cancelRefusal, checkMakeup, checkSubstitute, copyOf, makeupRefusal, missingConfirmations, neededConfirmations, parseChange, parseClock,
  scheduleOn, substituteRefusal, teacherChanges, teacherDay, upcomingChanges, withdrawRefusal,
  appliedChanges, entryWithoutLeaveLinks, withdrawClash, withoutLeaveLink,
  availabilityAt, claimableChange, defaultLength, pastTeacherChanges, makeupSlots, noticeCsvRows, noticeRows, parseLength, parseNoticeQuery, NOTICE_CSV_HEADERS, type NoticeQuery,
  type ClassChange, type GroupInfo, type PlacementEnv, type ScheduleContext,
} from "../src/lib/class-changes";
import type { MeetingView } from "../src/lib/serialize";
import type { CalendarEntry } from "../src/lib/calendar-records";
import type { TimeGrid } from "../src/lib/time-grid";

// 2027-01-12 is a Tuesday (weekday 3); 2027-01-13 Wednesday.
const TUE = "2027-01-12", NEXT_TUE = "2027-01-19";
const teacher = (id: number, code: string, status = "active") => ({ id, shortCode: code, fullName: `Teacher ${code}`, status });
const room = (id: number, code: string, capacity: number | null = 40, extra: Partial<{ roomType: string; capabilities: string[]; isActive: boolean }> = {}) =>
  ({ id, code, building: "Synthetic", roomType: extra.roomType ?? "classroom", capabilities: extra.capabilities ?? ["theory"], capacity, isActive: extra.isActive ?? true });
const teachers = [teacher(1, "ARH"), teacher(2, "MKS"), teacher(3, "NHR"), teacher(4, "OLD", "inactive")];
const rooms = [room(11, "R-302"), room(12, "R-405", 20), room(13, "LAB-2", 30, { roomType: "lab", capabilities: ["computer"] }), room(14, "R-999", 40, { isActive: false })];
const audience = (batchId: number, batchLabel: string, studentCount: number | null = 30, stream: "HSC" | "DIPLOMA" = "HSC") =>
  ({ batchId, batchLabel, stream, semester: 3, studentCount });
function meeting(id: number, group: number, day: number, start: number, end: number, teacherIds: number[], roomIds: number[], audiences = [audience(100, "22")], course = `CSE ${group}`): MeetingView {
  return {
    id, teachingGroupId: group, dayOfWeek: day, startMinutes: start, endMinutes: end, courseCode: course, courseTitle: `Course ${group}`, courseType: "theory",
    courseCredits: 3, requiredRoomCapability: null, owningDepartmentCode: "CSE", deliveryMode: "in_person", isException: false, exceptionNote: null,
    customTimeLabel: null, highlightColor: null, pendingReconciliation: false,
    teachers: teacherIds.map(t => ({ id: t, shortCode: teachers.find(x => x.id === t)!.shortCode, fullName: "", homeDepartmentCode: "CSE", designation: null, isExternalCse: false, role: "instructor" })),
    rooms: roomIds.map(r => ({ id: r, code: rooms.find(x => x.id === r)!.code, building: "Synthetic", roomType: "classroom", capabilities: ["theory"], capacity: 40 })),
    audiences, externalAudienceLabel: null, externalStudentCount: null,
  };
}
const m1 = meeting(1, 21, 3, 540, 615, [1], [11]);                         // 09:00–10:15 ARH R-302, HSC 22
const m2 = meeting(2, 22, 3, 630, 705, [2], [12], [audience(101, "23", 18)]); // 10:30–11:45 MKS R-405, HSC 23
const m3 = meeting(3, 23, 3, 630, 705, [1, 3], [13], [audience(102, "14", null, "DIPLOMA")]); // co-taught lab, unknown size
const groups: GroupInfo[] = [m1, m2, m3].map(m => ({ id: m.teachingGroupId, courseCode: m.courseCode, courseTitle: m.courseTitle, courseType: "theory",
  requiredRoomCapability: null, audiences: m.audiences, externalAudienceLabel: null, externalStudentCount: null, teacherIds: m.teachers.map(t => t.id) }));
const term = { id: 7, name: "Spring 2027", status: "active", startDate: "2027-01-02", endDate: "2027-04-30" };
const holiday: CalendarEntry = { id: 1, kind: "public_holiday", title: "Synthetic Day", startDate: "2027-01-26", endDate: "2027-01-26", regularClasses: null, source: "Synthetic", sourceUrl: null };
let nextId = 1;
const change = (values: Partial<ClassChange> & Pick<ClassChange, "kind" | "classDate" | "teachingGroupId" | "startMinutes" | "endMinutes">): ClassChange => ({
  id: nextId++, status: "active", meetingId: null, copy: null, substituteTeacherId: null, replacesChangeId: null, reasonCategory: null, note: "Synthetic note",
  roomIds: [], teacherIds: [], recordedBy: "Coordinator", recordedAt: "2027-01-01T00:00:00Z", withdrawnBy: null, withdrawnAt: null, withdrawReason: null, ...values,
});
const cancel = (m: MeetingView, date: string, extra: Partial<ClassChange> = {}) => change({ kind: "cancel", classDate: date, teachingGroupId: m.teachingGroupId, meetingId: m.id,
  startMinutes: m.startMinutes, endMinutes: m.endMinutes, copy: copyOf(m, false, null), reasonCategory: "teacher_unavailable", ...extra });
const ctxWith = (changes: ClassChange[], draft = [m1, m2, m3]): ScheduleContext => ({
  routine: { termStart: term.startDate, termEnd: term.endDate, termEffectiveFrom: null, published: null, draft, draftDates: {} },
  publishedVersion: null, term, teaching: { start: "2027-01-09", end: "2027-04-20" }, calendarEntries: [holiday], changes, groups, teachers, rooms,
});
const grid: TimeGrid = { patterns: [{ id: 1, name: "HSC", periods: [], breaks: [{ name: "Lunch", start: 780, end: 840, blocksClasses: true }], updatedAt: null }],
  dayPlans: [{ id: 1, stream: "HSC", batchId: null, dayOfWeek: 3, patternId: 1, reason: null, updatedAt: null }] };
const env: PlacementEnv = { maintenance: [], externals: [], timeGrid: grid, today: "2027-01-10",
  windows: [{ termId: 7, batchId: null, stream: "HSC", dayOfWeek: 3, startMinutes: 480, endMinutes: 1020 }] };

// AC-01: routine only.
let ctx = ctxWith([]);
let day = scheduleOn(ctx, TUE);
assert.deepEqual(day.entries.map(e => [e.key, e.status]), [["r1", "scheduled"], ["r2", "scheduled"], ["r3", "scheduled"]]);
assert.equal(day.entries[0].audience, "HSC 22");
assert.deepEqual(scheduleOn(ctx, "2027-01-13").entries, [], "no classes on Wednesday");
assert.deepEqual(scheduleOn(ctx, "2027-02-30").entries, [], "invalid date");

// Closure: classes stay listed as Closed with the calendar title.
day = scheduleOn(ctx, "2027-01-26");
assert.deepEqual(day.entries.map(e => [e.status, e.closed]), [["closed", "Synthetic Day"], ["closed", "Synthetic Day"], ["closed", "Synthetic Day"]]);

// Cancel, substitute and make-up applied; withdrawn ignored.
const c1 = cancel(m2, TUE, { note: "Exam duty" });
const sub = change({ kind: "substitute", classDate: TUE, teachingGroupId: 23, meetingId: 3, startMinutes: 630, endMinutes: 705,
  copy: { ...copyOf(m3, false, null), replacedTeacherIds: [1] }, substituteTeacherId: 2 });
const mk = change({ kind: "makeup", classDate: TUE, teachingGroupId: 22, startMinutes: 840, endMinutes: 915, roomIds: [11], teacherIds: [2], replacesChangeId: c1.id, note: null });
const gone = cancel(m1, TUE, { status: "withdrawn", withdrawnAt: "x", withdrawnBy: "y", withdrawReason: "Mistake" });
ctx = ctxWith([c1, sub, mk, gone]);
day = scheduleOn(ctx, TUE);
assert.deepEqual(day.entries.map(e => [e.key, e.status]), [["r1", "scheduled"], ["r2", "cancelled"], ["r3", "scheduled"], [`m${mk.id}`, "scheduled"]]);
const r2 = day.entries[1], r3 = day.entries[2], mke = day.entries[3];
assert.equal(r2.cancellation?.id, c1.id); assert.equal(r2.replacedBy?.id, mk.id, "cancelled class links its make-up");
assert.deepEqual(r3.teachers.map(t => t.shortCode), ["NHR", "MKS"], "substitute replaces only the named teacher");
assert.deepEqual(r3.routineTeachers.map(t => t.shortCode), ["ARH", "NHR"]);
assert.equal(mke.basis, "makeup"); assert.equal(mke.replaces?.id, c1.id); assert.deepEqual(mke.rooms.map(r => r.code), ["R-302"]);
assert.deepEqual(scheduleOn(ctx, NEXT_TUE).entries.map(e => e.status), ["scheduled", "scheduled", "scheduled"], "changes apply to their date only");
// teacherDay: ARH is covered on r3; MKS teaches the make-up and covers r3, and r2 is cancelled for MKS.
assert.deepEqual(teacherDay(day, 1).map(x => [x.entry.key, x.role]), [["r1", "teaching"], ["r3", "covered"]]);
assert.deepEqual(teacherDay(day, 2).map(x => [x.entry.key, x.role]), [["r2", "teaching"], ["r3", "covering"], [`m${mk.id}`, "teaching"]]);
// AC-05 My routine: the same schedule, limited to the window and to changed classes.
assert.deepEqual(teacherChanges(ctx, 2, "2027-01-10").map(x => [x.date, x.kind, x.entry.key]), [[TUE, "cancelled", "r2"], [TUE, "covering", "r3"], [TUE, "makeup", `m${mk.id}`]]);
assert.deepEqual(teacherChanges(ctx, 1, "2027-01-10").map(x => [x.kind, x.entry.key]), [["covered", "r3"]], "the routine class ARH still teaches is not a change");
assert.deepEqual(teacherChanges(ctx, 2, "2027-01-13"), [], "outside the window");
assert.deepEqual(teacherChanges(ctx, 2, "2026-12-31", 13).map(x => x.date), [TUE, TUE, TUE], "the last day of the window is included");
assert.deepEqual(teacherChanges(ctx, 2, "2026-12-31", 12), [], "the day after the window is excluded");

// D-3 Needs review: the routine class moved after the change was recorded, or disappeared.
const moved = { ...m1, startMinutes: 660, endMinutes: 735 };
const c2 = cancel(m1, TUE);
day = scheduleOn(ctxWith([c2], [moved, m2, m3]), TUE);
assert.deepEqual(day.needsReview.map(c => c.id), [c2.id]);
assert.equal(day.entries.find(e => e.meetingId === 1)?.status, "scheduled", "not applied silently");
assert.deepEqual(scheduleOn(ctxWith([c2], [m2, m3]), TUE).needsReview.map(c => c.id), [c2.id], "deleted class");
const otherRoom = { ...m1, rooms: [m1.rooms[0], { ...m1.rooms[0], id: 12, code: "R-405" }] };
// AUDIT-01 A4: the attendance form gets only the changes in force.
assert.deepEqual(appliedChanges(ctxWith([c2]), c2.teachingGroupId).map(c => c.id), [c2.id]);
assert.deepEqual(appliedChanges(ctxWith([c2], [otherRoom, m2, m3]), c2.teachingGroupId), [], "a cancellation that needs review is not in force");
// AUDIT-01 A5: a cancelled class cannot return onto a room, teacher or batch that a make-up took meanwhile.
{
  const off = cancel(m1, TUE), inSlot = (values: Partial<ClassChange>) => change({ kind: "makeup", classDate: TUE, teachingGroupId: 23, startMinutes: m1.startMinutes, endMinutes: m1.endMinutes, ...values });
  const refusal = (...others: ClassChange[]) => withdrawClash(ctxWith([off, ...others]), off);
  assert.equal(refusal(), null, "the slot is still free");
  assert.match(refusal(inSlot({ roomIds: [m1.rooms[0].id] }))!, new RegExp(m1.rooms[0].code));
  assert.match(refusal(inSlot({ teacherIds: [m1.teachers[0].id] }))!, new RegExp(m1.teachers[0].shortCode));
  assert.match(refusal(inSlot({ teachingGroupId: m1.teachingGroupId }))!, /HSC 22/);
  assert.equal(refusal(inSlot({ roomIds: [m1.rooms[0].id], startMinutes: m1.endMinutes, endMinutes: m1.endMinutes + 60 })), null, "back to back is no clash");
  assert.equal(refusal(inSlot({ roomIds: [m1.rooms[0].id], status: "withdrawn" })), null);
  const made = inSlot({ roomIds: [m1.rooms[0].id] });
  assert.equal(withdrawClash(ctxWith([off, made]), made), null, "a make-up can always be withdrawn");
  // The replaced teacher returns too: ARH was covered on r3 and took a make-up at that time.
  const covering = change({ kind: "substitute", classDate: TUE, teachingGroupId: 23, meetingId: 3, startMinutes: 630, endMinutes: 705, copy: { ...copyOf(m3, false, null), replacedTeacherIds: [1] }, substituteTeacherId: 2 });
  const busy = change({ kind: "makeup", classDate: TUE, teachingGroupId: 22, startMinutes: 630, endMinutes: 705, roomIds: [11], teacherIds: [1] });
  assert.match(withdrawClash(ctxWith([covering, busy]), covering)!, /ARH/);
  assert.equal(withdrawClash(ctxWith([covering]), covering), null);
}
// AUDIT-01 P3: pages open to everyone never carry the link to a leave application.
{
  const linked = cancel(m1, TUE, { leaveRequestId: 41 });
  assert.equal(withoutLeaveLink(linked).leaveRequestId, null);
  assert.ok(!JSON.stringify(scheduleOn(ctxWith([linked]), TUE).entries.map(entryWithoutLeaveLinks)).includes("41"));
}
assert.deepEqual(scheduleOn(ctxWith([c2], [otherRoom, m2, m3]), TUE).needsReview.map(c => c.id), [c2.id], "room changed");
assert.deepEqual(scheduleOn(ctxWith([c2]), TUE).needsReview, [], "unchanged class applies");
const review = upcomingChanges(ctxWith([c2, c1], [moved, m2, m3]), "2027-01-10");
assert.deepEqual(review.needsReview.map(c => c.id), [c2.id]);
assert.deepEqual(review.upcoming.map(c => c.id), [c2.id, c1.id], "sorted by date and time");
assert.equal(review.to, "2027-01-23");
assert.deepEqual(upcomingChanges(ctxWith([c1]), "2027-01-13").upcoming, [], "past changes are not upcoming");

// Parsing.
assert.equal(parseClock("09:05"), 545); assert.equal(parseClock("09:07"), null, "5-minute step"); assert.equal(parseClock("24:00"), null);
assert.deepEqual(parseChange({ kind: "cancel", classDate: TUE, meetingId: "2", reasonCategory: "other", note: "  Room   flooded  " }),
  { ok: true, confirmations: [], value: { kind: "cancel", classDate: TUE, meetingId: 2, reasonCategory: "other", note: "Room flooded" } });
for (const [label, raw, field] of [
  ["unknown kind", { kind: "swap", classDate: TUE }, "kind"],
  ["bad date", { kind: "cancel", classDate: "2027-02-30", meetingId: 1, reasonCategory: "other", note: "Valid" }, "classDate"],
  ["no reason", { kind: "cancel", classDate: TUE, meetingId: 1, note: "Valid" }, "reasonCategory"],
  ["short note", { kind: "cancel", classDate: TUE, meetingId: 1, reasonCategory: "other", note: "no" }, "note"],
  ["long note", { kind: "cancel", classDate: TUE, meetingId: 1, reasonCategory: "other", note: "x".repeat(301) }, "note"],
  ["substitute without teacher", { kind: "substitute", classDate: TUE, meetingId: 1, replacedTeacherIds: "1", note: "Valid" }, "substituteTeacherId"],
  ["substitute without replaced", { kind: "substitute", classDate: TUE, meetingId: 1, substituteTeacherId: 2, note: "Valid" }, "replacedTeacherIds"],
  ["make-up end before start", { kind: "makeup", classDate: TUE, teachingGroupId: 21, startTime: "10:00", endTime: "09:00", roomIds: "11", teacherIds: "1", note: "Valid" }, "endTime"],
  ["make-up off step", { kind: "makeup", classDate: TUE, teachingGroupId: 21, startTime: "10:02", endTime: "11:00", roomIds: "11", teacherIds: "1", note: "Valid" }, "startTime"],
  ["make-up no room", { kind: "makeup", classDate: TUE, teachingGroupId: 21, startTime: "10:00", endTime: "11:00", teacherIds: "1", note: "Valid" }, "roomIds"],
  ["stand-alone make-up without reason", { kind: "makeup", classDate: TUE, teachingGroupId: 21, startTime: "10:00", endTime: "11:00", roomIds: "11", teacherIds: "1" }, "note"],
] as const) {
  const parsed = parseChange(raw as Record<string, unknown>);
  assert.equal(parsed.ok, false, label);
  if (!parsed.ok) assert.ok(field in parsed.errors, `${label}: ${JSON.stringify(parsed.errors)}`);
}
const linked = parseChange({ kind: "makeup", classDate: TUE, teachingGroupId: "22", startTime: "14:00", endTime: "15:15", roomIds: ["11"], teacherIds: ["2"], replacesChangeId: String(c1.id), confirmations: ["classHours", "bogus"] });
assert.ok(linked.ok && linked.value.kind === "makeup" && linked.value.note === null && linked.value.replacesChangeId === c1.id, "linked make-up needs no reason");
assert.deepEqual(linked.ok && linked.confirmations, ["classHours"], "unknown confirmations are dropped");

// Refusals.
ctx = ctxWith([c1, sub, mk]);
day = scheduleOn(ctx, TUE);
assert.match(cancelRefusal(day, 2)!.message, /already cancelled/);
assert.match(cancelRefusal(day, 3)!.message, /substitute/);
assert.match(cancelRefusal(day, 99)!.message, /not scheduled/);
assert.equal(cancelRefusal(day, 1), null);
assert.match(cancelRefusal(scheduleOn(ctxWith([c2], [moved, m2, m3]), TUE), 1)!.message, /needs review/);
const subInput = (values: Partial<{ meetingId: number; substituteTeacherId: number; replacedTeacherIds: number[] }>) =>
  ({ kind: "substitute" as const, classDate: TUE, meetingId: 1, substituteTeacherId: 3, replacedTeacherIds: [1], note: "Valid", ...values });
assert.equal(substituteRefusal(ctx, day, subInput({})), null);
assert.match(substituteRefusal(ctx, day, subInput({ meetingId: 2 }))!.message, /cancelled/);
assert.match(substituteRefusal(ctx, day, subInput({ meetingId: 3, replacedTeacherIds: [3] }))!.message, /already has a substitute/);
assert.equal(substituteRefusal(ctx, day, subInput({ replacedTeacherIds: [2] }))?.field, "replacedTeacherIds");
assert.equal(substituteRefusal(ctx, day, subInput({ substituteTeacherId: 1 }))?.field, "substituteTeacherId", "already teaching it");
assert.equal(substituteRefusal(ctx, day, subInput({ substituteTeacherId: 4 }))?.field, "substituteTeacherId", "inactive");
const mkInput = (values: Partial<{ teachingGroupId: number; replacesChangeId: number | null }>) =>
  ({ kind: "makeup" as const, classDate: NEXT_TUE, teachingGroupId: 22, startMinutes: 840, endMinutes: 915, roomIds: [11], teacherIds: [2], replacesChangeId: null, note: "Valid", ...values });
assert.equal(makeupRefusal(ctx, mkInput({})), null);
assert.equal(makeupRefusal(ctx, mkInput({ teachingGroupId: 99 }))?.field, "teachingGroupId");
assert.match(makeupRefusal(ctx, mkInput({ replacesChangeId: c1.id }))!.message, /already has a make-up/);
assert.equal(makeupRefusal(ctx, mkInput({ replacesChangeId: sub.id }))?.field, "replacesChangeId", "not a cancellation");
assert.equal(makeupRefusal(ctxWith([c1]), mkInput({ teachingGroupId: 21, replacesChangeId: c1.id }))?.field, "replacesChangeId", "another group's cancellation");
assert.equal(makeupRefusal(ctxWith([c1]), mkInput({ replacesChangeId: c1.id })), null);
assert.equal(withdrawRefusal(c1), null); assert.match(withdrawRefusal(gone)!, /already withdrawn/); assert.match(withdrawRefusal(undefined)!, /not part/);

// AC-03 checks: a cancelled class frees its teacher, room and batch.
const place = (values: Partial<{ teachingGroupId: number; startMinutes: number; endMinutes: number; roomIds: number[]; teacherIds: number[]; classDate: string }>) =>
  ({ classDate: TUE, teachingGroupId: 22, startMinutes: 630, endMinutes: 705, roomIds: [12], teacherIds: [2], ...values });
const base = ctxWith([]);
const plain = scheduleOn(base, TUE);
const codes = (items: ReturnType<typeof checkMakeup>) => items.filter(i => i.level !== "clear" && i.level !== "info").map(i => i.code).sort();
assert.deepEqual(codes(checkMakeup(base, plain, env, place({}))), ["batch_overlap", "room_overlap", "teacher_overlap"], "clashes with its own routine class");
const freed = ctxWith([cancel(m2, TUE)]);
assert.deepEqual(codes(checkMakeup(freed, scheduleOn(freed, TUE), env, place({}))), [], "the cancelled slot is free");
assert.deepEqual(codes(checkMakeup(base, plain, env, place({ teachingGroupId: 21, teacherIds: [3], roomIds: [11], startMinutes: 540, endMinutes: 600 }))), ["batch_overlap", "room_overlap"]);
// Co-taught lab: NHR (3) is busy 10:30–11:45; ARH too.
assert.deepEqual(codes(checkMakeup(base, plain, env, place({ teachingGroupId: 21, teacherIds: [3], roomIds: [11], startMinutes: 660, endMinutes: 720 }))), ["teacher_overlap"]);
assert.deepEqual(codes(checkMakeup(base, plain, env, place({ teachingGroupId: 21, teacherIds: [4], roomIds: [14], startMinutes: 900, endMinutes: 960 }))), ["room_inactive", "teacher_inactive"]);
// Maintenance and verified room reservation on that date/weekday.
const envMaint: PlacementEnv = { ...env, maintenance: [{ id: 1, roomId: 11, revision: 1, cancelled: false, startDate: "2027-01-01", endDate: "2027-01-31", weekdays: [3], startMinutes: 900, endMinutes: 960, reason: "Painting" }] };
assert.deepEqual(codes(checkMakeup(base, plain, envMaint, place({ teachingGroupId: 21, teacherIds: [1], roomIds: [11], startMinutes: 900, endMinutes: 975 }))), ["room_maintenance"]);
const external = { id: 5, kind: "room_reservation", completenessLevel: "A", counterpartDepartment: "EEE", teacherId: null, teacherShortCode: null, teacherName: null, roomId: 11,
  roomCode: "R-302", courseLabel: null, audienceLabel: null, dayOfWeek: 3, startMinutes: 900, endMinutes: 960, credits: null, verificationStatus: "verified", source: null,
  lastVerifiedAt: null, notes: null, effectiveFrom: "2027-01-15", effectiveTo: null };
const envExt: PlacementEnv = { ...env, externals: [external] };
const p15 = place({ teachingGroupId: 21, teacherIds: [1], roomIds: [11], startMinutes: 900, endMinutes: 975 });
assert.deepEqual(codes(checkMakeup(base, plain, envExt, p15)), [], "external reservation not yet in effect");
assert.deepEqual(codes(checkMakeup(base, scheduleOn(base, NEXT_TUE), envExt, { ...p15, classDate: NEXT_TUE })), ["room_external"]);
assert.deepEqual(codes(checkMakeup(base, plain, { ...env, externals: [{ ...external, kind: "teaching", teacherId: 1, roomId: null, effectiveFrom: null }] }, p15)), ["teacher_external"]);
// Confirmations: break, outside hours, closure, room fit, past date.
const lunch = checkMakeup(base, plain, env, place({ teachingGroupId: 21, teacherIds: [1], roomIds: [11], startMinutes: 750, endMinutes: 810 }));
assert.deepEqual(blockers(lunch), []); assert.deepEqual(neededConfirmations(lunch), ["classHours"]);
assert.match(lunch.find(i => i.code === "class_hours")!.message, /Lunch/);
assert.deepEqual(neededConfirmations(checkMakeup(base, plain, env, place({ teachingGroupId: 21, teacherIds: [1], roomIds: [11], startMinutes: 1020, endMinutes: 1080 }))), ["classHours"]);
assert.deepEqual(missingConfirmations(lunch, ["classHours"]), []); assert.deepEqual(missingConfirmations(lunch, []), ["classHours"]);
const closedDay = scheduleOn(base, "2027-01-26");
assert.deepEqual(neededConfirmations(checkMakeup(base, closedDay, env, place({ classDate: "2027-01-26", teachingGroupId: 21, teacherIds: [1], roomIds: [11], startMinutes: 900, endMinutes: 960 }))), ["holdAnyway"]);
assert.deepEqual(blockers(checkMakeup(base, closedDay, env, place({ classDate: "2027-01-26", teacherIds: [2], roomIds: [12] }))), [], "closed classes do not occupy");
const small = checkMakeup(base, plain, env, place({ teachingGroupId: 21, teacherIds: [1], roomIds: [12], startMinutes: 900, endMinutes: 960 }));
assert.deepEqual(neededConfirmations(small), ["roomFit"], "30 students in 20 seats");
const unknown = checkMakeup(base, plain, env, place({ teachingGroupId: 23, teacherIds: [1], roomIds: [11], startMinutes: 900, endMinutes: 960 }));
assert.ok(unknown.some(i => i.code === "size_unknown" && i.level === "info"));
assert.deepEqual(neededConfirmations(checkMakeup(base, scheduleOn(base, "2027-01-05"), env, place({ classDate: "2027-01-05", teachingGroupId: 21, teacherIds: [1], roomIds: [11], startMinutes: 900, endMinutes: 960 }))).sort(), ["holdAnyway", "pastDate"], "past and before teaching dates");
assert.deepEqual(codes(checkMakeup(base, scheduleOn(base, "2027-05-04"), env, place({ classDate: "2027-05-04" }))).includes("outside_term"), true);
// Substitute checks.
assert.deepEqual(blockers(checkSubstitute(base, plain, env, plain.entries[0], 3)), [], "NHR free at 09:00");
assert.deepEqual(blockers(checkSubstitute(base, plain, env, plain.entries[0], 2)), [], "MKS free at 09:00");
assert.deepEqual(blockers(checkSubstitute(base, plain, env, plain.entries[1], 3)).map(i => i.code), ["teacher_overlap"], "NHR teaches the lab at 10:30");

console.log("RUT-05A class change rules: schedule for a date (routine, closures, cancel, substitute, make-up), Needs review, teacher views, parsing, refusals and placement checks pass.");

// ---------------------------------------------------------------------------
// RUT-05B: availability (AC-01), make-up slots (AC-02) and notices (AC-04)
// ---------------------------------------------------------------------------

// AC-01 teachers: busy reasons, ignore keys, tiers, order and neighbours.
let found = availabilityAt(base, plain, env, { classDate: TUE, startMinutes: 630, endMinutes: 705, teachingGroupId: 22 });
assert.deepEqual(found.teachers.map(t => [t.teacher.shortCode, t.status]), [["ARH", "busy"], ["MKS", "busy"], ["NHR", "busy"]], "everyone teaches at 10:30; inactive OLD is not listed");
assert.match(found.teachers[1].reason!, /MKS is teaching CSE 22/);
found = availabilityAt(base, plain, env, { classDate: TUE, startMinutes: 630, endMinutes: 705, teachingGroupId: 22, ignoreKeys: ["r2"] });
assert.deepEqual(found.teachers.filter(t => t.status === "free").map(t => [t.teacher.shortCode, t.tier]), [["MKS", "assigned"]], "the class itself does not make its teacher busy");
const sameCourse: GroupInfo = { ...groups[1], id: 24, audiences: [audience(103, "24")], teacherIds: [3] };
const tiered: ScheduleContext = { ...base, groups: [...groups, sameCourse] };
found = availabilityAt(tiered, scheduleOn(tiered, TUE), env, { classDate: TUE, startMinutes: 840, endMinutes: 900, teachingGroupId: 22 });
assert.deepEqual(found.teachers.map(t => [t.teacher.shortCode, t.status, t.tier, t.classesThatDay]),
  [["MKS", "free", "assigned", 1], ["NHR", "free", "course", 1], ["ARH", "free", "other", 2]], "assigned, then same course, then others");
assert.deepEqual(found.teachers[2].before, { courseCode: "CSE 23", startMinutes: 630, endMinutes: 705 }); assert.equal(found.teachers[2].after, null);
found = availabilityAt(base, plain, env, { classDate: TUE, startMinutes: 480, endMinutes: 540 });
assert.deepEqual(found.teachers.map(t => [t.teacher.shortCode, t.classesThatDay]), [["MKS", 1], ["NHR", 1], ["ARH", 2]], "without a group: fewer classes first");
assert.deepEqual(found.teachers[2].after, { courseCode: "CSE 21", startMinutes: 540, endMinutes: 615 });
// A cancellation frees its teacher and room; a make-up and a substitute occupy theirs.
const changed = ctxWith([c1, sub, mk]);
found = availabilityAt(changed, scheduleOn(changed, TUE), env, { classDate: TUE, startMinutes: 630, endMinutes: 705 });
assert.deepEqual(found.teachers.map(t => [t.teacher.shortCode, t.status]), [["ARH", "free"], ["MKS", "busy"], ["NHR", "busy"]], "ARH covered, MKS substitutes");
assert.equal(found.rooms.find(r => r.room.code === "R-405")?.status, "free", "the cancelled class frees R-405");
found = availabilityAt(changed, scheduleOn(changed, TUE), env, { classDate: TUE, startMinutes: 840, endMinutes: 900 });
assert.equal(found.rooms.find(r => r.room.code === "R-302")?.status, "unavailable", "the make-up books R-302");
assert.equal(found.teachers.find(t => t.teacher.shortCode === "MKS")?.status, "busy");
// AC-01 rooms: verdicts, order, filters, maintenance and external reservations.
found = availabilityAt(base, plain, env, { classDate: TUE, startMinutes: 540, endMinutes: 615, teachingGroupId: 21 });
assert.deepEqual(found.rooms.map(r => [r.room.code, r.status]), [["LAB-2", "free"], ["R-405", "confirm"], ["R-302", "unavailable"]], "inactive R-999 is not listed");
assert.match(found.rooms[1].reason!, /exceeds 20 seats/);
found = availabilityAt(base, plain, env, { classDate: TUE, startMinutes: 900, endMinutes: 960, seats: 25 });
assert.deepEqual(found.rooms.map(r => r.room.code), ["LAB-2", "R-302"], "seat filter without a group; smallest adequate room first");
assert.deepEqual(availabilityAt(base, plain, env, { classDate: TUE, startMinutes: 900, endMinutes: 960, capability: "computer" }).rooms.map(r => r.room.code), ["LAB-2"]);
assert.match(availabilityAt(base, plain, envMaint, { classDate: TUE, startMinutes: 900, endMinutes: 960 }).rooms.find(r => r.room.code === "R-302")!.reason!, /maintenance .*Painting/);
assert.equal(availabilityAt(base, plain, envMaint, { classDate: TUE, startMinutes: 900, endMinutes: 960 }).rooms.find(r => r.room.code === "R-302")?.status, "unavailable", "maintenance");
assert.equal(availabilityAt(base, scheduleOn(base, NEXT_TUE), envExt, { classDate: NEXT_TUE, startMinutes: 900, endMinutes: 960 }).rooms.find(r => r.room.code === "R-302")?.status, "unavailable", "verified reservation");
// Dates.
found = availabilityAt(base, scheduleOn(base, "2027-05-04"), env, { classDate: "2027-05-04", startMinutes: 540, endMinutes: 600 });
assert.equal(found.outsideTerm, true); assert.deepEqual([found.teachers, found.rooms], [[], []]);
found = availabilityAt(base, closedDay, env, { classDate: "2027-01-26", startMinutes: 540, endMinutes: 600 });
assert.match(found.closure!, /Synthetic Day/); assert.ok(found.teachers.every(t => t.status === "free"), "closed classes do not occupy");

// AC-01 parity: whatever search reports free passes the matching save-check item, at every quarter hour.
for (const [c, d] of [[base, plain], [changed, scheduleOn(changed, TUE)]] as const) {
  for (let start = 480; start + 60 <= 1020; start += 15) {
    for (const groupId of [21, 22, 23]) {
      const result = availabilityAt(c, d, envMaint, { classDate: TUE, startMinutes: start, endMinutes: start + 60, teachingGroupId: groupId });
      for (const t of result.teachers) {
        const item = checkMakeup(c, d, envMaint, place({ teachingGroupId: groupId, startMinutes: start, endMinutes: start + 60, teacherIds: [t.teacher.id], roomIds: [11] }))
          .find(i => i.code.startsWith("teacher_"))!;
        assert.equal(item.level === "clear", t.status === "free", `teacher ${t.teacher.shortCode} at ${start}`);
      }
      for (const r of result.rooms) {
        const item = checkMakeup(c, d, envMaint, place({ teachingGroupId: groupId, startMinutes: start, endMinutes: start + 60, teacherIds: [1], roomIds: [r.room.id] }))
          .find(i => i.code.startsWith("room_"))!;
        assert.equal(item.level, r.status === "free" ? "clear" : r.status === "confirm" ? "confirm" : "blocker", `room ${r.room.code} at ${start}`);
      }
    }
  }
}

// AC-02 make-up slots. Without periods: 30-minute steps inside class hours.
let slots = makeupSlots(base, plain, env, { classDate: TUE, teachingGroupId: 22, durationMinutes: 75 });
const overlapsAny = (s: { startMinutes: number; endMinutes: number }, a: number, b: number) => s.startMinutes < b && a < s.endMinutes;
assert.ok(slots.slots.length > 0 && slots.slots.every(s => s.startMinutes % 30 === 0 && s.startMinutes >= 480 && s.endMinutes <= 1020));
assert.ok(slots.slots.every(s => !overlapsAny(s, 630, 705) && !overlapsAny(s, 780, 840)), "no batch clash and no lunch");
assert.match(slots.skipped.find(s => s.startMinutes === 630)!.reason, /HSC 23 has CSE 22/);
assert.match(slots.skipped.find(s => s.startMinutes === 750)!.reason, /Lunch/);
assert.deepEqual(slots.slots[0], { startMinutes: 480, endMinutes: 555, freeTeachers: [teachers[1]], assignedCount: 1, freeRooms: 2,
  bestRoom: rooms[1], bestNeedsConfirmation: false, complete: true }, "R-405 seats 18; R-302 is booked from 09:00");
// A start where the batch is free but its only teacher is busy is listed last as incomplete.
slots = makeupSlots(base, plain, env, { classDate: TUE, teachingGroupId: 21, durationMinutes: 60 });
const busySlot = slots.slots.find(s => s.startMinutes === 630)!;
assert.equal(busySlot.complete, false); assert.deepEqual(busySlot.freeTeachers, []);
assert.ok(slots.slots.findIndex(s => !s.complete) > slots.slots.findLastIndex(s => s.complete), "complete starts first");
// With periods: only period starts.
const periodGrid: TimeGrid = { ...grid, patterns: [{ ...grid.patterns[0], periods: [{ start: 540, end: 615 }, { start: 630, end: 705 }, { start: 840, end: 915 }] }] };
slots = makeupSlots(base, plain, { ...env, timeGrid: periodGrid }, { classDate: TUE, teachingGroupId: 22, durationMinutes: 75 });
assert.deepEqual(slots.slots.map(s => s.startMinutes), [540, 840]); assert.deepEqual(slots.skipped.map(s => s.startMinutes), [630]);
assert.match(makeupSlots(base, scheduleOn(base, "2027-05-04"), env, { classDate: "2027-05-04", teachingGroupId: 22, durationMinutes: 75 }).message!, /within Spring 2027/);
assert.match(makeupSlots(base, plain, env, { classDate: TUE, teachingGroupId: 99, durationMinutes: 75 }).message!, /class group/);
assert.match(makeupSlots(base, closedDay, env, { classDate: "2027-01-26", teachingGroupId: 22, durationMinutes: 75 }).closure!, /Synthetic Day/);
assert.equal(parseLength("75"), 75); assert.equal(parseLength("25"), null); assert.equal(parseLength("245"), null); assert.equal(parseLength("77"), null);
assert.equal(defaultLength(base, 22, null), 75);
assert.equal(defaultLength(ctxWith([change({ kind: "cancel", classDate: TUE, teachingGroupId: 22, startMinutes: 600, endMinutes: 690 })]), 22, nextId - 1), 90);
assert.equal(defaultLength(base, 99, null), 75, "no routine class: 75 minutes");

// AC-04 notices: same rows for screen, print and CSV; notes, withdrawn and Needs review left out.
const noticeCtx = ctxWith([c1, sub, mk, c2, gone], [moved, m2, m3]);
const q = (values: Partial<NoticeQuery>): NoticeQuery => ({ from: TUE, to: TUE, batchId: null, teacherId: null, pagePerBatch: false, ...values });
let notice = noticeRows(noticeCtx, q({}));
assert.deepEqual(notice.rows.map(r => [r.kind, r.courseCode, r.batch]), [["substitute", "CSE 23", "DIP 14"], ["cancel", "CSE 22", "HSC 23"], ["makeup", "CSE 22", "HSC 23"]], "by date, then batch, then time");
assert.equal(notice.rows[0].now, "Taught by MKS");
assert.match(notice.rows[1].now, /^Not held · make-up Tue 12 Jan /); assert.equal(notice.rows[1].reason, "Teacher unavailable");
assert.match(notice.rows[2].routine, /^Replaces Tue 12 Jan /); assert.match(notice.rows[2].now, /R-302 · MKS$/);
assert.ok(notice.rows.every(r => !JSON.stringify(r).includes("Exam duty") && !JSON.stringify(r).includes("Synthetic note")), "notes never appear");
assert.equal(notice.needsReview, 1); assert.equal(notice.changeCount, 3); assert.equal(notice.latestChangeId, Math.max(c1.id, sub.id, mk.id));
notice = noticeRows(noticeCtx, q({ batchId: 101 }));
assert.deepEqual(notice.rows.map(r => r.kind), ["cancel", "makeup"]); assert.equal(notice.needsReview, 0, "the review change is another batch");
notice = noticeRows(noticeCtx, q({ teacherId: 1 }));
assert.deepEqual(notice.rows.map(r => r.kind), ["substitute"], "ARH is the covered teacher"); assert.equal(notice.needsReview, 1);
notice = noticeRows(noticeCtx, q({ from: "2027-01-13", to: "2027-01-18" }));
assert.deepEqual([notice.rows, notice.changeCount, notice.latestChangeId], [[], 0, null], "empty range");
const twoDays = ctxWith([c1, cancel(m1, NEXT_TUE)]);
assert.deepEqual(noticeRows(twoDays, q({ to: NEXT_TUE })).rows.map(r => [r.date, r.batch]), [[TUE, "HSC 23"], [NEXT_TUE, "HSC 22"]], "by date, then batch");
assert.deepEqual(noticeRows(twoDays, q({ to: NEXT_TUE, pagePerBatch: true })).rows.map(r => [r.date, r.batch]), [[NEXT_TUE, "HSC 22"], [TUE, "HSC 23"]], "by batch for one page per batch");
const csv = noticeCsvRows(noticeRows(noticeCtx, q({})));
assert.equal(csv.length, 3); assert.equal(csv[0].length, NOTICE_CSV_HEADERS.length); assert.deepEqual(csv[1].slice(0, 3), [TUE, "Tue", "Cancelled"]);
// Notice query parsing.
assert.deepEqual(parseNoticeQuery({}, term, TUE), { ok: true, value: { from: TUE, to: TUE, batchId: null, teacherId: null, pagePerBatch: false } });
assert.deepEqual(parseNoticeQuery({ from: TUE, to: "2027-01-25", batch: "101", pages: "batch" }, term, TUE), { ok: true, value: { from: TUE, to: "2027-01-25", batchId: 101, teacherId: null, pagePerBatch: true } });
for (const [label, raw, field] of [
  ["15 days", { from: TUE, to: "2027-01-26" }, "to"],
  ["reversed", { from: TUE, to: "2027-01-11" }, "to"],
  ["outside term", { from: "2027-04-28", to: "2027-05-02" }, "from"],
  ["bad date", { from: "2027-02-30" }, "from"],
  ["both filters", { batch: "101", teacher: "1" }, "teacher"],
  ["bad batch", { batch: "x" }, "batch"],
] as const) {
  const parsed = parseNoticeQuery(raw, term, TUE);
  assert.ok(!parsed.ok && field in parsed.errors, `${label}: ${JSON.stringify(parsed)}`);
}

console.log("RUT-05B search rules: free teachers and rooms with reasons and order, parity with the save checks, make-up slots and change notices pass.");

// RUT-05B D-6: which make-ups and covered classes can be recorded as extra load.
{
  const claimCtx = ctxWith([c1, sub, mk, gone]);
  const after = "2027-01-13";
  const okMk = claimableChange(claimCtx, mk.id, 2, after, false);
  assert.ok(okMk.ok && okMk.role === "makeup" && okMk.entry.startMinutes === 840 && okMk.entry.teachingGroupId === 22, "make-up teacher can claim");
  const okSub = claimableChange(claimCtx, sub.id, 2, after, false);
  assert.ok(okSub.ok && okSub.role === "covering" && okSub.entry.teachingGroupId === 23, "substitute can claim the covered class");
  assert.ok(claimableChange(claimCtx, mk.id, 2, TUE, false).ok, "claimable on the class date itself");
  // AUDIT-01 M4: a class recorded by hand at the make-up's time counts as recorded, so it is not offered again.
  const byHand = { classChangeId: null, classDate: TUE, startMinutes: mk.startMinutes + 10, endMinutes: mk.endMinutes + 10 };
  assert.ok(!claimableChange(claimCtx, mk.id, 2, after, [byHand]).ok);
  assert.ok(claimableChange(claimCtx, mk.id, 2, after, [{ ...byHand, classDate: NEXT_TUE }, { ...byHand, startMinutes: mk.endMinutes, endMinutes: mk.endMinutes + 60 }]).ok);
  const reason = (id: number, teacherId: number, today = after, recorded = false, c = claimCtx) => { const r = claimableChange(c, id, teacherId, today, recorded); return r.ok ? null : r.reason; };
  assert.equal(reason(mk.id, 2, "2027-01-11"), "Available after the class date.");
  assert.equal(reason(c1.id, 2), "A cancelled class cannot be recorded as extra load.");
  assert.equal(reason(gone.id, 1), "This class change was withdrawn.");
  assert.equal(reason(9999, 2), "That class change is not part of this term.");
  assert.equal(reason(mk.id, 1), "This teacher did not teach this make-up.");
  assert.equal(reason(sub.id, 3), "This teacher did not cover this class.", "the co-teacher who stayed did not cover");
  assert.equal(reason(sub.id, 1), "This teacher did not cover this class.", "the replaced teacher cannot claim");
  assert.equal(reason(mk.id, 2, after, true), "Recorded as extra load.");
  const movedLab = { ...m3, startMinutes: 720, endMinutes: 795 };
  assert.match(reason(sub.id, 2, after, false, ctxWith([c1, sub, mk], [m1, m2, movedLab])) ?? "", /needs review/, "a substitute left behind by a routine change cannot be claimed");
  // AUDIT-02 D1: a holiday added after the substitute was recorded. Nobody taught the class, so it is neither offered nor payable.
  const closedLater: ScheduleContext = { ...claimCtx, calendarEntries: [{ ...holiday, startDate: TUE, endDate: TUE }] };
  assert.match(reason(sub.id, 2, after, false, closedLater) ?? "", /no classes on this date \(Synthetic Day\)/, "a covered class on a closed day cannot be claimed");
  assert.ok(claimableChange(closedLater, mk.id, 2, after, false).ok, "a make-up is held on purpose, also on a closed day");
  assert.deepEqual(pastTeacherChanges(closedLater, 2, after).map(c => [c.kind, c.entry.closed]).sort(), [["covering", "Synthetic Day"], ["makeup", null]], "the row stays, so that it can say why");
  const closedNotice = noticeRows(closedLater, q({}));
  assert.equal(closedNotice.rows.find(r => r.kind === "substitute")?.now, "Not held · Synthetic Day");
  // Past 14 days for My routine: newest first, only make-ups taught and classes covered.
  const lateMk = change({ kind: "makeup", classDate: NEXT_TUE, teachingGroupId: 22, startMinutes: 840, endMinutes: 915, roomIds: [11], teacherIds: [2], replacesChangeId: null, note: "Extra revision" });
  const pastCtx = ctxWith([c1, sub, mk, lateMk]);
  const past = pastTeacherChanges(pastCtx, 2, "2027-01-20");
  assert.equal(past[0].date, NEXT_TUE, "newest first");
  assert.deepEqual(past.filter(c => c.date === TUE).map(c => c.kind).sort(), ["covering", "makeup"]);
  assert.ok(past.every(c => c.kind === "makeup" || c.kind === "covering"), "no cancelled or covered-for entries");
  assert.deepEqual(pastTeacherChanges(pastCtx, 1, "2027-01-20").map(c => c.kind), [], "the replaced teacher has nothing to claim");
  assert.equal(pastTeacherChanges(pastCtx, 2, "2027-02-10").length, 0, "older than 14 days drops off");
  assert.equal(pastTeacherChanges(pastCtx, 2, "2027-01-26").map(c => c.date).join(), NEXT_TUE, "window is today and the 13 days before");
  assert.equal(pastTeacherChanges(pastCtx, 2, "2027-01-25").filter(c => c.date === TUE).length, 2, "13 days back is still inside");
}

console.log("RUT-05B extra-load links: make-up and covered classes claimable only after the date, by the teacher who taught them, once, and not when needing review; past 14 days list passes.");
