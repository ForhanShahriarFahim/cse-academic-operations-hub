/** TASK-01B database-free rules: task and duty parsing, due states and views, class links and repeats (AC-02–AC-06). */
import assert from "node:assert/strict";
import { type ClassChange, type GroupInfo, type ScheduleContext } from "../src/lib/class-changes";
import {
  assigneeState, byLink, classLinkState, classOptions, compareItems, dueSoon, dueWords, dutyProgress, firstClassDue, isOverdue, monthlyDay, nextOccurrence, nextRepeatDate,
  parseAssignees, parseDuty, parseNote, parseTask, parseTime, pastDue, repeatWords, sectionOf, upcomingSections, weekdayIndex, type LinkOptions, type Priority,
} from "../src/lib/tasks";
import type { MeetingView } from "../src/lib/serialize";
import type { CalendarEntry } from "../src/lib/calendar-records";

// Fixtures (synthetic). 2027-01-12 is a Tuesday; 2027-01-26 a holiday (Tuesday).
const TUE = "2027-01-12";
const teacher = (id: number, code: string) => ({ id, shortCode: code, fullName: `Teacher ${code}`, status: "active" });
const teachers = [teacher(1, "ARH"), teacher(2, "MKS")];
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
const m2 = meeting(2, 21, 5, 840, 915, [1]);   // Thu 14:00–15:15 ARH, same group
const m3 = meeting(3, 23, 3, 660, 735, [2]);   // Tue 11:00–12:15 MKS
const groups: GroupInfo[] = [m1, m3].map(m => ({ id: m.teachingGroupId, courseCode: m.courseCode, courseTitle: m.courseTitle, courseType: "theory",
  requiredRoomCapability: null, audiences: m.audiences, externalAudienceLabel: null, externalStudentCount: null, teacherIds: m.teachers.map(t => t.id) }));
const term = { id: 7, name: "Spring 2027", status: "active", startDate: "2027-01-02", endDate: "2027-02-10" };
const holiday: CalendarEntry = { id: 1, kind: "public_holiday", title: "Synthetic Day", startDate: "2027-01-26", endDate: "2027-01-26", regularClasses: null, source: "S", sourceUrl: null };
let changeId = 1;
const change = (v: Partial<ClassChange> & Pick<ClassChange, "kind" | "classDate" | "teachingGroupId" | "startMinutes" | "endMinutes">): ClassChange => ({
  id: changeId++, status: "active", meetingId: null, copy: null, substituteTeacherId: null, replacesChangeId: null, reasonCategory: null, note: "n",
  roomIds: [], teacherIds: [], recordedBy: "C", recordedAt: "2027-01-01T00:00:00Z", withdrawnBy: null, withdrawnAt: null, withdrawReason: null, ...v,
});
const copy = (m: MeetingView) => ({ source: "draft" as const, version: null, dayOfWeek: m.dayOfWeek, startMinutes: m.startMinutes, endMinutes: m.endMinutes, roomIds: [11], teacherIds: m.teachers.map(t => t.id) });
const ctxWith = (changes: ClassChange[] = []): ScheduleContext => ({
  routine: { termStart: term.startDate, termEnd: term.endDate, termEffectiveFrom: null, published: null, draft: [m1, m2, m3], draftDates: {} },
  publishedVersion: null, term, teaching: { start: "2027-01-02", end: "2027-02-10" }, calendarEntries: [holiday], changes, groups, teachers, rooms, leave: [],
});

// Weekday index: Saturday-first.
assert.equal(weekdayIndex("2027-01-09"), 0, "2027-01-09 is a Saturday");
assert.equal(weekdayIndex("2027-01-15"), 6, "2027-01-15 is a Friday");
assert.equal(parseTime("09:05"), 545); assert.equal(parseTime("24:00"), null); assert.equal(parseTime("9:05"), null);

