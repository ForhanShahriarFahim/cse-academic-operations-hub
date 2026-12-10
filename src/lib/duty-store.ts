/**
 * TASK-01B duties: reads, the assigner's departments and the assignee picker (D-6, D-7).
 * Readers return completion notes only to callers that may see them; the pages decide per viewer.
 */
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditEvents, departments, duties, dutyAssignees, portalUsers, teachers } from "@/db/schema";
import type { Actor } from "./auth/policy";
import { capabilityDepartments, cseDepartment } from "./leave-store";
import type { DutyStatus, TaskLink } from "./tasks";

export type Departments = "all" | number[];
export const assignDepartments = (actor: Actor, now = new Date()): Departments => capabilityDepartments(actor, "assign_duties", now);
export const canAssignIn = (depts: Departments, departmentId: number) => depts === "all" || depts.includes(departmentId);
export const canAssignAny = (depts: Departments) => depts === "all" || depts.length > 0;

export interface AssigneeView {
  teacherId: number; shortCode: string; fullName: string; doneAt: string | null; note: string | null;
  doneByName: string | null; doneBySelf: boolean; hasAccount: boolean;
}
export interface DutyView {
  id: number; departmentId: number; departmentCode: string; termId: number | null; title: string; description: string | null;
  dueDate: string; dueMinutes: number | null; link: Exclude<TaskLink, { kind: "class" }> | null; status: DutyStatus; cancelReason: string | null;
  createdByName: string; createdAt: string; updatedAt: string; changedAt: string | null; endedAt: string | null;
  assignees: AssigneeView[];
}

type DutyRow = typeof duties.$inferSelect;
const iso = (d: Date | null) => d == null ? null : d.toISOString();
export const dutyLink = (row: Pick<DutyRow, "linkKind" | "teachingGroupId" | "batchId">): DutyView["link"] =>
  row.linkKind === "course" && row.teachingGroupId != null ? { kind: "course", groupId: row.teachingGroupId }
    : row.linkKind === "batch" && row.batchId != null ? { kind: "batch", batchId: row.batchId } : null;
export const dutyLinkColumns = (link: DutyView["link"]) => ({ linkKind: link?.kind ?? null, teachingGroupId: link?.kind === "course" ? link.groupId : null, batchId: link?.kind === "batch" ? link.batchId : null });

/** Teachers who can sign in: linked to an active or invited account. */
async function teachersWithAccounts(ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  const rows = await db.select({ teacherId: portalUsers.teacherId }).from(portalUsers)
    .where(and(inArray(portalUsers.teacherId, ids), ne(portalUsers.status, "suspended")));
  return new Set(rows.flatMap(r => r.teacherId == null ? [] : [r.teacherId]));
}

async function views(rows: DutyRow[]): Promise<DutyView[]> {
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const [assignees, users, depts] = [
    await db.select({ dutyId: dutyAssignees.dutyId, teacherId: dutyAssignees.teacherId, doneAt: dutyAssignees.doneAt, note: dutyAssignees.note, doneBy: dutyAssignees.doneByUserId,
      shortCode: teachers.shortCode, fullName: teachers.fullName }).from(dutyAssignees).innerJoin(teachers, eq(teachers.id, dutyAssignees.teacherId))
      .where(inArray(dutyAssignees.dutyId, ids)).orderBy(asc(teachers.fullName)),
    await db.select({ id: portalUsers.id, name: portalUsers.displayName, teacherId: portalUsers.teacherId }).from(portalUsers),
    await db.select({ id: departments.id, code: departments.code }).from(departments),
  ];
  const userById = new Map(users.map(u => [u.id, u]));
  const accounts = await teachersWithAccounts([...new Set(assignees.map(a => a.teacherId))]);
  return rows.map(r => ({
    id: r.id, departmentId: r.departmentId, departmentCode: depts.find(d => d.id === r.departmentId)?.code ?? "", termId: r.termId, title: r.title, description: r.description,
    dueDate: r.dueDate, dueMinutes: r.dueMinutes, link: dutyLink(r), status: r.status as DutyStatus, cancelReason: r.cancelReason,
    createdByName: userById.get(r.createdByUserId)?.name ?? "Unknown", createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
    changedAt: iso(r.changedAt), endedAt: iso(r.endedAt),
    assignees: assignees.filter(a => a.dutyId === r.id).map(a => {
      const by = a.doneBy == null ? undefined : userById.get(a.doneBy);
      return { teacherId: a.teacherId, shortCode: a.shortCode, fullName: a.fullName, doneAt: iso(a.doneAt), note: a.note,
        doneByName: by?.name ?? null, doneBySelf: by?.teacherId === a.teacherId, hasAccount: accounts.has(a.teacherId) };
    }),
  }));
}

