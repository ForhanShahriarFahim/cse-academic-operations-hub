"use server";

/**
 * TASK-01B duties (D-6, D-7). Holders of assign_duties for the duty's department create, edit, close, reopen and
 * cancel it and record completion for anyone; an assignee marks their own completion while the duty is open.
 * Every write runs in one transaction under the duty's lock, rereads the duty and writes one audit event (entity "duty").
 */
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, inDatabaseTransaction } from "@/db";
import { duties, dutyAssignees } from "@/db/schema";
import { auditedChange } from "./auth/audit";
import { actionActor } from "./auth/action-guard";
import type { Actor } from "./auth/policy";
import { denied, invalid, stale, succeeded, type ActionResult } from "./action-result";
import { ASSIGNEES_MAX, CANCEL_MAX, CANCEL_MIN, DUTY_NOTE_MAX, parseAssignees, parseDuty, parseNote, type DutyFields } from "./tasks";
import { assignDepartments, canAssignIn, departmentTeachers, dutyLinkColumns, loadDuty, lockDuty, type DutyView } from "./duty-store";
import { taskContext } from "./task-store";

const refresh = () => revalidatePath("/", "layout");
const fieldErrors = (errors: Record<string, string>) => Object.fromEntries(Object.entries(errors).map(([key, value]) => [key, [value]]));
const inTransaction = <T>(work: () => Promise<T>) => db.transaction(tx => inDatabaseTransaction(tx, work));
const signedIn = (): Promise<Actor | ActionResult> => actionActor("view_internal_portal");
const canAssignAny = (actor: Actor): boolean => {
  const depts = assignDepartments(actor);
  return depts === null || depts.length > 0;
};
const assignerSignedIn = async (): Promise<Actor | ActionResult> => {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!canAssignAny(actor)) return forbidden();
  return actor;
};
const forbidden = (message = "You cannot change duties of this department.") => denied(message, "forbidden");
const missing = () => stale("That duty no longer exists.", "missing");
const changed = () => stale("This duty changed since you opened it. The current version is shown; nothing was saved.");
const validId = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const summary = (d: Pick<DutyView, "title" | "description" | "dueDate" | "dueMinutes" | "link">) =>
  ({ title: d.title, description: d.description, dueDate: d.dueDate, dueMinutes: d.dueMinutes, link: d.link });

/** Link options for a duty: course groups and batches of the active term. */
async function dutyOptions(actor: Actor) {
  const tc = await taskContext({ ...actor, teacherId: null });
  return { groupIds: tc.options.groupIds, batchIds: tc.options.batchIds, termId: tc.data.term.id };
}

/** Lock, reread and check the assigner may change this duty. */
async function lockedForAssigner(actor: Actor, id: number): Promise<DutyView | ActionResult> {
  await lockDuty(id);
  const duty = await loadDuty(id);
  if (!duty) return missing();
  if (!canAssignIn(assignDepartments(actor), duty.departmentId)) return forbidden();
  return duty;
}
const isResult = (value: unknown): value is ActionResult => typeof value === "object" && value != null && "ok" in value && "message" in value;

export async function createDutyAction(raw: Record<string, unknown>): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  const departmentId = Number(raw?.departmentId);
  if (!Number.isSafeInteger(departmentId) || !canAssignIn(assignDepartments(actor), departmentId)) return forbidden();
  const options = await dutyOptions(actor);
  const parsed = parseDuty(raw ?? {}, options);
  const pickable = new Set((await departmentTeachers([departmentId])).map(t => t.id));
  const assignees = parseAssignees(raw?.assignees, pickable);
  if (!parsed.ok || !assignees.ok) return invalid("Check the highlighted fields; nothing was saved.", fieldErrors({ ...(!parsed.ok ? parsed.errors : {}), ...(!assignees.ok ? assignees.errors : {}) }));
  const v = parsed.value;
  return inTransaction(async () => {
    const id = await auditedChange("duty.create", "duty", async (tx) => {
      const [row] = await tx.insert(duties).values({ departmentId, termId: options.termId, title: v.title, description: v.description, dueDate: v.dueDate, dueMinutes: v.dueMinutes,
        ...dutyLinkColumns(v.link), createdByUserId: actor.id }).returning({ id: duties.id });
      await tx.insert(dutyAssignees).values(assignees.value.map(teacherId => ({ dutyId: row.id, teacherId })));
      return { result: row.id, entityId: row.id, after: { ...summary(v), assignees: assignees.value } };
    });
    refresh();
    return succeeded(`Assigned "${v.title}" to ${assignees.value.length} ${assignees.value.length === 1 ? "teacher" : "teachers"}.`, { entityId: id });
  });
}

