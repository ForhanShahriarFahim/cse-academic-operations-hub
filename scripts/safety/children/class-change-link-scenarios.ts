/** RUT-05B: real extra-load claims from make-ups and covered classes, the shared lock with withdrawal, labels, and read-only search/notice/CSV access. */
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
const actions = loadApp<typeof import("../../../src/lib/academic-actions")>("src/lib/academic-actions.ts");
const operations = loadApp<typeof import("../../../src/lib/academic-operations")>("src/lib/academic-operations.ts");
type Route = { GET(request: Request): Promise<Response> };
const csv = loadApp<Route>("src/app/(portal)/routine/changes/notice/export/route.ts");

const form = (values: Record<string, unknown>) => { const f = new FormData(); for (const [key, value] of Object.entries(values)) if (value !== undefined) f.set(key, String(value)); return f; };
const ok = (r: ActionResult) => { assert.equal(r.ok, true, `${r.message} ${JSON.stringify(r.outcome)}`); return r; };
const kind = (r: ActionResult) => r.outcome?.kind;
const ALL_CONFIRMATIONS = ["holdAnyway", "classHours", "roomFit", "pastDate"];
// Claims write extra-load rows and audit only; search, notice and CSV write nothing.
const CHANGING = new Set(["public.class_changes", "public.class_change_rooms", "public.class_change_teachers", "public.audit_events",
  "public.extra_load_classes", "public.workload_allocations", "public.portal_users", "public.role_assignments"]);

