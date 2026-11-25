/** GOV-01A database-free rules (AC-01–AC-05): fingerprint, comparison, notes and who may act. */
import assert from "node:assert/strict";
import { buildSnapshot, type MeetingView } from "../src/lib/serialize";
import {
  changeCount, compareRoutines, digestOf, isOpen, parseNote, parseSummary, refusal, CHANGED_SINCE_SUBMISSION,
} from "../src/lib/publication-review";
import { contentFingerprint } from "../src/lib/publication-fingerprint";

const teacher = (id: number, shortCode: string) => ({ id, shortCode, fullName: shortCode, homeDepartmentCode: "CSE", designation: null, isExternalCse: false, role: "teacher" });
const room = (id: number, code: string) => ({ id, code, building: "NB", roomType: "theory", capabilities: [], capacity: 40 });
const audience = (batchId: number, batchLabel: string) => ({ batchId, batchLabel, stream: "HSC" as const, semester: 3, studentCount: 40 });
const meeting = (id: number, patch: Partial<MeetingView> = {}): MeetingView => ({
  id, teachingGroupId: id, dayOfWeek: 2, startMinutes: 540, endMinutes: 615, courseCode: `CSE-${2200 + id}`, courseTitle: "Course", courseType: "theory",
  courseCredits: 3, requiredRoomCapability: null, owningDepartmentCode: "CSE", deliveryMode: "in_person", isException: false, exceptionNote: null,
  customTimeLabel: null, highlightColor: null, pendingReconciliation: false, teachers: [teacher(1, "AB")], rooms: [room(1, "NB-302")],
  audiences: [audience(1, "26B")], externalAudienceLabel: null, externalStudentCount: null, ...patch,
});
const snapshot = (meetings: MeetingView[], extra: { versionNumber?: number; generatedAt?: string } = {}) => buildSnapshot({
  meetings, term: { id: 1, name: "Synthetic", academicYear: 2027, effectiveFrom: "2027-01-01" }, versionNumber: extra.versionNumber ?? 1,
  batches: [], breaks: [], externals: [], issues: [], generatedAt: extra.generatedAt ?? "2027-01-01T00:00:00.000Z",
  metadata: { teachers: [], courses: [], classRepresentatives: [], queryContacts: [], sourceReconciliations: [] },
  timeGrid: { patterns: [], dayPlans: [] },
});

// D-3: the fingerprint ignores generation time, version number, key order and row order, and nothing else.
const base = [meeting(1), meeting(2)];
const print = contentFingerprint(snapshot(base));
assert.match(print, /^[0-9a-f]{64}$/);
assert.equal(contentFingerprint(snapshot(base, { versionNumber: 7, generatedAt: "2030-05-05T05:05:05.000Z" })), print, "time and number are excluded");
assert.equal(contentFingerprint(snapshot([base[1], base[0]])), print, "class order is irrelevant");
const reordered = JSON.parse(JSON.stringify(snapshot(base)));
reordered.term = { effectiveFrom: "2027-01-01", academicYear: 2027, name: "Synthetic", id: 1 };
assert.equal(contentFingerprint(reordered), print, "key order is irrelevant");
for (const changed of [
  [meeting(1, { rooms: [room(2, "NB-304")] }), base[1]],
  [meeting(1, { exceptionNote: "Projector fault" }), base[1]],
  [meeting(1, { highlightColor: "#fff" }), base[1]],
  [base[0]],
]) assert.notEqual(contentFingerprint(snapshot(changed)), print, "any published field changes the fingerprint");
const withContact = snapshot(base); withContact.metadata.queryContacts = [{ fullName: "Office", designation: "Clerk", phone: "0", email: null, sortOrder: 1 }];
assert.notEqual(contentFingerprint(withContact), print, "publication contacts are part of the content");

