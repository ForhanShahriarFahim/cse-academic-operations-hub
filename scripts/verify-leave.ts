/** LEAVE-01A database-free rules: counting, balances, lifecycle, privacy, affected classes, availability and who is away (AC-01–AC-03, AC-05–AC-08). */
import assert from "node:assert/strict";
import {
  addDays, affectedClasses, allowanceFor, audienceFor, awayCell, awayOn, balanceFor, balanceWarning, cancelNeedsReason, commandRefusal, countLeaveDays, countText,
  linkRefusal, overlapping, parseApplication, parseAwayQuery, parseComment, parseType, requestsOverlap, spansOf, uncoveredText, viewFor,
  type LeaveActor, type LeaveAudience, type LeaveRequest, type LeaveType, type LeaveView, type TermCalendar,
} from "../src/lib/leave";
import { leaveAt, spanCovers } from "../src/lib/leave-span";
import { ATTACH_MAX_BYTES, ATTACH_NAME_MAX, attachRefusal, checkFile, cleanFileName, detachRefusal, formatBytes, seesAttachments, sniffType, submissionRefusal } from "../src/lib/leave-files";
import { agendaDays, leaveCalendar, leaveWords, monthBounds, monthLabel, monthWeeks, parseMonth, satIndex, shiftMonth, teacherWeek, uncoveredRange, weekStartOf, type CalendarCell } from "../src/lib/leave-calendar";
import { availabilityAt, checkMakeup, checkSubstitute, copyOf, makeupSlots, scheduleOn, type ClassChange, type GroupInfo, type PlacementEnv, type ScheduleContext } from "../src/lib/class-changes";
import type { MeetingView } from "../src/lib/serialize";
import type { CalendarEntry } from "../src/lib/calendar-records";
import type { TimeGrid } from "../src/lib/time-grid";

// ---------------------------------------------------------------------------
// Fixtures (synthetic). 2027-01-12 is a Tuesday (weekday 3).
// ---------------------------------------------------------------------------
const TUE = "2027-01-12";
const teacher = (id: number, code: string, status = "active") => ({ id, shortCode: code, fullName: `Teacher ${code}`, status });
const teachers = [teacher(1, "ARH"), teacher(2, "MKS"), teacher(3, "NHR"), teacher(4, "OLD", "inactive"), teacher(5, "LVE", "on_leave")];
const rooms = [{ id: 11, code: "R-302", building: "S", roomType: "classroom", capabilities: ["theory"], capacity: 40, isActive: true },
  { id: 12, code: "R-405", building: "S", roomType: "classroom", capabilities: ["theory"], capacity: 40, isActive: true }];
function meeting(id: number, group: number, day: number, start: number, end: number, teacherIds: number[], roomIds: number[], batch = 100): MeetingView {
  return {
    id, teachingGroupId: group, dayOfWeek: day, startMinutes: start, endMinutes: end, courseCode: `CSE ${group}`, courseTitle: `Course ${group}`, courseType: "theory",
    courseCredits: 3, requiredRoomCapability: null, owningDepartmentCode: "CSE", deliveryMode: "in_person", isException: false, exceptionNote: null,
    customTimeLabel: null, highlightColor: null, pendingReconciliation: false,
    teachers: teacherIds.map(t => ({ id: t, shortCode: teachers.find(x => x.id === t)!.shortCode, fullName: "", homeDepartmentCode: "CSE", designation: null, isExternalCse: false, role: "instructor" })),
    rooms: roomIds.map(r => ({ id: r, code: rooms.find(x => x.id === r)!.code, building: "S", roomType: "classroom", capabilities: ["theory"], capacity: 40 })),
    audiences: [{ batchId: batch, batchLabel: String(batch), stream: "HSC", semester: 3, studentCount: 30 }], externalAudienceLabel: null, externalStudentCount: null,
  };
}
const m1 = meeting(1, 21, 3, 540, 615, [1], [11]);        // Tue 09:00–10:15 ARH
const m2 = meeting(2, 22, 3, 840, 915, [1], [12], 101);   // Tue 14:00–15:15 ARH
const m3 = meeting(3, 23, 3, 540, 615, [2], [12], 102);   // Tue 09:00–10:15 MKS
const groups: GroupInfo[] = [m1, m2, m3].map(m => ({ id: m.teachingGroupId, courseCode: m.courseCode, courseTitle: m.courseTitle, courseType: "theory",
  requiredRoomCapability: null, audiences: m.audiences, externalAudienceLabel: null, externalStudentCount: null, teacherIds: m.teachers.map(t => t.id) }));
