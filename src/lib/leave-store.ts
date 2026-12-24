/**
 * LEAVE-01A reads and the per-teacher write lock. Every page and action reads
 * leave through here; privacy is applied afterwards by `viewFor` (D-6).
 */
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { db, databaseReadBatch } from "@/db";
import { academicTerms, auditEvents, departments, leaveAllowances, leaveAttachments, leaveRequests, leaveTypes, portalUsers, teachers, termCalendarEntries } from "@/db/schema";
import { ROLE_CAPABILITIES, type Actor, type Capability } from "./auth/policy";
import { LEAVE_STATUSES, type LeaveActor, type LeaveRequest, type LeaveStatus, type LeaveType, type TermCalendar } from "./leave";
import { ATTACH_TYPES, type AttachType, type LeaveAttachment } from "./leave-files";
import { LEAVE_HALVES, type LeaveHalf, type LeaveSpan } from "./leave-span";

type Row = typeof leaveRequests.$inferSelect;
const num = (value: string | number | null) => value == null ? null : Number(value);

export function requestOf(r: Row): LeaveRequest {
  return {
    id: r.id, teacherId: r.teacherId, departmentId: r.departmentId, typeId: r.leaveTypeId, firstDate: r.firstDate, lastDate: r.lastDate,
    half: (LEAVE_HALVES as readonly string[]).includes(r.half ?? "") ? r.half as LeaveHalf : null, days: Number(r.days), reason: r.reason, arrangements: r.arrangements,
    status: (LEAVE_STATUSES as readonly string[]).includes(r.status) ? r.status as LeaveStatus : "pending",
    applicantUserId: r.applicantUserId, recordedByUserId: r.recordedByUserId, decidedByUserId: r.decidedByUserId, decisionComment: r.decisionComment,
    decidedAt: r.decidedAt?.toISOString() ?? null, cancelReason: r.cancelReason, cancelledByUserId: r.cancelledByUserId, cancelledAt: r.cancelledAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
  };
}

/** The CSE department, used when a teacher has no home department (as in `can`). */
export async function cseDepartment(): Promise<{ id: number; code: string } | null> {
  const [row] = await db.select({ id: departments.id, code: departments.code }).from(departments).where(eq(departments.code, "CSE")).limit(1);
  return row ?? null;
}
/** The department whose approvers decide a teacher's leave. */
export async function teacherDepartmentId(teacherId: number): Promise<number | null> {
  const [row] = await db.select({ departmentId: teachers.homeDepartmentId }).from(teachers).where(eq(teachers.id, teacherId)).limit(1);
  return row?.departmentId ?? (await cseDepartment())?.id ?? null;
}

/** Departments where the actor holds a capability now: "all" for an unscoped role. */
export function capabilityDepartments(actor: Actor, capability: Capability, now = new Date()): "all" | number[] {
  const live = actor.assignments.filter(a => a.activeFrom <= now && (a.activeTo == null || a.activeTo > now) && (ROLE_CAPABILITIES[a.role] as readonly string[]).includes(capability));
  if (live.some(a => a.departmentId == null)) return "all";
  return [...new Set(live.map(a => a.departmentId!))];
}
export function leaveActorFor(actor: Actor, now = new Date()): LeaveActor {
  const apply = capabilityDepartments(actor, "apply_leave", now);
  return { userId: actor.id, teacherId: actor.teacherId, canApply: actor.teacherId != null && (apply === "all" || apply.length > 0),
    approveDepartments: capabilityDepartments(actor, "approve_leave", now), manageDepartments: capabilityDepartments(actor, "manage_leave", now) };
}
export const canArrangeClasses = (actor: Actor, now = new Date()) => { const d = capabilityDepartments(actor, "manage_routine", now); return d === "all" || d.length > 0; };

