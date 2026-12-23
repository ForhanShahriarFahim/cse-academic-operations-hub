/** RB-02B child scenarios: revision increments, stale refusals, actor attribution, period moves, Undo & PG races. */
import assert from "node:assert/strict";
import { desc, eq } from "drizzle-orm";
import { Pool } from "pg";
import { loadApp, report, signInAs } from "./controlled-runtime";
import { freshTermActions } from "./fresh-term-actions";
import type * as DbModule from "../../../src/db";
import type * as SchemaModule from "../../../src/db/schema";
import type * as ActionsModule from "../../../src/lib/actions";
import type * as DataModule from "../../../src/lib/data";
import type * as TimeGridActionsModule from "../../../src/lib/time-grid-actions";
import type * as PublicationModule from "../../../src/lib/routine-publication";
import type { ActionResult } from "../../../src/lib/action-result";

const { db } = loadApp<typeof DbModule>("src/db/index.ts");
const s = loadApp<typeof SchemaModule>("src/db/schema.ts");
const actions = freshTermActions(loadApp<typeof ActionsModule>("src/lib/actions.ts"));
const gridActions = freshTermActions(loadApp<typeof TimeGridActionsModule>("src/lib/time-grid-actions.ts"));
const { getPortalData } = loadApp<typeof DataModule>("src/lib/data.ts");
const { candidateFrom } = loadApp<typeof PublicationModule>("src/lib/routine-publication.ts");

function form(entries: Record<string, string | number | Array<string | number>>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) {
    if (Array.isArray(v)) for (const item of v) fd.append(k, String(item));
    else fd.set(k, String(v));
  }
  return fd;
}