const term = { id: 7, name: "Spring 2027", status: "active", startDate: "2027-01-02", endDate: "2027-04-30" };
const holiday: CalendarEntry = { id: 1, kind: "public_holiday", title: "Synthetic Day", startDate: "2027-01-26", endDate: "2027-01-26", regularClasses: null, source: "S", sourceUrl: null };
const exam: CalendarEntry = { id: 2, kind: "midterm", title: "Midterms", startDate: "2027-02-01", endDate: "2027-02-03", regularClasses: "suspended", source: "S", sourceUrl: null };
const calendars: TermCalendar[] = [{ term, entries: [holiday, exam] }];
let changeId = 1;
const change = (v: Partial<ClassChange> & Pick<ClassChange, "kind" | "classDate" | "teachingGroupId" | "startMinutes" | "endMinutes">): ClassChange => ({
  id: changeId++, status: "active", meetingId: null, copy: null, substituteTeacherId: null, replacesChangeId: null, reasonCategory: null, note: "n",
  roomIds: [], teacherIds: [], recordedBy: "C", recordedAt: "2027-01-01T00:00:00Z", withdrawnBy: null, withdrawnAt: null, withdrawReason: null, ...v,
});
const ctxWith = (changes: ClassChange[], leave: LeaveRequest[] = []): ScheduleContext => ({
  routine: { termStart: term.startDate, termEnd: term.endDate, termEffectiveFrom: null, published: null, draft: [m1, m2, m3], draftDates: {} },
  publishedVersion: null, term, teaching: { start: "2027-01-09", end: "2027-04-20" }, calendarEntries: [holiday, exam], changes, groups, teachers, rooms,
  leave: spansOf(leave),
});
const grid: TimeGrid = { patterns: [{ id: 1, name: "HSC", periods: [], breaks: [], updatedAt: null }], dayPlans: [{ id: 1, stream: "HSC", batchId: null, dayOfWeek: 3, patternId: 1, reason: null, updatedAt: null }] };
const env: PlacementEnv = { maintenance: [], externals: [], timeGrid: grid, today: "2027-01-10",
  windows: [{ termId: 7, batchId: null, stream: "HSC", dayOfWeek: 3, startMinutes: 480, endMinutes: 1020 }] };
let reqId = 1;
const req = (v: Partial<LeaveRequest> & Pick<LeaveRequest, "teacherId" | "firstDate" | "lastDate">): LeaveRequest => ({
  id: reqId++, departmentId: 1, typeId: 1, half: null, days: 1, reason: "Private reason", arrangements: "Cover agreed", status: "pending",
  applicantUserId: 100 + v.teacherId, recordedByUserId: 100 + v.teacherId, decidedByUserId: null, decisionComment: null, decidedAt: null,
  cancelReason: null, cancelledByUserId: null, cancelledAt: null, createdAt: "2027-01-01T00:00:00Z", updatedAt: "2027-01-01T00:00:00Z", ...v,
});
const casual: LeaveType = { id: 1, departmentId: 1, name: "Casual", halfDays: true, status: "active", allowances: [{ year: 2026, days: 10 }, { year: 2028, days: 12 }], updatedAt: "x" };
const duty: LeaveType = { id: 2, departmentId: 1, name: "Duty", halfDays: false, status: "active", allowances: [{ year: 2027, days: null }], updatedAt: "x" };
const retired: LeaveType = { id: 3, departmentId: 1, name: "Old", halfDays: false, status: "retired", allowances: [], updatedAt: "x" };
const types = [casual, duty, retired];

// ---------------------------------------------------------------------------
// AC-01: counting days and field rules
// ---------------------------------------------------------------------------
let c = countLeaveDays("2027-01-25", "2027-01-27", null, calendars);
assert.deepEqual([c.days, c.dates, c.holidays.map(h => h.date)], [2, 3, ["2027-01-26"]], "public holiday is not counted");
assert.match(countText(c, null), /^2 days: 3 dates, less 1 holiday \(Tue 26 Jan, Synthetic Day\)$/);
c = countLeaveDays("2027-02-01", "2027-02-03", null, calendars);
assert.equal(c.days, 3, "exam periods and suspensions still count (only holidays are excluded)");
c = countLeaveDays("2026-12-30", "2026-12-31", null, calendars);
assert.deepEqual([c.days, c.uncovered.length], [2, 2], "dates outside every term count");
assert.match(uncoveredText(c)!, /No term calendar covers Wed 30 Dec – Thu 31 Dec; they are counted\./);
assert.equal(countLeaveDays(TUE, TUE, "first", calendars).days, 0.5, "half day counts 0.5");
assert.equal(countLeaveDays("2027-01-26", "2027-01-26", "second", calendars).days, 0, "half day on a holiday counts nothing");
assert.equal(countText(countLeaveDays(TUE, TUE, "first", calendars), "first"), "0.5 day");

const ok = (raw: Record<string, unknown>) => parseApplication({ typeId: 1, firstDate: TUE, lastDate: TUE, reason: "Family event", ...raw }, types);
assert.ok(ok({}).ok);
const errs = (raw: Record<string, unknown>) => { const p = ok(raw); assert.ok(!p.ok); return p.errors; };
assert.match(errs({ lastDate: "2027-01-11" }).lastDate, /before the first date/);
assert.match(errs({ firstDate: "2026-12-30", lastDate: "2027-01-02" }).lastDate, /cross 31 December/);
assert.match(errs({ lastDate: addDays(TUE, 90) }).lastDate, /at most 90 dates/);
assert.ok(ok({ lastDate: addDays(TUE, 89) }).ok, "90 dates allowed");
assert.match(errs({ typeId: 3 }).typeId, /retired/);
assert.match(errs({ typeId: 2, length: "half", half: "first" }).half, /cannot be taken as a half day/);
assert.match(errs({ length: "half", half: "" }).half, /first or second half/);
assert.match(errs({ reason: "ab" }).reason, /3–500/);
assert.match(errs({ reason: "x".repeat(501) }).reason, /3–500/);
assert.match(errs({ arrangements: "x".repeat(301) }).arrangements, /300/);
assert.match(errs({ firstDate: "2027-02-30" }).firstDate, /valid date/);
const half = ok({ length: "half", half: "second", lastDate: "2027-03-01" });
assert.ok(half.ok && half.value.lastDate === TUE && half.value.half === "second", "a half day is one date");

