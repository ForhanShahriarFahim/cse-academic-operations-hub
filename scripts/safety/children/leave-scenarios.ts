/** LEAVE-01A: leave types, applications and decisions through the real server actions — permissions, privacy, lifecycle refusals with no write, concurrency, stale decisions and the class-change link. */
import assert from "node:assert/strict";
import { asc, eq } from "drizzle-orm";
import { loadApp, report, signInAs } from "./controlled-runtime";
import { fingerprintDatabase } from "../fingerprint";
import type { ActionResult } from "../../../src/lib/action-result";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const context = loadApp<typeof import("../../../src/lib/term-context")>("src/lib/term-context.ts");
const changes = loadApp<typeof import("../../../src/lib/class-change-actions")>("src/lib/class-change-actions.ts");
const search = loadApp<typeof import("../../../src/lib/class-change-search")>("src/lib/class-change-search.ts");
const leave = loadApp<typeof import("../../../src/lib/leave-actions")>("src/lib/leave-actions.ts");
const store = loadApp<typeof import("../../../src/lib/leave-store")>("src/lib/leave-store.ts");
const pages = loadApp<typeof import("../../../src/lib/leave-data")>("src/lib/leave-data.ts");
const { dhakaToday } = loadApp<typeof import("../../../src/lib/calendar-records")>("src/lib/calendar-records.ts");
type Route = { GET(request: Request): Promise<Response> };
const csv = loadApp<Route>("src/app/(portal)/leave/balances/export/route.ts");

const ok = (r: ActionResult) => { assert.equal(r.ok, true, `${r.message} ${JSON.stringify(r.outcome)}`); return r; };
const kind = (r: ActionResult) => r.outcome?.kind;
const ALL_CONFIRMATIONS = ["holdAnyway", "classHours", "roomFit", "pastDate"];
// Leave writes touch leave tables and audit only; the class-change link adds class-change rows.
const CHANGING = new Set(["public.leave_types", "public.leave_allowances", "public.leave_requests", "public.audit_events",
  "public.class_changes", "public.class_change_rooms", "public.class_change_teachers", "public.portal_users", "public.role_assignments"]);
const PRIVATE_REASON = "Private family matter";

