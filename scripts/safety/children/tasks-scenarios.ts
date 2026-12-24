/** TASK-01B: personal tasks and duties through the real actions and readers, for each role (AC-01–AC-08). */
import assert from "node:assert/strict";
import { and, asc, eq, isNull } from "drizzle-orm";
import { loadApp, report, signInAs } from "./controlled-runtime";
import { fingerprintDatabase } from "../fingerprint";
import { setAuditInsertFault } from "../faults";
import type { ActionResult } from "../../../src/lib/action-result";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const tasks = loadApp<typeof import("../../../src/lib/task-actions")>("src/lib/task-actions.ts");
const duties = loadApp<typeof import("../../../src/lib/duty-actions")>("src/lib/duty-actions.ts");
const store = loadApp<typeof import("../../../src/lib/task-store")>("src/lib/task-store.ts");
const dutyStore = loadApp<typeof import("../../../src/lib/duty-store")>("src/lib/duty-store.ts");
const data = loadApp<typeof import("../../../src/lib/tasks-data")>("src/lib/tasks-data.ts");
const myDay = loadApp<typeof import("../../../src/lib/my-day-data")>("src/lib/my-day-data.ts");
const auth = loadApp<typeof import("../../../src/lib/auth")>("src/lib/auth/index.ts");
const { dhakaToday } = loadApp<typeof import("../../../src/lib/calendar-records")>("src/lib/calendar-records.ts");
const { todayIndex } = loadApp<typeof import("../../../src/lib/teacher-routine-data")>("src/lib/teacher-routine-data.ts");

const ok = (r: ActionResult) => { assert.equal(r.ok, true, `${r.message} ${JSON.stringify(r.outcome)}`); return r; };
const kind = (r: ActionResult) => r.outcome?.kind;
const addDays = (iso: string, days: number) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10); };