// D-4: comparison by class id; a moved class is changed with day and time named.
const published = { versionNumber: 3, meetings: [meeting(1), meeting(2), meeting(3)] };
const draft = [
  meeting(1, { rooms: [room(2, "NB-304")] }),
  meeting(2, { dayOfWeek: 4, startMinutes: 690, endMinutes: 765 }),
  meeting(4, { dayOfWeek: 1, teachers: [teacher(2, "CD"), teacher(1, "AB")] }),
];
const comparison = compareRoutines(published, draft);
assert.equal(comparison.baseline, 3);
assert.deepEqual(comparison.added.map((c) => c.id), [4]);
assert.match(comparison.added[0].label, /^CSE-2204 · 26B · Sun 09:00/);
assert.match(comparison.added[0].label, /AB, CD$/, "teachers are listed in a stable order");
assert.deepEqual(comparison.removed.map((c) => c.id), [3]);
assert.deepEqual(comparison.changed.map((c) => [c.id, c.changes.map((x) => x.field)]), [[1, ["room"]], [2, ["day", "time"]]]);
assert.deepEqual(comparison.changed[0].changes[0], { field: "room", before: "NB-302", after: "NB-304" });
assert.equal(changeCount(comparison), 4);
assert.deepEqual(compareRoutines(published, published.meetings), { baseline: 3, added: [], removed: [], changed: [] }, "identical routines have no changes");
assert.deepEqual(compareRoutines(published, [meeting(1, { teachers: [teacher(1, "AB")] }), meeting(2), meeting(3)]).changed, [], "equal values are not changes");
const first = compareRoutines(null, draft);
assert.deepEqual([first.baseline, first.added.length, first.removed.length, first.changed.length], [null, 0, 0, 0], "a first publication lists no changes");
assert.deepEqual(digestOf(3, 2, comparison), { classes: 3, warnings: 2, added: 1, removed: 1, changed: 2, baseline: 3 });
assert.equal(compareRoutines(published, [meeting(1, { audiences: [audience(2, "28B")] }), meeting(2), meeting(3)]).changed[0].changes[0].field, "audience");

// D-5: summary 3–500, rejection note 1–500, optional notes may be empty.
assert.equal(parseSummary("  Room swap  "), "Room swap");
for (const bad of ["", "  ", "ab", "x".repeat(501), 5, null, undefined]) assert.equal(parseSummary(bad), undefined, String(bad));
assert.equal(parseSummary("x".repeat(500))?.length, 500);
assert.equal(parseSummary("ঘর বদল"), "ঘর বদল", "characters, not bytes, are counted");
assert.equal(parseNote("", false), null); assert.equal(parseNote(undefined, false), null);
assert.equal(parseNote("", true), undefined); assert.equal(parseNote("No", true), "No");
assert.equal(parseNote("x".repeat(501), false), undefined); assert.equal(parseNote(42, false), undefined);

// D-2: separation of duties and state gates.
const coordinator = { id: 1, canManage: true, canApprove: false };
const approver = { id: 2, canManage: false, canApprove: true };
const admin = { id: 1, canManage: true, canApprove: true }; // the submitter, holding both capabilities
const viewer = { id: 3, canManage: false, canApprove: false };
const submitted = { status: "submitted", submittedById: 1, changed: false };
const approved = { ...submitted, status: "approved" };
assert.equal(refusal("approve", submitted, approver), null);
assert.equal(refusal("reject", submitted, approver), null);
assert.match(refusal("approve", submitted, admin)!, /another person/, "the submitter cannot approve, even with both capabilities");
assert.match(refusal("reject", submitted, admin)!, /another person/);
assert.match(refusal("approve", submitted, coordinator)!, /permission/);
assert.equal(refusal("approve", { ...submitted, changed: true }, approver), CHANGED_SINCE_SUBMISSION);
assert.equal(refusal("reject", { ...submitted, changed: true }, approver), null, "a changed request can still be rejected");
assert.match(refusal("approve", approved, approver)!, /already approved/);
assert.equal(refusal("publish", approved, coordinator), null, "the submitter may publish once approved");
assert.equal(refusal("publish", approved, approver), null);
assert.match(refusal("publish", submitted, approver)!, /not been approved/);
assert.equal(refusal("publish", { ...approved, changed: true }, coordinator), CHANGED_SINCE_SUBMISSION);
assert.match(refusal("publish", approved, viewer)!, /permission/);
assert.equal(refusal("withdraw", submitted, coordinator), null);
assert.equal(refusal("withdraw", approved, admin), null);
assert.match(refusal("withdraw", submitted, approver)!, /Only the person who submitted/);
for (const status of ["published", "rejected", "withdrawn", "closed"]) {
  assert.equal(isOpen(status), false);
  for (const command of ["approve", "reject", "withdraw", "publish"] as const) assert.notEqual(refusal(command, { ...submitted, status }, command === "withdraw" ? coordinator : approver), null, `${command} on ${status}`);
}
assert.ok(isOpen("submitted") && isOpen("approved"));

console.log("GOV-01A publication review: fingerprint, comparison, notes and separation of duties verified.");