export async function editDutyAction(raw: Record<string, unknown>): Promise<ActionResult> {
  const actor = await assignerSignedIn();
  if (isResult(actor)) return actor;
  const id = Number(raw?.id);
  if (!validId(id)) return missing();
  const options = await dutyOptions(actor);
  return inTransaction(async () => {
    const duty = await lockedForAssigner(actor, id);
    if (isResult(duty)) return duty;
    if (duty.status !== "open") return stale("Only an open duty can be edited. Reopen it first.");
    if (raw.expectedUpdatedAt !== duty.updatedAt) return changed();
    // A link from an earlier term stays valid on edit.
    if (duty.link?.kind === "course") (options.groupIds as Set<number>).add(duty.link.groupId);
    if (duty.link?.kind === "batch") (options.batchIds as Set<number>).add(duty.link.batchId);
    const parsed = parseDuty(raw, options);
    if (!parsed.ok) return invalid("Check the highlighted fields; nothing was saved.", fieldErrors(parsed.errors));
    const v: DutyFields = parsed.value;
    const before = summary(duty), after = summary(v);
    if (JSON.stringify(before) === JSON.stringify(after)) return succeeded("Nothing changed.", { entityId: id });
    await auditedChange("duty.edit", "duty", async (tx) => {
      await tx.update(duties).set({ title: v.title, description: v.description, dueDate: v.dueDate, dueMinutes: v.dueMinutes, ...dutyLinkColumns(v.link),
        changedAt: new Date(), updatedAt: new Date() }).where(eq(duties.id, id));
      return { result: null, entityId: id, before, after };
    });
    refresh();
    return succeeded(`Saved "${v.title}". Assignees see that it changed.`, { entityId: id });
  });
}

export async function addAssigneesAction(id: number, teacherIds: unknown): Promise<ActionResult> {
  const actor = await assignerSignedIn();
  if (isResult(actor)) return actor;
  if (!validId(id)) return missing();
  return inTransaction(async () => {
    const duty = await lockedForAssigner(actor, id);
    if (isResult(duty)) return duty;
    if (duty.status !== "open") return stale("Only an open duty can take more teachers.");
    const pickable = new Set((await departmentTeachers([duty.departmentId])).map(t => t.id));
    const parsed = parseAssignees(teacherIds, pickable);
    if (!parsed.ok) return invalid("Choose teachers to add.", fieldErrors(parsed.errors));
    const added = parsed.value.filter(t => !duty.assignees.some(a => a.teacherId === t));
    if (!added.length) return succeeded("They are already assigned.", { entityId: id });
    if (duty.assignees.length + added.length > ASSIGNEES_MAX) return invalid(`A duty has at most ${ASSIGNEES_MAX} teachers.`);
    await auditedChange("duty.assignees_add", "duty", async (tx) => {
      await tx.insert(dutyAssignees).values(added.map(teacherId => ({ dutyId: id, teacherId })));
      await tx.update(duties).set({ updatedAt: new Date() }).where(eq(duties.id, id));
      return { result: null, entityId: id, detail: { teacherIds: added } };
    });
    refresh();
    return succeeded(`Added ${added.length} ${added.length === 1 ? "teacher" : "teachers"}.`, { entityId: id });
  });
}

export async function removeAssigneeAction(id: number, teacherId: number): Promise<ActionResult> {
  const actor = await assignerSignedIn();
  if (isResult(actor)) return actor;
  if (!validId(id) || !validId(teacherId)) return missing();
  return inTransaction(async () => {
    const duty = await lockedForAssigner(actor, id);
    if (isResult(duty)) return duty;
    const assignee = duty.assignees.find(a => a.teacherId === teacherId);
    if (duty.status !== "open" || !assignee) return stale("That teacher can no longer be removed.");
    if (assignee.doneAt) return stale(`${assignee.fullName} has done it, so they stay on the duty.`);
    if (duty.assignees.length === 1) return invalid("A duty needs at least one teacher. Cancel the duty instead.");
    await auditedChange("duty.assignee_remove", "duty", async (tx) => {
      await tx.delete(dutyAssignees).where(and(eq(dutyAssignees.dutyId, id), eq(dutyAssignees.teacherId, teacherId), isNull(dutyAssignees.doneAt)));
      await tx.update(duties).set({ updatedAt: new Date() }).where(eq(duties.id, id));
      return { result: null, entityId: id, detail: { teacherId, name: assignee.fullName } };
    });
    refresh();
    return succeeded(`Removed ${assignee.fullName}.`, { entityId: id });
  });
}

/**
 * Done or undo (D-7). `teacherId` null means the signed-in teacher's own completion; otherwise an assigner records
 * (or undoes) it for that assignee. Only while the duty is open.
 */