// AC-02: parsing.
const ctx = ctxWith();
const classes = new Map(classOptions(ctx, 1, TUE).map(c => [c.slotKey, c]));
const options: LinkOptions = { groupIds: new Set([21]), batchIds: new Set([121]), classes, linkedTeacher: true };
const parse = (raw: Record<string, unknown>, o: LinkOptions = options) => parseTask(raw, o);
const errors = (raw: Record<string, unknown>, o?: LinkOptions) => { const r = parse(raw, o); assert.equal(r.ok, false, JSON.stringify(raw)); return Object.keys((r as { errors: object }).errors).sort(); };
let ok = parse({ title: "  Mark   quiz 2 ", dueDate: "2027-01-14" });
assert.ok(ok.ok); assert.equal(ok.value.title, "Mark quiz 2", "spaces are collapsed"); assert.equal(ok.value.priority, "normal", "Normal by default");
assert.deepEqual(errors({ title: "x" }), ["title"], "2 characters at least");
assert.deepEqual(errors({ title: "x".repeat(121) }), ["title"]);
assert.deepEqual(errors({ title: "Ok", dueTime: "10:00" }), ["dueTime"], "a time needs a date");
assert.deepEqual(errors({ title: "Ok", dueDate: "2027-02-30" }), ["dueDate"], "real dates only");
assert.deepEqual(errors({ title: "Ok", priority: "urgent" }), ["priority"]);
assert.deepEqual(errors({ title: "Ok", notes: "n".repeat(2001) }), ["notes"]);
assert.deepEqual(errors({ title: "Ok", items: Array.from({ length: 21 }, (_, i) => `Item ${i}`) }), ["items"], "20 checklist items at most");
ok = parse({ title: "Ok", items: ["First", " ", "Second"], itemsDone: ["2"] });
assert.ok(ok.ok); assert.deepEqual(ok.value.checklist, [{ text: "First", done: false }, { text: "Second", done: true }], "blank items are dropped; done follows the posted index");

// AC-03: links offer only what D-4 allows.
assert.deepEqual(errors({ title: "Ok", linkKind: "course", courseId: "23" }), ["courseId"], "another teacher's course");
assert.deepEqual(errors({ title: "Ok", linkKind: "batch", batchId: "999" }), ["batchId"]);
assert.deepEqual(errors({ title: "Ok", linkKind: "class", classSlot: `${TUE}.r3.660.735` }), ["classSlot"], "another teacher's class");
assert.deepEqual(errors({ title: "Ok", linkKind: "class", classSlot: `${TUE}.r1.540.615` }, { ...options, linkedTeacher: false }), ["linkKind"], "class links need a teacher record");
const slot = `${TUE}.r1.540.615`;
assert.ok(classes.has(slot), "today's class is offered");
assert.ok([...classes.values()].every(c => c.groupId === 21), "only the teacher's own classes");
assert.ok(![...classes.keys()].some(k => k.startsWith("2027-01-26")), "a closure is not offered");
ok = parse({ title: "Bring kits", linkKind: "class", classSlot: slot });
assert.ok(ok.ok); assert.deepEqual([ok.value.dueDate, ok.value.dueMinutes], [TUE, 540], "a class link fills in the class start");
ok = parse({ title: "Bring kits", linkKind: "class", classSlot: slot, dueDate: "2027-01-11", dueTime: "18:00" });
assert.ok(ok.ok); assert.deepEqual([ok.value.dueDate, ok.value.dueMinutes], ["2027-01-11", 1080], "a chosen due date is kept");
assert.equal(classLinkState(ctx, slot, 1), "scheduled");
const cancelled = ctxWith([change({ kind: "cancel", classDate: TUE, teachingGroupId: 21, meetingId: 1, startMinutes: 540, endMinutes: 615, copy: copy(m1), reasonCategory: "other" })]);
assert.equal(classLinkState(cancelled, slot, 1), "cancelled", "the link keeps its slot and shows the cancellation");
const covered = ctxWith([change({ kind: "substitute", classDate: TUE, teachingGroupId: 21, meetingId: 1, startMinutes: 540, endMinutes: 615, copy: { ...copy(m1), replacedTeacherIds: [1] }, substituteTeacherId: 2 })]);
assert.equal(classLinkState(covered, slot, 1), "covered", "handed to a substitute");
assert.equal(classLinkState(ctx, "2027-01-26.r1.540.615", 1), "closed", "a closure");
assert.equal(classLinkState(ctx, "2027-01-12.r1.545.615", 1), "missing", "a slot whose time no longer matches");