// Overlaps: opposite halves of one date do not overlap; withdrawn/rejected never do.
const a = req({ teacherId: 1, firstDate: TUE, lastDate: TUE, half: "first" });
assert.equal(requestsOverlap(a, { firstDate: TUE, lastDate: TUE, half: "second" }), false);
assert.equal(requestsOverlap(a, { firstDate: TUE, lastDate: TUE, half: null }), true);
assert.equal(overlapping([a], 1, { firstDate: "2027-01-10", lastDate: TUE, half: null })?.id, a.id);
assert.equal(overlapping([{ ...a, status: "withdrawn" }], 1, { firstDate: TUE, lastDate: TUE, half: null }), undefined);
assert.equal(overlapping([a], 2, { firstDate: TUE, lastDate: TUE, half: null }), undefined, "other teachers' leave never overlaps");
assert.equal(overlapping([a], 1, { firstDate: TUE, lastDate: TUE, half: null }, a.id), undefined, "ignores itself");

// Types and allowances (D-1).
assert.equal(allowanceFor(casual, 2025), undefined, "no allowance before the first effective year");
assert.equal(allowanceFor(casual, 2027)?.days, 10, "2026 allowance applies in 2027");
assert.equal(allowanceFor(casual, 2029)?.days, 12, "a later change applies from its year");
const pt = (raw: Record<string, unknown>) => parseType({ name: "Medical", days: "14", year: 2027, ...raw }, types, null, 2027);
assert.ok(pt({}).ok);
assert.ok(pt({ unlimited: "on", days: "" }).ok && (pt({ unlimited: "on", days: "" }) as { value: { days: null } }).value.days === null);
assert.ok(!pt({ days: "0.3" }).ok && !pt({ days: "366" }).ok && !pt({ days: "0" }).ok);
assert.ok(pt({ days: "0.5" }).ok);
assert.ok(!pt({ name: "casual" }).ok, "names are unique, ignoring case");
assert.ok(parseType({ name: "Casual", days: "8", year: 2027 }, types, 1, 2027).ok, "editing keeps its own name");
assert.ok(!pt({ year: 2020 }).ok);

// ---------------------------------------------------------------------------
// AC-02: balances
// ---------------------------------------------------------------------------
const today = "2027-03-01";
const rows = [
  req({ teacherId: 1, firstDate: "2027-01-12", lastDate: "2027-01-13", days: 2, status: "approved" }),
  req({ teacherId: 1, firstDate: "2027-02-28", lastDate: "2027-03-02", days: 3, status: "approved" }),    // started → taken
  req({ teacherId: 1, firstDate: "2027-03-10", lastDate: "2027-03-10", days: 0.5, half: "first", status: "approved" }),
  req({ teacherId: 1, firstDate: "2027-04-01", lastDate: "2027-04-01", days: 1, status: "pending" }),
  req({ teacherId: 1, firstDate: "2027-04-05", lastDate: "2027-04-05", days: 1, status: "rejected" }),
  req({ teacherId: 1, firstDate: "2027-04-06", lastDate: "2027-04-06", days: 1, status: "withdrawn" }),
  req({ teacherId: 1, firstDate: "2027-04-07", lastDate: "2027-04-07", days: 1, status: "cancelled" }),
  req({ teacherId: 1, firstDate: "2026-05-01", lastDate: "2026-05-01", days: 4, status: "approved" }),    // other year
  req({ teacherId: 2, firstDate: "2027-01-12", lastDate: "2027-01-12", days: 1, status: "approved" }),    // other teacher
];
let b = balanceFor(casual, 2027, rows, 1, today);
assert.deepEqual([b.allowance, b.taken, b.upcoming, b.pending, b.remaining], [10, 5, 0.5, 1, 4.5]);
assert.equal(balanceWarning(b, 4.5), null, "exactly the remaining is fine");
assert.equal(balanceWarning(b, 6), "This is 1.5 days more than the remaining 4.5 days.");
b = balanceFor(duty, 2027, [req({ teacherId: 1, typeId: 2, firstDate: TUE, lastDate: TUE, days: 3, status: "approved" })], 1, today);
assert.deepEqual([b.allowance, b.taken, b.remaining], [null, 3, null], "no limit: only days taken");
assert.equal(balanceWarning(b, 100), null);
assert.equal(balanceFor(casual, 2025, rows, 1, today).allowance, undefined, "allowance not set for that year");