export async function setDutyDoneAction(id: number, teacherId: number | null, done: boolean, note?: unknown): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(id)) return missing();
  const own = teacherId == null || teacherId === actor.teacherId;
  const target = own ? actor.teacherId : teacherId;
  if (target == null) return forbidden("Your account is not linked to a teacher record.");
  if (!own && !canAssignAny(actor)) return forbidden("You cannot record this duty for that teacher.");
  const parsedNote = parseNote(note, DUTY_NOTE_MAX);
  if (!parsedNote.ok) return invalid("Check the note; nothing was saved.", { note: [parsedNote.error] });
  return inTransaction(async () => {
    await lockDuty(id);
    const duty = await loadDuty(id);
    if (!duty) return missing();
    const assignee = duty.assignees.find(a => a.teacherId === target);
    const assigner = canAssignIn(assignDepartments(actor), duty.departmentId);
    if (!assignee || (!own && !assigner)) return forbidden("You cannot record this duty for that teacher.");
    if (duty.status !== "open") return stale(duty.status === "cancelled" ? "This duty was cancelled." : "This duty is closed, so completions can no longer change.");
    if (done === (assignee.doneAt != null)) return succeeded(done ? "It is already marked done." : "It is already open.", { entityId: id });
    await auditedChange(done ? (own ? "duty.done" : "duty.done_recorded") : "duty.undone", "duty", async (tx) => {
      await tx.update(dutyAssignees).set(done ? { doneAt: new Date(), doneByUserId: actor.id, note: parsedNote.value } : { doneAt: null, doneByUserId: null, note: null })
        .where(and(eq(dutyAssignees.dutyId, id), eq(dutyAssignees.teacherId, target), done ? isNull(dutyAssignees.doneAt) : isNotNull(dutyAssignees.doneAt)));
      await tx.update(duties).set({ updatedAt: new Date() }).where(eq(duties.id, id));
      return { result: null, entityId: id, detail: { teacherId: target, name: assignee.fullName, ...(done && parsedNote.value ? { note: parsedNote.value } : {}) } };
    });
    refresh();
    return succeeded(done ? (own ? `Marked done: ${duty.title}.` : `Recorded as done for ${assignee.fullName}.`) : own ? `Undone: ${duty.title}.` : `Undone for ${assignee.fullName}.`, { entityId: id });
  });
}

/** Close (no more completions), reopen, or cancel with a reason (D-7). Duties are never deleted. */
export async function setDutyStatusAction(id: number, status: "open" | "closed" | "cancelled", reason?: unknown, expectedUpdatedAt?: string): Promise<ActionResult> {
  const actor = await assignerSignedIn();
  if (isResult(actor)) return actor;
  if (!validId(id) || !["open", "closed", "cancelled"].includes(status)) return missing();
  const parsedReason = status === "cancelled" ? parseNote(reason, CANCEL_MAX, CANCEL_MIN) : { ok: true as const, value: null };
  if (!parsedReason.ok) return invalid("Give a reason; nothing was saved.", { reason: [parsedReason.error] });
  return inTransaction(async () => {
    const duty = await lockedForAssigner(actor, id);
    if (isResult(duty)) return duty;
    if (expectedUpdatedAt && expectedUpdatedAt !== duty.updatedAt) return changed();
    const allowed = status === "open" ? duty.status === "closed" : duty.status === "open";
    if (!allowed) return stale(duty.status === "cancelled" ? "This duty was cancelled and stays cancelled." : `This duty is already ${duty.status}.`);
    await auditedChange(status === "open" ? "duty.reopen" : status === "closed" ? "duty.close" : "duty.cancel", "duty", async (tx) => {
      await tx.update(duties).set({ status, cancelReason: parsedReason.value, endedAt: status === "open" ? null : new Date(), updatedAt: new Date() }).where(eq(duties.id, id));
      return { result: null, entityId: id, before: { status: duty.status }, after: { status, ...(parsedReason.value ? { reason: parsedReason.value } : {}) } };
    });
    refresh();
    return succeeded(status === "open" ? `Reopened "${duty.title}".` : status === "closed" ? `Closed "${duty.title}".` : `Cancelled "${duty.title}". It has left every assignee's lists.`, { entityId: id });
  });
}

/** For the picker's "Teachers of a course" shortcut: the department teachers of an active-term course group. */
export async function courseTeachersAction(departmentId: number, groupId: number): Promise<number[]> {
  const actor = await signedIn();
  if (isResult(actor) || !canAssignIn(assignDepartments(actor), departmentId)) return [];
  const tc = await taskContext({ ...actor, teacherId: null });
  const group = tc.ctx.groups.find(g => g.id === groupId);
  if (!group) return [];
  const pickable = new Set((await departmentTeachers([departmentId])).map(t => t.id));
  return group.teacherIds.filter(t => pickable.has(t));
}

