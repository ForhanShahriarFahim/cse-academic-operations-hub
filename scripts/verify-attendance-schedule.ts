/** ATT-03B database-free rules: routine-for-date, calendar check, phase suggestion, basis, search and tally (AC-01–AC-03, AC-05). */
import assert from "node:assert/strict";
import {
  basisLabel, calendarCheck, matchesStudent, parseBasis, routineClassesOn, suggestPhase, tally, weekdayOf, type RoutineSource,
} from "../src/lib/attendance-schedule";
import type { CalendarEntry } from "../src/lib/calendar-records";

// Weekday: 0 = Saturday … 6 = Friday. 2027-01-02 is a Saturday.
assert.equal(weekdayOf("2027-01-02"), 0);
assert.equal(weekdayOf("2027-01-05"), 3);
assert.equal(weekdayOf("2027-01-08"), 6);
for (const bad of ["2027-02-30", "2027-1-2", "", "nonsense"]) assert.equal(weekdayOf(bad), null, bad);

const slot = (id: number, group: number, day: number, start: number, end = start + 90) => ({ id, teachingGroupId: group, dayOfWeek: day, startMinutes: start, endMinutes: end });
const draft = [slot(1, 10, 3, 570), slot(2, 10, 3, 480), slot(3, 11, 3, 570), slot(4, 10, 4, 570), slot(5, 10, 3, 720)];
const base: RoutineSource = { termStart: "2027-01-02", termEnd: "2027-04-30", termEffectiveFrom: "2027-01-09", published: null, draft, draftDates: { 5: { effectiveFrom: "2027-02-01", effectiveTo: "2027-02-28" } } };
// Draft routine: weekday, group, term effective date and per-class dates; sorted by time.
assert.deepEqual(routineClassesOn(base, "2027-01-12", 10).classes.map(c => c.id), [2, 1]);
assert.deepEqual(routineClassesOn(base, "2027-02-02", 10).classes.map(c => c.id), [2, 1, 5]);
assert.deepEqual(routineClassesOn(base, "2027-03-02", 10).classes.map(c => c.id), [2, 1]);
assert.deepEqual(routineClassesOn(base, "2027-01-05", 10).classes, [], "before the term's effective date");
assert.deepEqual(routineClassesOn(base, "2027-05-04", 10).classes, [], "outside the term");
assert.deepEqual(routineClassesOn(base, "2027-01-12").classes.map(c => c.id), [2, 1, 3], "every group when none is named");
assert.equal(routineClassesOn(base, "2027-01-12", 10).published, false);
// Published routine while in force; working draft outside its window.
const published: RoutineSource = { ...base, published: { from: "2027-01-16", to: "2027-03-31", meetings: [slot(9, 10, 3, 600)] } };
assert.deepEqual(routineClassesOn(published, "2027-01-19", 10), { published: true, classes: [slot(9, 10, 3, 600)] });
assert.deepEqual(routineClassesOn(published, "2027-01-12", 10).classes.map(c => c.id), [2, 1], "before publication → draft");
assert.deepEqual(routineClassesOn(published, "2027-04-06", 10).classes.map(c => c.id), [2, 1], "after publication → draft");

// Calendar check (D-8).
const term = { id: 1, name: "Spring 2027", status: "active", startDate: "2027-01-02", endDate: "2027-04-30" };
const teaching = { start: "2027-01-09", end: "2027-04-20" };
const entry = (id: number, kind: string, startDate: string, endDate: string, regularClasses: string | null = null): CalendarEntry =>
  ({ id, kind, title: `${kind} ${id}`, startDate, endDate, regularClasses, source: "Synthetic", sourceUrl: null });
const entries = [entry(1, "public_holiday", "2027-02-21", "2027-02-21"), entry(2, "midterm", "2027-03-02", "2027-03-08", "suspended"), entry(3, "midterm", "2027-03-10", "2027-03-11", "continue")];
assert.deepEqual([calendarCheck("2027-01-12", term, teaching, entries)].map(c => [c.status, c.needsConfirmation, c.refused]), [["teaching", false, false]]);
assert.deepEqual([calendarCheck("2027-02-21", term, teaching, entries)].map(c => [c.status, c.needsConfirmation, c.refused, c.closures.length]), [["suspended", true, false, 1]]);
assert.deepEqual([calendarCheck("2027-03-03", term, teaching, entries)].map(c => [c.status, c.needsConfirmation]), [["suspended", true]], "exam with classes suspended");
assert.deepEqual([calendarCheck("2027-03-10", term, teaching, entries)].map(c => [c.status, c.needsConfirmation]), [["teaching", false]], "exam with classes continuing");
assert.deepEqual([calendarCheck("2027-04-25", term, teaching, entries)].map(c => [c.status, c.needsConfirmation]), [["outside_teaching", true]]);
assert.deepEqual([calendarCheck("2027-01-12", term, null, [])].map(c => [c.status, c.needsConfirmation]), [["no_teaching_dates", false]]);
assert.deepEqual([calendarCheck("2027-05-02", term, teaching, entries)].map(c => [c.status, c.needsConfirmation, c.refused]), [["outside_term", false, true]]);

