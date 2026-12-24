/** TASK-01A: My day through the real loader for each role — what each person sees, privacy reductions, and that visiting writes nothing (AC-01, AC-02, AC-04, AC-06). */
import assert from "node:assert/strict";
import { asc, eq } from "drizzle-orm";
import { loadApp, report, signInAs } from "./controlled-runtime";
import { fingerprintDatabase } from "../fingerprint";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const myDay = loadApp<typeof import("../../../src/lib/my-day-data")>("src/lib/my-day-data.ts");

// Saturday 20 June 2026, 11:00 in Dhaka. Summer 2026: theory Saturdays 09:00–10:15 (SYA), sessional Sundays 10:00–12:30 (SYA, SYB co-teacher).
const NOW = new Date("2026-06-20T05:00:00Z");
const REASON = "Synthetic private reason for TASK-01A";

async function main() {
  const lines: string[] = [];
  const raw = (db as unknown as { $client: import("../database").Queryable }).$client;
  const [cse] = await db.select().from(s.departments).where(eq(s.departments.code, "CSE"));
  const [sya, syb] = await db.select().from(s.teachers).orderBy(asc(s.teachers.id));
  const [admin] = await db.select().from(s.portalUsers).where(eq(s.portalUsers.email, "admin@example.invalid"));
  await db.update(s.portalUsers).set({ status: "active" }).where(eq(s.portalUsers.email, "teacher-a@example.invalid"));
  const [teacherA] = await db.select().from(s.portalUsers).where(eq(s.portalUsers.email, "teacher-a@example.invalid"));
  const account = async (email: string, role: string, teacherId: number | null = null) => {
    const [u] = await db.insert(s.portalUsers).values({ email, displayName: email.split("@")[0], teacherId, status: "active" }).returning();
    await db.insert(s.roleAssignments).values({ userId: u.id, role: role as never, departmentId: role === "teacher" ? null : cse.id, grantedByUserId: admin.id, activeFrom: new Date("2026-05-02T00:00:00Z") });
    return u;
  };
  await account("teacher-b@example.invalid", "teacher", syb.id);
  const approver = await account("approver@example.invalid", "department_approver");
  await account("coordinator@example.invalid", "routine_coordinator");
  await account("viewer@example.invalid", "read_only_viewer");
  // SYA: approved leave on Sunday 21 June (the sessional is not arranged), and a pending application for Saturday 27 June.
  const [type] = await db.insert(s.leaveTypes).values({ departmentId: cse.id, name: "Casual leave", halfDays: true }).returning();
  const leave = (first: string, status: string) => ({ teacherId: sya.id, departmentId: cse.id, leaveTypeId: type.id, firstDate: first, lastDate: first, days: "1.0",
    reason: REASON, status, applicantUserId: teacherA.id, recordedByUserId: teacherA.id, decidedByUserId: status === "approved" ? approver.id : null, decidedAt: status === "approved" ? NOW : null });
  const [approved, pending] = await db.insert(s.leaveRequests).values([leave("2026-06-21", "approved"), leave("2026-06-27", "pending")]).returning();
  // AUDIT-01 A3: sick leave recorded afterwards still waits for its decision.
  const [late] = await db.insert(s.leaveRequests).values(leave("2026-06-10", "pending")).returning();

  const before = await fingerprintDatabase(raw);
  const visit = async (email: string, all: string[] = []) => { signInAs(email); return myDay.loadMyDay(new Set(all), NOW); };
  const ids = (view: Awaited<ReturnType<typeof visit>>) => view.groups.map(g => g.id);
  const group = (view: Awaited<ReturnType<typeof visit>>, id: string) => view.groups.find(g => g.id === id)?.items ?? [];

  // Teacher A: missed roll-calls (today's ended theory, last Sunday's sessional), the 13 June draft, own leave lines; no approver or coordinator work.
  const a = await visit("teacher-a@example.invalid");
  const missed = group(a, "missed").map(i => i.title);
  assert.ok(missed.some(t => t.startsWith("Today ·") && t.includes("9:00")), `today's ended class: ${missed}`);
  assert.ok(missed.some(t => t.startsWith("Sun 14 Jun")), `last Sunday's sessional: ${missed}`);
  assert.ok(!missed.some(t => t.startsWith("Sat 13 Jun")), "13 June has a session, so it is not missed");
  assert.ok(group(a, "missed").every(i => /\/attendance\?.*slot=2026-06-\d\d\.[rm]\d+\.\d+\.\d+/.test(i.href)), "each links to its Attendance slot");
  assert.deepEqual(group(a, "drafts").map(i => i.title.slice(0, 10)), ["Sat 13 Jun"], "the draft session waits to be submitted");
  assert.ok(!ids(a).includes("decide") && !ids(a).includes("arrange"), "a teacher has no approver or coordinator work");
  assert.ok(a.info.some(l => l.includes("waiting for a decision")) && a.info.some(l => l.includes("not arranged yet")), `own leave lines: ${a.info}`);
  assert.ok(a.day && a.day.items.length === 1 && a.day.items[0].state === "not_started" && a.day.items[0].button === "Start roll-call", "today's timeline");
  assert.equal(a.day!.upcoming.length, 7);
  assert.equal(a.day!.upcoming[0].date, "2026-06-21");
  assert.ok(a.day!.upcoming[0].leave.some(l => l.status === "approved" && l.typeName === "Casual leave"), "own approved leave with its type in Next 7 days");
  lines.push("A linked teacher sees today's ended class and last week's held classes without a session as roll-calls not taken (a class with a session is not listed), the draft session as not submitted, their own pending and unarranged leave as information, today's timeline and the next 7 days, and no approver or coordinator work.");

  // Teacher B (co-teacher on the sessional): their own missed class only.
  const b = await visit("teacher-b@example.invalid");
  assert.ok(group(b, "missed").length > 0, "a co-teacher has missed classes too");
  assert.ok(group(b, "missed").every(i => i.title.includes("Sun ")), `SYB sees only the sessional: ${group(b, "missed").map(i => i.title)}`);
  assert.deepEqual(group(b, "drafts"), [], "drafts of groups they are not assigned to are not listed");
  assert.deepEqual(b.info, [], "another teacher's leave is not theirs");

  // Approver: leave to decide with type and dates; never the reason.
  const ap = await visit("approver@example.invalid");
  assert.deepEqual(group(ap, "decide").map(i => [i.title, i.href]), [late, pending].map(r => [`${sya.shortCode} · Casual leave`, `/leave/${r.id}`]));
  assert.equal(ap.day, null, "an unlinked approver has no classes");
  assert.ok(!JSON.stringify(ap).includes(REASON), "no reason for the approver on My day");

  // Coordinator: approved leave with classes to arrange, without the type or reason.
  const co = await visit("coordinator@example.invalid");
  const arrange = group(co, "arrange");
  assert.deepEqual(arrange.map(i => i.href), [`/leave/${approved.id}`]);
  assert.match(arrange[0].detail, /0 of 1 classes arranged/);
  assert.ok(!JSON.stringify(co).includes("Casual leave") && !JSON.stringify(co).includes(REASON), "coordinator audience: no type, no reason");
  assert.ok(!ids(co).includes("decide"), "a coordinator does not decide leave");

  // Viewer and administrator.
  const v = await visit("viewer@example.invalid");
  assert.deepEqual([v.groups, v.info, v.day], [[], [], null], "a viewer has nothing to do and no classes");
  const ad = await visit("admin@example.invalid");
  assert.equal(ad.day, null, "an unlinked administrator has no classes");
  assert.ok(!ids(ad).includes("missed"), "no roll-calls for an unlinked account");
  lines.push("An approver sees only applications they can decide, with type and dates; a coordinator sees approved leave with unarranged classes as \"0 of 1 classes arranged\" without the type; neither sees a reason; a viewer has nothing; unlinked accounts have no classes.");

  // Show all: more than 5 items are cut to 5 with a count, and expanded on request.
  for (let i = 0; i < 6; i++) await raw.query(`insert into attendance_sessions(term_id, teaching_group_id, teacher_id, class_date, phase, start_minutes, end_minutes)
    select term_id, teaching_group_id, ${sya.id}, '2026-06-1${i}', 'midterm', 900, 975 from attendance_sessions where class_date = '2026-06-13' limit 1`);
  const many = await visit("teacher-a@example.invalid");
  assert.equal(group(many, "drafts").length, 5); assert.equal(many.hidden.drafts, 2);
  const expanded = await visit("teacher-a@example.invalid", ["drafts"]);
  assert.equal(group(expanded, "drafts").length, 7); assert.equal(expanded.hidden.drafts, undefined);
  await raw.query("delete from attendance_sessions where start_minutes = 900 and end_minutes = 975 and class_date between '2026-06-10' and '2026-06-15'");
  lines.push("A group of more than 5 shows 5 and the number hidden, and shows every item when expanded.");

  const after = await fingerprintDatabase(raw);
  assert.deepEqual(after.tables, before.tables, "visiting My day writes nothing");
  lines.push("Every table, including attendance, leave and audit, is identical before and after every visit to My day.");
  report({ lines });
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