// AC-04: repeats.
assert.deepEqual(errors({ title: "Ok", repeatKind: "daily" }), ["dueDate"], "a calendar repeat needs a due date");
assert.deepEqual(errors({ title: "Ok", dueDate: TUE, repeatKind: "weekly" }), ["weekdays"]);
assert.deepEqual(errors({ title: "Ok", repeatKind: "before_class" }), ["repeatKind"], "before each class needs a course link");
assert.deepEqual(errors({ title: "Ok", repeatKind: "before_class", linkKind: "course", courseId: "21" }, { ...options, linkedTeacher: false }), ["repeatKind"]);
assert.deepEqual(errors({ title: "Ok", dueDate: TUE, repeatKind: "daily", repeatUntil: "2027-01-11" }), ["repeatUntil"]);
assert.deepEqual(errors({ title: "Ok", linkKind: "class", classSlot: slot, repeatKind: "daily" }), ["repeatKind"], "a one-class task cannot repeat");
ok = parse({ title: "Lab prep", dueDate: "2027-01-31", repeatKind: "monthly" });
assert.ok(ok.ok); assert.equal(ok.value.repeat!.day, 31, "monthly keeps its day");
ok = parse({ title: "Lab prep", dueDate: TUE, repeatKind: "weekly", weekdays: ["0", "3"] });
assert.ok(ok.ok); assert.equal(ok.value.repeat!.weekdays, 0b1001, "Saturday and Tuesday");
assert.equal(repeatWords(ok.value.repeat), "Every week on Saturday, Tuesday");

assert.equal(nextRepeatDate({ kind: "daily", weekdays: null, day: null }, "2027-01-31"), "2027-02-01");
assert.equal(nextRepeatDate({ kind: "weekly", weekdays: 0b1001, day: null }, TUE), "2027-01-16", "Tuesday → Saturday");
assert.equal(nextRepeatDate({ kind: "weekly", weekdays: 0b1001, day: null }, "2027-01-16"), "2027-01-19", "Saturday → Tuesday");
assert.equal(nextRepeatDate({ kind: "weekly", weekdays: 0b1000, day: null }, TUE), "2027-01-19", "a single day: a week later");
assert.equal(nextRepeatDate({ kind: "monthly", weekdays: null, day: 31 }, "2027-01-31"), "2027-02-28", "the last day of a shorter month");
assert.equal(nextRepeatDate({ kind: "monthly", weekdays: null, day: 31 }, "2027-02-28"), "2027-03-31", "the anchor day returns after a short month");
assert.equal(nextRepeatDate({ kind: "monthly", weekdays: null, day: 15 }, "2027-12-20"), "2028-01-15", "across a year end");
{
  const monthly = (day: number) => ({ kind: "monthly" as const, weekdays: null, day, until: null });
  const february = { repeat: monthly(31), dueDate: "2027-02-28" };
  assert.equal(monthlyDay({ repeat: monthly(28), dueDate: "2027-02-28" }, february), 31, "editing only the notes in February keeps the 31st");
  assert.equal(monthlyDay({ repeat: monthly(20), dueDate: "2027-02-20" }, february), 20, "a new due date moves the series");
  assert.equal(monthlyDay({ repeat: monthly(28), dueDate: "2027-02-28" }, null), 28);
  assert.equal(monthlyDay({ repeat: null, dueDate: "2027-02-28" }, february), null);
}

const occ = (dueDate: string, dueMinutes: number | null, repeat: Parameters<typeof nextOccurrence>[0]["repeat"], groupId: number | null = null) => ({ dueDate, dueMinutes, repeat, groupId });
const daily = { kind: "daily" as const, weekdays: null, day: null, until: null };
assert.deepEqual(nextOccurrence(occ(TUE, 600, daily), TUE, 500, null), { dueDate: "2027-01-13", dueMinutes: 600 }, "done on its day: the next day");
assert.deepEqual(nextOccurrence(occ("2027-01-14", 600, daily), TUE, 500, null), { dueDate: "2027-01-15", dueMinutes: 600 }, "done early: after its own due date");
assert.deepEqual(nextOccurrence(occ("2027-01-05", 600, daily), TUE, 500, null), { dueDate: "2027-01-13", dueMinutes: 600 }, "done late: after today, no backlog");
assert.equal(nextOccurrence(occ(TUE, null, { ...daily, until: TUE }), TUE, 0, null), null, "Until ends the series");
assert.equal(nextOccurrence(occ(TUE, null, null), TUE, 0, null), null, "no repeat, no next");

