/** RUT-06B child scenarios, through the real page and Server Actions on a pinned disposable database. */
import assert from "node:assert/strict";
import { desc, eq, inArray } from "drizzle-orm";
import { Pool } from "pg";
import { loadApp, RedirectSignal, report, signInAs } from "./controlled-runtime";
import { freshTermActions } from "./fresh-term-actions";
import { currentPlan } from "./place-suggestions";
import { fingerprintDatabase } from "../fingerprint";
import { INJECTED_AUDIT_FAILURE, setAuditInsertFault } from "../faults";
import type { ActionResult } from "../../../src/lib/action-result";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const raw = loadApp<typeof import("../../../src/lib/routine-suggestion-actions")>("src/lib/routine-suggestion-actions.ts");
const actions = freshTermActions(raw);
const builder = freshTermActions(loadApp<typeof import("../../../src/lib/actions")>("src/lib/actions.ts"));
const { getPortalData } = loadApp<typeof import("../../../src/lib/data")>("src/lib/data.ts");
const { analyzeSchedule } = loadApp<typeof import("../../../src/lib/conflicts")>("src/lib/conflicts.ts");
const page = loadApp<typeof import("../../../src/app/(portal)/routine/auto/page")>("src/app/(portal)/routine/auto/page.tsx");
const client = (db as unknown as { $client: import("../database").Queryable }).$client;
const lines: string[] = [];

