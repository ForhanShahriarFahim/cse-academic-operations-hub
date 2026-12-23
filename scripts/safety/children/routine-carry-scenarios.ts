/** RUT-06A child scenarios, through the real pages and Server Actions on a pinned disposable database. */
import assert from "node:assert/strict";
import { and, desc, eq, inArray } from "drizzle-orm";
import { Pool } from "pg";
import { loadApp, RedirectSignal, report, signInAs } from "./controlled-runtime";
import { freshTermActions } from "./fresh-term-actions";
import { fingerprintDatabase } from "../fingerprint";
import { INJECTED_AUDIT_FAILURE, setAuditInsertFault } from "../faults";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const raw = loadApp<typeof import("../../../src/lib/routine-carry-actions")>("src/lib/routine-carry-actions.ts");
const carry = freshTermActions(raw);
const builder = freshTermActions(loadApp<typeof import("../../../src/lib/actions")>("src/lib/actions.ts"));
const { startClassGroupsAction } = loadApp<typeof import("../../../src/lib/class-group-actions")>("src/lib/class-group-actions.ts");
const { getClassGroupStartReview } = loadApp<typeof import("../../../src/lib/class-group-start-store")>("src/lib/class-group-start-store.ts");
const { getCarryPage } = loadApp<typeof import("../../../src/lib/routine-carry-store")>("src/lib/routine-carry-store.ts");
const { requireActor } = loadApp<typeof import("../../../src/lib/auth")>("src/lib/auth/index.ts");
const { getPortalData } = loadApp<typeof import("../../../src/lib/data")>("src/lib/data.ts");
const { analyzeSchedule } = loadApp<typeof import("../../../src/lib/conflicts")>("src/lib/conflicts.ts");
const page = loadApp<typeof import("../../../src/app/(portal)/routine/copy-term/page")>("src/app/(portal)/routine/copy-term/page.tsx");
const client = (db as unknown as { $client: import("../database").Queryable }).$client;
const ADMIN = "admin@example.invalid";
const lines: string[] = [];