// ---------------------------------------------------------------------------
// AC-03: lifecycle and permissions
// ---------------------------------------------------------------------------
const actor = (v: Partial<LeaveActor> & Pick<LeaveActor, "userId">): LeaveActor => ({ teacherId: null, canApply: false, approveDepartments: [], manageDepartments: [], ...v });
const self = actor({ userId: 101, teacherId: 1, canApply: true });
const head = actor({ userId: 200, teacherId: 9, approveDepartments: [1] });
const headSelf = actor({ userId: 201, teacherId: 1, approveDepartments: [1] });
const otherHead = actor({ userId: 202, approveDepartments: [2] });
const admin = actor({ userId: 300, manageDepartments: [1] });
const recorder = actor({ userId: 301, manageDepartments: [1] });
const pending = req({ teacherId: 1, firstDate: "2027-03-10", lastDate: "2027-03-11", recordedByUserId: 301, applicantUserId: null });
assert.equal(commandRefusal(head, pending, "approve", today), null);
assert.equal(commandRefusal(headSelf, pending, "approve", today), "You cannot decide your own leave.", "even when someone else recorded it");
assert.match(commandRefusal(otherHead, pending, "reject", today)!, /cannot decide leave for this teacher/);
assert.match(commandRefusal(admin, pending, "approve", today)!, /cannot decide/, "managers cannot decide without approve_leave");
assert.equal(commandRefusal(recorder, pending, "withdraw", today), null, "the recorder can withdraw");
assert.equal(commandRefusal(self, pending, "withdraw", today), null, "the teacher can withdraw");
assert.match(commandRefusal(head, pending, "withdraw", today)!, /Only the applicant/);
assert.match(commandRefusal(head, { ...pending, status: "approved" }, "approve", today)!, /approved and cannot be decided/);
const approved = { ...pending, status: "approved" as const };
assert.equal(commandRefusal(self, approved, "cancel", today), null, "before it starts the teacher may cancel");
assert.equal(cancelNeedsReason(approved, today), false);
assert.match(commandRefusal(self, approved, "cancel", "2027-03-10")!, /has started/);
assert.equal(commandRefusal(head, approved, "cancel", "2027-03-10"), null, "approvers cancel started leave");
assert.match(commandRefusal(headSelf, approved, "cancel", "2027-03-10")!, /has started/, "not their own");
assert.equal(cancelNeedsReason(approved, "2027-03-10"), true);
assert.match(commandRefusal(self, pending, "cancel", today)!, /Only approved/);
assert.equal(parseComment("", true), undefined, "reject needs a comment");
assert.equal(parseComment("", false), null);
assert.equal(parseComment("ok", false), undefined, "too short when given");
assert.equal(parseComment("  Fine by me  ", false), "Fine by me");

// ---------------------------------------------------------------------------
// AC-05: privacy projection
// ---------------------------------------------------------------------------
const viewer = actor({ userId: 400 });
const coordinator = actor({ userId: 401 });
assert.equal(audienceFor(self, pending, false), "full");
assert.equal(audienceFor(recorder, pending, false), "full");
assert.equal(audienceFor(head, pending, false), "full");
assert.equal(audienceFor(otherHead, pending, false), "public", "approvers of another department see nothing private");
assert.equal(audienceFor(coordinator, pending, true), "coordinator");
assert.equal(audienceFor(viewer, pending, false), "public");
assert.equal(viewFor(pending, "public", "Casual"), null, "pending leave is invisible to others");
assert.equal(viewFor({ ...pending, status: "rejected" }, "coordinator", "Casual"), null, "coordinators see only pending or approved");
const pub = viewFor(approved, "public", "Casual")!;
assert.deepEqual([pub.typeName, pub.reason, pub.arrangements, pub.days, pub.decisionComment], [null, null, null, null, null], "public sees only On leave and dates");
const co = viewFor(pending, "coordinator", "Casual")!;
assert.deepEqual([co.typeName, co.reason, co.arrangements], [null, null, "Cover agreed"], "coordinator sees arrangements, not type or reason");
const full = viewFor({ ...approved, decisionComment: "OK" }, "full", "Casual")!;
assert.deepEqual([full.typeName, full.reason, full.decisionComment], ["Casual", "Private reason", "OK"]);