async function main() {
  const lines: string[] = [];
  const raw = (db as unknown as { $client: import("../database").Queryable }).$client;
  const before = await fingerprintDatabase(raw);
  const today = dhakaToday(), next = Number(today.slice(0, 4)) + 1;
  const [cse] = await db.select().from(s.departments).where(eq(s.departments.code, "CSE"));
  const [sya, syb] = await db.select().from(s.teachers).orderBy(asc(s.teachers.id));
  const [group] = await db.select().from(s.teachingGroups).orderBy(asc(s.teachingGroups.id));
  const [theory] = await db.select().from(s.meetings).where(eq(s.meetings.teachingGroupId, group.id)).orderBy(asc(s.meetings.id));

  // Accounts: teacher A, teacher B, an approver, a manager, a viewer and a routine coordinator — all CSE.
  const [admin] = await db.select().from(s.portalUsers).where(eq(s.portalUsers.email, "admin@example.invalid"));
  await db.update(s.portalUsers).set({ status: "active" }).where(eq(s.portalUsers.email, "teacher-a@example.invalid"));
  const account = async (email: string, role: string, teacherId: number | null = null) => {
    const [u] = await db.insert(s.portalUsers).values({ email, displayName: email.split("@")[0], teacherId, status: "active" }).returning();
    await db.insert(s.roleAssignments).values({ userId: u.id, role: role as never, departmentId: role === "teacher" ? null : cse.id, grantedByUserId: admin.id, activeFrom: new Date("2026-05-02T00:00:00Z") });
    return u;
  };
  const teacherB = await account("teacher-b@example.invalid", "teacher", syb.id);
  await account("approver@example.invalid", "department_approver");
  await account("manager@example.invalid", "academic_administrator");
  await account("viewer@example.invalid", "read_only_viewer");
  await account("coordinator@example.invalid", "routine_coordinator");

  const snapshot = async () => JSON.stringify([await db.select().from(s.leaveTypes).orderBy(asc(s.leaveTypes.id)), await db.select().from(s.leaveAllowances).orderBy(asc(s.leaveAllowances.id)),
    await db.select().from(s.leaveRequests).orderBy(asc(s.leaveRequests.id)), await db.select().from(s.auditEvents).orderBy(asc(s.auditEvents.id)), await db.select().from(s.classChanges).orderBy(asc(s.classChanges.id))]);
  const noWrite = async (work: () => Promise<ActionResult>) => { const prior = await snapshot(); const result = await work(); assert.equal(await snapshot(), prior, `wrote despite ${result.message}`); return result; };
  const request = async (id: number) => (await db.select().from(s.leaveRequests).where(eq(s.leaveRequests.id, id)))[0];
  const stamp = async (id: number) => (await request(id)).updatedAt.toISOString();
  const latest = async () => (await db.select().from(s.leaveRequests).orderBy(asc(s.leaveRequests.id))).at(-1)!;

  // --- Types (D-1): only managers; nothing preloaded.
  assert.equal((await db.select().from(s.leaveTypes)).length, 0, "no preloaded leave types");
  signInAs("teacher-b@example.invalid");
  assert.equal(kind(await noWrite(() => leave.saveLeaveTypeAction({ departmentId: cse.id, name: "Casual leave", days: "10", year: today.slice(0, 4) }))), "permission");
  assert.equal(kind(await noWrite(() => leave.applyLeaveAction({ typeId: 1, firstDate: "2026-06-20", lastDate: "2026-06-20", reason: PRIVATE_REASON }))), "validation", "no types yet");
  signInAs("approver@example.invalid");
  assert.equal(kind(await noWrite(() => leave.saveLeaveTypeAction({ departmentId: cse.id, name: "Casual leave", days: "10", year: today.slice(0, 4) }))), "permission", "approvers do not manage types");
  signInAs("manager@example.invalid");
  ok(await leave.saveLeaveTypeAction({ departmentId: cse.id, name: "Casual leave", days: "2", halfDays: "on", year: "2026" }));
  ok(await leave.saveLeaveTypeAction({ departmentId: cse.id, name: "Medical leave", unlimited: "on", year: "2026" }));
  const [casual, medical] = await db.select().from(s.leaveTypes).orderBy(asc(s.leaveTypes.id));
  assert.equal(kind(await noWrite(() => leave.saveLeaveTypeAction({ departmentId: cse.id, name: "casual LEAVE", days: "5", year: "2026" }))), "validation", "duplicate name");
  assert.equal(kind(await noWrite(() => leave.saveLeaveTypeAction({ id: casual.id, departmentId: cse.id, name: "Casual leave", days: "3", year: "2026", expectedUpdatedAt: "2000-01-01T00:00:00.000Z" }))), "stale");
  assert.equal(kind(await noWrite(() => leave.saveLeaveTypeAction({ departmentId: cse.id, name: "Odd", days: "1.3", year: "2026" }))), "validation", "half-day steps only");
  lines.push("No leave types are preloaded; a teacher or an approver cannot add one and nobody can apply before one exists; a manager adds types with a yearly allowance or no limit; a duplicate name (any case), an allowance off the 0.5 step and a stale edit are refused with no write.");

  // --- Apply and record (D-5): own leave only; managers record for a teacher; overlaps refused.
  signInAs("teacher-b@example.invalid");
  assert.equal(kind(await noWrite(() => leave.applyLeaveAction({ teacherId: sya.id, typeId: casual.id, firstDate: "2026-06-20", lastDate: "2026-06-20", reason: PRIVATE_REASON }))), "permission", "not for another teacher");
  assert.equal(kind(await noWrite(() => leave.applyLeaveAction({ typeId: medical.id, length: "half", half: "first", firstDate: "2026-06-21", reason: PRIVATE_REASON }))), "validation", "Medical has no half days");
  assert.equal(kind(await noWrite(() => leave.applyLeaveAction({ typeId: casual.id, firstDate: `${next - 1}-12-31`, lastDate: `${next}-01-02`, reason: PRIVATE_REASON }))), "validation", "cannot cross the year");
  ok(await leave.applyLeaveAction({ typeId: casual.id, firstDate: "2026-06-21", lastDate: "2026-06-23", reason: PRIVATE_REASON, arrangements: "SYA covers the lab" }));
  const bPast = await latest();
  assert.deepEqual([bPast.applicantUserId, bPast.recordedByUserId, bPast.status, Number(bPast.days)], [teacherB.id, teacherB.id, "pending", 3]);
  assert.equal(kind(await noWrite(() => leave.applyLeaveAction({ typeId: medical.id, firstDate: "2026-06-23", lastDate: "2026-06-24", reason: PRIVATE_REASON }))), "conflict", "overlapping own leave");
  ok(await leave.applyLeaveAction({ typeId: casual.id, length: "half", half: "second", firstDate: "2026-06-24", reason: "Afternoon appointment" }));
  ok(await leave.applyLeaveAction({ typeId: casual.id, length: "half", half: "first", firstDate: "2026-06-24", reason: "Morning appointment" }));
  assert.equal(kind(await noWrite(() => leave.applyLeaveAction({ typeId: casual.id, firstDate: "2026-06-24", lastDate: "2026-06-24", reason: PRIVATE_REASON }))), "conflict", "a whole day over two halves");
  signInAs("viewer@example.invalid");
  assert.equal(kind(await noWrite(() => leave.applyLeaveAction({ typeId: casual.id, firstDate: "2026-06-25", lastDate: "2026-06-25", reason: PRIVATE_REASON }))), "permission", "no linked teacher");
  signInAs("manager@example.invalid");
  ok(await leave.applyLeaveAction({ teacherId: sya.id, typeId: casual.id, firstDate: "2026-06-20", lastDate: "2026-06-20", reason: "Recorded on paper" }));
  const aRecorded = await latest();
  assert.deepEqual([aRecorded.teacherId, aRecorded.applicantUserId, aRecorded.departmentId], [sya.id, null, cse.id], "recorded for the teacher");
  lines.push("A teacher applies only for their own leave (another teacher's, a half day on a type without half days and a range across 31 December are refused); an overlapping application is refused, while opposite halves of one date are allowed and a whole day over them is not; an account without a teacher cannot apply; a manager records leave for a teacher, stored with no applicant; each refusal writes nothing.");

  // --- Concurrent overlapping applications: exactly one.
  const raceDates = { firstDate: `${next}-03-02`, lastDate: `${next}-03-03` };
  signInAs("teacher-b@example.invalid");
  const race = await Promise.all([leave.applyLeaveAction({ typeId: casual.id, ...raceDates, reason: "First tab" }), leave.applyLeaveAction({ typeId: medical.id, ...raceDates, reason: "Second tab" })]);
  assert.deepEqual(race.map(r => r.ok).sort(), [false, true], "exactly one concurrent overlapping application");
  const future = await latest();
  lines.push("Two concurrent overlapping applications by one teacher let exactly one through (the per-teacher leave lock).");

  // --- Decide (D-5): approvers only, never their own, never stale; managers cannot decide.
  assert.equal(kind(await noWrite(async () => leave.decideLeaveAction(bPast.id, "approve", "", await stamp(bPast.id)))), "permission", "a teacher cannot decide");
  signInAs("manager@example.invalid");
  assert.equal(kind(await noWrite(async () => leave.decideLeaveAction(bPast.id, "approve", "", await stamp(bPast.id)))), "permission", "a manager cannot decide");
  signInAs("approver@example.invalid");
  assert.equal(kind(await noWrite(() => leave.decideLeaveAction(bPast.id, "approve", "", "2000-01-01T00:00:00.000Z"))), "stale");
  assert.equal(kind(await noWrite(async () => leave.decideLeaveAction(bPast.id, "reject", "", await stamp(bPast.id)))), "validation", "a rejection needs a reason");
  ok(await leave.decideLeaveAction(bPast.id, "approve", "", await stamp(bPast.id)));
  ok(await leave.decideLeaveAction(aRecorded.id, "approve", "Noted", await stamp(aRecorded.id)));
  assert.equal(kind(await noWrite(async () => leave.decideLeaveAction(bPast.id, "reject", "Too late", await stamp(bPast.id)))), "permission", "already decided");
  // Two decisions of one application race (two tabs): exactly one wins.
  const pendingStamp = await stamp(future.id);
  const both = await Promise.all([leave.decideLeaveAction(future.id, "approve", "", pendingStamp), leave.decideLeaveAction(future.id, "reject", "Duplicate tab", pendingStamp)]);
  assert.equal(both.filter(r => r.ok).length, 1, `exactly one decision: ${both.map(r => r.message).join(" | ")}`);
  assert.ok(["approved", "rejected"].includes((await request(future.id)).status));
  // Self-decision: teacher B also becomes an approver and still cannot decide their own.
  await db.insert(s.roleAssignments).values({ userId: teacherB.id, role: "department_approver", departmentId: cse.id, grantedByUserId: admin.id, activeFrom: new Date("2026-05-02T00:00:00Z") });
  signInAs("teacher-b@example.invalid");
  ok(await leave.applyLeaveAction({ typeId: medical.id, firstDate: `${next}-04-06`, lastDate: `${next}-04-06`, reason: "Check-up" }));
  const own = await latest();
  assert.equal(kind(await noWrite(async () => leave.decideLeaveAction(own.id, "approve", "", await stamp(own.id)))), "permission", "no self-decision");
  lines.push("Only an approver decides (a teacher and a manager are refused); a stale decision, a rejection without a reason and a second decision are refused with no write; two concurrent decisions on one application let exactly one through; an approver who is also a teacher cannot decide their own leave.");

  // --- Withdraw and cancel.
  signInAs("teacher-b@example.invalid");
  ok(await leave.withdrawLeaveAction(own.id, await stamp(own.id)));
  assert.equal(kind(await noWrite(async () => leave.withdrawLeaveAction(own.id, await stamp(own.id)))), "permission", "already withdrawn");
  assert.equal(kind(await noWrite(async () => leave.cancelLeaveAction(bPast.id, "Came back early", await stamp(bPast.id)))), "permission", "started leave: ask an approver");
  signInAs("approver@example.invalid");
  assert.equal(kind(await noWrite(async () => leave.cancelLeaveAction(bPast.id, "", await stamp(bPast.id)))), "validation", "started leave needs a reason");
  lines.push("A withdrawn application cannot be withdrawn again; a teacher cannot cancel leave that has started, and an approver must give a reason to do so.");

  // --- Privacy (D-6).
  const seen = async (email: string) => { signInAs(email); const ctx = await pages.leavePageContext(); return pages.visibleViews(ctx, await store.loadLeaveRequests()); };
  const viewer = await seen("viewer@example.invalid");
  assert.ok(viewer.length > 0 && viewer.every(v => v.status === "approved" && v.typeName == null && v.reason == null && v.arrangements == null && v.days == null), "viewer: approved only, no type, reason or count");
  const coordinator = await seen("coordinator@example.invalid");
  assert.ok(coordinator.length > 0 && coordinator.every(v => ["pending", "approved"].includes(v.status) && v.reason == null && v.typeName == null), "coordinator: live leave, no reason or type");
  assert.ok(coordinator.some(v => v.arrangements === "SYA covers the lab"), "coordinator sees the arrangements note");
  const approver = await seen("approver@example.invalid");
  assert.ok(approver.some(v => v.reason === PRIVATE_REASON), "approver sees the reason");
  const ownView = (await seen("teacher-b@example.invalid")).filter(v => v.teacherId === syb.id);
  assert.ok(ownView.some(v => v.status === "withdrawn" && v.reason != null), "a teacher sees all their own applications");
  signInAs("viewer@example.invalid");
  assert.equal((await csv.GET(new Request("http://safe01.invalid/leave/balances/export?year=2026"))).status, 403);
  signInAs(null);
  assert.equal((await csv.GET(new Request("http://safe01.invalid/leave/balances/export?year=2026"))).status, 401);
  signInAs("approver@example.invalid");
  const good = await csv.GET(new Request("http://safe01.invalid/leave/balances/export?year=2026"));
  assert.equal(good.status, 200); assert.equal(good.headers.get("cache-control"), "private, no-store");
  const body = await good.text();
  assert.match(body, /"SYB","Synthetic Teacher B","Casual leave","2026","2","3","0","1","-1"/); assert.doesNotMatch(body, new RegExp(PRIVATE_REASON), "no reasons in the CSV");
  lines.push("Everyone sees approved leave without the type, reason or count; a routine coordinator also sees pending leave and the arrangements note, never the reason; approvers and the teacher see everything, including the teacher's withdrawn applications; the balances CSV refuses anonymous (401) and viewer (403) callers and gives approvers private, no-store day counts with no reasons, over-allowance shown (3 of 2 days taken, 1 pending, −1 remaining).");

  // --- Approved leave in the free-teacher rule and the class-change link (D-7).
  signInAs("admin@example.invalid");
  const token = (await context.captureActiveContext()).writeContext;
  const theoryTime = { startTime: `${String(Math.floor(theory.startMinutes / 60)).padStart(2, "0")}:${String(theory.startMinutes % 60).padStart(2, "0")}`,
    endTime: `${String(Math.floor(theory.endMinutes / 60)).padStart(2, "0")}:${String(theory.endMinutes % 60).padStart(2, "0")}` };
  const found = await search.availabilityAction({ classDate: "2026-06-20", ...theoryTime });
  assert.ok(found.ok && found.found.teachers.some(t => t.teacher.id === sya.id && t.status === "busy" && /on leave/.test(t.reason ?? "")), "SYA shows as on leave");
  assert.equal(kind(await noWrite(() => changes.recordClassChangeAction({ confirmations: ALL_CONFIRMATIONS, kind: "cancel", classDate: "2026-06-20", meetingId: theory.id,
    reasonCategory: "teacher_unavailable", note: "On leave", leaveRequestId: bPast.id }, token))), "validation", "SYB's leave does not cover SYA's class");
  assert.equal(kind(await noWrite(() => changes.recordClassChangeAction({ confirmations: ALL_CONFIRMATIONS, kind: "substitute", classDate: "2026-06-27", meetingId: theory.id,
    substituteTeacherId: syb.id, replacedTeacherIds: [sya.id], note: "Cover", leaveRequestId: aRecorded.id }, token))), "validation", "leave does not cover the date");
  ok(await changes.recordClassChangeAction({ confirmations: ALL_CONFIRMATIONS, kind: "cancel", classDate: "2026-06-20", meetingId: theory.id, reasonCategory: "teacher_unavailable", note: "On leave", leaveRequestId: aRecorded.id }, token));
  const linked = (await db.select().from(s.classChanges).orderBy(asc(s.classChanges.id))).at(-1)!;
  assert.equal(linked.leaveRequestId, aRecorded.id);
  await assert.rejects(raw.query(`insert into class_changes (term_id, teaching_group_id, meeting_id, start_minutes, end_minutes, kind, class_date, note, recorded_by_user_id, leave_request_id)
    select term_id, teaching_group_id, null, 1000, 1060, 'makeup', class_date, note, recorded_by_user_id, 999999 from class_changes where id=$1`, [linked.id]), Error, "unknown leave link");
  // Cancelling the leave leaves the class change in place.
  ok(await leave.cancelLeaveAction(aRecorded.id, "Came back early", await stamp(aRecorded.id)));
  assert.equal((await db.select().from(s.classChanges).where(eq(s.classChanges.id, linked.id)))[0].status, "active");
  lines.push("Approved leave makes the teacher busy “on leave” in Find free; a class change links only to leave that covers that teacher's class on that date, the database refuses an unknown link, and cancelling the leave leaves its class changes in place.");

  // --- Database constraints back the lifecycle.
  for (const bad of ["status='approved', decided_at=null", "status='rejected', decision_comment=null", "last_date='2025-01-01'", "status='cancelled', cancelled_at=null", "half='morning'"])
    await assert.rejects(raw.query(`update leave_requests set ${bad} where id=${bPast.id}`), Error, bad);
  await assert.rejects(raw.query(`update leave_requests set last_date='${next}-01-01' where id=${bPast.id}`), Error, "same leave year");
  lines.push("The database refuses an approval without a decision, a rejection without a comment, dates out of order or across a year, a closed request without who closed it and an unknown half.");

  const after = await fingerprintDatabase(raw);
  for (const [name, value] of Object.entries(before.tables)) if (!CHANGING.has(name)) assert.deepEqual(after.tables[name], value, `${name} unchanged`);
  lines.push("Routine, publication, room, calendar, attendance, extra-load and every other table outside leave, class changes, audit and the synthetic accounts are byte-identical before and after.");
  report({ lines });
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
