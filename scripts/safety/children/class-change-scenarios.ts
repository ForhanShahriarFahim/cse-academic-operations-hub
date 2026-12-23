/** RUT-05A: real record/withdraw actions, checks, the class-change lock, attendance on the dated schedule and the substitute's access. */
import assert from "node:assert/strict";
import { asc, eq } from "drizzle-orm";
import { loadApp, report, signInAs } from "./controlled-runtime";
import { fingerprintDatabase } from "../fingerprint";
import type { ActionResult } from "../../../src/lib/action-result";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const context = loadApp<typeof import("../../../src/lib/term-context")>("src/lib/term-context.ts");
const changes = loadApp<typeof import("../../../src/lib/class-change-actions")>("src/lib/class-change-actions.ts");
const store = loadApp<typeof import("../../../src/lib/class-change-store")>("src/lib/class-change-store.ts");
const rules = loadApp<typeof import("../../../src/lib/class-changes")>("src/lib/class-changes.ts");
const actions = loadApp<typeof import("../../../src/lib/academic-actions")>("src/lib/academic-actions.ts");
const operations = loadApp<typeof import("../../../src/lib/academic-operations")>("src/lib/academic-operations.ts");
const directory = loadApp<typeof import("../../../src/lib/attendance-directory")>("src/lib/attendance-directory.ts");
const portal = loadApp<typeof import("../../../src/lib/data")>("src/lib/data.ts");
const auth = loadApp<typeof import("../../../src/lib/auth")>("src/lib/auth/index.ts");
const pub = loadApp<typeof import("../../../src/lib/public-routine")>("src/lib/public-routine.ts");

const form = (values: Record<string, unknown>) => { const f = new FormData(); for (const [key, value] of Object.entries(values)) if (value !== undefined) f.set(key, String(value)); return f; };
const ok = (r: ActionResult) => { assert.equal(r.ok, true, `${r.message} ${JSON.stringify(r.outcome)}`); return r; };
const kind = (r: ActionResult) => r.outcome?.kind;
const field = (r: ActionResult) => r.outcome?.kind === "validation" ? Object.keys(r.outcome.fieldErrors)[0] : undefined;
const ALL_CONFIRMATIONS = ["holdAnyway", "classHours", "roomFit", "pastDate"];
// Class changes write only these; everything else (publications, routine, outputs) must stay byte-identical.
const CHANGING = new Set(["public.class_changes", "public.class_change_rooms", "public.class_change_teachers", "public.audit_events",
  "public.attendance_sessions", "public.attendance_records", "public.portal_users", "public.role_assignments"]);