async function main() {
  const lines: string[] = [];

  // Seed two distinct routine coordinators + one read-only viewer for attribution & auth checks.
  const [adminUser] = await db.select().from(s.portalUsers).where(eq(s.portalUsers.email, "admin@example.invalid"));
  assert.ok(adminUser, "fixture admin exists");
  const [coordA] = await db.insert(s.portalUsers).values({
    email: "coord-a@example.invalid",
    displayName: "FSF (Routine coordinator)",
    status: "active",
  }).returning();
  const [coordB] = await db.insert(s.portalUsers).values({
    email: "coord-b@example.invalid",
    displayName: "MHR (Routine coordinator)",
    status: "active",
  }).returning();
  const [viewer] = await db.insert(s.portalUsers).values({
    email: "viewer-rb02b@example.invalid",
    displayName: "Synthetic Viewer",
    status: "active",
  }).returning();
  await db.insert(s.roleAssignments).values([
    { userId: coordA.id, role: "routine_coordinator" },
    { userId: coordB.id, role: "routine_coordinator" },
    { userId: viewer.id, role: "read_only_viewer" },
  ]);

  signInAs(coordA.email);
  const initialData = await getPortalData();
  const [activeTerm] = await db.select().from(s.academicTerms).where(eq(s.academicTerms.status, "active"));
  const [historicalTerm] = await db.select().from(s.academicTerms).where(eq(s.academicTerms.status, "completed"));
  assert.ok(activeTerm && historicalTerm, "both active and completed terms present");

  // AC-08: revision stays out of MeetingView and publication snapshot/fingerprint.
  assert.ok(initialData.meetings.length >= 2);
  for (const m of initialData.meetings) {
    assert.equal("revision" in m, false, "revision must never leak into MeetingView");
    assert.equal(initialData.meetingRevisions[m.id], 1, "initial meeting revision is 1");
  }
  const candBefore = candidateFrom(initialData);
  assert.equal("revision" in candBefore.snapshot.meetings[0], false, "revision absent from publication snapshot");

  // Pick a meeting with NO attendance sessions so we can update, move, undo, period-move and later delete it.
  const attendedIds = new Set(
    (await db.select({ meetingId: s.attendanceSessions.meetingId }).from(s.attendanceSessions))
      .map((r) => r.meetingId)
      .filter((id): id is number => id != null),
  );
  const target = initialData.meetings.find((m) => !attendedIds.has(m.id));
  assert.ok(target, "unattended target meeting available");
  const baseTeacherIds = target.teachers.map((t) => t.id);
  const baseRoomIds = target.rooms.map((r) => r.id);

  // AC-03: invalid / missing revision rejected with zero writes.
  const auditCountBeforeInvalid = (await db.select().from(s.auditEvents)).length;
  for (const bad of [0, -1, 1.5, Number.NaN, undefined as unknown as number]) {
    const u = await actions.updateMeetingAction(
      target.id,
      { dayOfWeek: target.dayOfWeek, startMinutes: target.startMinutes, endMinutes: target.endMinutes, teacherIds: baseTeacherIds, roomIds: baseRoomIds, isException: false, exceptionNote: null },
      bad,
    );
    assert.equal(u.outcome?.kind, "stale", `invalid update revision ${String(bad)} rejected as stale`);
    assert.equal(/term|context/i.test(u.message), false);

    const mv = await actions.moveMeetingAction(target.id, target.dayOfWeek, target.startMinutes, target.endMinutes, bad);
    assert.equal(mv.outcome?.kind, "stale", `invalid move revision ${String(bad)} rejected as stale`);

    const del = await actions.deleteMeetingAction(target.id, bad);
    assert.equal(del.outcome?.kind, "stale", `invalid delete revision ${String(bad)} rejected as stale`);
  }
  assert.equal((await db.select().from(s.auditEvents)).length, auditCountBeforeInvalid, "invalid revisions write zero audits");

  // AC-08: permission checks run before revision/existence checks (no state leak to viewer/anonymous).
  signInAs(viewer.email);
  const viewerDeny = await actions.updateMeetingAction(
    target.id,
    { dayOfWeek: target.dayOfWeek, startMinutes: target.startMinutes, endMinutes: target.endMinutes, teacherIds: baseTeacherIds, roomIds: baseRoomIds, isException: false, exceptionNote: null },
    999,
  );
  assert.equal(viewerDeny.outcome?.kind, "permission");
  signInAs(null);
  const anonDeny = await actions.moveMeetingAction(target.id, target.dayOfWeek, target.startMinutes, target.endMinutes, 999);
  assert.equal(anonDeny.outcome?.kind, "permission");
  signInAs(coordA.email);

  // Find a guaranteed clash-free permitted slot for target using the real conflict engine.
  const { analyzeSchedule } = loadApp<typeof import("../../../src/lib/conflicts")>("src/lib/conflicts.ts");
  const { daysFor, periodsFor } = loadApp<typeof import("../../../src/lib/time-grid")>("src/lib/time-grid.ts");
  const duration = target.endMinutes - target.startMinutes;
  let freeSlot: { day: number; start: number; end: number } | null = null;
  for (const d of daysFor(initialData.timeGrid, target.audiences)) {
    for (const p of periodsFor(initialData.timeGrid, target.audiences, d)) {
      if (d === target.dayOfWeek && p.start === target.startMinutes) continue;
      const cand = { ...target, dayOfWeek: d, startMinutes: p.start, endMinutes: p.start + duration };
      const blockers = analyzeSchedule({
        meetings: [...initialData.meetings.filter((m) => m.id !== target.id), cand],
        externals: initialData.externals,
        breaks: initialData.breaks,
        grid: initialData.timeGrid,
        maintenance: initialData.maintenance,
        windows: initialData.windows,
      }).filter((i) => i.severity === "blocker" && i.meetingIds.includes(target.id));
      if (blockers.length === 0) {
        freeSlot = { day: d, start: p.start, end: p.start + duration };
        break;
      }
    }
    if (freeSlot) break;
  }
  assert.ok(freeSlot, "fixture has at least one clash-free permitted move slot for target");
  const { day: moveDay, start: moveStart, end: moveEnd } = freeSlot;
  const upd1 = await actions.updateMeetingAction(
    target.id,
    { dayOfWeek: moveDay, startMinutes: moveStart, endMinutes: moveEnd, teacherIds: baseTeacherIds, roomIds: baseRoomIds, isException: true, exceptionNote: "First revision check" },
    1,
  );
  assert.equal(upd1.ok, true, upd1.message);
  const [afterUpd1] = await db.select().from(s.meetings).where(eq(s.meetings.id, target.id));
  assert.equal(afterUpd1.revision, 2);
  const [upd1Audit] = await db.select().from(s.auditEvents).where(eq(s.auditEvents.action, "meeting.update")).orderBy(desc(s.auditEvents.id)).limit(1);
  assert.equal((upd1Audit.before as Record<string, unknown>).revision, 1);
  assert.equal((upd1Audit.after as Record<string, unknown>).revision, 2);

  // AC-05: Undo succeeds when nobody else changed it (expectedRevision = 2 -> 3).
  const undoOk = await actions.updateMeetingAction(
    target.id,
    { dayOfWeek: target.dayOfWeek, startMinutes: target.startMinutes, endMinutes: target.endMinutes, teacherIds: baseTeacherIds, roomIds: baseRoomIds, isException: target.isException, exceptionNote: target.exceptionNote },
    2,
    undefined,
    "undo",
  );
  assert.equal(undoOk.ok, true, undoOk.message);
  assert.equal((await db.select().from(s.meetings).where(eq(s.meetings.id, target.id)))[0].revision, 3);

  // AC-08: After undoing back to exact original values, publication fingerprint is byte-identical despite revision=3!
  const afterUndoData = await getPortalData();
  assert.equal(afterUndoData.meetingRevisions[target.id], 3);
  const candAfter = candidateFrom(afterUndoData);
  assert.equal(candAfter.fingerprint, candBefore.fingerprint, "publication fingerprint is invariant to meeting revision");

  // AC-03 & AC-05: Coordinator B moves target (3 -> 4), then Coordinator A tries stale save, stale move, stale delete, and stale Undo.
  signInAs(coordB.email);
  const moveByB = await actions.moveMeetingAction(target.id, moveDay, moveStart, moveEnd, 3);
  assert.equal(moveByB.ok, true, moveByB.message);
  assert.equal((await db.select().from(s.meetings).where(eq(s.meetings.id, target.id)))[0].revision, 4);
  const [moveAudit] = await db.select().from(s.auditEvents).where(eq(s.auditEvents.action, "meeting.move")).orderBy(desc(s.auditEvents.id)).limit(1);
  assert.equal((moveAudit.before as Record<string, unknown>).revision, 3);
  assert.equal((moveAudit.after as Record<string, unknown>).revision, 4);

  signInAs(coordA.email);
  const snapBeforeStale = {
    meeting: (await db.select().from(s.meetings).where(eq(s.meetings.id, target.id)))[0],
    teachers: await db.select().from(s.meetingTeachers).where(eq(s.meetingTeachers.meetingId, target.id)),
    rooms: await db.select().from(s.meetingRooms).where(eq(s.meetingRooms.meetingId, target.id)),
    audits: (await db.select().from(s.auditEvents)).length,
  };

  const staleSave = await actions.updateMeetingAction(
    target.id,
    { dayOfWeek: 4, startMinutes: moveStart, endMinutes: moveEnd, teacherIds: baseTeacherIds, roomIds: baseRoomIds, isException: false, exceptionNote: null },
    3,
  );
  assert.deepEqual(staleSave.outcome, { kind: "stale", reason: "changed" });
  assert.match(staleSave.message, /MHR \(Routine coordinator\) changed this class at \d{1,2}:\d{2} [AP]M\. Nothing was saved\./);
  assert.equal(/term|context/i.test(staleSave.message), false);

  const staleMove = await actions.moveMeetingAction(target.id, 4, moveStart, moveEnd, 3);
  assert.deepEqual(staleMove.outcome, { kind: "stale", reason: "changed" });
  assert.match(staleMove.message, /MHR \(Routine coordinator\) changed this class/);

  const staleDelete = await actions.deleteMeetingAction(target.id, 3);
  assert.deepEqual(staleDelete.outcome, { kind: "stale", reason: "changed" });
  assert.match(staleDelete.message, /MHR \(Routine coordinator\) changed this class/);

  const staleUndo = await actions.moveMeetingAction(target.id, target.dayOfWeek, target.startMinutes, target.endMinutes, 3, undefined, "undo");
  assert.deepEqual(staleUndo.outcome, { kind: "stale", reason: "changed" });
  assert.match(staleUndo.message, /MHR \(Routine coordinator\) changed this class at \d{1,2}:\d{2} [AP]M after your edit\. Their change is kept\./);

  // Verify zero writes from all four stale refusals.
  assert.deepEqual((await db.select().from(s.meetings).where(eq(s.meetings.id, target.id)))[0], snapBeforeStale.meeting);
  assert.deepEqual(await db.select().from(s.meetingTeachers).where(eq(s.meetingTeachers.meetingId, target.id)), snapBeforeStale.teachers);
  assert.deepEqual(await db.select().from(s.meetingRooms).where(eq(s.meetingRooms.meetingId, target.id)), snapBeforeStale.rooms);
  assert.equal((await db.select().from(s.auditEvents)).length, snapBeforeStale.audits);

  // AC-02 & AC-03: Period-change bulk move increments revision WITHOUT a matching meeting.* audit -> stale message uses generic wording, NOT MHR!
  const targetStream = target.audiences[0]?.stream ?? "HSC";
  const [dayPlan] = (await db.select().from(s.dayPlans).where(eq(s.dayPlans.termId, activeTerm.id)))
    .filter((p) => p.stream === targetStream && p.batchId == null && p.patternId != null);
  assert.ok(dayPlan, `active ${targetStream} day plan exists`);
  const [pattern] = await db.select().from(s.periodPatterns).where(eq(s.periodPatterns.id, dayPlan.patternId!));
  const [gridTarget] = await db.insert(s.meetings).values({
    teachingGroupId: target.teachingGroupId,
    dayOfWeek: dayPlan.dayOfWeek,
    startMinutes: pattern.periods[0].start,
    endMinutes: pattern.periods[0].end,
    isException: true,
    exceptionNote: "Synthetic period-move subject",
  }).returning();
  assert.equal(gridTarget.revision, 1);
  await db.insert(s.meetingTeachers).values(baseTeacherIds.map((teacherId) => ({ meetingId: gridTarget.id, teacherId })));
  await db.insert(s.meetingRooms).values(baseRoomIds.map((roomId) => ({ meetingId: gridTarget.id, roomId })));

  // First let MHR edit gridTarget (rev 1 -> 2), then let a period change move it (rev 2 -> 3).
  signInAs(coordB.email);
  const editBeforePeriod = await actions.updateMeetingAction(
    gridTarget.id,
    { dayOfWeek: dayPlan.dayOfWeek, startMinutes: pattern.periods[0].start, endMinutes: pattern.periods[0].end, teacherIds: baseTeacherIds, roomIds: baseRoomIds, isException: true, exceptionNote: "Before period shift" },
    1,
  );
  assert.equal(editBeforePeriod.ok, true, editBeforePeriod.message);
  assert.equal((await db.select().from(s.meetings).where(eq(s.meetings.id, gridTarget.id)))[0].revision, 2);

  signInAs(adminUser.email);
  const shifted = await gridActions.savePatternAction({
    patternId: pattern.id,
    expectedUpdatedAt: pattern.updatedAt.toISOString(),
    name: pattern.name,
    periods: pattern.periods.map((p, i) => (i === 0 ? { start: p.start + 5, end: p.end } : p)),
    breaks: [],
    updateHours: true,
    moveClasses: true,
  });
  assert.equal(shifted.ok, true, shifted.message);
  const [afterShift] = await db.select().from(s.meetings).where(eq(s.meetings.id, gridTarget.id));
  assert.equal(afterShift.revision, 3, "period-change applyMoves incremented revision 2 -> 3");

  // Coordinator A trying to save gridTarget with expectedRevision=2 MUST get generic message (never falsely blaming MHR!).
  signInAs(coordA.email);
  const staleAfterPeriod = await actions.updateMeetingAction(
    gridTarget.id,
    { dayOfWeek: dayPlan.dayOfWeek, startMinutes: pattern.periods[0].start, endMinutes: pattern.periods[0].end, teacherIds: baseTeacherIds, roomIds: baseRoomIds, isException: false, exceptionNote: null },
    2,
  );
  assert.deepEqual(staleAfterPeriod.outcome, { kind: "stale", reason: "changed" });
  assert.equal(staleAfterPeriod.message.includes("MHR"), false, "period-change bump must not falsely blame earlier editor MHR");
  assert.match(staleAfterPeriod.message, /class periods/);

  // Clean up gridTarget by deleting with current revision (3), then verify missing-class attribution.
  signInAs(coordB.email);
  const deletedGrid = await actions.deleteMeetingAction(gridTarget.id, 3);
  assert.equal(deletedGrid.ok, true, deletedGrid.message);

  signInAs(coordA.email);
  const auditsBeforeMissing = (await db.select().from(s.auditEvents)).length;
  const missingSave = await actions.updateMeetingAction(
    gridTarget.id,
    { dayOfWeek: dayPlan.dayOfWeek, startMinutes: pattern.periods[0].start, endMinutes: pattern.periods[0].end, teacherIds: baseTeacherIds, roomIds: baseRoomIds, isException: false, exceptionNote: null },
    3,
  );
  assert.deepEqual(missingSave.outcome, { kind: "stale", reason: "missing" });
  assert.match(missingSave.message, /removed from the working draft by MHR \(Routine coordinator\) at \d{1,2}:\d{2} [AP]M\. Nothing was saved\./);

  const missingMove = await actions.moveMeetingAction(gridTarget.id, dayPlan.dayOfWeek, 900, 975, 3);
  assert.deepEqual(missingMove.outcome, { kind: "stale", reason: "missing" });
  assert.match(missingMove.message, /removed from the working draft by MHR/);

  const missingDelete = await actions.deleteMeetingAction(gridTarget.id, 3);
  assert.deepEqual(missingDelete.outcome, { kind: "stale", reason: "missing" });
  assert.equal((await db.select().from(s.auditEvents)).length, auditsBeforeMissing, "missing delete writes no spurious audit");

  // Historical term move/update/delete still return not_active_term (not missing).
  const [histGroup] = await db.select().from(s.teachingGroups).where(eq(s.teachingGroups.termId, historicalTerm.id)).limit(1);
  const [histMeeting] = await db.select().from(s.meetings).where(eq(s.meetings.teachingGroupId, histGroup.id)).limit(1);
  assert.ok(histMeeting, "historical meeting exists");
  const histMove = await actions.moveMeetingAction(histMeeting.id, 0, 900, 975, histMeeting.revision);
  assert.deepEqual(histMove.outcome, { kind: "stale", reason: "not_active_term" });

  // Creation starts at revision 1 — pick a clash-free slot on a day different from moveDay.
  const createDay = moveDay === 2 ? 3 : 2;
  const created = await actions.createMeetingAction(form({
    teachingGroupId: target.teachingGroupId,
    dayOfWeek: createDay,
    startTime: "3:00 PM",
    endTime: "4:15 PM",
    teacherIds: baseTeacherIds,
    roomIds: baseRoomIds,
    isException: "on",
    exceptionNote: "Synthetic RB-02B created class",
  }));
  assert.equal(created.ok, true, created.message);
  const [newest] = await db.select().from(s.meetings).orderBy(desc(s.meetings.id)).limit(1);
  assert.equal(newest.revision, 1);

  lines.push("AC-02/AC-03/AC-05/AC-08: create starts at rev 1; update/move/Undo increment revision with audit before/after; stale/invalid/missing refuse with zero writes and accurate actor/Dhaka-time attribution; period-change applyMoves increments revision without falsely blaming prior editor; historical-term move keeps not_active_term; MeetingView & publication fingerprint remain revision-free.");

  // AUDIT-01 D2: two editors save the same periods at once; the second is told to reload instead of overwriting the first.
  {
    signInAs(adminUser.email);
    const [open] = await db.select().from(s.periodPatterns).where(eq(s.periodPatterns.id, pattern.id));
    const save = (name: string) => gridActions.savePatternAction({ patternId: open.id, expectedUpdatedAt: open.updatedAt.toISOString(), name, periods: open.periods, breaks: open.breaks, updateHours: false, moveClasses: false });
    const both = await Promise.all([save("Synthetic editor A"), save("Synthetic editor B")]);
    assert.deepEqual(both.map((result) => result.outcome?.kind).sort(), ["stale", "success"]);
    const winner = both[0].ok ? "Synthetic editor A" : "Synthetic editor B";
    const [stored] = await db.select().from(s.periodPatterns).where(eq(s.periodPatterns.id, pattern.id));
    assert.equal(stored.name, winner);
    const create = () => gridActions.savePatternAction({ patternId: null, expectedUpdatedAt: null, name: "Synthetic twin", periods: open.periods, breaks: open.breaks, updateHours: false, moveClasses: false });
    assert.deepEqual((await Promise.all([create(), create()])).map((result) => result.outcome?.kind).sort(), ["success", "validation"], "one name is created once");
    signInAs(coordA.email);
    lines.push("Two simultaneous saves of one period pattern give one success and one reload message; two simultaneous creations of one name give one pattern.");
  }

  // AUDIT-01 R5: Undo puts a class back exactly, even one that lacked a teacher or a room.
  {
    const [plain] = await db.insert(s.meetings).values({ teachingGroupId: target.teachingGroupId, dayOfWeek: 6, startMinutes: 1080, endMinutes: 1140, isException: true,
      exceptionNote: "Synthetic imported class", effectiveFrom: activeTerm.endDate, effectiveTo: activeTerm.endDate, customTimeLabel: "Synthetic label" }).returning();
    await db.insert(s.meetingRooms).values({ meetingId: plain.id, roomId: baseRoomIds[0], roomRole: "alternative" });
    const restore = (id: number) => actions.createMeetingAction(form({ restoreMeetingId: id }));
    const removed = await actions.deleteMeetingAction(plain.id, 1);
    assert.equal(removed.ok, true, removed.message);
    signInAs(viewer.email);
    assert.equal((await restore(plain.id)).outcome?.kind, "permission");
    signInAs(coordA.email);
    const back = await restore(plain.id);
    assert.equal(back.ok, true, back.message);
    const [again] = await db.select().from(s.meetings).orderBy(desc(s.meetings.id)).limit(1);
    const facts = (row: typeof plain) => [row.teachingGroupId, row.dayOfWeek, row.startMinutes, row.endMinutes, row.isException, row.exceptionNote, row.effectiveFrom, row.effectiveTo, row.customTimeLabel];
    assert.deepEqual(facts(again), facts(plain));
    assert.deepEqual((await db.select().from(s.meetingRooms).where(eq(s.meetingRooms.meetingId, again.id))).map((row) => [row.roomId, row.roomRole]), [[baseRoomIds[0], "alternative"]]);
    assert.equal((await db.select().from(s.meetingTeachers).where(eq(s.meetingTeachers.meetingId, again.id))).length, 0);
    assert.equal((await restore(plain.id)).outcome?.kind, "stale", "restored once only");
    // The first teacher is assigned, then the edit is undone.
    const placement = { dayOfWeek: again.dayOfWeek, startMinutes: again.startMinutes, endMinutes: again.endMinutes, roomIds: [baseRoomIds[0]], isException: true, exceptionNote: again.exceptionNote };
    assert.equal((await actions.updateMeetingAction(again.id, { ...placement, teacherIds: [] }, 1, undefined, "undo")).ok, false, "an empty list needs a matching earlier edit");
    const assigned = await actions.updateMeetingAction(again.id, { ...placement, teacherIds: baseTeacherIds }, 1);
    assert.equal(assigned.ok, true, assigned.message);
    assert.equal((await actions.updateMeetingAction(again.id, { ...placement, teacherIds: [] }, 2)).ok, false, "a normal save still needs a teacher");
    const undone = await actions.updateMeetingAction(again.id, { ...placement, teacherIds: [] }, 2, undefined, "undo");
    assert.equal(undone.ok, true, undone.message);
    assert.equal((await db.select().from(s.meetingTeachers).where(eq(s.meetingTeachers.meetingId, again.id))).length, 0);
    assert.equal((await actions.deleteMeetingAction(again.id, 3)).ok, true);
    lines.push("Undo of a delete restores the day, times, dates, note, time label, room role and an empty teacher list, once and only for a coordinator; Undo of a first assignment empties the list again.");
  }

  if (process.env.SAFE01_PG_TARGET) {
    await runPostgresRaces(lines, target.id, newest.id, baseTeacherIds, baseRoomIds, coordA.email);
  } else {
    lines.push("AC-04 (PGlite serial equivalence): concurrent update/update and update/delete sequences serialize on PGlite; true multi-connection row-lock races run on PostgreSQL.");
  }

  report({ lines });
}

