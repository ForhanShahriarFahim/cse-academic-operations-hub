import assert from "node:assert/strict";
import "./verify-room-records";
import { attendanceContribution, attendanceMark, attendanceResult, parseStudentCsv, summarizeAttendance } from "../src/lib/attendance";
import { csvCell } from "../src/lib/routine-csv";
import { allocationTotals, computeWorkloads, formatWorkloadUnits, weeklyMinutesPlaced } from "../src/lib/workload";
import { amountInWords, isExtraLoadEligible, isOptionalAmount, paymentForClasses, sheetAmount } from "../src/lib/extra-load";

const roster = parseStudentCsv(`STUDENT'S ID,STUDENT'S NAME,PHONE NUMBER,Department,Audience Type
0322320205101068,Mst. Antana Fahmida,01819946506,CSE,local
EXT-EEE-001,"Example, External Student",01700000000,EEE,merged`);

assert.ok("rows" in roster);
assert.equal(roster.rows.length, 2);
assert.equal(roster.rows[0].studentCode, "0322320205101068");
assert.equal(roster.rows[1].fullName, "Example, External Student");
assert.equal(roster.rows[1].audienceType, "merged");

const mixedRoster = parseStudentCsv([
  "\uFEFFStudent ID,Student Name,Audience Type",
  "001,,local",
  "",
  '001,"Synthetic ""One""",EXTERNAL',
  "001,Synthetic Duplicate,local",
  '002,"Unclosed',
  ",,",
  "003,Synthetic Three,typo",
  "004,Synthetic Four",
].join("\r\n"));
assert.ok("rows" in mixedRoster);
assert.deepEqual(mixedRoster.rows.map(({ row, studentCode, fullName, audienceType }) => [row, studentCode, fullName, audienceType]),
  [[4, "001", 'Synthetic "One"', "external"], [9, "004", "Synthetic Four", null]]);
assert.deepEqual(mixedRoster.issues.map(({ row, kind }) => [row, kind]), [
  [2, "failed"], [5, "skipped"], [6, "failed"], [7, "failed"], [8, "failed"],
]);
assert.ok("error" in parseStudentCsv("ID,Student ID,Name\n001,001,Synthetic"));

assert.equal(attendanceMark(["present", "late", "absent", "excused"], 10), 6.67);
assert.equal(attendanceMark(["present", "absent"], 5), 2.5);
assert.equal(attendanceMark(["excused"], 10), 0);
assert.deepEqual(attendanceResult(1, 3, 10), { attended: 1, total: 3, percentage: 33.3, mark: 3.33 });
assert.equal(attendanceResult(1, 8, 1).mark, 0.13);
assert.deepEqual(attendanceResult(0, 0, 10), { attended: 0, total: 0, percentage: null, mark: 0 });
assert.equal(attendanceResult(1, 1, null).mark, null);
assert.equal(attendanceResult(1, 1, 0).mark, 0);
assert.equal(attendanceContribution("voided", "present").total, 0);
assert.equal(attendanceContribution("reopened", "late").attended, 1);

const capturedSessions = [
  { phase: "midterm", records: [{ studentId: 1, status: "present" }] },
  { phase: "final", records: [{ studentId: 1, status: "absent" }, { studentId: 2, status: "present" }] },
];
assert.deepEqual(summarizeAttendance(2, capturedSessions, 10), {
  studentId: 2, midterm: { attended: 0, total: 0 }, final: { attended: 1, total: 1 },
  semester: { attended: 1, total: 1, percentage: 100 }, mark: 10, maximum: 10,
});
assert.equal(summarizeAttendance(1, capturedSessions, 10).mark, 5, "explicit absence still counts");
assert.equal(summarizeAttendance(2, capturedSessions, 5).mark, 5, "sessional maximum");
for (const sessions of [[], [{ phase: "midterm", records: [{ studentId: 2, status: "excused" }] }]]) {
  assert.deepEqual(summarizeAttendance(2, sessions, 10).semester, { attended: 0, total: 0, percentage: 0 });
  assert.equal(summarizeAttendance(2, sessions, 10).mark, 0);
}
assert.equal(summarizeAttendance(999, capturedSessions, 10).mark, 0, "no captured records");
const mixed = ["present", "late", "absent", "excused"].map((status) => ({ phase: "midterm", records: [{ studentId: 2, status }] }));
assert.equal(summarizeAttendance(2, mixed, 10).mark, 6.67);
assert.equal(summarizeAttendance(2, mixed, 10).semester.percentage, 66.7);

assert.equal(isExtraLoadEligible(15, 15), false);
assert.equal(isExtraLoadEligible(15.01, 15), true);
assert.equal(paymentForClasses(4, 200), 800);
assert.equal(paymentForClasses(4, 200, 750), 750);
assert.equal(amountInWords(800), "Eight Hundred taka only");
assert.equal(amountInWords(125_600), "One Lakh Twenty-Five Thousand Six Hundred taka only");
// AUDIT-01 M2: the words match the figure to the paisa.
assert.deepEqual([0, 0.4, 200.5, 601.5, 1000.05, 1999.999].map(amountInWords), ["Zero taka only", "Zero taka and Forty paisa only", "Two Hundred taka and Fifty paisa only",
  "Six Hundred One taka and Fifty paisa only", "One Thousand taka and Five paisa only", "Two Thousand taka only"]);