/** One duty, whatever its state. The caller checks the viewer may see it. */
export async function loadDuty(id: number): Promise<DutyView | null> {
  const rows = await db.select().from(duties).where(eq(duties.id, id)).limit(1);
  return rows.length ? (await views(rows))[0] : null;
}

/** The departments' duties for the Duties page (D-6): every holder sees all of them. */
export async function loadDepartmentDuties(depts: Departments): Promise<DutyView[]> {
  if (depts !== "all" && !depts.length) return [];
  const rows = await db.select().from(duties).where(depts === "all" ? undefined : inArray(duties.departmentId, depts)).orderBy(desc(duties.dueDate), desc(duties.id));
  return views(rows);
}

/** Duties assigned to a teacher (any state). Notes of other assignees are removed here. */
export async function loadAssignedDuties(teacherId: number): Promise<DutyView[]> {
  const ids = (await db.select({ dutyId: dutyAssignees.dutyId }).from(dutyAssignees).where(eq(dutyAssignees.teacherId, teacherId))).map(r => r.dutyId);
  if (!ids.length) return [];
  const rows = await db.select().from(duties).where(inArray(duties.id, ids));
  return (await views(rows)).map(d => withoutOthersNotes(d, teacherId));
}

/** D-7: assignees see fellow assignees' names and states, not their notes. */
export function withoutOthersNotes(duty: DutyView, teacherId: number): DutyView {
  return { ...duty, assignees: duty.assignees.map(a => a.teacherId === teacherId ? a : { ...a, note: null }) };
}

export interface HistoryEntry { at: string; action: string; actor: string; detail: Record<string, unknown> | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null }
export async function loadDutyHistory(id: number): Promise<HistoryEntry[]> {
  const rows = await db.select({ at: auditEvents.at, action: auditEvents.action, actor: auditEvents.actorDisplayName, detail: auditEvents.detail, before: auditEvents.before, after: auditEvents.after })
    .from(auditEvents).where(and(eq(auditEvents.entity, "duty"), eq(auditEvents.entityId, id))).orderBy(desc(auditEvents.at), desc(auditEvents.id));
  return rows.map(r => ({ at: r.at.toISOString(), action: r.action, actor: r.actor ?? "Unknown", detail: (r.detail ?? null) as Record<string, unknown> | null,
    before: (r.before ?? null) as Record<string, unknown> | null, after: (r.after ?? null) as Record<string, unknown> | null }));
}

export interface Pickable { id: number; shortCode: string; fullName: string; departmentId: number; hasAccount: boolean }
/** D-6: active or on-leave teachers of the department (home department; teachers without one count as CSE, as leave does). */
export async function departmentTeachers(departmentIds: Departments): Promise<Pickable[]> {
  const cse = await cseDepartment();
  const rows = await db.select({ id: teachers.id, shortCode: teachers.shortCode, fullName: teachers.fullName, departmentId: teachers.homeDepartmentId })
    .from(teachers).where(inArray(teachers.status, ["active", "on_leave"])).orderBy(asc(teachers.fullName));
  const placed = rows.flatMap(r => { const d = r.departmentId ?? cse?.id; return d == null || (departmentIds !== "all" && !departmentIds.includes(d)) ? [] : [{ ...r, departmentId: d }]; });
  const accounts = await teachersWithAccounts(placed.map(r => r.id));
  return placed.map(r => ({ ...r, hasAccount: accounts.has(r.id) }));
}

export const DUTY_LOCK = 61062;
/** Serializes writes to one duty (completions, edits, assignee changes). */
export const lockDuty = (id: number) => db.execute(sql`select pg_advisory_xact_lock(${DUTY_LOCK}::integer, ${id}::integer)`);