async function main() {
  const lines: string[] = [];
  const raw = (db as unknown as { $client: import("../database").Queryable }).$client;
  signInAs("admin@example.invalid");
  const token = (await context.captureActiveContext()).writeContext;
  const [group, lab] = await db.select().from(s.teachingGroups).orderBy(asc(s.teachingGroups.id));
  const [theory] = await db.select().from(s.meetings).where(eq(s.meetings.teachingGroupId, group.id)).orderBy(asc(s.meetings.id));
  const [labMeeting] = await db.select().from(s.meetings).where(eq(s.meetings.teachingGroupId, lab.id)).orderBy(asc(s.meetings.id));
  const [sya, syb] = await db.select().from(s.teachers).orderBy(asc(s.teachers.id));
  const rooms = await db.select().from(s.rooms).orderBy(asc(s.rooms.id));
  const classroom = rooms.find(r => r.code === "SX-101")!, labRoom = rooms.find(r => r.code === "SX-406")!;
  assert.deepEqual([theory.dayOfWeek, labMeeting.dayOfWeek], [0, 1], "theory on Saturdays, lab on Sundays");
  const before = await fingerprintDatabase(raw);
  const publicBefore = JSON.stringify(await pub.getPublicRoutineData());

  // A second teacher account (SYB, not assigned to the theory group) and an active teacher-a.
  const [admin] = await db.select().from(s.portalUsers).where(eq(s.portalUsers.email, "admin@example.invalid"));
  await db.update(s.portalUsers).set({ status: "active" }).where(eq(s.portalUsers.email, "teacher-a@example.invalid"));
  const [teacherB] = await db.insert(s.portalUsers).values({ email: "teacher-b@example.invalid", displayName: "Synthetic Teacher B", teacherId: syb.id, status: "active" }).returning();
  await db.insert(s.roleAssignments).values({ userId: teacherB.id, role: "teacher", grantedByUserId: admin.id, activeFrom: new Date("2026-05-02T00:00:00Z") });

  const state = async () => JSON.stringify([await db.select().from(s.classChanges).orderBy(asc(s.classChanges.id)), await db.select().from(s.classChangeRooms).orderBy(asc(s.classChangeRooms.id)),
    await db.select().from(s.classChangeTeachers).orderBy(asc(s.classChangeTeachers.id)), await db.select().from(s.attendanceSessions).orderBy(asc(s.attendanceSessions.id)),
    await db.select().from(s.auditEvents).orderBy(asc(s.auditEvents.id))]);
  const noWrite = async (work: () => Promise<ActionResult>) => { const prior = await state(); const result = await work(); assert.equal(await state(), prior, `wrote despite ${result.message}`); return result; };
  const audits = () => db.select().from(s.auditEvents).orderBy(asc(s.auditEvents.id));
  const record = (values: Record<string, unknown>) => changes.recordClassChangeAction({ confirmations: ALL_CONFIRMATIONS, ...values }, token);
  const withdraw = (id: number, reason = "Recorded by mistake") => changes.withdrawClassChangeAction(id, reason, token);
  const latestChange = async () => (await db.select().from(s.classChanges).orderBy(asc(s.classChanges.id))).at(-1)!;
  const latestSession = async () => (await db.select().from(s.attendanceSessions).orderBy(asc(s.attendanceSessions.id))).at(-1)!;
  const cancel = (classDate: string, extra: Record<string, unknown> = {}) => record({ kind: "cancel", classDate, meetingId: theory.id, reasonCategory: "teacher_unavailable", note: "Exam duty", ...extra });
  const makeup = (extra: Record<string, unknown> = {}) => record({ kind: "makeup", classDate: "2026-06-21", teachingGroupId: group.id, startTime: "14:00", endTime: "15:15",
    roomIds: [classroom.id], teacherIds: [sya.id], note: "Make-up for the cancelled class", ...extra });
  const create = (values: Record<string, unknown>) => actions.createAttendanceSessionAction(form({ teachingGroupId: group.id, phase: "midterm", ...values }), token);

  // AC-02 permissions: the teacher (coordinator role expired) and an anonymous caller write nothing.
  signInAs("teacher-a@example.invalid");
  assert.equal(kind(await noWrite(() => cancel("2026-06-20"))), "permission");
  assert.equal((await changes.checkClassChangeAction({ kind: "cancel", classDate: "2026-06-20", meetingId: theory.id })).ok, false);
  signInAs(null);
  assert.equal(kind(await noWrite(() => cancel("2026-06-20"))), "permission");
  signInAs("admin@example.invalid");

  // Cancel: fields, refusals and one audit event.
  for (const [label, values, expected] of [
    ["no reason", { reasonCategory: undefined }, "reasonCategory"],
    ["short note", { note: "no" }, "note"],
    ["over-long note", { note: "x".repeat(301) }, "note"],
    ["wrong weekday", { classDate: "2026-06-21" }, "meetingId"],
    ["outside the term", { classDate: "2026-10-03" }, "classDate"],
  ] as const) assert.equal(field(await noWrite(() => cancel((values as { classDate?: string }).classDate ?? "2026-06-20", values))), expected, label);
  assert.equal(kind(await noWrite(() => cancel("2026-06-13"))), "conflict", "a non-voided session on that date refuses the cancel");
  const auditCount = (await audits()).length;
  ok(await cancel("2026-06-20"));
  const c1 = await latestChange();
  assert.deepEqual([c1.kind, c1.status, c1.meetingId, c1.teachingGroupId, c1.startMinutes, c1.endMinutes, c1.reasonCategory, c1.note],
    ["cancel", "active", theory.id, group.id, theory.startMinutes, theory.endMinutes, "teacher_unavailable", "Exam duty"]);
  assert.equal((c1.routineCopy as { startMinutes: number }).startMinutes, theory.startMinutes, "the routine copy is stored");
  const recorded = (await audits()).slice(auditCount);
  assert.deepEqual(recorded.map(a => a.action), ["class_change.record"]);
  assert.equal(kind(await noWrite(() => cancel("2026-06-20"))), "validation", "already cancelled");
  lines.push("Only manage_routine holders record changes (teacher and anonymous write nothing); cancel requires a reason category and a 3–300 character note, refuses a wrong weekday, a date outside the term, a date with a non-voided session and a second cancel, and writes the row with its routine copy and one class_change.record audit.");

  // Attendance follows the schedule: the cancelled class has no roll-call.
  signInAs("teacher-a@example.invalid");
  assert.equal(field(await noWrite(() => create({ classDate: "2026-06-20", basis: "routine", meetingId: theory.id }))), "meetingId", "cancelled class refuses a session");
  signInAs("admin@example.invalid");

  // Make-up checks: blockers, confirmations and stale/concurrent bookings.
  const clash = await noWrite(() => makeup({ startTime: "10:00", endTime: "11:00", roomIds: [labRoom.id] }));
  assert.equal(kind(clash), "conflict", "lab room and SYA are busy on Sunday 10:00");
  assert.ok((clash.issues ?? []).length >= 2, "teacher and room clashes are listed");
  const preview = await changes.checkClassChangeAction({ kind: "makeup", classDate: "2026-06-21", teachingGroupId: group.id, startTime: "14:00", endTime: "15:15",
    roomIds: [classroom.id], teacherIds: [sya.id], replacesChangeId: c1.id });
  const needed = rules.neededConfirmations(preview.items);
  assert.ok(needed.includes("pastDate"), "a past date needs confirmation");
  assert.equal(field(await noWrite(() => makeup({ confirmations: [], replacesChangeId: c1.id }))), "confirmations");
  assert.equal(field(await noWrite(() => makeup({ note: "", replacesChangeId: undefined }))), "note", "a stand-alone make-up needs a reason");
  assert.equal(field(await noWrite(() => makeup({ startTime: "14:02" }))), "startTime", "5-minute steps");
  ok(await makeup({ replacesChangeId: c1.id, note: "" }));
  const m1 = await latestChange();
  assert.deepEqual([m1.kind, m1.replacesChangeId, m1.startMinutes, m1.endMinutes], ["makeup", c1.id, 840, 915]);
  assert.equal(kind(await noWrite(() => makeup({ replacesChangeId: c1.id, startTime: "16:00", endTime: "17:00" }))), "validation", "one active make-up per cancellation");
  // Two coordinators book one room at one time for different groups: the lock lets exactly one through.
  const twin = await Promise.all([
    record({ kind: "makeup", classDate: "2026-06-23", teachingGroupId: group.id, startTime: "09:00", endTime: "10:00", roomIds: [classroom.id], teacherIds: [sya.id], note: "Twin booking A" }),
    record({ kind: "makeup", classDate: "2026-06-23", teachingGroupId: lab.id, startTime: "09:30", endTime: "10:30", roomIds: [classroom.id], teacherIds: [syb.id], note: "Twin booking B" }),
  ]);
  assert.deepEqual(twin.map(r => r.ok).sort(), [false, true], "exactly one concurrent booking succeeds");
  assert.equal(kind(twin.find(r => !r.ok)!), "conflict");
  lines.push("Make-ups report teacher and room clashes as blockers (no write), need ticked confirmations for a past date or outside class hours, a reason when stand-alone and 5-minute times; a cancelled class frees its slot; one active make-up per cancellation; two concurrent bookings of one room let exactly one through.");

  // AC-04: a make-up session records basis class_change; withdrawing is refused while it is live.
  signInAs("teacher-a@example.invalid");
  ok(await create({ classDate: "2026-06-21", basis: "class_change", changeId: m1.id }));
  const ms = await latestSession();
  assert.deepEqual([ms.scheduleBasis, ms.classChangeId, ms.meetingId, ms.startMinutes, ms.endMinutes], ["class_change", m1.id, null, 840, 915]);
  assert.equal(kind(await noWrite(() => create({ classDate: "2026-06-21", basis: "class_change", changeId: m1.id }))), "conflict", "one session per make-up");
  assert.equal(field(await noWrite(() => create({ classDate: "2026-06-28", basis: "class_change", changeId: m1.id }))), "changeId", "the make-up applies to its own date");
  assert.equal(kind(await noWrite(() => actions.changeAttendanceDetailsAction(ms.id, { revision: ms.revision, basis: "unscheduled", unscheduledKind: "extra", unscheduledReason: "Moved elsewhere" }, token))), "conflict",
    "a make-up session keeps its basis");
  signInAs("admin@example.invalid");
  assert.equal(kind(await noWrite(() => withdraw(m1.id))), "conflict", "make-up with a live session");
  assert.equal(kind(await noWrite(() => withdraw(c1.id))), "conflict", "cancellation with an active make-up");
  signInAs("teacher-a@example.invalid");
  ok(await actions.deleteAttendanceSessionAction(ms.id, ms.revision, token));
  signInAs("admin@example.invalid");
  assert.equal(field(await noWrite(() => withdraw(m1.id, "no"))), "reason", "withdraw needs a reason");
  ok(await withdraw(m1.id));
  ok(await withdraw(c1.id));
  assert.equal(kind(await noWrite(() => withdraw(c1.id))), "stale", "already withdrawn");
  const withdrawn = await db.select().from(s.classChanges).where(eq(s.classChanges.id, c1.id));
  assert.deepEqual([withdrawn[0].status, withdrawn[0].withdrawReason], ["withdrawn", "Recorded by mistake"]);
  await assert.rejects(raw.query(`delete from class_changes where id=${c1.id}`), Error, "history is permanent");
  await assert.rejects(raw.query(`update class_changes set note='Edited' where id=${m1.id}`), Error, "a recorded change cannot be edited");
  signInAs("teacher-a@example.invalid");
  ok(await create({ classDate: "2026-06-20", basis: "routine", meetingId: theory.id }));
  signInAs("admin@example.invalid");
  lines.push("A make-up roll-call records basis class_change with the change id and the make-up times, once per make-up and only on its date, and its basis cannot be edited; withdrawing a make-up with a live session or a cancellation with an active make-up is refused; withdrawal needs a reason, keeps the row and its reason, and the database refuses deletes and edits; the withdrawn cancellation restores the class.");

  // D-6: a substitute covers one occurrence only.
  const substitute = (classDate: string) => record({ kind: "substitute", classDate, meetingId: theory.id, substituteTeacherId: syb.id, replacedTeacherIds: [sya.id], note: "SYA at a workshop" });
  assert.equal(field(await noWrite(() => record({ kind: "substitute", classDate: "2026-06-27", meetingId: theory.id, substituteTeacherId: sya.id, replacedTeacherIds: [sya.id], note: "Same teacher" }))), "substituteTeacherId");
  ok(await substitute("2026-06-27"));
  const sub = await latestChange();
  assert.equal(kind(await noWrite(() => substitute("2026-06-27"))), "validation", "one active substitute per occurrence");
  assert.equal(kind(await noWrite(() => cancel("2026-06-27"))), "validation", "a substituted class cannot also be cancelled");
  signInAs("teacher-b@example.invalid");
  const actorB = await auth.requireActor();
  const data = await portal.getPortalData();
  const covered = await operations.getAttendanceData(group.id, { data, actor: actorB });
  assert.deepEqual([covered.coverMode, covered.canTakeAttendance, covered.canManageRosters, covered.sessions.length, covered.summaries.length], [true, true, false, 0, 0],
    "cover mode: no other sessions and no marks summary");
  assert.equal(kind(await noWrite(() => create({ classDate: "2026-07-11", basis: "routine", meetingId: theory.id }))), "permission", "not the covered date");
  assert.equal(kind(await noWrite(() => create({ classDate: "2026-06-27", basis: "unscheduled", unscheduledKind: "extra", unscheduledReason: "Extra class" }))), "permission");
  ok(await create({ classDate: "2026-06-27", basis: "routine", meetingId: theory.id, teacherId: syb.id }));
  const ss = await latestSession();
  assert.deepEqual([ss.scheduleBasis, ss.meetingId, ss.classChangeId, ss.teacherId], ["routine", theory.id, sub.id, syb.id]);
  const roster = await db.select().from(s.attendanceRecords).where(eq(s.attendanceRecords.sessionId, ss.id));
  ok(await actions.saveAttendanceAction(ss.id, [{ studentId: roster[0].studentId, status: "absent" }], ss.revision, token));
  assert.equal((await operations.getAttendanceData(group.id, { data, actor: actorB })).sessions.length, 1, "the substitute sees the covered session only");
  const fixtureSession = (await db.select().from(s.attendanceSessions).where(eq(s.attendanceSessions.classDate, "2026-06-13")))[0];
  assert.equal(kind(await noWrite(() => actions.saveAttendanceAction(fixtureSession.id, [{ studentId: roster[0].studentId, status: "absent" }], fixtureSession.revision, token))), "permission",
    "another session of the group stays closed to the substitute");
  const dir = await directory.attendanceDirectory(data, actorB, new Date("2026-06-27T03:00:00Z"), directory.coveredGroupIds((await store.loadClassChangeState(data)).ctx, syb.id));
  assert.deepEqual(dir.groups.filter(g => g.covering).map(g => g.id), [group.id], "the covered group is listed for the substitute");
  const { ctx } = await store.loadClassChangeState(data);
  const forB = directory.attendanceAgenda(ctx, "2026-06-27", syb.id, dir.groups).items.find(i => i.entry.teachingGroupId === group.id);
  assert.deepEqual([forB?.role, forB?.startable], ["covering", true]);
  signInAs("teacher-a@example.invalid");
  const actorA = await auth.requireActor();
  const dirA = await directory.attendanceDirectory(data, actorA, new Date("2026-06-27T03:00:00Z"));
  const forA = directory.attendanceAgenda(ctx, "2026-06-27", sya.id, dirA.groups).items.find(i => i.entry.teachingGroupId === group.id);
  assert.deepEqual([forA?.role, forA?.startable], ["covered", false], "the original teacher sees Covered by");
  signInAs("admin@example.invalid");
  assert.equal(kind(await noWrite(() => withdraw(sub.id))), "conflict", "substitute with a live session");
  lines.push("A substitute (not assigned to the group) sees the group in cover mode with only the covered session and no marks summary, may create and mark that occurrence's session (linked to the change), and is refused other dates, unscheduled sessions and the group's other sessions; Today shows Covering with Start roll-call for the substitute and Covered for the original teacher; one substitute per occurrence, no cancel on top, and withdrawing with a live session is refused.");

  // D-3 Needs review: the routine in force moves the class after a change was recorded (a republication, simulated on the loaded routine).
  ok(await cancel("2026-07-18"));
  const c3 = await latestChange();
  const loaded = (await store.loadClassChangeState(await portal.getPortalData())).ctx;
  assert.equal((c3.routineCopy as { source: string }).source, rules.scheduleOn(loaded, "2026-07-18").published ? "published" : "draft", "the copy names the routine in force");
  assert.equal(rules.scheduleOn(loaded, "2026-07-18").entries.find(e => e.meetingId === theory.id)?.status, "cancelled");
  const shift = <T extends { id: number; startMinutes: number; endMinutes: number }>(m: T) => m.id === theory.id ? { ...m, startMinutes: m.startMinutes + 30, endMinutes: m.endMinutes + 30 } : m;
  const moved = { ...loaded, routine: { ...loaded.routine, draft: loaded.routine.draft.map(shift),
    published: loaded.routine.published && { ...loaded.routine.published, meetings: loaded.routine.published.meetings.map(shift) } } };
  const review = rules.scheduleOn(moved, "2026-07-18");
  assert.deepEqual([review.needsReview.map(c => c.id), review.entries.find(e => e.meetingId === theory.id)?.status], [[c3.id], "scheduled"], "not applied silently");
  assert.ok(rules.upcomingChanges(moved, "2026-07-01").needsReview.some(c => c.id === c3.id));
  ok(await withdraw(c3.id, "Class moved; recording again if needed"));
  lines.push("After the routine class moves, its recorded cancellation is listed as Needs review and the class shows as scheduled until a coordinator withdraws it.");

  // AUDIT-01 A2/A5: nothing returns to a slot that another change has taken, and no roll-call returns to a class that is not held.
  const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const sessionNow = async (id: number) => (await db.select().from(s.attendanceSessions).where(eq(s.attendanceSessions.id, id)))[0];
  const command = async (id: number, name: "void" | "restore") => actions.changeAttendanceSessionAction(id, { command: name, revision: (await sessionNow(id)).revision, reason: "Synthetic correction" }, token);
  const submitted = async (id: number) => {
    const values = (await db.select().from(s.attendanceRecords).where(eq(s.attendanceRecords.sessionId, id))).map(r => ({ studentId: r.studentId, status: "present" as const }));
    ok(await actions.changeAttendanceSessionAction(id, { command: "submit", revision: (await sessionNow(id)).revision, values }, token));
  };
  ok(await create({ classDate: "2026-07-25", basis: "routine", meetingId: theory.id }));
  const held = await latestSession();
  await submitted(held.id); ok(await command(held.id, "void"));
  ok(await cancel("2026-07-25"));
  const c4 = await latestChange();
  assert.equal(kind(await noWrite(() => command(held.id, "restore"))), "conflict", "a cancelled class takes no roll-call back");
  ok(await record({ kind: "makeup", classDate: "2026-07-25", teachingGroupId: lab.id, startTime: clock(theory.startMinutes), endTime: clock(theory.endMinutes), roomIds: [classroom.id], teacherIds: [syb.id], note: "Uses the freed slot" }));
  const taken = await latestChange();
  assert.equal(kind(await noWrite(() => withdraw(c4.id))), "conflict", "the freed slot is taken");
  ok(await create({ teachingGroupId: lab.id, classDate: "2026-07-25", basis: "class_change", changeId: taken.id }));
  const extra = await latestSession();
  await submitted(extra.id); ok(await command(extra.id, "void"));
  ok(await withdraw(taken.id)); ok(await withdraw(c4.id));
  assert.equal(kind(await noWrite(() => command(extra.id, "restore"))), "conflict", "a withdrawn make-up takes no roll-call back");
  ok(await command(held.id, "restore"));
  lines.push("A cancellation cannot be withdrawn while a make-up uses its slot; a voided roll-call cannot be restored to a cancelled class or a withdrawn make-up, and can be once the class is held again.");

  // AC-06: nothing outside class changes, attendance, audit and the synthetic account changed; the public routine is identical.
  const after = await fingerprintDatabase(raw);
  for (const [name, value] of Object.entries(before.tables)) if (!CHANGING.has(name)) assert.deepEqual(after.tables[name], value, `${name} unchanged`);
  assert.equal(JSON.stringify(await pub.getPublicRoutineData()), publicBefore, "public routine unchanged");
  const counts = (await audits()).reduce<Record<string, number>>((all, a) => (a.action.startsWith("class_change.") ? { ...all, [a.action]: (all[a.action] ?? 0) + 1 } : all), {});
  assert.deepEqual(counts, { "class_change.record": 7, "class_change.withdraw": 5 }, "one audit event per successful write");
  lines.push("Publication, routine, room, calendar and every other table outside class changes, attendance, audit and the synthetic accounts are byte-identical before and after; the public routine read is unchanged; each successful write has exactly one audit event.");
  report({ lines });
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