async function main() {
  signInAs("admin@example.invalid");
  const [term] = await db.select().from(s.academicTerms);
  const [cse, eee] = await db.select().from(s.departments).orderBy(s.departments.id);
  const [hsc] = await db.select().from(s.batches).orderBy(s.batches.id);
  const [sya] = await db.select().from(s.teachers).orderBy(s.teachers.id);
  const [draftRoom] = await db.insert(s.rooms).values({ code: "SX-102", building: "Synthetic Block", capabilities: ["theory"], isDraft: true }).returning();
  const [syd] = await db.insert(s.teachers).values({ shortCode: "SYD", fullName: "Synthetic Teacher D", homeDepartmentId: cse.id }).returning();
  const add = async (code: string, change: { classes?: number; teacher?: boolean; department?: number } = {}) => {
    const [course] = await db.insert(s.courses).values({ code, title: `Synthetic ${code}`, credits: "3.0", semester: 7, owningDepartmentId: change.department ?? cse.id }).returning();
    const [offering] = await db.insert(s.courseOfferings).values({ courseId: course.id, batchId: hsc.id, termId: term.id }).returning();
    const [group] = await db.insert(s.teachingGroups).values({ termId: term.id, courseId: course.id }).returning();
    await db.insert(s.teachingGroupOfferings).values({ teachingGroupId: group.id, offeringId: offering.id });
    await db.insert(s.teachingRequirements).values({ teachingGroupId: group.id, expectedWeeklyMinutes: 60 * (change.classes ?? 1), requiredMeetingsPerWeek: change.classes ?? 1 });
    if (change.teacher !== false) await db.insert(s.workloadAllocations).values({ teacherId: syd.id, termId: term.id, teachingGroupId: group.id, units: "3.00" });
    return group;
  };
  const twice = await add("SYN-4301", { classes: 2 }), single = await add("SYN-4302"), vacant = await add("SYN-4303", { teacher: false }), foreign = await add("SYN-EEE-3", { department: eee.id });
  // The fixture's own groups are not this scenario's subject.
  await db.update(s.teachingRequirements).set({ requiredMeetingsPerWeek: 1 });
  await db.update(s.teachingRequirements).set({ requiredMeetingsPerWeek: 2 }).where(eq(s.teachingRequirements.teachingGroupId, twice.id));

  const people = await db.insert(s.portalUsers).values(["coordinator", "eee", "viewer", "academic"].map((name) => ({ email: `${name}@example.invalid`, displayName: `Synthetic ${name}`, status: "active" }))).returning();
  const [coordinator, otherDepartment, viewer, academic] = people;
  await db.insert(s.roleAssignments).values([
    { userId: coordinator.id, role: "routine_coordinator", departmentId: cse.id }, { userId: otherDepartment.id, role: "routine_coordinator", departmentId: eee.id },
    { userId: viewer.id, role: "read_only_viewer" }, { userId: academic.id, role: "academic_administrator" },
  ]);
  const unchanged = async (work: () => Promise<ActionResult>, kind: string) => {
    const before = await fingerprintDatabase(client), result = await work();
    assert.equal(result.outcome?.kind, kind, result.message);
    assert.deepEqual((await fingerprintDatabase(client)).tables, before.tables, `${kind}: nothing may be written`);
    return result;
  };
  const input = async (keys?: string[], reason = "Synthetic placements") => { const { plan, fingerprint } = await currentPlan(); return { fingerprint, reason, keys: keys ?? plan.suggestions.map((item) => item.key) }; };

  // What is suggested, and to whom.
  const all = await currentPlan();
  assert.deepEqual(new Set(all.plan.suggestions.map((item) => item.teachingGroupId)), new Set([twice.id, single.id, foreign.id]));
  assert.equal(all.plan.suggestions.length, 4);
  assert.deepEqual(all.plan.skipped.map((item) => [item.teachingGroupId, item.reason, item.count]), [[vacant.id, "teacher", 1]]);
  const both = all.plan.suggestions.filter((item) => item.teachingGroupId === twice.id);
  assert.notEqual(both[0].dayOfWeek, both[1].dayOfWeek, "a course's classes are on different days");
  signInAs(coordinator.email);
  const scoped = await currentPlan();
  assert.deepEqual(scoped.plan.skipped.filter((item) => item.reason === "permission").map((item) => item.teachingGroupId), [foreign.id]);
  assert.equal(scoped.plan.suggestions.length, 3);
  assert.ok(scoped.plan.suggestions.every((item) => item.teachingGroupId !== foreign.id));

  // Refusals write nothing.
  const good = await input();
  await unchanged(async () => actions.placeSuggestionsAction({ ...good, keys: [all.plan.suggestions.find((item) => item.teachingGroupId === foreign.id)!.key] }), "validation");
  await unchanged(async () => actions.placeSuggestionsAction({ ...good, fingerprint: all.fingerprint }), "stale");
  for (const keys of [[], ["999-0"], [good.keys[0], good.keys[0]], [7 as unknown as string]]) await unchanged(async () => actions.placeSuggestionsAction({ ...good, keys }), "validation");
  await unchanged(async () => actions.placeSuggestionsAction({ ...good, reason: " " }), "validation");
  await unchanged(async () => actions.placeSuggestionsAction({ ...good, fingerprint: "0".repeat(64) }), "stale");
  await unchanged(async () => raw.placeSuggestionsAction(good), "stale");
  await db.update(s.rooms).set({ isActive: false }).where(eq(s.rooms.id, draftRoom.id));
  const [classroom] = (await db.select().from(s.rooms)).filter((room) => room.code === "SX-101");
  await db.update(s.rooms).set({ isActive: false }).where(eq(s.rooms.id, classroom.id));
  await unchanged(() => actions.placeSuggestionsAction(good), "stale");
  await db.update(s.rooms).set({ isActive: true }).where(inArray(s.rooms.id, [draftRoom.id, classroom.id]));
  assert.equal((await currentPlan()).fingerprint, good.fingerprint, "the same facts give the same suggestions");
  lines.push("AC-06: another department's class, another person's list, unknown, repeated and empty selections, a missing reason, an old list, a closed room and an old term context are refused with no write.");

  for (const [email, to] of [[null, /^\/login\?next=/], [viewer.email, /^\/forbidden$/], [academic.email, /^\/forbidden$/], [otherDepartment.email, /^\/forbidden$/]] as const) {
    signInAs(email);
    await assert.rejects(() => page.default(), (error: unknown) => error instanceof RedirectSignal && to.test(error.location));
    await unchanged(() => actions.placeSuggestionsAction(good), "permission");
    await unchanged(() => actions.undoSuggestionsAction(1), "permission");
  }
  signInAs(coordinator.email);
  assert.ok(await page.default());
  lines.push("AC-09: signed-out, viewer, academic administrator and another department's coordinator cannot open the page, place or undo. A CSE coordinator gets no suggestion for an EEE course.");

  const faultHandle = { exec: async (sql: string) => {
    if ("exec" in client) await (client as unknown as { exec: (sql: string) => Promise<unknown> }).exec(sql); else await client.query(sql);
  } };
  await setAuditInsertFault(faultHandle, false);
  const beforeFault = await fingerprintDatabase(client);
  await setAuditInsertFault(faultHandle, true);
  try { await assert.rejects(() => actions.placeSuggestionsAction(good), (error: unknown) => `${(error as Error).message} ${((error as { cause?: Error }).cause)?.message}`.includes(INJECTED_AUDIT_FAILURE)); }
  finally { await setAuditInsertFault(faultHandle, false); }
  assert.deepEqual((await fingerprintDatabase(client)).tables, beforeFault.tables);

  // Two of three: the third stays a suggestion.
  const existing = await db.select().from(s.meetings).orderBy(s.meetings.id), before = await fingerprintDatabase(client);
  const picked = scoped.plan.suggestions.filter((item) => item.teachingGroupId === twice.id), saved = await actions.placeSuggestionsAction(await input(picked.map((item) => item.key)));
  assert.ok(saved.ok, saved.message); assert.equal(saved.message, "2 classes placed.");
  const after = await fingerprintDatabase(client), written = new Set(["public.meetings", "public.meeting_teachers", "public.meeting_rooms", "public.audit_events", "public.rooms"]);
  for (const key of Object.keys(before.tables)) if (!written.has(key)) assert.deepEqual(after.tables[key], before.tables[key], key);
  const placed = async () => (await db.select().from(s.meetings).orderBy(s.meetings.id)).filter((row) => !existing.some((old) => old.id === row.id));
  const rows = await placed();
  assert.deepEqual(rows.map((row) => [row.teachingGroupId, row.dayOfWeek, row.startMinutes, row.endMinutes]), picked.map((item) => [item.teachingGroupId, item.dayOfWeek, item.startMinutes, item.endMinutes]));
  assert.deepEqual((await db.select().from(s.meetingRooms).where(inArray(s.meetingRooms.meetingId, rows.map((row) => row.id))).orderBy(s.meetingRooms.meetingId)).map((row) => row.roomId), picked.map((item) => item.roomId));
  assert.deepEqual(await db.select().from(s.meetings).where(inArray(s.meetings.id, existing.map((row) => row.id))).orderBy(s.meetings.id), existing, "placed classes never move");
  const [event] = await db.select().from(s.auditEvents).where(eq(s.auditEvents.action, "meeting.suggest")).orderBy(desc(s.auditEvents.id));
  assert.deepEqual([event.actorUserId, event.entityId, (event.after as { count: number }).count, (event.detail as { reason: string }).reason], [coordinator.id, term.id, 2, "Synthetic placements"]);
  const live = await getPortalData();
  assert.deepEqual(analyzeSchedule({ meetings: live.meetings, externals: live.externals, breaks: live.breaks, windows: live.windows, grid: live.timeGrid, maintenance: live.maintenance }).filter((issue) => issue.severity === "blocker" && issue.meetingIds.some((id) => rows.some((row) => row.id === id))), []);
  const rest = await currentPlan();
  assert.deepEqual([rest.plan.suggestions.map((item) => item.teachingGroupId), rest.last?.count, rest.last?.undoNote], [[single.id], 2, null]);
  await unchanged(() => actions.placeSuggestionsAction(good), "stale");
  lines.push("AC-04, AC-08: only ticked classes are saved, as shown, with no blocker and one audit event; placed classes and unrelated tables are identical; an audit failure writes nothing.");

  await unchanged(() => actions.undoSuggestionsAction(event.id + 1000), "stale");
  assert.ok((await actions.undoSuggestionsAction(event.id)).ok);
  assert.equal((await placed()).length, 0);
  await unchanged(() => actions.undoSuggestionsAction(event.id), "stale");
  assert.ok((await actions.placeSuggestionsAction(await input())).ok);
  const latest = (await currentPlan()).last!, [first] = await placed();
  const [session] = await db.insert(s.attendanceSessions).values({ termId: term.id, teachingGroupId: first.teachingGroupId, teacherId: sya.id, meetingId: first.id, classDate: "2026-06-20", startMinutes: first.startMinutes, endMinutes: first.endMinutes, scheduleBasis: "routine" }).returning();
  assert.match((await unchanged(() => actions.undoSuggestionsAction(latest.id), "conflict")).issues![0].detail, /Attendance was taken/);
  await db.delete(s.attendanceSessions).where(eq(s.attendanceSessions.id, session.id));
  assert.ok((await builder.deleteMeetingAction(first.id, first.revision)).ok);
  assert.match((await unchanged(() => actions.undoSuggestionsAction(latest.id), "conflict")).issues![0].detail, /1 of these classes was changed or removed/);
  lines.push("AC-08: Undo removes exactly the placed classes once, and is refused after attendance or a change.");

  // Two people place together.
  const contest = await input(); assert.equal(contest.keys.length, 1);
  const race = () => Promise.all([actions.placeSuggestionsAction(contest), actions.placeSuggestionsAction(contest)]);
  let results: ActionResult[];
  if (process.env.DATABASE_URL) {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 }), gate = await pool.connect();
    try {
      await gate.query("begin"); await gate.query("select id from academic_terms where id = $1 for no key update", [term.id]);
      const running = race(), deadline = Date.now() + 15000; let waiting = 0;
      while (waiting < 2 && Date.now() < deadline) {
        waiting = Number((await pool.query("select count(*)::int as count from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rows[0].count);
        if (waiting < 2) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await gate.query("commit");
      assert.equal(waiting, 2, "both wait for the same lock");
      results = await running;
    } finally { gate.release(); await pool.end(); }
  } else results = await race();
  assert.deepEqual(results.map((result) => result.outcome?.kind).sort(), ["stale", "success"]);
  assert.equal((await placed()).filter((row) => row.teachingGroupId === twice.id).length, 2);
  lines.push(`AC-07: two saves started together${process.env.DATABASE_URL ? ", both waiting on the PostgreSQL term lock," : ""} give one success and one refusal, and nothing is placed twice.`);
  report({ lines });
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