export async function loadLeaveTypes(departmentIds?: "all" | number[]): Promise<LeaveType[]> {
  if (Array.isArray(departmentIds) && !departmentIds.length) return [];
  const types = await db.select().from(leaveTypes)
    .where(Array.isArray(departmentIds) ? inArray(leaveTypes.departmentId, departmentIds) : undefined).orderBy(asc(leaveTypes.name), asc(leaveTypes.id));
  if (!types.length) return [];
  const allowances = await db.select().from(leaveAllowances).where(inArray(leaveAllowances.leaveTypeId, types.map(t => t.id))).orderBy(asc(leaveAllowances.year));
  return types.map(t => ({ id: t.id, departmentId: t.departmentId, name: t.name, halfDays: t.halfDays, status: t.status === "retired" ? "retired" : "active",
    allowances: allowances.filter(a => a.leaveTypeId === t.id).map(a => ({ year: a.year, days: num(a.days) })), updatedAt: t.updatedAt.toISOString() }));
}

export interface RequestFilter { teacherIds?: number[]; statuses?: LeaveStatus[]; from?: string; to?: string; ids?: number[] }
export async function loadLeaveRequests(filter: RequestFilter = {}): Promise<LeaveRequest[]> {
  if (filter.teacherIds && !filter.teacherIds.length) return [];
  const rows = await db.select().from(leaveRequests).where(and(
    filter.teacherIds ? inArray(leaveRequests.teacherId, filter.teacherIds) : undefined,
    filter.statuses ? inArray(leaveRequests.status, filter.statuses) : undefined,
    filter.ids ? inArray(leaveRequests.id, filter.ids) : undefined,
    filter.to ? lte(leaveRequests.firstDate, filter.to) : undefined,
    filter.from ? gte(leaveRequests.lastDate, filter.from) : undefined,
  )).orderBy(desc(leaveRequests.firstDate), desc(leaveRequests.id));
  return rows.map(requestOf);
}

/** Approved leave overlapping a range, as spans for the schedule (never type or reason). */
export async function loadLeaveSpans(from: string, to: string): Promise<LeaveSpan[]> {
  const rows = await db.select({ id: leaveRequests.id, teacherId: leaveRequests.teacherId, firstDate: leaveRequests.firstDate, lastDate: leaveRequests.lastDate, half: leaveRequests.half })
    .from(leaveRequests).where(and(eq(leaveRequests.status, "approved"), lte(leaveRequests.firstDate, to), gte(leaveRequests.lastDate, from)));
  return rows.map(r => ({ requestId: r.id, teacherId: r.teacherId, firstDate: r.firstDate, lastDate: r.lastDate,
    half: (LEAVE_HALVES as readonly string[]).includes(r.half ?? "") ? r.half as LeaveHalf : null }));
}

/** Term calendars overlapping a range, for counting days (D-3). */
export async function loadLeaveCalendars(from: string, to: string): Promise<TermCalendar[]> {
  const terms = await db.select({ id: academicTerms.id, name: academicTerms.name, startDate: academicTerms.startDate, endDate: academicTerms.endDate })
    .from(academicTerms).where(and(lte(academicTerms.startDate, to), gte(academicTerms.endDate, from))).orderBy(asc(academicTerms.startDate));
  if (!terms.length) return [];
  const entries = await db.select().from(termCalendarEntries).where(inArray(termCalendarEntries.termId, terms.map(t => t.id)));
  return terms.map(term => ({ term, entries: entries.filter(e => e.termId === term.id).map(e => ({ kind: e.kind, title: e.title, startDate: e.startDate, endDate: e.endDate, followsWeekday: e.followsWeekday ?? null })) }));
}

export async function userNames(ids: (number | null)[]): Promise<Map<number, string>> {
  const unique = [...new Set(ids.filter((id): id is number => id != null))];
  if (!unique.length) return new Map();
  const rows = await db.select({ id: portalUsers.id, name: portalUsers.displayName }).from(portalUsers).where(inArray(portalUsers.id, unique));
  return new Map(rows.map(r => [r.id, r.name]));
}

export interface LeaveHistoryEvent { at: string; action: string; actor: string; detail: Record<string, unknown> | null }
/** The audit history of one request. Shown only to the full audience (D-6). */
export async function leaveHistory(requestId: number): Promise<LeaveHistoryEvent[]> {
  const rows = await db.select({ at: auditEvents.at, action: auditEvents.action, actor: auditEvents.actorDisplayName, detail: auditEvents.detail }).from(auditEvents)
    .where(and(eq(auditEvents.entity, "leave_request"), eq(auditEvents.entityId, requestId))).orderBy(asc(auditEvents.at), asc(auditEvents.id));
  return rows.map(r => ({ at: r.at.toISOString(), action: r.action, actor: r.actor ?? "Unknown user", detail: (r.detail ?? null) as Record<string, unknown> | null }));
}