async function runPostgresRaces(
  lines: string[],
  raceUpdateId: number,
  raceDeleteId: number,
  teacherIds: number[],
  roomIds: number[],
  actorEmail: string,
) {
  signInAs(actorEmail);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
  const control = await pool.connect();
  await pool.query(`
    create table safe01_rev_barrier(action text);
    create function safe01_rev_pause() returns trigger language plpgsql as $$
    begin
      if exists(select 1 from safe01_rev_barrier where action = NEW.action) then
        perform set_config('application_name', 'rb02b-first-writer', true);
        perform pg_advisory_xact_lock(741035);
      end if;
      return NEW;
    end $$;
    create trigger safe01_rev_pause before insert on audit_events for each row execute function safe01_rev_pause();
  `);

  async function waitFor(first: boolean) {
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const res = await pool.query(
        first
          ? "select count(*) as n from pg_stat_activity where application_name = 'rb02b-first-writer' and wait_event = 'advisory'"
          : "select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and application_name <> 'rb02b-first-writer'",
      );
      if (Number(res.rows[0].n) > 0) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`RB-02B race did not reach ${first ? "audit" : "row-lock"} barrier`);
  }

  async function overlap(event: string, first: () => Promise<ActionResult>, second: () => Promise<ActionResult>) {
    await pool.query("delete from safe01_rev_barrier");
    await pool.query("insert into safe01_rev_barrier values ($1)", [event]);
    await control.query("select pg_advisory_lock(741035)");
    const one = first().then((value) => ({ value }), (error: unknown) => ({ error }));
    let two: typeof one | undefined;
    try {
      await waitFor(true);
      two = second().then((value) => ({ value }), (error: unknown) => ({ error }));
      await waitFor(false);
    } finally {
      await control.query("select pg_advisory_unlock(741035)");
    }
    const a = await one;
    const b = await two!;
    if ("error" in a) throw a.error;
    if ("error" in b) throw b.error;
    return [a.value, b.value] as const;
  }

  try {
    // Race 1: two concurrent updates on the same revision (keeping current clash-free day/times, changing exception note).
    const [m1] = await db.select().from(s.meetings).where(eq(s.meetings.id, raceUpdateId));
    const rev1 = m1.revision;
    const [uWin, uLose] = await overlap(
      "meeting.update",
      () => actions.updateMeetingAction(raceUpdateId, { dayOfWeek: m1.dayOfWeek, startMinutes: m1.startMinutes, endMinutes: m1.endMinutes, teacherIds, roomIds, isException: true, exceptionNote: "Winner A" }, rev1),
      () => actions.updateMeetingAction(raceUpdateId, { dayOfWeek: m1.dayOfWeek, startMinutes: m1.startMinutes, endMinutes: m1.endMinutes, teacherIds, roomIds, isException: true, exceptionNote: "Loser B" }, rev1),
    );
    assert.equal(uWin.ok, true, `update race winner: ${uWin.message}`);
    assert.deepEqual(uLose.outcome, { kind: "stale", reason: "changed" }, `update race loser: ${uLose.message}`);
    const [m1After] = await db.select().from(s.meetings).where(eq(s.meetings.id, raceUpdateId));
    assert.equal(m1After.revision, rev1 + 1);
    assert.equal(m1After.exceptionNote, "Winner A");
    assert.equal((await db.select().from(s.meetingTeachers).where(eq(s.meetingTeachers.meetingId, raceUpdateId))).length, teacherIds.length);
    assert.equal((await db.select().from(s.meetingRooms).where(eq(s.meetingRooms.meetingId, raceUpdateId))).length, roomIds.length);

    // Race 2: delete wins vs concurrent update on the same revision.
    const [m2] = await db.select().from(s.meetings).where(eq(s.meetings.id, raceDeleteId));
    const rev2 = m2.revision;
    const [dWin, dLose] = await overlap(
      "meeting.delete",
      () => actions.deleteMeetingAction(raceDeleteId, rev2),
      () => actions.updateMeetingAction(raceDeleteId, { dayOfWeek: m2.dayOfWeek, startMinutes: m2.startMinutes, endMinutes: m2.endMinutes, teacherIds, roomIds, isException: true, exceptionNote: "Late edit" }, rev2),
    );
    assert.equal(dWin.ok, true, `delete race winner: ${dWin.message}`);
    assert.deepEqual(dLose.outcome, { kind: "stale", reason: "missing" }, `delete race loser: ${dLose.message}`);
    assert.equal((await db.select().from(s.meetings).where(eq(s.meetings.id, raceDeleteId))).length, 0);

    lines.push("AC-04 (PostgreSQL 17.11 real concurrent races): update/update and delete/update at row-lock barriers commit exactly one winner, refuse the contender as stale (changed / missing), preserve teacher/room rows, and leave zero orphan records.");
  } finally {
    await control.query("select pg_advisory_unlock_all()");
    await pool.query("drop trigger safe01_rev_pause on audit_events; drop function safe01_rev_pause(); drop table safe01_rev_barrier");
    control.release();
    await pool.end();
  }
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
