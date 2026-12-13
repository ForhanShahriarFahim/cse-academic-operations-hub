/** ATT-03B: real create/details actions, routine link, calendar confirmation, Present default, Today match and routine delete guard. */
import assert from "node:assert/strict";
import { asc, eq } from "drizzle-orm";
import { loadApp, report, signInAs } from "./controlled-runtime";
import type { ActionResult } from "../../../src/lib/action-result";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const context = loadApp<typeof import("../../../src/lib/term-context")>("src/lib/term-context.ts");
const actions = loadApp<typeof import("../../../src/lib/academic-actions")>("src/lib/academic-actions.ts");
const routineActions = loadApp<typeof import("../../../src/lib/actions")>("src/lib/actions.ts");
const operations = loadApp<typeof import("../../../src/lib/academic-operations")>("src/lib/academic-operations.ts");
const directory = loadApp<typeof import("../../../src/lib/attendance-directory")>("src/lib/attendance-directory.ts");
const selection = loadApp<typeof import("../../../src/lib/attendance-selection")>("src/lib/attendance-selection.ts");

const form = (values: Record<string, unknown>) => { const f = new FormData(); for (const [key, value] of Object.entries(values)) if (value !== undefined) f.set(key, String(value)); return f; };
const ok = (r: ActionResult) => { assert.equal(r.ok, true, `${r.message} ${JSON.stringify(r.outcome)}`); return r; };
const kind = (r: ActionResult) => r.outcome?.kind;
const field = (r: ActionResult) => r.outcome?.kind === "validation" ? Object.keys(r.outcome.fieldErrors)[0] : undefined;