// Phase suggestion: before the first midterm day → midterm; after the last → final; inside or none → null.
assert.deepEqual(suggestPhase("2027-03-01", entries), { phase: "midterm", examStart: "2027-03-02", examEnd: "2027-03-11" });
assert.deepEqual(suggestPhase("2027-03-12", entries), { phase: "final", examStart: "2027-03-02", examEnd: "2027-03-11" });
assert.equal(suggestPhase("2027-03-09", entries), null, "between two midterm entries");
assert.equal(suggestPhase("2027-03-02", entries), null);
assert.equal(suggestPhase("2027-03-01", [entry(4, "final", "2027-04-21", "2027-04-28")]), null, "no midterm recorded");

// Basis (D-1).
assert.deepEqual(parseBasis({ basis: "routine", meetingId: "12" }), { ok: true, value: { basis: "routine", meetingId: 12 } });
assert.deepEqual(parseBasis({ basis: "routine", meetingId: 12 }), { ok: true, value: { basis: "routine", meetingId: 12 } });
assert.equal(parseBasis({ basis: "routine" }).ok, false);
assert.equal(parseBasis({ basis: "routine", meetingId: "0" }).ok, false);
assert.equal(parseBasis({ basis: "routine", meetingId: "1.5" }).ok, false);
assert.equal(parseBasis({ basis: "routine", meetingId: 4, reason: "extra" }).ok, false, "routine refuses a reason");
assert.deepEqual(parseBasis({ basis: "unscheduled", kind: "makeup", reason: "  Missed   14 Jan " }), { ok: true, value: { basis: "unscheduled", kind: "makeup", reason: "Missed 14 Jan" } });
for (const raw of [{ basis: "unscheduled", kind: "holiday", reason: "Valid reason" }, { basis: "unscheduled", kind: "extra", reason: "no" }, { basis: "unscheduled", kind: "extra" },
  { basis: "unscheduled", kind: "extra", reason: "x".repeat(301) }, { basis: "unscheduled", kind: "other", reason: "bad\u0007text" }, { basis: "unrecorded" }, {}]) {
  assert.equal(parseBasis(raw).ok, false, JSON.stringify(raw));
}
assert.equal(basisLabel({ scheduleBasis: "routine", unscheduledKind: null, unscheduledReason: null, routine: { dayOfWeek: 3, startMinutes: 570, endMinutes: 660 } }), "Routine · Tue 9:30 AM – 11:00 AM");
assert.equal(basisLabel({ scheduleBasis: "routine", unscheduledKind: null, unscheduledReason: null, routine: null }), "Routine class");
assert.equal(basisLabel({ scheduleBasis: "unscheduled", unscheduledKind: "makeup", unscheduledReason: "Missed 14 Jan", routine: null }), "Unscheduled · Makeup — Missed 14 Jan");
assert.equal(basisLabel({ scheduleBasis: "unrecorded", unscheduledKind: null, unscheduledReason: null, routine: null }), "Schedule not recorded");

// Roll-call search and tally (D-4, D-5).
const student = { studentCode: "2101 018", fullName: "Sample Rania Haque" };
for (const query of ["", "rania", "RANIA", "2101018", "01 8", "haque", "  "]) assert.ok(matchesStudent(student, query), query);
for (const query of ["rafiq", "2102"]) assert.ok(!matchesStudent(student, query), query);
assert.deepEqual(tally(["present", "present", "absent", "late", "excused", "present", "unknown"]), { present: 3, absent: 1, late: 1, excused: 1 });
assert.deepEqual(tally([]), { present: 0, absent: 0, late: 0, excused: 0 });

console.log("ATT-03B schedule rules: weekday, routine-for-date (draft/published/effective dates), calendar confirmation, phase suggestion, basis validation and labels, search and tally pass.");
