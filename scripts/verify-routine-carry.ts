/** RUT-06A: sorting an earlier term's classes into ready, needs a choice and cannot be copied. */
import assert from "node:assert/strict";
import { alreadyPlaced, carriedTeachers, clashText, selectionProblems, sortCarry, type CarryClass } from "../src/lib/routine-carry";
import type { EngineContext } from "../src/lib/routine-workbench";
import type { MeetingView } from "../src/lib/serialize";

const room = (id: number, code: string, lab = false) => ({ id, code, building: "NB", roomType: lab ? "lab" : "classroom", capabilities: lab ? ["computer", "theory"] : ["theory"], capacity: null });
const teacher = (id: number, shortCode: string) => ({ id, shortCode, fullName: shortCode, homeDepartmentCode: "CSE", designation: null, isExternalCse: false, role: "instructor" });
const [R1, R2, LAB] = [room(1, "NB-501"), room(2, "NB-502"), room(3, "NB-406", true)];
const [T1, T2, T3] = [teacher(1, "AA"), teacher(2, "BB"), teacher(3, "CC")];
function view(id: number, change: Partial<MeetingView> & { batch?: number } = {}): MeetingView {
  const { batch = Math.abs(id), ...rest } = change;
  return {
    id, teachingGroupId: Math.abs(id) * 10, dayOfWeek: 0, startMinutes: 540, endMinutes: 600, courseCode: `CSE-${Math.abs(id)}`, courseTitle: "Synthetic", courseType: "theory", courseCredits: 3,
    requiredRoomCapability: null, owningDepartmentCode: "CSE", deliveryMode: "fixed", isException: false, exceptionNote: null, customTimeLabel: null, highlightColor: null, pendingReconciliation: false,
    teachers: [teacher(100 + Math.abs(id), `T${Math.abs(id)}`)], rooms: [room(100 + Math.abs(id), `X-${Math.abs(id)}`)],
    audiences: [{ batchId: batch, batchLabel: `${batch}B`, stream: "HSC", semester: 1, studentCount: 30, countStatus: "verified" }], externalAudienceLabel: null, externalStudentCount: null, ...rest,
  };
}
const candidate = (id: number, change: Parameters<typeof view>[1] = {}): CarryClass => ({ sourceId: id, view: view(-id, change), previousTeachers: null });
const windows = [0, 1].map((dayOfWeek, id) => ({ id, termId: 1, batchId: null, stream: "HSC", dayOfWeek, startMinutes: 480, endMinutes: 1080, note: null }));
const engine = (existing: MeetingView[] = []): EngineContext => ({ meetings: existing, externals: [], breaks: [], windows, grid: { patterns: [], dayPlans: [] } });
const none = new Map<number, number | null>();
const label = (id: number) => `class ${id}`;

// Nothing in common: both are ready.
assert.deepEqual(sortCarry([candidate(1), candidate(2)], engine(), none), { ready: [1, 2], choices: [], blocked: [] });

// Two classes in one room for part of the time: neither is chosen for the person.
const pair = sortCarry([candidate(1, { rooms: [R1] }), candidate(2, { rooms: [R1], startMinutes: 585, endMinutes: 645 }), candidate(3)], engine(), none);
assert.deepEqual(pair.ready, [3]);
assert.equal(pair.choices.length, 1);
assert.deepEqual(pair.choices[0].ids, [1, 2]);
assert.match(pair.choices[0].clashes[0].text, /^Saturday 9:45.*10:00.*both use NB-501$/);
assert.equal(selectionProblems(new Set([1, 3]), pair.choices, label).length, 0);
assert.match(selectionProblems(new Set([1, 2]), pair.choices, label)[0], /^class 1 and class 2 clash/);