// ---------------------------------------------------------------------------
// AC-07: approved leave in the free-teacher rule (with RUT-05B parity)
// ---------------------------------------------------------------------------
const morning = req({ teacherId: 2, firstDate: TUE, lastDate: TUE, half: "first", status: "approved" });
const wholeWeek = req({ teacherId: 3, firstDate: "2027-01-11", lastDate: "2027-01-15", status: "approved" });
const pendingLeave = req({ teacherId: 1, firstDate: TUE, lastDate: TUE, status: "pending" });
assert.ok(spanCovers(morning, TUE, { startMinutes: 720, endMinutes: 790 }), "a class across 13:00 touches the first half");
assert.ok(!spanCovers(morning, TUE, { startMinutes: 780, endMinutes: 840 }), "from 13:00 is the second half");
assert.equal(leaveAt(spansOf([morning, wholeWeek, pendingLeave]), 1, TUE, { startMinutes: 0, endMinutes: 1440 }), null, "pending leave does not make anyone busy");
let ctx = ctxWith([], [morning, wholeWeek, pendingLeave]);
let day = scheduleOn(ctx, TUE);
const at = (start: number, end: number) => availabilityAt(ctx, day, env, { classDate: TUE, startMinutes: start, endMinutes: end, teachingGroupId: 21 });
const verdict = (start: number, end: number, code: string) => at(start, end).teachers.find(t => t.teacher.shortCode === code)!;
assert.deepEqual([verdict(660, 720, "MKS").status, verdict(660, 720, "MKS").reason], ["busy", "MKS is on leave."], "morning leave, morning window");
assert.equal(verdict(900, 960, "MKS").status, "free", "morning leave, afternoon window");
assert.deepEqual([verdict(900, 960, "NHR").status, verdict(900, 960, "NHR").reason], ["busy", "NHR is on leave."]);
assert.equal(verdict(660, 720, "ARH").status, "free", "pending leave is not busy");
assert.ok(!at(660, 720).teachers.some(t => t.teacher.shortCode === "LVE"), "manual On leave status still unlisted (D-9)");
// Parity: every verdict agrees with the save check for the same placement.
for (const [start, end] of [[540, 615], [660, 720], [840, 915], [900, 960]] as const) {
  for (const v of at(start, end).teachers) {
    const items = checkMakeup(ctx, day, env, { classDate: TUE, teachingGroupId: 21, startMinutes: start, endMinutes: end, roomIds: [], teacherIds: [v.teacher.id] });
    const teacherItem = items.find(i => i.code.startsWith("teacher_"))!;
    assert.equal(teacherItem.level === "clear", v.status === "free", `parity ${v.teacher.shortCode} ${start}`);
  }
}
const r1 = day.entries.find(e => e.key === "r1")!;
assert.ok(checkSubstitute(ctx, day, env, r1, 3).some(i => i.code === "teacher_on_leave"), "a substitute on leave is refused at save");
assert.ok(checkSubstitute(ctx, day, env, r1, 2).some(i => i.code === "teacher_on_leave"), "MKS morning leave blocks a 09:00 cover");
const slots = makeupSlots(ctx, day, env, { classDate: TUE, teachingGroupId: 23, durationMinutes: 60 });
assert.ok(slots.slots.filter(s => s.startMinutes < 780 && s.startMinutes >= 480).every(s => s.freeTeachers.every(t => t.shortCode !== "MKS")), "slots before 13:00 never count MKS free");