async function main() {
  const lines: string[] = [];
  const raw = (db as unknown as { $client: import("../database").Queryable }).$client;
  const today = dhakaToday();
  // Every class meets on today's weekday; the term runs three more weeks.
  await raw.query("update academic_terms set end_date = $1 where status = 'active'", [addDays(today, 21)]);
  await raw.query("update meetings set day_of_week = $1", [todayIndex(new Date())]);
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
  const teacherB = await account("teacher-b@example.invalid", "teacher", syb.id);
  await account("approver@example.invalid", "department_approver");
  const coordinator = await account("coordinator@example.invalid", "routine_coordinator");
  await account("viewer@example.invalid", "read_only_viewer");

  const audits = async () => (await db.select().from(s.auditEvents)).length;
  const fingerprint = async () => (await fingerprintDatabase(raw)).tables;
  const noWrite = async (work: () => Promise<ActionResult>) => { const prior = await fingerprint(); const result = await work(); assert.deepEqual(await fingerprint(), prior, `wrote despite ${result.message}`); return result; };
  const row = async (id: number) => (await db.select().from(s.personalTasks).where(eq(s.personalTasks.id, id)))[0];
  const stamp = async (id: number) => (await row(id)).updatedAt.toISOString();
  const latest = async () => (await db.select().from(s.personalTasks).orderBy(asc(s.personalTasks.id))).at(-1)!;
  const openInSeries = async (series: number) => (await db.select().from(s.personalTasks).where(and(eq(s.personalTasks.seriesId, series), isNull(s.personalTasks.doneAt)))).length;
  const outside = ["public.personal_tasks", "public.personal_task_items", "public.duties", "public.duty_assignees", "public.audit_events"];
  const before = await fingerprint();

  // --- Personal tasks (AC-02): validation writes nothing; no audit events at all.
  signInAs("teacher-a@example.invalid");
  const auditStart = await audits();
  assert.equal(kind(await noWrite(() => tasks.saveTaskAction({ title: "x" }))), "validation");
  assert.equal(kind(await noWrite(() => tasks.saveTaskAction({ title: "Timed", dueTime: "10:00" }))), "validation", "a time needs a date");
  ok(await tasks.saveTaskAction({ title: "Return lab reports", dueDate: addDays(today, -1), priority: "high", items: ["Mark", "Enter totals"], notes: "Private note" }));
  const reports = await latest();
  assert.deepEqual([reports.title, reports.priority, reports.userId], ["Return lab reports", "high", teacherA.id]);
  ok(await tasks.setChecklistItemAction(reports.id, 0, true));
  assert.equal((await db.select().from(s.personalTaskItems).where(eq(s.personalTaskItems.taskId, reports.id))).filter(i => i.done).length, 1);

  // Stale edit refused; a fresh edit saves.
  const old = await stamp(reports.id);
  ok(await tasks.saveTaskAction({ id: reports.id, expectedUpdatedAt: old, title: "Return lab reports, set 3", dueDate: addDays(today, -1), priority: "high", items: ["Mark", "Enter totals"], itemsDone: ["0"] }));
  assert.equal(kind(await noWrite(() => tasks.saveTaskAction({ id: reports.id, expectedUpdatedAt: old, title: "Overwrite" }))), "stale", "an edit from an old form is refused");
  lines.push("Personal tasks: invalid fields and a time without a date are refused with no write; add, checklist ticks and edits save; an edit from a form opened before another change is refused as stale.");

  // --- Links (AC-03): own class and course only.
  // AUDIT-02 E3: a class group that only SYB teaches. The fixture has none, so this refusal was never tried.
  const [anyGroup] = await db.select().from(s.teachingGroups).orderBy(asc(s.teachingGroups.id));
  const [othersGroup] = await db.insert(s.teachingGroups).values({ termId: anyGroup.termId, courseId: anyGroup.courseId }).returning();
  await db.insert(s.workloadAllocations).values({ teacherId: syb.id, termId: anyGroup.termId, teachingGroupId: othersGroup.id, units: "1.00" });
  const actorA = await auth.requireActor();
  const tc = await store.taskContext(actorA);
  assert.ok(tc.classes.length > 0, "SYA has classes to link");
  assert.ok(tc.classes.every(c => tc.ctx.groups.find(g => g.id === c.groupId)!.teacherIds.includes(sya.id)), "only their own classes");
  const foreign = tc.ctx.groups.find(g => !g.teacherIds.includes(sya.id));
  assert.equal(foreign?.id, othersGroup.id);
  assert.equal(kind(await noWrite(() => tasks.saveTaskAction({ title: "Not mine", linkKind: "course", courseId: String(foreign!.id) }))), "validation", "another teacher's course is refused");
  await db.delete(s.workloadAllocations).where(eq(s.workloadAllocations.teachingGroupId, othersGroup.id));
  await db.delete(s.teachingGroups).where(eq(s.teachingGroups.id, othersGroup.id));
  const slot = tc.classes[0];
  ok(await tasks.saveTaskAction({ title: "Bring lab kits", linkKind: "class", classSlot: slot.slotKey }));
  const kits = await latest();
  assert.deepEqual([kits.classDate, kits.dueDate, kits.dueMinutes, kits.slotKey], [slot.date, slot.date, slot.startMinutes, slot.slotKey], "a class link fills in the class start");
  lines.push("Links: a linked teacher can link only their own course groups and classes; a class link sets the due date and time to the class start.");

  // --- Repeats (AC-04): before each class; done creates exactly one next; reopen removes it while unchanged.
  ok(await tasks.saveTaskAction({ title: "Lab preparation", linkKind: "course", courseId: String(slot.groupId), repeatKind: "before_class" }));
  const prep = await latest();
  assert.ok(prep.dueDate! >= today && prep.seriesId === prep.id, "the first due is the next class");
  ok(await tasks.setTaskDoneAction(prep.id, true));
  const next = await latest();
  assert.ok(next.id !== prep.id && next.seriesId === prep.id && next.dueDate! > prep.dueDate!, "done creates the next occurrence at a later class");
  assert.equal(await openInSeries(prep.id), 1);
  assert.equal((await tasks.setTaskDoneAction(prep.id, true)).message.includes("already done"), true, "done twice creates nothing more");
  assert.equal(await openInSeries(prep.id), 1);
  ok(await tasks.setTaskDoneAction(prep.id, false));
  assert.equal(await row(next.id), undefined, "reopening removes the unchanged next occurrence");
  assert.equal(await openInSeries(prep.id), 1);
  ok(await tasks.setTaskDoneAction(prep.id, true));
  const next2 = await latest();
  ok(await tasks.saveTaskAction({ id: next2.id, expectedUpdatedAt: await stamp(next2.id), title: "Lab preparation (changed)", linkKind: "course", courseId: String(slot.groupId), repeatKind: "before_class" }));
  assert.equal(kind(await noWrite(() => tasks.setTaskDoneAction(prep.id, false))), "stale", "reopening is refused once the next one was changed");
  assert.equal(await openInSeries(prep.id), 1, "never two open occurrences");
  ok(await tasks.saveTaskAction({ title: "Daily check", dueDate: today, repeatKind: "daily", repeatUntil: today }));
  const daily = await latest();
  assert.match((await tasks.setTaskDoneAction(daily.id, true)).message, /last in this series/, "Until ends the series");
  assert.equal(await openInSeries(daily.id), 0);
  // AUDIT-02 D3: a monthly series on the 31st stands on a shorter month's last day; editing its notes does not move it.
  ok(await tasks.saveTaskAction({ title: "Month end", dueDate: "2027-01-31", repeatKind: "monthly" }));
  const monthEnd = await latest();
  await db.update(s.personalTasks).set({ dueDate: "2027-02-28" }).where(eq(s.personalTasks.id, monthEnd.id));
  ok(await tasks.saveTaskAction({ id: monthEnd.id, expectedUpdatedAt: await stamp(monthEnd.id), title: "Month end", notes: "Changed", dueDate: "2027-02-28", repeatKind: "monthly" }));
  assert.equal((await store.loadTask(teacherA.id, monthEnd.id))!.repeat!.day, 31);
  ok(await tasks.deleteTaskAction(monthEnd.id, true));
  ok(await tasks.saveTaskAction({ title: "Weekly sheet", dueDate: today, repeatKind: "weekly", weekdays: ["0", "3"] }));
  const weekly = await latest();
  ok(await tasks.deleteTaskAction(weekly.id, false));
  const skipped = await latest();
  assert.ok(skipped.seriesId === weekly.id && skipped.dueDate! > today, "delete this one adds the next");
  ok(await tasks.deleteTaskAction(skipped.id, true));
  assert.equal(await openInSeries(weekly.id), 0, "delete and stop ends the series");
  lines.push("Repeats: \"before each class\" is first due at the next class; done creates exactly one next occurrence at a later class; done twice adds nothing; reopening removes an unchanged next one and is refused once it was changed, so a series never has two open; Until ends a series; deleting one of a series adds the next, and stopping ends it.");
  assert.equal(await audits(), auditStart, "personal tasks write no audit events (D-2)");

  // --- Privacy (AC-01): another account cannot see or change A's tasks.
  signInAs("teacher-b@example.invalid");
  assert.equal(await store.loadTask(teacherB.id, reports.id), null);
  assert.equal(kind(await noWrite(() => tasks.setTaskDoneAction(reports.id, true))), "stale", "not found for another account");
  assert.equal(kind(await noWrite(() => tasks.deleteTaskAction(reports.id, true))), "stale");
  assert.equal(kind(await noWrite(() => tasks.setChecklistItemAction(reports.id, 0, false))), "stale");
  const reportsStamp = await stamp(reports.id);
  assert.equal(kind(await noWrite(() => tasks.saveTaskAction({ id: reports.id, expectedUpdatedAt: reportsStamp, title: "Hijack" }))), "stale");
  const bItems = await data.loadMyItems(await auth.requireActor(), true);
  assert.deepEqual([...bItems.open, ...bItems.done].filter(i => i.kind === "task"), [], "B lists none of A's tasks");
  signInAs("admin@example.invalid");
  assert.equal(kind(await noWrite(() => tasks.setTaskDoneAction(reports.id, true))), "stale", "not even an administrator");
  const adminTc = await store.taskContext(await auth.requireActor());
  assert.deepEqual([adminTc.teacherId, adminTc.classes.length], [null, 0], "an unlinked account has no class links");
  assert.equal(kind(await noWrite(() => tasks.saveTaskAction({ title: "Class", linkKind: "class", classSlot: slot.slotKey }))), "validation");
  // The open-task limit.
  await raw.query(`insert into personal_tasks (user_id, title) select ${teacherB.id}, 'Filler ' || n from generate_series(1, 500) n`);
  signInAs("teacher-b@example.invalid");
  const limit = await noWrite(() => tasks.saveTaskAction({ title: "One too many" }));
  assert.equal(kind(limit), "validation"); assert.match(limit.message, /500 open tasks/);
  await raw.query(`delete from personal_tasks where user_id = ${teacherB.id}`);
  lines.push("Privacy: another teacher and an administrator cannot read, tick, edit or delete a person's task (each is refused as not found, with no write), and lists show only one's own; an unlinked account has no class links; the 501st open task is refused.");

  // --- Duties (AC-05): who may assign, audited lifecycle, notes visibility.
  signInAs("teacher-a@example.invalid");
  const due = addDays(today, -1);
  const dutyRaw = { departmentId: String(cse.id), title: "Submit class-test marks", dueDate: due, assignees: [String(sya.id), String(syb.id)] };
  assert.equal(kind(await noWrite(() => duties.createDutyAction(dutyRaw))), "permission", "a teacher cannot assign");
  signInAs("viewer@example.invalid");
  assert.equal(kind(await noWrite(() => duties.createDutyAction(dutyRaw))), "permission");
  signInAs("coordinator@example.invalid");
  assert.equal(kind(await noWrite(() => duties.createDutyAction({ ...dutyRaw, assignees: ["999999"] }))), "validation", "only the department's teachers");
  assert.equal(kind(await noWrite(() => duties.createDutyAction({ ...dutyRaw, dueDate: "" }))), "validation", "a duty needs a due date");
  let audit = await audits();
  const created = ok(await duties.createDutyAction(dutyRaw));
  const dutyId = created.outcome?.kind === "success" ? created.outcome.entityId! : 0;
  assert.equal(await audits(), audit + 1, "create is audited");
  // Assignee marks done; cannot record for someone else; the coordinator records for SYB.
  signInAs("teacher-a@example.invalid");
  ok(await duties.setDutyDoneAction(dutyId, null, true, "Uploaded"));
  assert.equal(kind(await noWrite(() => duties.setDutyDoneAction(dutyId, syb.id, true))), "permission", "an assignee cannot record for another");
  signInAs("teacher-b@example.invalid");
  const bDay = await myDay.loadMyDay(new Set());
  assert.ok(bDay.groups.find(g => g.id === "duties")?.items.some(i => i.href === `/tasks/duties/${dutyId}`), "the duty is due on SYB's My day");
  signInAs("coordinator@example.invalid");
  ok(await duties.setDutyDoneAction(dutyId, syb.id, true, "Sent on paper"));
  const assignees = await db.select().from(s.dutyAssignees).where(eq(s.dutyAssignees.dutyId, dutyId)).orderBy(asc(s.dutyAssignees.teacherId));
  assert.deepEqual(assignees.map(a => [a.teacherId, a.doneByUserId, a.note]), [[sya.id, teacherA.id, "Uploaded"], [syb.id, coordinator.id, "Sent on paper"]]);
  const seenByA = (await dutyStore.loadAssignedDuties(sya.id)).find(d => d.id === dutyId)!;
  assert.deepEqual(seenByA.assignees.map(a => a.note), seenByA.assignees.map(a => a.teacherId === sya.id ? "Uploaded" : null), "fellow assignees' notes are hidden");
  const seenByCoordinator = (await dutyStore.loadDepartmentDuties(dutyStore.assignDepartments(await auth.requireActor()))).find(d => d.id === dutyId)!;
  assert.ok(seenByCoordinator.assignees.every(a => a.note), "assigners see every note");
  assert.equal(kind(await noWrite(() => duties.removeAssigneeAction(dutyId, syb.id))), "stale", "a done assignee stays");
  // Edits: stale refused; a fresh edit is audited with before and after.
  const dutyRow = async () => (await db.select().from(s.duties).where(eq(s.duties.id, dutyId)))[0];
  const oldStamp = (await dutyRow()).updatedAt.toISOString();
  ok(await duties.setDutyDoneAction(dutyId, syb.id, false));
  assert.equal(kind(await noWrite(() => duties.editDutyAction({ id: dutyId, expectedUpdatedAt: oldStamp, title: "Changed", dueDate: due }))), "stale");
  ok(await duties.editDutyAction({ id: dutyId, expectedUpdatedAt: (await dutyRow()).updatedAt.toISOString(), title: "Submit class-test marks (CSE)", dueDate: due, dueTime: "17:00" }));
  assert.ok((await dutyRow()).changedAt, "assignees see it changed");
  // An injected audit failure rolls the change back.
  const faultHandle = { exec: async (q: string) => { if ("exec" in raw) await (raw as unknown as { exec: (q: string) => Promise<unknown> }).exec(q); else await raw.query(q); } };
  await setAuditInsertFault(faultHandle, true);
  const faultBefore = await fingerprint();
  await assert.rejects(duties.setDutyStatusAction(dutyId, "closed"));
  assert.deepEqual(await fingerprint(), faultBefore, "rolled back");
  await setAuditInsertFault(faultHandle, false);
  // The approver (another assigner) closes; completions then cannot change; reopen; cancel needs a reason.
  signInAs("approver@example.invalid");
  ok(await duties.setDutyStatusAction(dutyId, "closed"));
  signInAs("teacher-b@example.invalid");
  assert.equal(kind(await noWrite(() => duties.setDutyDoneAction(dutyId, null, true))), "stale", "a closed duty takes no completions");
  signInAs("approver@example.invalid");
  ok(await duties.setDutyStatusAction(dutyId, "open"));
  assert.equal(kind(await noWrite(() => duties.setDutyStatusAction(dutyId, "cancelled", "x"))), "validation", "a reason of 3 characters at least");
  ok(await duties.setDutyStatusAction(dutyId, "cancelled", "Exam moved to January"));
  signInAs("teacher-b@example.invalid");
  const bAfter = await data.loadMyItems(await auth.requireActor(), true);
  assert.ok(!bAfter.open.some(i => i.key === `d${dutyId}`) && bAfter.done.some(i => i.key === `d${dutyId}` && i.duty!.status === "cancelled"), "cancelled: off the lists, in Done history");
  const history = await dutyStore.loadDutyHistory(dutyId);
  assert.deepEqual(history.map(h => h.action).reverse(), ["duty.create", "duty.done", "duty.done_recorded", "duty.undone", "duty.edit", "duty.close", "duty.reopen", "duty.cancel"]);
  assert.equal(await audits(), audit + 8, "one audit event per change, none for refusals or the rolled-back close");
  assert.equal((await db.select().from(s.duties)).length, 1, "duties are never deleted");
  lines.push("Duties: a teacher and a viewer cannot assign; unknown teachers and a missing due date are refused; create, done, record for someone, undo, edit, close, reopen and cancel are each audited once in the same transaction, and an injected audit failure rolls the change back; an assignee cannot record for another; a done assignee cannot be removed; a stale edit is refused; a closed duty takes no completions; a cancel needs a reason, leaves the assignee's lists and stays in Done history; fellow assignees' notes are hidden from assignees and shown to assigners; the duty is due on the assignee's My day.");

  // --- Nothing outside the new tables changed (AC-08).
  const after = await fingerprint();
  for (const [name, value] of Object.entries(before)) if (!outside.includes(name) && !["public.portal_users", "public.role_assignments", "public.academic_terms", "public.meetings"].includes(name)) assert.deepEqual(after[name], value, name);
  lines.push("Outside the task and duty tables (and the audit log for duties), every table is identical before and after all of the above.");
  report({ lines });
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