// A chain (1–2, 2–3) is one decision, and 1 with 3 is allowed.
const chain = sortCarry([candidate(1, { rooms: [R1] }), candidate(2, { rooms: [R1, R2] }), candidate(3, { rooms: [R2] })], engine(), none);
assert.deepEqual(chain.choices.map((choice) => [choice.ids, choice.clashes.length]), [[[1, 2, 3], 2]]);
assert.deepEqual(selectionProblems(new Set([1, 3]), chain.choices, label), []);
assert.equal(selectionProblems(new Set([1, 2, 3]), chain.choices, label).length, 2);

// Teachers and batches clash too; touching times do not.
assert.match(clashText(view(-1, { teachers: [T1, T2] }), view(-2, { teachers: [T2] })), /both are taught by BB$/);
assert.match(clashText(view(-1, { batch: 7 }), view(-2, { batch: 7 })), /both are for HSC-7B$/);
assert.deepEqual(sortCarry([candidate(1, { rooms: [R1] }), candidate(2, { rooms: [R1], startMinutes: 600, endMinutes: 660 })], engine(), none).ready, [1, 2]);

// A class that cannot be placed at all is reported, and frees the class it would have clashed with.
const unsuitable = sortCarry([candidate(1, { rooms: [R1], courseType: "sessional", requiredRoomCapability: "computer" }), candidate(2, { rooms: [R1] })], engine(), none);
assert.deepEqual([unsuitable.ready, unsuitable.choices, unsuitable.blocked.map((item) => item.id)], [[2], [], [1]]);
assert.ok(unsuitable.blocked[0].reasons.length > 0);
assert.deepEqual(sortCarry([candidate(1, { rooms: [LAB], courseType: "sessional", requiredRoomCapability: "computer" })], engine(), none).ready, [1]);
assert.deepEqual(sortCarry([candidate(1, { dayOfWeek: 6 })], engine(), none).blocked.map((item) => item.id), [1], "outside class hours");

// A class already placed wins over a copied one; clashes among placed classes are not this page's business.
const placed = [view(50, { rooms: [R1] }), view(51, { rooms: [R1] })];
const against = sortCarry([candidate(1, { rooms: [R1] }), candidate(2)], engine(placed), none);
assert.deepEqual([against.ready, against.blocked.map((item) => item.id)], [[2], [1]]);

// A group that needs one more class, with two on offer.
const twice = [candidate(1, { teachingGroupId: 9, batch: 9 }), candidate(2, { teachingGroupId: 9, batch: 9, dayOfWeek: 1 })];
const limited = sortCarry(twice, engine(), new Map([[9, 1]]));
assert.deepEqual([limited.ready, limited.choices[0].limits[0].max], [[], 1]);
assert.match(selectionProblems(new Set([1, 2]), limited.choices, label)[0], /needs only 1 more class each week/);
assert.deepEqual(sortCarry(twice, engine(), new Map([[9, 2]])).ready, [1, 2]);
assert.deepEqual(sortCarry(twice, engine(), new Map([[9, null]])).ready, [1, 2], "no recorded number is no limit");

assert.equal(alreadyPlaced(view(-1, { teachingGroupId: 9 }), [view(50, { teachingGroupId: 9, startMinutes: 570, endMinutes: 630 })]), true);
assert.equal(alreadyPlaced(view(-1, { teachingGroupId: 9 }), [view(50, { teachingGroupId: 9, dayOfWeek: 1 })]), false);

// The same teachers keep their own share of the classes; a changed group uses the new teachers.
const own = [{ teacherId: T1.id, role: "co_teacher" }];
assert.deepEqual(carriedTeachers(own, [T1.id, T2.id], [T2.id, T1.id]), own);
assert.deepEqual(carriedTeachers(own, [T1.id, T2.id], [T1.id, T3.id]), [{ teacherId: T1.id, role: "instructor" }, { teacherId: T3.id, role: "instructor" }]);
assert.deepEqual(carriedTeachers(own, [T1.id], []), []);
assert.deepEqual(carriedTeachers([], [T1.id], [T1.id]), [{ teacherId: T1.id, role: "instructor" }]);
console.log("Class-time copy: ready, clash, chain, limit, unsuitable, already placed and teacher rules verified.");