// ---------------------------------------------------------------------------
// AC-06: affected classes and links
// ---------------------------------------------------------------------------
const arh = req({ teacherId: 1, firstDate: "2027-01-11", lastDate: "2027-01-13", status: "approved" });
const cancel1 = change({ kind: "cancel", classDate: TUE, teachingGroupId: 21, meetingId: 1, startMinutes: 540, endMinutes: 615, copy: copyOf(m1, false, null), leaveRequestId: arh.id });
const mk = change({ kind: "makeup", classDate: "2027-01-19", teachingGroupId: 21, startMinutes: 600, endMinutes: 675, roomIds: [11], teacherIds: [1], replacesChangeId: cancel1.id });
const sub2 = change({ kind: "substitute", classDate: TUE, teachingGroupId: 22, meetingId: 2, startMinutes: 840, endMinutes: 915, copy: { ...copyOf(m2, false, null), replacedTeacherIds: [1] }, substituteTeacherId: 3 });
ctx = ctxWith([cancel1, mk, sub2], [arh]);
let aff = affectedClasses(ctx, arh);
assert.deepEqual(aff.rows.map(r => [r.date, r.entry.key, r.arrangement, r.linked]), [[TUE, "r1", "cancelled", true], [TUE, "r2", "substitute", false]]);
assert.match(aff.rows[0].label, /make-up Tue 19 Jan/);
assert.equal(aff.rows[1].label, "Substitute: NHR");
assert.deepEqual([aff.toArrange, aff.arranged], [2, 2]);
ctx = ctxWith([], [arh]);
aff = affectedClasses(ctx, { ...arh, half: "second", firstDate: TUE, lastDate: TUE });
assert.deepEqual(aff.rows.map(r => [r.entry.key, r.arrangement]), [["r2", "not_arranged"]], "second half lists only the afternoon class");
aff = affectedClasses(ctxWith([]), req({ teacherId: 1, firstDate: "2027-01-26", lastDate: "2027-01-26" }));
assert.deepEqual(aff.rows.map(r => r.arrangement), ["closed", "closed"], "holiday classes are already closed");
assert.equal(aff.toArrange, 0);
aff = affectedClasses(ctxWith([]), req({ teacherId: 1, firstDate: "2027-04-27", lastDate: "2027-05-04" }));
assert.equal(aff.outsideTerm.length, 4, "dates after the term are reported, not scheduled");
// Links.
day = scheduleOn(ctxWith([]), TUE);
const e1 = day.entries.find(e => e.key === "r1")!, e3 = day.entries.find(e => e.key === "r3")!;
assert.equal(linkRefusal(arh, e1, TUE), null);
assert.match(linkRefusal(arh, e3, TUE)!, /does not teach/);
assert.match(linkRefusal(arh, e1, "2027-01-19")!, /does not cover this date/);
assert.match(linkRefusal({ ...arh, status: "withdrawn" }, e1, TUE)!, /no longer pending or approved/);
assert.match(linkRefusal({ ...arh, half: "second", firstDate: TUE, lastDate: TUE }, e1, TUE)!, /class's time/);
assert.match(linkRefusal(undefined, e1, TUE)!, /does not exist/);

// ---------------------------------------------------------------------------
// AC-08: who is away
// ---------------------------------------------------------------------------
ctx = ctxWith([sub2], [morning, wholeWeek]);
const away = awayOn(ctx, ctx.leave!, TUE);
assert.deepEqual(away.onLeave.map(p => p.teacher.shortCode), ["MKS", "NHR"]);
assert.deepEqual(away.teaching.map(p => [p.teacher.shortCode, p.classes.map(c => c.entry.key)]), [["ARH", ["r1"]]], "ARH's afternoon class is covered by NHR, so only r1");
assert.deepEqual(away.free.map(p => p.teacher.shortCode), ["LVE"], "inactive teachers are not listed; manual On leave is");
const mks = away.onLeave[0];
assert.deepEqual([mks.leave?.half, mks.classes.map(c => c.entry.key)], ["first", ["r3"]], "half-day leave still lists that day's classes");
assert.deepEqual(awayCell(away, 2), { kind: "half", classes: 1, label: "½ Leave · 1" });
assert.deepEqual(awayCell(away, 3), { kind: "leave", classes: 0, label: "Leave" });
assert.deepEqual(awayCell(away, 1), { kind: "classes", classes: 1, label: "1" });
// Consistency with Find free: on leave ⇒ busy at any overlapping time.
const free = availabilityAt(ctx, scheduleOn(ctx, TUE), env, { classDate: TUE, startMinutes: 660, endMinutes: 720 });
for (const p of away.onLeave) if (p.leave && !p.leave.half) assert.equal(free.teachers.find(t => t.teacher.id === p.teacher.id)?.status, "busy");
const outside = awayOn(ctx, ctx.leave!, "2027-06-01");
assert.equal(outside.outsideTerm, true);
assert.deepEqual(outside.teaching, [], "no term schedule outside the term");
assert.equal(awayOn(ctx, ctx.leave!, "2027-01-26").closure, "Synthetic Day");
assert.deepEqual(parseAwayQuery({ date: TUE, to: "2027-01-25" }, today), { ok: true, from: TUE, to: "2027-01-25" }, "14 days allowed");
assert.match((parseAwayQuery({ date: TUE, to: "2027-01-26" }, today) as { error: string }).error, /at most 14 days/);
assert.match((parseAwayQuery({ date: TUE, to: "2027-01-10" }, today) as { error: string }).error, /before the start/);
assert.deepEqual(parseAwayQuery({}, today), { ok: true, from: today, to: today }, "defaults to today");

console.log("LEAVE-01A domain rules: OK");

// ---------------------------------------------------------------------------
// LEAVE-01B AC-01/AC-02: attachment checks and who may add or remove
// ---------------------------------------------------------------------------
const bytes = (...head: number[]) => new Uint8Array([...head, 1, 2, 3]);
const PDF = bytes(0x25, 0x50, 0x44, 0x46, 0x2d), JPG = bytes(0xff, 0xd8, 0xff, 0xe0), PNGB = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
assert.deepEqual([sniffType(PDF), sniffType(JPG), sniffType(PNGB), sniffType(bytes(0x47, 0x49, 0x46)), sniffType(new Uint8Array())], ["application/pdf", "image/jpeg", "image/png", null, null]);
assert.match((checkFile("scan.heic", bytes(0, 0, 0, 0x18)) as { message: string }).message, /scan\.heic is not a PDF, JPEG or PNG/);
assert.match((checkFile("empty.pdf", new Uint8Array()) as { message: string }).message, /empty/);
const big = new Uint8Array(ATTACH_MAX_BYTES + 1); big.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
assert.match((checkFile("big.pdf", big) as { message: string }).message, /big\.pdf is 2\.0 MB\. Files can be up to 2 MB\./);
assert.equal(checkFile("ok.pdf", big.subarray(0, ATTACH_MAX_BYTES)).ok, true, "exactly 2 MB is allowed");
// DEP-01A D-5: three 2 MB files are still allowed on an application, but not in one submission.
const mb = (n: number, name = `${n}.pdf`) => ({ name, size: n * 1024 * 1024 });
assert.equal(submissionRefusal([mb(2), mb(2)]), null, "exactly 4 MB together is allowed");
assert.equal(submissionRefusal([mb(2), mb(2), { name: "note.pdf", size: 1 }]), "These files are 4.0 MB together. Send up to 4 MB at a time and add the rest afterwards.");
assert.match(submissionRefusal([mb(2), mb(2), mb(2)])!, /6\.0 MB together/);
assert.match(submissionRefusal([mb(3, "scan.pdf")])!, /^scan\.pdf is 3\.0 MB\. Files can be up to 2 MB\.$/);
assert.match(submissionRefusal([1, 1, 1, 1].map((n) => mb(n / 10)))!, /at most 3 files/);
assert.equal((checkFile("renamed.pdf", JPG) as { file: { type: string } }).file.type, "image/jpeg", "the type comes from the content, not the name");
assert.equal(cleanFileName("C:\\Users\\x\\..\\doctor letter.pdf", "application/pdf"), "doctor letter.pdf", "folders are dropped");
assert.equal(cleanFileName("../../etc/passwd", "image/png"), "passwd");
assert.equal(cleanFileName("a\u0000b\u0007c.pdf", "application/pdf"), "abc.pdf", "control characters are removed");
assert.equal(cleanFileName("   ", "application/pdf"), "attachment.pdf");
const longName = cleanFileName(`${"x".repeat(200)}.jpeg`, "image/jpeg");
assert.deepEqual([longName.length, longName.endsWith(".jpeg")], [ATTACH_NAME_MAX, true], "long names keep their extension");
const fileActor = (v: Partial<LeaveActor>): LeaveActor => ({ userId: 900, teacherId: null, canApply: false, approveDepartments: [], manageDepartments: [], ...v });
const own = req({ teacherId: 1, firstDate: TUE, lastDate: TUE, status: "pending" });
const applicant = fileActor({ userId: 101, teacherId: 1, canApply: true });
const approverOnly = fileActor({ userId: 500, approveDepartments: [1] });
const managerOnly = fileActor({ userId: 600, manageDepartments: [1] });
assert.equal(attachRefusal(applicant, own, 0, 3), null);
assert.equal(attachRefusal(managerOnly, own, 2, 1), null, "managers can add");
assert.match(attachRefusal(approverOnly, own, 0, 1)!, /Only the applicant/, "approvers only read");
assert.match(attachRefusal(applicant, own, 2, 2)!, /Only 1 more file/);
assert.match(attachRefusal(applicant, own, 3, 1)!, /already has 3 files/);
assert.equal(attachRefusal(applicant, { ...own, status: "approved", firstDate: "2026-01-01", lastDate: "2026-01-01" }, 0, 1), null, "certificates can follow approved, even past, leave");
for (const status of ["rejected", "withdrawn", "cancelled"] as const) assert.match(attachRefusal(applicant, { ...own, status }, 0, 1)!, /cannot be added/);
const file = { uploadedByUserId: 600, removedAt: null };
assert.equal(detachRefusal(managerOnly, own, file), null, "the uploader removes while pending");
assert.equal(detachRefusal(applicant, own, file), null, "the applicant removes while pending");
assert.match(detachRefusal(fileActor({ userId: 700, manageDepartments: [1] }), own, file)!, /whoever added the file or the applicant/);
assert.match(detachRefusal(applicant, { ...own, status: "approved" }, file)!, /stay as evidence/);
assert.match(detachRefusal(applicant, own, { uploadedByUserId: 101, removedAt: "2027-01-01T00:00:00Z" })!, /already removed/);
assert.deepEqual([seesAttachments("full"), seesAttachments("coordinator"), seesAttachments("public")], [true, false, false], "D-3");
assert.deepEqual([formatBytes(412 * 1024), formatBytes(1468006), formatBytes(900)], ["412 KB", "1.4 MB", "900 B"]);

// ---------------------------------------------------------------------------
// LEAVE-01B AC-05: month calendar (Saturday to Friday)
// ---------------------------------------------------------------------------
assert.deepEqual([satIndex("2026-11-28"), satIndex("2026-12-04"), weekStartOf(TUE)], [0, 6, "2027-01-09"], "Saturday is the first day");
const dec = monthWeeks("2026-12");
assert.deepEqual([dec.length, dec[0][0], dec.at(-1)!.at(-1)], [5, "2026-11-28", "2027-01-01"]);
assert.ok(dec.every(w => w.length === 7));
assert.deepEqual([shiftMonth("2026-12", 1), shiftMonth("2027-01", -1), monthLabel("2026-12"), parseMonth("2026-13", "2027-03-04"), parseMonth("2027-02", "x")], ["2027-01", "2026-12", "December 2026", "2027-03", "2027-02"]);
assert.deepEqual(monthBounds("2028-02"), { first: "2028-02-01", last: "2028-02-29" }, "leap year");
const visible = (r: LeaveRequest, audience: LeaveAudience) => viewFor(r, audience, "Casual")!;
const pubViews = [morning, wholeWeek, pendingLeave].map(r => viewFor(r, "public", "Casual")).filter((v): v is LeaveView => v != null);
assert.deepEqual(pubViews.map(v => v.status), ["approved", "approved"], "viewers never get pending leave");
const jan = leaveCalendar("2027-01", pubViews, teachers, calendars);
const cell = (weeks: CalendarCell[][], date: string) => weeks.flat().find(x => x.date === date)!;
assert.deepEqual(cell(jan, TUE).marks.map(m => m.label), ["MKS ½ AM", "NHR"]);
assert.deepEqual(cell(jan, "2027-01-26").entries, ["Synthetic Day · Public holiday"]);
assert.deepEqual(cell(jan, "2027-01-01").uncovered, true, "1 Jan is before the term");
assert.equal(uncoveredRange(jan), "Fri 1 Jan", "only in-month uncovered dates");
const coordViews = [morning, wholeWeek, pendingLeave].map(r => visible(r, "coordinator"));
const janCoord = leaveCalendar("2027-01", coordViews, teachers, calendars);
assert.deepEqual(cell(janCoord, TUE).marks.map(m => m.label), ["MKS ½ AM", "NHR", "ARH Pending"], "pending last, labelled");
assert.deepEqual(cell(leaveCalendar("2027-01", coordViews, teachers, calendars, { approvedOnly: true }), TUE).marks.map(m => m.code), ["MKS", "NHR"], "the print shows approved only");
const many = [1, 2, 3, 5, 4].map(id => visible(req({ teacherId: id, firstDate: TUE, lastDate: TUE, status: "approved" }), "public"));
const crowded = cell(leaveCalendar("2027-01", many, teachers, calendars), TUE);
assert.deepEqual([crowded.marks.length, crowded.hidden], [4, 1], "+ N more after 4 names");
assert.deepEqual(cell(leaveCalendar("2027-01", pubViews, teachers, calendars, { match: t => t.shortCode === "NHR" }), TUE).marks.map(m => m.code), ["NHR"], "search narrows names");
assert.deepEqual(agendaDays(jan).map(d => d.date).slice(0, 3), ["2027-01-11", "2027-01-12", "2027-01-13"], "the phone list has days with leave or entries only");
// Consistency with Who is away on every term date of the month.
ctx = ctxWith([], [morning, wholeWeek, pendingLeave]);
for (const date of monthWeeks("2027-01").flat().filter(d => d >= term.startDate && d.startsWith("2027-01"))) {
  const awayIds = awayOn(ctx, ctx.leave!, date).onLeave.map(p => p.teacher.id).sort();
  assert.deepEqual(cell(jan, date).marks.map(m => m.teacherId).sort(), awayIds, `calendar matches Who is away on ${date}`);
}
// FIX-02 D-4 (code-auditor): departed (inactive) teacher with historical approved leave appears on both Leave calendar and Who is away, while staying absent from Free on other days.
const departedLeave = req({ id: 99, teacherId: 4, firstDate: TUE, lastDate: TUE, status: "approved" });
const depCal = leaveCalendar("2027-01", [visible(departedLeave, "public")], teachers, calendars);
const depCtx = ctxWith([], [departedLeave]);
const depAwayOnDay = awayOn(depCtx, depCtx.leave!, TUE);
const depAwayOtherDay = awayOn(depCtx, depCtx.leave!, "2027-01-13");
assert.deepEqual(cell(depCal, TUE).marks.map(m => m.teacherId), [4]);
assert.deepEqual(depAwayOnDay.onLeave.map(p => p.teacher.id), [4], "Who is away includes departed teacher on approved leave");
assert.equal([...depAwayOtherDay.onLeave, ...depAwayOtherDay.teaching, ...depAwayOtherDay.free].some(p => p.teacher.id === 4), false, "departed teacher stays absent on days without leave");
assert.deepEqual(awayCell(depAwayOtherDay, 4), { kind: "outside", classes: 0, label: "" }, "unlisted departed teacher renders blank, not Free");

// ---------------------------------------------------------------------------
// LEAVE-01B AC-06: teacher week view
// ---------------------------------------------------------------------------
ctx = ctxWith([cancel1, mk, sub2], [arh]);
const week = teacherWeek(ctx, 1, weekStartOf(TUE), [visible(arh, "public")], calendars);
assert.deepEqual(week.map(d => `${d.weekday} ${d.date.slice(8)}`), ["Sat 09", "Sun 10", "Mon 11", "Tue 12", "Wed 13", "Thu 14", "Fri 15"]);
assert.deepEqual(week[3].leave.map(l => leaveWords(l)), ["On leave"], "no type for a viewer");
assert.deepEqual(week[3].classes.map(c => [c.entry.key, c.tone, c.label]), [["r1", "cancelled", "Cancelled · make-up Tue 19 Jan"], ["r2", "substitute", "Substitute: NHR"]]);
assert.deepEqual(week.filter(d => d.leave.length).map(d => d.date), ["2027-01-11", "2027-01-12", "2027-01-13"]);
assert.deepEqual(teacherWeek(ctx, 3, weekStartOf(TUE), [], calendars)[3].classes.map(c => [c.tone, c.label]), [["covering", "Covering for ARH"]]);
const nextWeek = teacherWeek(ctx, 1, "2027-01-16", [], calendars);
assert.deepEqual(nextWeek[3].classes.map(c => [c.entry.key, c.tone, c.label]), [["r1", "normal", null], [`m${mk.id}`, "makeup", "Make-up for Tue 12 Jan"], ["r2", "normal", null]]);
assert.equal(leaveWords(visible(morning, "full")), "Casual (morning)", "the full audience sees the type");
assert.equal(leaveWords({ typeName: null, half: null, status: "pending" }), "On leave · Pending");
const outsideWeek = teacherWeek(ctx, 1, "2027-04-25", [], calendars);
assert.deepEqual(outsideWeek.map(d => d.outsideTerm), [false, false, false, false, false, false, true], "30 Apr is the last term date");
assert.deepEqual(outsideWeek[6].classes, [], "no classes outside the term");
const holidayDay = teacherWeek(ctx, 1, weekStartOf("2027-01-26"), [], calendars)[3];
assert.deepEqual([holidayDay.entries, holidayDay.classes.map(c => c.tone)], [["Synthetic Day · Public holiday"], ["closed", "closed"]]);

console.log("LEAVE-01B domain rules: OK");