async function main() {
  const lines: string[] = [];
  signInAs("admin@example.invalid");
  const token = (await context.captureActiveContext()).writeContext;
  const [group, lab] = await db.select().from(s.teachingGroups).orderBy(asc(s.teachingGroups.id));
  const [theory] = await db.select().from(s.meetings).where(eq(s.meetings.teachingGroupId, group.id)).orderBy(asc(s.meetings.id));
  const [labMeeting] = await db.select().from(s.meetings).where(eq(s.meetings.teachingGroupId, lab.id)).orderBy(asc(s.meetings.id));
  assert.equal(theory.dayOfWeek, 0, "fixture theory class is on Saturdays");
  await db.update(s.portalUsers).set({ status: "active" }).where(eq(s.portalUsers.email, "teacher-a@example.invalid"));
  const session = async (id: number) => (await db.select().from(s.attendanceSessions).where(eq(s.attendanceSessions.id, id)))[0];
  const records = async (id: number) => db.select().from(s.attendanceRecords).where(eq(s.attendanceRecords.sessionId, id));
  const audits = () => db.select().from(s.auditEvents).orderBy(asc(s.auditEvents.id));
  const snapshot = async () => JSON.stringify([await db.select().from(s.attendanceSessions).orderBy(asc(s.attendanceSessions.id)), await db.select().from(s.attendanceRecords).orderBy(asc(s.attendanceRecords.id)), await audits()]);
  const noWrite = async (work: () => Promise<ActionResult>) => { const before = await snapshot(); const result = await work(); assert.equal(await snapshot(), before, `wrote despite ${result.message}`); return result; };
  const create = (values: Record<string, unknown>) => actions.createAttendanceSessionAction(form({ teachingGroupId: group.id, phase: "midterm", ...values }), token);
  const routine = (classDate: string, extra: Record<string, unknown> = {}) => create({ classDate, basis: "routine", meetingId: theory.id, ...extra });
  const unscheduled = (classDate: string, extra: Record<string, unknown> = {}) => create({ classDate, basis: "unscheduled", unscheduledKind: "makeup", unscheduledReason: "Makeup for a missed class", startTime: "14:00", endTime: "15:30", ...extra });
  const latest = async () => (await db.select().from(s.attendanceSessions).orderBy(asc(s.attendanceSessions.id))).at(-1)!;
  const existing = (await db.select().from(s.attendanceSessions)).map(row => [row.id, row.scheduleBasis, row.unscheduledKind, row.unscheduledReason]);
  for (const row of existing) assert.deepEqual(row.slice(1), ["unrecorded", null, null], "existing sessions read as not recorded");

  // AC-01: routine link; time comes from the class; Present default (D-4).
  signInAs("teacher-a@example.invalid");
  const created = ok(await routine("2026-06-20", { startTime: "07:00", endTime: "08:00" }));
  const a = await latest();
  assert.equal(created.outcome?.kind === "success" ? created.outcome.entityId : null, a.id, "the new session id is returned so the roll-call opens");
  assert.deepEqual([a.scheduleBasis, a.meetingId, a.startMinutes, a.endMinutes, a.unscheduledKind, a.unscheduledReason, a.status], ["routine", theory.id, theory.startMinutes, theory.endMinutes, null, null, "draft"]);
  const marks = await records(a.id);
  assert.ok(marks.length > 0 && marks.every(row => row.status === "present"), "every captured student starts Present");
  const createAudit = (await audits()).at(-1)!;
  assert.equal(createAudit.action, "attendance.session.create");
  assert.match(String((createAudit.detail as { basis: string }).basis), /^Routine · Sat /);
  for (const [label, values, expected] of [
    ["wrong weekday", { classDate: "2026-06-21", basis: "routine", meetingId: theory.id }, "meetingId"],
    ["another group's class", { classDate: "2026-06-21", basis: "routine", meetingId: labMeeting.id }, "meetingId"],
    ["unknown class", { classDate: "2026-06-27", basis: "routine", meetingId: 999999 }, "meetingId"],
    ["before the routine applies", { classDate: "2026-06-06", basis: "routine", meetingId: theory.id }, "meetingId"],
    ["no basis", { classDate: "2026-06-27" }, "basis"],
    ["routine with a reason", { classDate: "2026-06-27", basis: "routine", meetingId: theory.id, unscheduledReason: "Extra" }, "basis"],
    ["unscheduled without reason", { classDate: "2026-06-27", basis: "unscheduled", unscheduledKind: "extra" }, "unscheduledReason"],
    ["unscheduled short reason", { classDate: "2026-06-27", basis: "unscheduled", unscheduledKind: "extra", unscheduledReason: "no" }, "unscheduledReason"],
    ["unknown kind", { classDate: "2026-06-27", basis: "unscheduled", unscheduledKind: "holiday", unscheduledReason: "Valid reason" }, "unscheduledKind"],
  ] as const) {
    const result = await noWrite(() => create(values));
    assert.equal(field(result), expected, `${label}: ${result.message}`);
  }
  assert.equal(kind(await noWrite(() => routine("2026-06-20"))), "conflict", "the same routine class twice on one date is a duplicate");
  lines.push("Routine-linked creation stores the class and takes its time, returns the new session, starts every student Present and audits the basis; wrong weekday, another group's class, unknown class, pre-effective date, missing basis, routine reason, invalid unscheduled kind/reason and a duplicate write nothing.");

  // AC-02: unscheduled creation keeps typed times and the reason.
  ok(await unscheduled("2026-06-24"));
  const b = await latest();
  assert.deepEqual([b.scheduleBasis, b.meetingId, b.unscheduledKind, b.unscheduledReason, b.startMinutes, b.endMinutes], ["unscheduled", null, "makeup", "Makeup for a missed class", 840, 930]);

  // AC-03: calendar confirmation (D-8).
  signInAs("admin@example.invalid");
  await db.insert(s.termCalendars).values({ termId: token.activeTermId, teachingStart: "2026-06-07", teachingEnd: "2026-09-20", teachingSource: "Synthetic calendar" });
  await db.insert(s.termCalendarEntries).values([
    { termId: token.activeTermId, kind: "public_holiday", title: "Synthetic holiday", startDate: "2026-07-04", endDate: "2026-07-04", source: "Synthetic calendar" },
    { termId: token.activeTermId, kind: "midterm", title: "Synthetic midterms", startDate: "2026-08-01", endDate: "2026-08-08", regularClasses: "suspended", source: "Synthetic calendar" },
  ]);
  signInAs("teacher-a@example.invalid");
  for (const date of ["2026-07-04", "2026-08-01", "2026-09-26"]) {
    const refused = await noWrite(() => routine(date));
    assert.equal(field(refused), "holdAnyway", `${date}: ${refused.message}`);
  }
  ok(await routine("2026-07-04", { holdAnyway: "yes" }));
  const held = (await audits()).at(-1)!;
  assert.deepEqual([(held.detail as { heldAnyway: boolean }).heldAnyway, (held.detail as { calendar: string }).calendar], [true, "Regular classes suspended"]);
  ok(await routine("2026-07-11"));
  assert.equal(((await audits()).at(-1)!.detail as { heldAnyway: unknown }).heldAnyway, null, "an ordinary teaching day needs no confirmation");
  assert.equal(kind(await noWrite(() => routine("2026-10-03", { holdAnyway: "yes" }))), "validation", "outside the term has no override");
  const loaded = await operations.getAttendanceData(group.id);
  assert.equal(loaded.termCalendar?.entries.length, 2);
  assert.ok(loaded.routine?.draft.every(item => item.teachingGroupId === group.id), "only this group's routine reaches the page");
  assert.ok(loaded.sessions.some(row => row.basisLabel === "Unscheduled · Makeup — Makeup for a missed class"));
  lines.push("Closures, exam days with classes suspended and dates outside teaching dates need \"Hold this class anyway\" (audited); teaching days need none; outside the term has no override; the loader returns this group's routine, the calendar and basis labels.");

  // AC-02: Edit details on draft/reopened only, with revision, duplicate and audit checks.
  const revision = (await session(b.id)).revision;
  const audited = (await audits()).length;
  assert.match(ok(await actions.changeAttendanceDetailsAction(b.id, { revision, basis: "unscheduled", unscheduledKind: "makeup", unscheduledReason: "Makeup for a missed class", startTime: "14:00", endTime: "15:30" }, token)).message, /No details changed/);
  assert.equal((await audits()).length, audited, "an unchanged details save writes no event");
  assert.equal(kind(await noWrite(() => actions.changeAttendanceDetailsAction(b.id, { revision: revision + 5, basis: "unscheduled", unscheduledKind: "extra", unscheduledReason: "Extra class" }, token))), "stale");
  assert.equal(field(await noWrite(() => actions.changeAttendanceDetailsAction(b.id, { revision, basis: "routine", meetingId: theory.id }, token))), "meetingId", "24 June is a Wednesday");
  ok(await actions.changeAttendanceDetailsAction(b.id, { revision, basis: "unscheduled", unscheduledKind: "extra", unscheduledReason: "Extra revision class", startTime: "16:00", endTime: "17:00" }, token));
  const edited = await session(b.id);
  assert.deepEqual([edited.unscheduledKind, edited.unscheduledReason, edited.startMinutes, edited.endMinutes, edited.revision], ["extra", "Extra revision class", 960, 1020, revision + 1]);
  const detailsAudit = (await audits()).at(-1)!;
  assert.equal(detailsAudit.action, "attendance.details");
  assert.deepEqual(detailsAudit.detail, { from: "draft", to: "draft", basisChange: { from: "Unscheduled · Makeup — Makeup for a missed class", to: "Unscheduled · Extra — Extra revision class" } });
  assert.deepEqual([(detailsAudit.before as { startMinutes: number }).startMinutes, (detailsAudit.after as { startMinutes: number }).startMinutes], [840, 960]);
  ok(await unscheduled("2026-06-24", { startTime: "10:00", endTime: "11:00", unscheduledKind: "extra" }));
  const duplicate = await noWrite(() => actions.changeAttendanceDetailsAction(b.id, { revision: revision + 1, basis: "unscheduled", unscheduledKind: "extra", unscheduledReason: "Clash", startTime: "10:00", endTime: "11:00" }, token));
  assert.equal(kind(duplicate), "conflict");
  // A pre-ATT-03B session (not recorded) can be given a basis while editable.
  const legacy = await session(Number(existing[0][0]));
  ok(await actions.changeAttendanceDetailsAction(legacy.id, { revision: legacy.revision, basis: "routine", meetingId: theory.id }, token));
  assert.deepEqual([(await session(legacy.id)).scheduleBasis, (await session(legacy.id)).meetingId], ["routine", theory.id]);
  // Submitted sessions are read-only; viewers and other teachers are refused.
  const submitValues = (await records(a.id)).map(row => ({ studentId: row.studentId, status: "present" }));
  ok(await actions.changeAttendanceSessionAction(a.id, { command: "submit", revision: (await session(a.id)).revision, values: submitValues }, token));
  const submittedRevision = (await session(a.id)).revision;
  assert.equal(kind(await noWrite(() => actions.changeAttendanceDetailsAction(a.id, { revision: submittedRevision, basis: "unscheduled", unscheduledKind: "extra", unscheduledReason: "Too late" }, token))), "conflict");
  signInAs(null);
  assert.equal(kind(await noWrite(() => actions.changeAttendanceDetailsAction(b.id, { revision: revision + 1, basis: "unscheduled", unscheduledKind: "other", unscheduledReason: "Anonymous" }, token))), "permission");
  signInAs("teacher-a@example.invalid");
  lines.push("Edit details: unchanged saves write nothing; stale revision, wrong-weekday routine and a duplicate time are refused; a change records before/after values and both basis labels; a not-recorded session can be linked; submitted sessions and anonymous users are refused.");

  // AC-04 / AC-06: Today match accepts the linked class even after it moves; the routine delete guard now protects it.
  const sessions = await directory.todayAttendanceSessions(token.activeTermId, "2026-06-20", [group.id]);
  const moved = { id: theory.id, teachingGroupId: group.id, startMinutes: theory.startMinutes + 15, endMinutes: theory.endMinutes + 15 };
  assert.equal(selection.exactSlotSession(sessions, moved)?.id, a.id, "linked session matches the moved class");
  const legacyOnly = sessions.map(row => ({ ...row, scheduleBasis: "unrecorded" }));
  assert.equal(selection.exactSlotSession(legacyOnly, moved), undefined, "pre-ATT-03B sessions keep the exact-time rule");
  signInAs("admin@example.invalid");
  const blocked = await routineActions.deleteMeetingAction(theory.id, theory.revision, token);
  assert.equal(blocked.ok, false, "a routine class with linked attendance cannot be deleted");
  assert.ok((await db.select().from(s.meetings).where(eq(s.meetings.id, theory.id))).length === 1);
  lines.push("Today matches a session linked to its routine class even after the class moves (pre-ATT-03B sessions keep exact time); deleting a routine class with linked attendance is refused.");
  report({ lines });
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
