/**
 * FIX-01: the wording of five routine problems, for department staff. Only the words are new, so each
 * problem's id, kind and severity is checked beside them.
 */
import assert from "node:assert/strict";
import { analyzeSchedule } from "../src/lib/conflicts";
import type { ExternalCommitmentView, MeetingView } from "../src/lib/serialize";

const room = { id: 7, code: "NB-407", capacity: 40, roomType: "classroom", capabilities: [], building: "NB" };
const meeting = (id: number, extra: Partial<MeetingView> = {}) => ({
  id, teachingGroupId: id, dayOfWeek: 1, startMinutes: 540, endMinutes: 600, courseCode: `CSE-${id}`, courseTitle: "Synthetic",
  courseType: "theory", courseCredits: 3, requiredRoomCapability: null, owningDepartmentCode: "CSE", deliveryMode: "fixed",
  isException: false, exceptionNote: null, customTimeLabel: null, highlightColor: null, pendingReconciliation: false,
  teachers: [], rooms: [], externalAudienceLabel: null, externalStudentCount: null,
  audiences: [{ batchId: 23, batchLabel: "23B", stream: "HSC", semester: 1, studentCount: 30, countStatus: "verified" }], ...extra,
}) as unknown as MeetingView;
const reservation = {
  id: 5, kind: "room_reservation", completenessLevel: "complete", counterpartDepartment: "EEE", teacherId: null, teacherShortCode: null, teacherName: null,
  roomId: 7, roomCode: "NB-407", courseLabel: null, audienceLabel: null, dayOfWeek: 1, startMinutes: 570, endMinutes: 630, credits: null,
  verificationStatus: "verified", source: null, lastVerifiedAt: null, notes: null,
} as ExternalCommitmentView;
const windows = [{ id: 1, termId: 1, batchId: null, stream: "HSC", dayOfWeek: 1, startMinutes: 480, endMinutes: 1000, note: null }];
/** The one problem of this kind that the meetings give. */
function only(id: string, meetings: MeetingView[], externals: ExternalCommitmentView[] = []) {
  const found = analyzeSchedule({ meetings, externals, breaks: [], windows }).filter((issue) => issue.id === id);
  assert.equal(found.length, 1, id);
  const { severity, type, title, detail } = found[0];
  return [severity, type, title, detail];
}

// A negative id is a class not saved yet: it runs all term, so no dates are needed here.
assert.deepEqual(only("erc-5--1", [meeting(-1, { courseCode: "CSE-1", rooms: [room] as never })], [reservation]), ["blocker", "external_room_conflict",
  "External reservation clash: NB-407", "NB-407 is reserved by EEE on Sunday 9:30 AM – 10:30 AM — overlaps CSE-1. Choose another room or time."]);
assert.deepEqual(only("dup-1-2", [meeting(1), meeting(2, { teachingGroupId: 1, courseCode: "CSE-1" })]), ["blocker", "audience_overlap",
  "Same class placed twice", "CSE-1 has two classes at overlapping times for the same class group. Move or remove one; a shared class is entered only once."]);
assert.deepEqual(only("wex-23-1", [meeting(1, { dayOfWeek: 6, isException: true, exceptionNote: "Agreed" })]), ["warning", "window_exception_in_use",
  "Approved HSC-23B Friday exception in use", "CSE-1 runs outside the regular HSC teaching days with an approved exception (Agreed)."]);
const unknown = [{ batchId: 23, batchLabel: "23B", stream: "HSC", semester: 1, studentCount: null, countStatus: "unknown" }];
assert.deepEqual(only("capu-1-7", [meeting(1, { rooms: [room] as never, audiences: unknown as never })]), ["warning", "capacity_unverified",
  "Unverified audience size in NB-407", "Audience size for CSE-1 is unknown (NB-407 seats 40). Check the number of students before publishing."]);
assert.deepEqual(only("prc-1", [meeting(1, { pendingReconciliation: true })]), ["warning", "pending_reconciliation",
  "Confirm the class time: CSE-1", "The HSC and Diploma routines gave different times for this class. Confirm the right one before publishing."]);

console.log("Conflict messages: 5 passed.");