async function main() {
  signInAs(ADMIN);
  const [summer] = await db.select().from(s.academicTerms);
  const [cse, eee] = await db.select().from(s.departments).orderBy(s.departments.id);
  const [sya, syb] = await db.select().from(s.teachers).orderBy(s.teachers.id);
  const [theory, lab] = await db.select().from(s.courses).orderBy(s.courses.id);
  const [labRoom, classroom] = await db.select().from(s.rooms).orderBy(s.rooms.id);
  const [merged, sessional] = await db.select().from(s.teachingGroups).orderBy(s.teachingGroups.id);
  const [hsc, diploma] = await db.select().from(s.batches).orderBy(s.batches.id);
  const [mergedClass, labClass] = await db.select().from(s.meetings).orderBy(s.meetings.id);

  // More Summer classes, one for each case the review has to tell apart.
  const [syd] = await db.insert(s.teachers).values({ shortCode: "SYD", fullName: "Synthetic Teacher D", homeDepartmentId: cse.id }).returning();
  const [draftRoom] = await db.insert(s.rooms).values({ code: "SX-102", building: "Synthetic Block", capabilities: ["theory"], isDraft: true }).returning();
  const extra = async (code: string, slots: Array<{ day: number; start: number; end: number; room: number; exception?: boolean }>, change: { type?: string; required?: number; department?: number } = {}) => {
    const [course] = await db.insert(s.courses).values({ code, title: `Synthetic ${code}`, credits: "3.0", courseType: change.type ?? "theory", semester: 7, owningDepartmentId: change.department ?? cse.id }).returning();
    const [offering] = await db.insert(s.courseOfferings).values({ courseId: course.id, batchId: hsc.id, termId: summer.id }).returning();
    const [group] = await db.insert(s.teachingGroups).values({ termId: summer.id, courseId: course.id }).returning();
    await db.insert(s.teachingGroupOfferings).values({ teachingGroupId: group.id, offeringId: offering.id });
    await db.insert(s.teachingRequirements).values({ teachingGroupId: group.id, expectedWeeklyMinutes: 60 * slots.length, requiredMeetingsPerWeek: change.required ?? slots.length });
    await db.insert(s.workloadAllocations).values({ teacherId: syd.id, termId: summer.id, teachingGroupId: group.id, units: "3.00" });
    const ids: number[] = [];
    for (const slot of slots) {
      const [meeting] = await db.insert(s.meetings).values({ teachingGroupId: group.id, dayOfWeek: slot.day, startMinutes: slot.start, endMinutes: slot.end, isException: slot.exception ?? false }).returning();
      await db.insert(s.meetingTeachers).values({ meetingId: meeting.id, teacherId: syd.id });
      await db.insert(s.meetingRooms).values({ meetingId: meeting.id, roomId: slot.room });
      ids.push(meeting.id);
    }
    return { course, group, ids };
  };
  const plain = await extra("SYN-4201", [{ day: 2, start: 540, end: 600, room: draftRoom.id }, { day: 3, start: 540, end: 600, room: classroom.id }]);
  const clash = await extra("SYN-4202", [{ day: 0, start: 600, end: 660, room: classroom.id }]);
  const unsuitable = await extra("SYN-4203", [{ day: 4, start: 540, end: 600, room: classroom.id }], { type: "sessional" });
  const exception = await extra("SYN-4204", [{ day: 4, start: 660, end: 720, room: classroom.id, exception: true }]);
  const limited = await extra("SYN-4205", [{ day: 5, start: 540, end: 600, room: classroom.id }, { day: 5, start: 660, end: 720, room: classroom.id }], { required: 1 });
  const missing = await extra("SYN-4206", [{ day: 5, start: 780, end: 840, room: classroom.id }]);
  const foreign = await extra("SYN-EEE-1", [{ day: 5, start: 900, end: 960, room: classroom.id }], { department: eee.id });

  // The next term: a new batch in semester 7, the Diploma batch still in semester 3.
  const [fall] = await db.insert(s.academicTerms).values({ name: "Fall 2026", academicYear: 2026, startDate: "2026-10-15", endDate: "2027-02-15", status: "draft" }).returning();
  const [next] = await db.insert(s.batches).values({ stream: "HSC", label: "23X", sortOrder: 4 }).returning();
  await db.insert(s.batchTermPlacements).values([{ termId: fall.id, batchId: next.id, semester: 7 }, { termId: fall.id, batchId: diploma.id, semester: 3 }]);
  await db.insert(s.permittedWindows).values(["HSC", "DIPLOMA"].flatMap((stream) => [0, 1, 2, 3, 4, 5].map((dayOfWeek) => ({ termId: fall.id, stream, dayOfWeek, startMinutes: 480, endMinutes: 1080 }))));
  await db.insert(s.courseOfferings).values([theory, lab, plain.course, clash.course, unsuitable.course, exception.course, limited.course, foreign.course]
    .map((course) => ({ termId: fall.id, batchId: next.id, courseId: course.id, status: "planned" })));
  await db.insert(s.courseOfferings).values({ termId: fall.id, batchId: diploma.id, courseId: theory.id, status: "planned" });
  const groupReview = (await getClassGroupStartReview(db, fall.id, summer.id))!.review!;
  const groupForm = (ids: number[], outside: number[]) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ termId: fall.id, sourceId: summer.id, fingerprint: groupReview.fingerprint, reason: "Synthetic groups" })) form.set(key, String(value));
    for (const id of ids) form.append("group", String(id));
    for (const id of outside) form.append("outside", String(id));
    return form;
  };
  const wanted = [merged, sessional, plain.group, clash.group, unsuitable.group, exception.group, limited.group, foreign.group].map((group) => group.id);
  assert.equal((await startClassGroupsAction(groupForm(wanted, []))).outcome?.kind, "validation");
  assert.equal((await db.select().from(s.teachingGroups).where(eq(s.teachingGroups.termId, fall.id))).length, 0);
  const started = await startClassGroupsAction(groupForm(wanted, [merged.id]));
  assert.ok(started.ok, started.message);
  const targetGroup = async (courseId: number) => (await db.select().from(s.teachingGroups).where(and(eq(s.teachingGroups.termId, fall.id), eq(s.teachingGroups.courseId, courseId))))[0];
  const newMerged = await targetGroup(theory.id);
  assert.deepEqual([newMerged.externalAudienceLabel, newMerged.externalStudentCount], ["EEE-22B", null]);
  lines.push("AC-01: a group with students from another department is refused without its own confirmation and starts with it; the name is kept and the number is unknown.");

  // Activate the new term as the activation action leaves it.
  await db.update(s.academicTerms).set({ status: "completed" }).where(eq(s.academicTerms.id, summer.id));
  await db.update(s.academicTerms).set({ status: "active" }).where(eq(s.academicTerms.id, fall.id));
  await db.update(s.termContext).set({ generation: 2 });

  // People.
  const people = await db.insert(s.portalUsers).values(["coordinator", "second", "eee", "viewer", "academic"].map((name) => ({ email: `${name}@example.invalid`, displayName: `Synthetic ${name}`, status: "active" }))).returning();
  const [coordinator, second, otherDepartment, viewer, academic] = people;
  await db.insert(s.roleAssignments).values([
    { userId: coordinator.id, role: "routine_coordinator", departmentId: cse.id }, { userId: second.id, role: "routine_coordinator", departmentId: cse.id },
    { userId: otherDepartment.id, role: "routine_coordinator", departmentId: eee.id }, { userId: viewer.id, role: "read_only_viewer" }, { userId: academic.id, role: "academic_administrator" },
  ]);
  const view = async () => getCarryPage(await requireActor(), null);
  const input = async (classIds: number[], reason = "Synthetic start of the routine") => { const data = await view(); return { sourceTermId: summer.id, fingerprint: data.review!.fingerprint, reason, classIds }; };
  const unchanged = async (work: () => Promise<import("../../../src/lib/action-result").ActionResult>, kind: string) => {
    const before = await fingerprintDatabase(client), result = await work();
    assert.equal(result.outcome?.kind, kind, result.message);
    assert.deepEqual((await fingerprintDatabase(client)).tables, before.tables, `${kind}: nothing may be written`);
    return result;
  };

  // The review.
  signInAs(ADMIN);
  const first = (await view()).review!;
  assert.deepEqual(first.ready, [labClass.id, ...plain.ids, ...foreign.ids]);
  assert.deepEqual(first.choices.map((choice) => choice.ids), [[mergedClass.id, ...clash.ids], limited.ids]);
  assert.deepEqual(first.blocked.map((item) => item.id), unsuitable.ids);
  assert.deepEqual(first.skipped.map((item) => [item.id, item.reason]), [[exception.ids[0], "exception"], [missing.ids[0], "group"]]);
  assert.equal(first.present, 0);
  assert.equal(first.rows.find((row) => row.id === mergedClass.id)!.audience, "Diploma-22B + HSC-23X + EEE-22B");
  signInAs(coordinator.email);
  const scoped = (await view()).review!;
  assert.deepEqual(scoped.skipped.filter((item) => item.reason === "permission").map((item) => item.id), foreign.ids, "a CSE coordinator cannot schedule another department's course");
  lines.push("Review: ready, clashing, limited, unsuitable, exception, missing-group and other-department classes are each told apart; two clashing classes are never ticked.");

  // Refusals write nothing.
  const good = [labClass.id, ...plain.ids];
  await unchanged(async () => carry.carryClassTimesAction(await input([...good, mergedClass.id, ...clash.ids])), "conflict");
  await unchanged(async () => carry.carryClassTimesAction(await input(limited.ids)), "conflict");
  await unchanged(async () => carry.carryClassTimesAction(await input(unsuitable.ids)), "conflict");
  for (const bad of [exception.ids, missing.ids, foreign.ids, [2147483000], [], [good[0], good[0]]]) await unchanged(async () => carry.carryClassTimesAction(await input(bad)), "validation");
  await unchanged(async () => carry.carryClassTimesAction(await input(good, " ")), "validation");
  await unchanged(async () => carry.carryClassTimesAction({ ...await input(good), fingerprint: "0".repeat(64) }), "stale");
  await unchanged(async () => raw.carryClassTimesAction(await input(good), { activeTermId: fall.id, generation: 1 }), "stale");
  await unchanged(async () => raw.carryClassTimesAction(await input(good)), "stale");
  const seen = await input(good);
  await db.update(s.teachers).set({ status: "inactive" }).where(eq(s.teachers.id, syd.id));
  await unchanged(() => carry.carryClassTimesAction(seen), "stale");
  assert.ok((await view()).review!.skipped.some((item) => item.id === plain.ids[0] && item.reason === "teacher"));
  await db.update(s.teachers).set({ status: "active" }).where(eq(s.teachers.id, syd.id));
  await db.update(s.rooms).set({ isActive: false }).where(eq(s.rooms.id, labRoom.id));
  await unchanged(() => carry.carryClassTimesAction(seen), "stale");
  assert.ok((await view()).review!.skipped.some((item) => item.id === labClass.id && item.reason === "room"));
  await db.update(s.rooms).set({ isActive: true }).where(eq(s.rooms.id, labRoom.id));
  const [outage] = await db.insert(s.roomUnavailability).values({ roomId: draftRoom.id, startDate: "2026-11-01", endDate: "2026-11-30", weekdays: [0, 1, 2, 3, 4, 5, 6], startMinutes: 480, endMinutes: 1080, reason: "Synthetic maintenance" }).returning();
  await unchanged(() => carry.carryClassTimesAction(seen), "stale");
  assert.ok((await view()).review!.blocked.some((item) => item.id === plain.ids[0]));
  await db.delete(s.roomUnavailability).where(eq(s.roomUnavailability.id, outage.id));
  assert.equal((await view()).review!.fingerprint, seen.fingerprint, "the same facts give the same review");
  lines.push("AC-05: clashing, over-limit, unsuitable, exception, unmatched, forged, repeated and empty selections, and an inactive teacher, closed room, maintenance, old review or old term context, are refused with no write.");

  // Permissions, on the page and on both actions.
  const element = (search = {}) => page.default({ searchParams: Promise.resolve(search) });
  for (const [email, to] of [[null, /^\/login\?next=/], [viewer.email, /^\/forbidden$/], [academic.email, /^\/forbidden$/], [otherDepartment.email, /^\/forbidden$/]] as const) {
    signInAs(email);
    await assert.rejects(() => element(), (error: unknown) => error instanceof RedirectSignal && to.test(error.location));
    await unchanged(() => carry.carryClassTimesAction(seen), "permission");
    await unchanged(() => carry.undoCarryAction(1), "permission");
  }
  signInAs(coordinator.email);
  assert.ok(await element());
  lines.push("AC-09: signed-out, viewer, academic administrator and another department's coordinator cannot open the page, copy or undo.");

  // An audit failure undoes everything.
  const faultHandle = { exec: async (sql: string) => {
    if ("exec" in client) await (client as unknown as { exec: (sql: string) => Promise<unknown> }).exec(sql); else await client.query(sql);
  } };
  await setAuditInsertFault(faultHandle, false); // its own table exists before the comparison
  const beforeFault = await fingerprintDatabase(client);
  await setAuditInsertFault(faultHandle, true);
  try {
    await assert.rejects(() => carry.carryClassTimesAction(seen), (error: unknown) => `${(error as Error).message} ${((error as { cause?: Error }).cause)?.message}`.includes(INJECTED_AUDIT_FAILURE));
  } finally { await setAuditInsertFault(faultHandle, false); }
  assert.deepEqual((await fingerprintDatabase(client)).tables, beforeFault.tables);

  // The copy.
  const sourceRows = () => db.select().from(s.meetings).innerJoin(s.teachingGroups, eq(s.teachingGroups.id, s.meetings.teachingGroupId)).where(eq(s.teachingGroups.termId, summer.id)).orderBy(s.meetings.id);
  const sourceBefore = await sourceRows(), before = await fingerprintDatabase(client);
  const chosen = [...good, mergedClass.id, limited.ids[1]];
  const saved = await carry.carryClassTimesAction(await input(chosen));
  assert.ok(saved.ok, saved.message);
  const after = await fingerprintDatabase(client);
  const written = new Set(["public.meetings", "public.meeting_teachers", "public.meeting_rooms", "public.audit_events", "public.rooms"]);
  for (const key of Object.keys(before.tables)) if (!written.has(key)) assert.deepEqual(after.tables[key], before.tables[key], key);
  assert.deepEqual(await sourceRows(), sourceBefore, "the earlier term's classes are identical");
  const placed = async () => db.select({ meeting: s.meetings, courseId: s.teachingGroups.courseId }).from(s.meetings).innerJoin(s.teachingGroups, eq(s.teachingGroups.id, s.meetings.teachingGroupId)).where(eq(s.teachingGroups.termId, fall.id)).orderBy(s.meetings.id);
  const shape = async (rows: Array<{ meeting: typeof s.meetings.$inferSelect; courseId: number }>) => (await Promise.all(rows.map(async ({ meeting, courseId }) => JSON.stringify([
    courseId, meeting.dayOfWeek, meeting.startMinutes, meeting.endMinutes,
    (await db.select().from(s.meetingTeachers).where(eq(s.meetingTeachers.meetingId, meeting.id)).orderBy(s.meetingTeachers.teacherId)).map((row) => [row.teacherId, row.role]),
    (await db.select().from(s.meetingRooms).where(eq(s.meetingRooms.meetingId, meeting.id)).orderBy(s.meetingRooms.roomId)).map((row) => [row.roomId, row.roomRole]),
  ])))).sort();
  const expected = sourceBefore.filter((row) => chosen.includes(row.meetings.id)).map((row) => ({ meeting: row.meetings, courseId: row.teaching_groups.courseId }));
  assert.deepEqual(await shape(await placed()), await shape(expected), "same day, minutes, rooms and teachers");
  assert.ok((await placed()).every(({ meeting }) => meeting.effectiveFrom === null && !meeting.isException && meeting.revision === 1));
  const [event] = await db.select().from(s.auditEvents).where(eq(s.auditEvents.action, "meeting.carry")).orderBy(desc(s.auditEvents.id));
  assert.deepEqual([event.actorUserId, event.entityId, (event.after as { count: number }).count, (event.detail as { sourceTermId: number }).sourceTermId, (event.detail as { reason: string }).reason], [coordinator.id, fall.id, 5, summer.id, "Synthetic start of the routine"]);
  assert.equal((await db.select().from(s.rooms).where(eq(s.rooms.id, draftRoom.id)))[0].isDraft, false, "a used draft room is kept");
  const live = await getPortalData();
  assert.deepEqual(analyzeSchedule({ meetings: live.meetings, externals: live.externals, breaks: live.breaks, windows: live.windows, grid: live.timeGrid, maintenance: live.maintenance }).filter((issue) => issue.severity === "blocker"), []);
  const again = await view();
  assert.deepEqual([again.review!.present, again.review!.ready, again.review!.choices, again.copy!.count, again.copy!.undoNote], [5, [], [], 5, null]);
  assert.ok(again.review!.skipped.some((item) => item.id === limited.ids[0] && item.reason === "complete"));
  assert.deepEqual(again.review!.blocked.map((item) => item.id), [clash.ids[0], ...unsuitable.ids], "the other class of the pair now meets a placed class");
  await unchanged(() => carry.carryClassTimesAction(seen), "stale");
  lines.push("AC-03, AC-04, AC-07: copied classes keep day, minutes, rooms and teachers with no blocker; one audit event lists them; the earlier term and every unrelated table are identical; an audit failure writes nothing.");

  // Undo removes exactly the copy.
  const byHand = new FormData();
  for (const [key, value] of Object.entries({ teachingGroupId: (await targetGroup(exception.course.id)).id, dayOfWeek: 4, startTime: "11:00 AM", endTime: "12:00 PM", teacherIds: syd.id, roomIds: classroom.id })) byHand.set(key, String(value));
  const kept = await builder.createMeetingAction(byHand);
  assert.ok(kept.ok, kept.message);
  await unchanged(() => carry.undoCarryAction(event.id + 1000), "stale");
  // AUDIT-01 R1: a coordinator limited to CSE cannot undo a set that holds another department's class.
  await db.update(s.courses).set({ owningDepartmentId: eee.id }).where(eq(s.courses.id, plain.course.id));
  const [limitedUser] = await db.insert(s.portalUsers).values({ email: "cse-only@example.invalid", displayName: "Synthetic CSE coordinator", status: "active" }).returning();
  await db.insert(s.roleAssignments).values({ userId: limitedUser.id, role: "routine_coordinator", departmentId: cse.id });
  signInAs(limitedUser.email);
  await unchanged(() => carry.undoCarryAction(event.id), "permission");
  signInAs(coordinator.email);
  await db.update(s.courses).set({ owningDepartmentId: cse.id }).where(eq(s.courses.id, plain.course.id));
  const undone = await carry.undoCarryAction(event.id);
  assert.ok(undone.ok, undone.message);
  assert.deepEqual((await placed()).map((row) => row.courseId), [exception.course.id], "only the class placed by hand remains");
  assert.deepEqual(await sourceRows(), sourceBefore);
  await unchanged(() => carry.undoCarryAction(event.id), "stale");
  assert.equal((await view()).copy, null);

  // It is refused as soon as a copied class was used or changed.
  assert.ok((await carry.carryClassTimesAction(await input(good))).ok);
  const latest = (await view()).copy!;
  const [labCopy] = (await placed()).filter((row) => row.courseId === lab.id);
  const [session] = await db.insert(s.attendanceSessions).values({ termId: fall.id, teachingGroupId: labCopy.meeting.teachingGroupId, teacherId: sya.id, meetingId: labCopy.meeting.id, classDate: "2026-10-18", startMinutes: 600, endMinutes: 750, scheduleBasis: "routine" }).returning();
  assert.match((await unchanged(() => carry.undoCarryAction(latest.id), "conflict")).issues![0].detail, /Attendance was taken/);
  assert.match((await view()).copy!.undoNote!, /Attendance/);
  await db.delete(s.attendanceSessions).where(eq(s.attendanceSessions.id, session.id));
  assert.equal((await view()).copy!.undoNote, null);
  assert.ok((await builder.moveMeetingAction(labCopy.meeting.id, 1, 615, 765, labCopy.meeting.revision)).ok);
  assert.match((await unchanged(() => carry.undoCarryAction(latest.id), "conflict")).issues![0].detail, /1 of these classes was changed/);
  lines.push("AC-08: Undo removes exactly the copied classes once, keeps a class placed by hand, and is refused after attendance or a change to a copied class.");

  // A changed teacher is used and marked.
  const plainGroup = await targetGroup(plain.course.id);
  await db.delete(s.meetingTeachers).where(inArray(s.meetingTeachers.meetingId, (await placed()).filter((row) => row.courseId === plain.course.id).map((row) => row.meeting.id)));
  await db.delete(s.meetingRooms).where(inArray(s.meetingRooms.meetingId, (await placed()).filter((row) => row.courseId === plain.course.id).map((row) => row.meeting.id)));
  await db.delete(s.meetings).where(eq(s.meetings.teachingGroupId, plainGroup.id));
  await db.update(s.workloadAllocations).set({ teacherId: syb.id }).where(eq(s.workloadAllocations.teachingGroupId, plainGroup.id));
  const changed = (await view()).review!.rows.find((row) => row.id === plain.ids[0])!;
  assert.deepEqual([changed.teachers, changed.previousTeachers], ["SYB", "SYD"]);

  // Two people press Copy together.
  const contest = await input(plain.ids);
  const race = async () => {
    signInAs(coordinator.email);
    return Promise.all([carry.carryClassTimesAction(contest), carry.carryClassTimesAction(contest)]);
  };
  let results: Awaited<ReturnType<typeof race>>;
  if (process.env.DATABASE_URL) {
    // Hold the term row until both are really waiting for it.
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 }), gate = await pool.connect();
    try {
      await gate.query("begin"); await gate.query("select id from academic_terms where id = $1 for no key update", [fall.id]);
      const running = race();
      const deadline = Date.now() + 15000; let waiting = 0;
      while (waiting < 2 && Date.now() < deadline) {
        waiting = Number((await pool.query("select count(*)::int as count from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rows[0].count);
        if (waiting < 2) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await gate.query("commit");
      assert.equal(waiting, 2, "both copies wait for the same lock");
      results = await running;
    } finally { gate.release(); await pool.end(); }
  } else results = await race();
  assert.deepEqual(results.map((result) => result.outcome?.kind).sort(), ["stale", "success"]);
  const raced = (await placed()).filter((row) => row.courseId === plain.course.id);
  assert.equal(raced.length, 2, "each class exists once");
  assert.deepEqual((await db.select().from(s.meetingTeachers).where(inArray(s.meetingTeachers.meetingId, raced.map((row) => row.meeting.id)))).map((row) => row.teacherId), [syb.id, syb.id]);
  lines.push(`AC-06: two copies started together${process.env.DATABASE_URL ? ", both waiting on the PostgreSQL term lock," : ""} give one success and one refusal, and each class exists once. A changed teacher is used and marked.`);
  report({ lines });
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