const before = { kind: "before_class" as const, weekdays: null, day: null, until: null };
const sched = (c: ScheduleContext) => ({ ctx: c, teacherId: 1 });
assert.deepEqual(firstClassDue(ctx, 1, 21, TUE, 500), { dueDate: TUE, dueMinutes: 540 }, "first due: today's class not yet started");
assert.deepEqual(firstClassDue(ctx, 1, 21, TUE, 540), { dueDate: "2027-01-14", dueMinutes: 840 }, "at its start minute: the next class (Thursday)");
assert.deepEqual(nextOccurrence(occ(TUE, 540, before, 21), TUE, 545, sched(ctx)), { dueDate: "2027-01-14", dueMinutes: 840 }, "done: Thursday's class");
assert.deepEqual(nextOccurrence(occ("2027-01-21", 840, before, 21), "2027-01-21", 600, sched(ctx)), { dueDate: "2027-01-28", dueMinutes: 840 }, "Tuesday the 26th is a closure and is skipped");
const withCancel = ctxWith([change({ kind: "cancel", classDate: "2027-01-14", teachingGroupId: 21, meetingId: 2, startMinutes: 840, endMinutes: 915, copy: copy(m2), reasonCategory: "other" })]);
assert.deepEqual(nextOccurrence(occ(TUE, 540, before, 21), TUE, 545, sched(withCancel)), { dueDate: "2027-01-19", dueMinutes: 540 }, "a cancelled class is skipped");
const withMakeup = ctxWith([change({ kind: "makeup", classDate: "2027-01-13", teachingGroupId: 21, startMinutes: 900, endMinutes: 975, roomIds: [11], teacherIds: [1] })]);
assert.deepEqual(nextOccurrence(occ(TUE, 540, before, 21), TUE, 545, sched(withMakeup)), { dueDate: "2027-01-13", dueMinutes: 900 }, "a make-up counts");
assert.deepEqual(nextOccurrence(occ(TUE, 540, before, 21), TUE, 545, sched(covered)), { dueDate: "2027-01-14", dueMinutes: 840 }, "a class handed to a substitute is not this teacher's");
assert.equal(nextOccurrence(occ("2027-02-09", 540, before, 21), "2027-02-09", 600, sched(ctx)), null, "the term end ends the series");
assert.equal(nextOccurrence(occ(TUE, 540, { ...before, until: "2027-01-13" }, 21), TUE, 545, sched(ctx)), null, "Until ends it too");

// AC-06: due states and views (Dhaka minutes).
assert.equal(isOverdue({ dueDate: TUE, dueMinutes: 600 }, TUE, 599), false);
assert.equal(isOverdue({ dueDate: TUE, dueMinutes: 600 }, TUE, 600), true, "a timed item is overdue at its minute");
assert.equal(isOverdue({ dueDate: TUE, dueMinutes: null }, TUE, 1439), false, "a date-only item is due all day");
assert.equal(isOverdue({ dueDate: "2027-01-11", dueMinutes: null }, TUE, 0), true, "and overdue the next day");
assert.equal(sectionOf({ dueDate: "2027-01-19", dueMinutes: null }, TUE, 0), "next", "7 days ahead is Next 7 days");
assert.equal(sectionOf({ dueDate: "2027-01-20", dueMinutes: null }, TUE, 0), "later");
assert.equal(sectionOf({ dueDate: null, dueMinutes: null }, TUE, 0), "none");
const item = (id: number, dueDate: string | null, dueMinutes: number | null, priority: Priority = "normal", groupId: number | null = null, batchId: number | null = null) =>
  ({ id, title: `T${id}`, dueDate, dueMinutes, priority, groupId, batchId });