assert.deepEqual([800, 601.5, 125_600, 0].map(sheetAmount), ["800", "601.50", "125,600", "0"]);
// AUDIT-01 M1: a typed rate or amount is accepted; the pattern once looked for the letter "d" and refused every number.
for (const text of ["", " ", "0", "250", "250.5", "250.50", "12345678"]) assert.equal(isOptionalAmount(text, 8), true, text);
for (const text of ["-5", "1.234", "d", "ddd", "1e3", "250.", ".5", "123456789", "1,000"]) assert.equal(isOptionalAmount(text, 8), false, text);
// AUDIT-01 A8: exact half steps round up (ATT-04 D-2) for every maximum.
assert.deepEqual([[7, 40, 7], [23, 40, 7], [1, 4, 2.3], [2, 3, 10], [1, 2, 5]].map(([a, n, m]) => attendanceResult(a, n, m).mark), [1.23, 4.03, 0.58, 6.67, 2.5]);

// HARDEN-01 AC-02: spreadsheet formulas in exported text stay text; other cells are unchanged.
assert.equal(csvCell("=HYPERLINK(\"http://x\")"), "\"'=HYPERLINK(\"\"http://x\"\")\"");
assert.equal(csvCell("+1"), "'+1");
assert.equal(csvCell("-1"), "'-1");
assert.equal(csvCell("@cmd"), "'@cmd");
assert.equal(csvCell("CSE-1101"), "CSE-1101");
assert.equal(csvCell("Room A, Lab"), "\"Room A, Lab\"");
assert.equal(csvCell(-5), "-5");
assert.equal(csvCell(null), "");

// HARDEN-01 AC-01: catalog credits come from the course record, never from code text.
const allocation = (courseCode: string, courseCredits: number | null) => ({ id: 1, teacherId: 7, units: 2, allocationMethod: "sole", policyNote: null,
  courseCode, courseTitle: "Synthetic", courseCredits, teachingGroupId: 1, externalDepartment: null, externalCommitmentId: null });
assert.equal(computeWorkloads([], [allocation("CSE-1102", 1)], () => false).get(7)!.catalogCredits, 1);
assert.equal(computeWorkloads([], [allocation("CSE-4000(B)", 6)], () => false).get(7)!.catalogCredits, 6);
assert.equal(computeWorkloads([], [allocation("CSE-4000(A)", null)], () => false).get(7)!.catalogCredits, 0);
assert.equal(computeWorkloads([], [allocation("CSE-1102", 1), { ...allocation("CSE-1102", 1), id: 2 }], () => false).get(7)!.catalogCredits, 1);

// BUG-LOAD-BASIS: monetary eligibility follows recorded units, preserving splits
// and decimal boundaries independently of catalog credits and contact minutes.
const theory = { ...allocation("SYN-14", 14), units: 14 };
const sessional = { ...allocation("SYN-LAB", 1), id: 2, teachingGroupId: 2, units: 2 };
assert.equal(computeWorkloads([], [theory, sessional], () => false).get(7)!.catalogCredits, 15);
for (const [units, expected, eligible] of [[14, 16, true], [13, 15, false], [13.01, 15.01, true], [12.99, 14.99, false]] as const) {
  const entries = [{ ...theory, units }, sessional];
  const total = allocationTotals(entries).get(7)!.workloadUnits;
  assert.equal(total, expected);
  assert.equal(isExtraLoadEligible(total, 15), eligible);
  assert.equal(computeWorkloads([], entries, () => false, () => 30).get(7)!.workloadUnits, total);
}
assert.equal(formatWorkloadUnits(15.01), "15.01"); assert.equal(formatWorkloadUnits(16), "16");
for (const entries of [[14.9, 0.1], [14.7, 0.1, 0.1, 0.1], Array.from({ length: 150 }, () => 0.1)]) {
  const total = allocationTotals(entries.map(units => ({ ...theory, units }))).get(7)!.workloadUnits;
  assert.equal(total, 15); assert.equal(isExtraLoadEligible(total, 15), false);
}
const shared = [
  { ...sessional, units: 0.75, allocationMethod: "split" },
  { ...sessional, teacherId: 8, units: 1.25, allocationMethod: "split" },
  { ...theory, teacherId: 8, units: 3, externalDepartment: "EEE", externalCommitmentId: 20, teachingGroupId: null, allocationMethod: "external" },
];
assert.deepEqual(allocationTotals(shared).get(8), { workloadUnits: 4.25, localUnits: 1.25, externalUnits: 3 });
assert.equal(allocationTotals(shared).get(7)!.workloadUnits, 0.75);
const sharedPolicy = [{ ...sessional, allocationMethod: "shared_policy" }];
assert.equal(allocationTotals(sharedPolicy).get(7)!.workloadUnits, 2);
assert.equal(allocationTotals([]).size, 0);

// AUDIT-02 B4: weekly minutes, group by group.
const minutes = (expectedWeeklyMinutes: number | null, scheduledMinutes: number, deliveryMode = "fixed") => ({ expectedWeeklyMinutes, scheduledMinutes, deliveryMode });
assert.deepEqual(weeklyMinutesPlaced([minutes(150, 225), minutes(75, 0)]), { expected: 225, placed: 150, percent: 66 }, "too many minutes in one group do not hide a missing class");
assert.equal(weeklyMinutesPlaced([minutes(11_250, 11_200)]).percent, 99, "100% means that nothing is missing");
assert.deepEqual(weeklyMinutesPlaced([minutes(150, 150), minutes(null, 60, "teacher_managed"), minutes(null, 60)]), { expected: 150, placed: 150, percent: 100 });
assert.equal(weeklyMinutesPlaced([]).percent, 100);

console.log("Domain verification passed: workload credits, CSV cells, CSV import, attendance, eligibility, payment, and amount wording.");