async function main() {
  const lines: string[] = [];
  const raw = (db as unknown as { $client: import("../database").Queryable }).$client;
  signInAs("admin@example.invalid");
  const token = (await context.captureActiveContext()).writeContext;
  const [group] = await db.select().from(s.teachingGroups).orderBy(asc(s.teachingGroups.id));
  const [theory] = await db.select().from(s.meetings).where(eq(s.meetings.teachingGroupId, group.id)).orderBy(asc(s.meetings.id));
  const [sya, syb] = await db.select().from(s.teachers).orderBy(asc(s.teachers.id));
  const classroom = (await db.select().from(s.rooms).orderBy(asc(s.rooms.id))).find(r => r.code === "SX-101")!;
  const before = await fingerprintDatabase(raw);

  const [admin] = await db.select().from(s.portalUsers).where(eq(s.portalUsers.email, "admin@example.invalid"));
  await db.update(s.portalUsers).set({ status: "active" }).where(eq(s.portalUsers.email, "teacher-a@example.invalid"));
  const [teacherB] = await db.insert(s.portalUsers).values({ email: "teacher-b@example.invalid", displayName: "Synthetic Teacher B", teacherId: syb.id, status: "active" }).returning();
  await db.insert(s.roleAssignments).values({ userId: teacherB.id, role: "teacher", grantedByUserId: admin.id, activeFrom: new Date("2026-05-02T00:00:00Z") });
  await db.insert(s.portalUsers).values({ email: "no-role@example.invalid", displayName: "Synthetic No Role", status: "active" });
  // Both teachers above the 15 credit-hour threshold.
  const allocations = await db.select().from(s.workloadAllocations).orderBy(asc(s.workloadAllocations.id));
  const bAllocation = allocations.find(a => a.teacherId === syb.id && a.teachingGroupId != null)!;
  await db.update(s.workloadAllocations).set({ units: "16.00" }).where(eq(s.workloadAllocations.id, allocations.find(a => a.teacherId === sya.id)!.id));
  await db.update(s.workloadAllocations).set({ units: "16.00" }).where(eq(s.workloadAllocations.id, bAllocation.id));

  const record = async (values: Record<string, unknown>) => { ok(await changes.recordClassChangeAction({ confirmations: ALL_CONFIRMATIONS, ...values }, token)); return (await db.select().from(s.classChanges).orderBy(asc(s.classChanges.id))).at(-1)!; };
  const cancel = await record({ kind: "cancel", classDate: "2026-06-20", meetingId: theory.id, reasonCategory: "teacher_unavailable", note: "Exam duty" });
  const makeup = await record({ kind: "makeup", classDate: "2026-06-21", teachingGroupId: group.id, startTime: "14:00", endTime: "15:15", roomIds: [classroom.id], teacherIds: [sya.id], replacesChangeId: cancel.id, note: "" });
  const shared = await record({ kind: "makeup", classDate: "2026-06-23", teachingGroupId: group.id, startTime: "09:00", endTime: "10:00", roomIds: [classroom.id], teacherIds: [sya.id, syb.id], note: "Revision class" });
  const substitute = await record({ kind: "substitute", classDate: "2026-06-27", meetingId: theory.id, substituteTeacherId: syb.id, replacedTeacherIds: [sya.id], note: "SYA at a workshop" });

  const records = () => db.select().from(s.extraLoadClasses).orderBy(asc(s.extraLoadClasses.id));
  const snapshot = async () => JSON.stringify([await records(), await db.select().from(s.auditEvents).orderBy(asc(s.auditEvents.id)), await db.select().from(s.classChanges).orderBy(asc(s.classChanges.id))]);
  const noWrite = async (work: () => Promise<ActionResult>) => { const prior = await snapshot(); const result = await work(); assert.equal(await snapshot(), prior, `wrote despite ${result.message}`); return result; };
  // The form's class, date and time are ignored for a linked claim; they come from the change.
  const claim = (changeId: number, teacherId: number) => actions.createExtraLoadClassAction(form({
    teacherId, classChangeId: changeId, teachingGroupId: 999999, classDate: "2026-07-30", startTime: "08:00", endTime: "08:30" }), token);
  const latest = async () => (await records()).at(-1)!;

  // Allowed claims: the make-up teacher, and a substitute not assigned to the group.
  ok(await claim(makeup.id, sya.id));
  const r1 = await latest();
  assert.deepEqual([r1.classChangeId, r1.teacherId, r1.teachingGroupId, r1.classDate, r1.startMinutes, r1.endMinutes], [makeup.id, sya.id, group.id, "2026-06-21", 840, 915]);
  assert.equal(kind(await noWrite(() => claim(makeup.id, sya.id))), "conflict", "one record per change and teacher");
  assert.equal(kind(await noWrite(() => claim(makeup.id, syb.id))), "conflict", "SYB did not teach this make-up");
  assert.equal(kind(await noWrite(() => claim(cancel.id, sya.id))), "conflict", "a cancellation is not claimable");
  assert.equal(kind(await noWrite(() => claim(substitute.id, sya.id))), "conflict", "the replaced teacher cannot claim the covered class");
  assert.equal((await noWrite(() => actions.createExtraLoadClassAction(form({ teacherId: sya.id, classChangeId: "abc" }), token))).ok, false, "an invalid link");
  ok(await claim(substitute.id, syb.id));
  const r2 = await latest();
  assert.deepEqual([r2.classChangeId, r2.teacherId, r2.teachingGroupId, r2.classDate, r2.startMinutes, r2.endMinutes], [substitute.id, syb.id, group.id, "2026-06-27", theory.startMinutes, theory.endMinutes]);
  // An unlinked claim for a group the teacher is not assigned to is still refused.
  assert.equal((await noWrite(() => actions.createExtraLoadClassAction(form({ teacherId: syb.id, teachingGroupId: group.id, classDate: "2026-07-02", startTime: "16:00", endTime: "17:00" }), token))).ok, false,
    "the assigned-course rule still applies without a link");
  // Permission: teacher A cannot claim for teacher B.
  signInAs("teacher-a@example.invalid");
  assert.equal(kind(await noWrite(() => claim(shared.id, syb.id))), "permission");
  signInAs("admin@example.invalid");
  // Threshold in force on the class date is checked as before.
  await db.update(s.workloadAllocations).set({ units: "1.00" }).where(eq(s.workloadAllocations.id, bAllocation.id));
  assert.equal((await noWrite(() => claim(shared.id, syb.id))).ok, false, "below the threshold");
  await db.update(s.workloadAllocations).set({ units: "16.00" }).where(eq(s.workloadAllocations.id, bAllocation.id));
  lines.push("A make-up teacher and a substitute not assigned to the group can record the class as extra load, with the class, date and time taken from the change; a second record for the same change and teacher, a teacher who did not teach it, the replaced teacher, a cancellation, an invalid link, another teacher's claim and a teacher below the threshold are refused with no write; unlinked records keep the assigned-course rule.");

  // Concurrency: two claims for one change and teacher let exactly one through; a claim and a withdrawal do not cross.
  const twin = await Promise.all([claim(shared.id, sya.id), claim(shared.id, sya.id)]);
  assert.deepEqual(twin.map(r => r.ok).sort(), [false, true], "exactly one concurrent claim succeeds");
  ok(await claim(shared.id, syb.id));
  assert.equal((await records()).filter(r => r.classChangeId === shared.id).length, 2, "one record per teacher of the shared make-up");
  // A claim and a withdrawal of an unclaimed change race: exactly one wins and the result is consistent.
  for (const date of ["2026-06-24", "2026-06-25"]) {
    const solo = await record({ kind: "makeup", classDate: date, teachingGroupId: group.id, startTime: "15:00", endTime: "16:00", roomIds: [classroom.id], teacherIds: [sya.id], note: "Solo make-up" });
    const race = await Promise.all([changes.withdrawClassChangeAction(solo.id, "Recorded by mistake", token), claim(solo.id, sya.id)]);
    const status = (await db.select().from(s.classChanges).where(eq(s.classChanges.id, solo.id)))[0].status;
    const linked = (await records()).filter(r => r.classChangeId === solo.id).length;
    assert.equal(race.filter(r => r.ok).length, 1, `exactly one of withdraw and claim wins: ${race.map(r => r.message).join(" | ")}`);
    assert.ok((status === "withdrawn" && linked === 0) || (status === "active" && linked === 1), `consistent: ${status} with ${linked} record(s)`);
  }
  await assert.rejects(raw.query(`insert into extra_load_classes (term_id, teacher_id, teaching_group_id, class_date, start_minutes, end_minutes, course_code_snapshot, course_title_snapshot, batch_label_snapshot, class_change_id)
    select term_id, teacher_id, teaching_group_id, class_date, start_minutes, end_minutes, course_code_snapshot, course_title_snapshot, batch_label_snapshot, class_change_id from extra_load_classes where id=${r1.id}`), Error, "the unique index backs the rule");
  lines.push("Two concurrent claims of one change by one teacher let exactly one through; a claim and a withdrawal of the same change are serialised by the class-change lock, so a change is never withdrawn under a recorded claim; the database refuses a duplicate link.");

  // Withdrawal is refused while a linked record exists and allowed once it is removed.
  assert.equal(kind(await noWrite(() => changes.withdrawClassChangeAction(makeup.id, "Recorded by mistake", token))), "conflict");
  assert.equal(kind(await noWrite(() => changes.withdrawClassChangeAction(substitute.id, "Recorded by mistake", token))), "conflict");
  ok(await actions.deleteExtraLoadClassAction(r1.id, token));
  ok(await changes.withdrawClassChangeAction(makeup.id, "Recorded by mistake", token));
  assert.equal(kind(await noWrite(() => claim(makeup.id, sya.id))), "conflict", "a withdrawn make-up cannot be claimed");
  lines.push("Withdrawing a make-up or substitute recorded as extra load is refused with no write; after the extra-load record is removed the withdrawal succeeds and the withdrawn change can no longer be claimed.");

  // Labels on the extra-load page and the teacher sheet.
  const source = await operations.getExtraLoadData();
  const label = (changeId: number | null) => source.classes.filter(c => c.classChangeId === changeId).map(c => c.changeKind);
  assert.ok(label(substitute.id).every(k => k === "Substitute") && label(substitute.id).length === 1);
  assert.ok(label(shared.id).every(k => k === "Make-up") && label(shared.id).length === 2);
  assert.ok(label(null).every(k => k == null), "records entered by hand carry no label");
  lines.push("Linked records are labelled Make-up or Substitute in the extra-load data used by the page and the teacher sheet; records entered by hand carry no label.");

  // D-5 read-only search, notice and CSV: any internal user; anonymous callers are refused; nothing is written.
  const quiet = await fingerprintDatabase(raw);
  signInAs(null);
  assert.equal((await search.availabilityAction({ classDate: "2026-06-27", startTime: "09:00", endTime: "10:15" })).ok, false);
  assert.equal((await search.makeupSlotsAction({ classDate: "2026-06-27", teachingGroupId: group.id })).ok, false);
  assert.equal((await csv.GET(new Request("http://safe01.invalid/routine/changes/notice/export?from=2026-06-20&to=2026-06-27"))).status, 401);
  // A signed-in account with no active role has no view_internal_portal (every role holds it).
  signInAs("no-role@example.invalid");
  assert.equal((await search.availabilityAction({ classDate: "2026-06-27", startTime: "09:00", endTime: "10:15" })).ok, false);
  assert.equal((await search.makeupSlotsAction({ classDate: "2026-06-27", teachingGroupId: group.id })).ok, false);
  assert.ok([401, 403].includes((await csv.GET(new Request("http://safe01.invalid/routine/changes/notice/export?from=2026-06-20&to=2026-06-27"))).status));
  signInAs("teacher-b@example.invalid");
  const found = await search.availabilityAction({ classDate: "2026-06-27", startTime: "09:00", endTime: "10:15", teachingGroupId: group.id });
  assert.ok(found.ok && found.found.teachers.some(t => t.teacher.id === syb.id && t.status === "busy"), "the substitute is busy covering the class");
  assert.ok((await search.makeupSlotsAction({ classDate: "2026-06-28", teachingGroupId: group.id })).ok);
  const good = await csv.GET(new Request("http://safe01.invalid/routine/changes/notice/export?from=2026-06-20&to=2026-06-27"));
  assert.equal(good.status, 200); assert.match(good.headers.get("content-disposition") ?? "", /attachment; filename=".+\.csv"/);
  assert.equal(good.headers.get("cache-control"), "private, no-store");
  const body = await good.text();
  assert.match(body, /Substitute/); assert.doesNotMatch(body, /Recorded by mistake|admin@example/, "no withdrawn changes, reasons or recorders");
  const marked = await csv.GET(new Request("http://safe01.invalid/routine/changes/notice/export?from=2026-06-20&to=2026-06-27"));
  assert.deepEqual([...new Uint8Array(await marked.arrayBuffer()).slice(0, 3)], [0xef, 0xbb, 0xbf], "the UTF-8 mark is present for Excel (AUDIT-01 A10)");
  assert.equal((await csv.GET(new Request("http://safe01.invalid/routine/changes/notice/export?from=2026-06-20&to=2026-07-20"))).status, 400, "over 14 days");
  assert.equal(kind(await changes.recordClassChangeAction({ kind: "cancel", classDate: "2026-07-04", meetingId: theory.id, reasonCategory: "other", note: "Not allowed" }, token)), "permission", "search access gives no write");
  assert.deepEqual(await fingerprintDatabase(raw), quiet, "search, notice and CSV write nothing");
  signInAs("admin@example.invalid");
  lines.push("Find free, suggested times and the notice CSV refuse anonymous callers (401 for the CSV) and a signed-in account with no active role, and serve any internal user, including a teacher who cannot record changes; the CSV is private, no-store and an attachment, includes the substitute but no withdrawn change, reason or recorder, refuses a range over 14 days, and none of these reads writes anything.");

  const after = await fingerprintDatabase(raw);
  for (const [name, value] of Object.entries(before.tables)) if (!CHANGING.has(name)) assert.deepEqual(after.tables[name], value, `${name} unchanged`);
  lines.push("Publication, routine, room, calendar, attendance and every other table outside class changes, extra load, workload set-up, audit and the synthetic accounts are byte-identical before and after.");
  report({ lines });
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