const items = [item(1, TUE, null), item(2, TUE, 900), item(3, TUE, null, "high"), item(4, null, null), item(5, "2027-01-10", null), item(6, "2027-03-01", null, "low", 21), item(7, "2027-01-13", null, "normal", null, 121)];
assert.deepEqual(upcomingSections(items, TUE, 600).map(s => [s.section, s.items.map(i => i.id)]),
  [["overdue", [5]], ["today", [2, 3, 1]], ["next", [7]], ["later", [6]], ["none", [4]]], "sections; timed first, then priority");
assert.ok(compareItems(item(1, TUE, null, "low"), item(2, TUE, null, "high")) > 0);
assert.deepEqual(byLink(items, [21, 22], [121]).map(g => [g.key, g.items.map(i => i.id)]), [["g21", [6]], ["b121", [7]], ["none", [5, 2, 3, 1, 4]]], "By course: groups, batches, then not linked; empty groups dropped");
assert.equal(dueWords({ dueDate: TUE, dueMinutes: 900 }, TUE), "Today 15:00");
assert.equal(dueWords({ dueDate: "2027-01-11", dueMinutes: null }, TUE), "Yesterday");
assert.equal(dueWords({ dueDate: "2027-01-16", dueMinutes: 570 }, TUE), "Sat 16 Jan 09:30");

// AC-05: duties.
const duty = parseDuty({ title: "Invigilation, Block B", dueDate: "2027-01-17", dueTime: "09:30", linkKind: "course", courseId: "21" }, options);
assert.ok(duty.ok); assert.deepEqual(duty.value.link, { kind: "course", groupId: 21 });
const dutyErrors = (raw: Record<string, unknown>) => { const r = parseDuty(raw, options); assert.equal(r.ok, false); return Object.keys((r as { errors: object }).errors).sort(); };
assert.deepEqual(dutyErrors({ title: "Ab", dueDate: TUE }), ["title"], "3 characters at least");
assert.deepEqual(dutyErrors({ title: "Marks" }), ["dueDate"], "a duty needs a due date");
assert.deepEqual(dutyErrors({ title: "Marks", dueDate: TUE, linkKind: "class", classSlot: slot }), ["linkKind"], "duties link a course or batch only");
assert.deepEqual(parseAssignees(["3", "3", "4"], new Set([3, 4])), { ok: true, value: [3, 4] });
assert.equal(parseAssignees([], new Set([3])).ok, false);
assert.equal(parseAssignees(["5"], new Set([3])).ok, false, "only the department's teachers");
assert.equal(parseAssignees(Array.from({ length: 201 }, (_, i) => String(i + 1)), new Set(Array.from({ length: 201 }, (_, i) => i + 1))).ok, false, "200 at most");
assert.deepEqual(parseNote("", 300), { ok: true, value: null });
assert.equal(parseNote("x".repeat(301), 300).ok, false);
assert.equal(parseNote("ab", 300, 3).ok, false, "a cancel reason needs 3 characters");
assert.deepEqual(dutyProgress([{ teacherId: 1, doneAt: "x" }, { teacherId: 2, doneAt: null }]), { done: 1, total: 2, notDone: 1 });
assert.equal(assigneeState("closed", null), "closed_not_done"); assert.equal(assigneeState("cancelled", "x"), "cancelled"); assert.equal(assigneeState("open", "x"), "done");
assert.equal(pastDue({ status: "open", dueDate: "2027-01-11", dueMinutes: null }, 1, TUE, 0), true);
assert.equal(pastDue({ status: "open", dueDate: "2027-01-11", dueMinutes: null }, 0, TUE, 0), false, "everyone done");
assert.equal(pastDue({ status: "closed", dueDate: "2027-01-11", dueMinutes: null }, 1, TUE, 0), false);
assert.equal(dueSoon({ status: "open", dueDate: "2027-01-19", dueMinutes: null }, null, TUE), true, "due within 7 days");
assert.equal(dueSoon({ status: "open", dueDate: "2027-01-20", dueMinutes: null }, null, TUE), false);
assert.equal(dueSoon({ status: "open", dueDate: "2027-01-01", dueMinutes: null }, "done", TUE), false, "done already");

console.log("TASK-01B task and duty rules: all checks passed.");
