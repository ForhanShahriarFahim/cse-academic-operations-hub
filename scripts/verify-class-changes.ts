/** RUT-05A database-free rules: schedule for a date, Needs review, parsing, refusals and placement checks (AC-01–AC-03, AC-05). */
import assert from "node:assert/strict";
import {
  blockers, cancelRefusal, checkMakeup, checkSubstitute, copyOf, makeupRefusal, missingConfirmations, neededConfirmations, parseChange, parseClock,
  scheduleOn, substituteRefusal, teacherChanges, teacherDay, upcomingChanges, withdrawRefusal,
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