/** Every teacher, with department, to name the person of an application, also after they have left. */
export async function leavePeople() {
  const cse = await cseDepartment();
  const rows = await db.select({ id: teachers.id, shortCode: teachers.shortCode, fullName: teachers.fullName, status: teachers.status, departmentId: teachers.homeDepartmentId })
    .from(teachers).orderBy(asc(teachers.shortCode));
  return rows.map(r => ({ ...r, departmentId: r.departmentId ?? cse?.id ?? null }));
}
/** Teachers who may have leave, for pickers and balances. */
export const mayHaveLeave = (teacher: { status: string }) => teacher.status === "active" || teacher.status === "on_leave";
export const leaveTeachers = async () => (await leavePeople()).filter(mayHaveLeave);

/** Teachers an actor may record leave for (manage_leave), for the record-for picker. */
export async function recordableTeachers(actor: Actor) {
  const departments = capabilityDepartments(actor, "manage_leave");
  return (await leaveTeachers()).filter(t => departments === "all" || (t.departmentId != null && departments.includes(t.departmentId)));
}

// ---------------------------------------------------------------------------
// LEAVE-01B attachments (D-1–D-3). Lists read metadata only; bytes are read only by the download route.
// ---------------------------------------------------------------------------

const attachmentColumns = {
  id: leaveAttachments.id, requestId: leaveAttachments.requestId, fileName: leaveAttachments.fileName, contentType: leaveAttachments.contentType,
  byteSize: leaveAttachments.byteSize, sha256: leaveAttachments.sha256, uploadedByUserId: leaveAttachments.uploadedByUserId,
  uploadedAt: leaveAttachments.uploadedAt, removedByUserId: leaveAttachments.removedByUserId, removedAt: leaveAttachments.removedAt,
};
type AttachmentRow = { [K in keyof typeof attachmentColumns]: (typeof leaveAttachments.$inferSelect)[K] };
const attachmentOf = (r: AttachmentRow): LeaveAttachment => ({
  ...r, contentType: (ATTACH_TYPES as readonly string[]).includes(r.contentType) ? r.contentType as AttachType : "application/pdf",
  uploadedAt: r.uploadedAt.toISOString(), removedAt: r.removedAt?.toISOString() ?? null,
});

/** Attachments of some applications, kept and removed, oldest first. Callers show them only to the full audience. */
export async function loadAttachments(requestIds: number[]): Promise<LeaveAttachment[]> {
  if (!requestIds.length) return [];
  const rows = await db.select(attachmentColumns).from(leaveAttachments).where(inArray(leaveAttachments.requestId, requestIds))
    .orderBy(asc(leaveAttachments.uploadedAt), asc(leaveAttachments.id));
  return rows.map(attachmentOf);
}

/** One kept attachment of one application, with its bytes. */
export async function attachmentContent(requestId: number, attachmentId: number): Promise<{ attachment: LeaveAttachment; content: Uint8Array } | null> {
  const [row] = await db.select({ ...attachmentColumns, content: leaveAttachments.content }).from(leaveAttachments)
    .where(and(eq(leaveAttachments.id, attachmentId), eq(leaveAttachments.requestId, requestId), isNull(leaveAttachments.removedAt)));
  if (!row) return null;
  const { content, ...meta } = row;
  return { attachment: attachmentOf(meta), content };
}

const LEAVE_LOCK = 61052;
/** LEAVE-01A: one writer per teacher's leave at a time, so overlap checks cannot race (AC-04). Must run inside a transaction. */
export const lockTeacherLeave = (teacherId: number) => db.execute(sql`select pg_advisory_xact_lock(${LEAVE_LOCK}::integer, ${teacherId}::integer)`);
/** Leave types of a department change one at a time (unique names, allowance history). */
export const lockLeaveTypes = (departmentId: number) => db.execute(sql`select pg_advisory_xact_lock(${LEAVE_LOCK + 1}::integer, ${departmentId}::integer)`);

export { databaseReadBatch };
