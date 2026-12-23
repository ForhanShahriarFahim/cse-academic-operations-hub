import { headers } from "next/headers";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  attendanceSessions, auditEvents, classChangeTeachers, classChanges, courses, departments, extraLoadClasses, meetingTeachers,
  meetings, portalUsers, teachers, teachingGroups, workloadAllocations,
} from "@/db/schema";
import { selectActiveAssignments } from "./assignments";
import { auth, authConfigured } from "./provider";
import { normalizeEmail, sessionAllowed, sessionMethod } from "./account-policy";
import { hasCapability, isRole, type Actor, type Capability } from "./policy";

export { hasCapability, type Actor, type Capability, type Role } from "./policy";

export type Resource =
  | { kind: "department"; departmentId: number }
  | { kind: "teaching_group"; teachingGroupId: number }
  | { kind: "teacher"; teacherId: number }
  | { kind: "meeting"; meetingId: number }
  | { kind: "attendance_session"; sessionId: number }
  | { kind: "extra_load_class"; classId: number }
  | { kind: "term"; termId: number };

export class AuthenticationError extends Error {
  constructor() { super("Sign in to continue."); this.name = "AuthenticationError"; }
}
export class AuthorizationError extends Error {
  constructor() { super("You do not have permission for this action."); this.name = "AuthorizationError"; }
}

export async function getOptionalActor(): Promise<Actor | null> {
  if (!authConfigured) return null;
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.email) return null;
  // A Google session needs Google's verified address. A password account's email is an
  // administrator-entered identifier, so its sessions do not (AUTH-02 spec, accounts).
  const method = sessionMethod(session.session.signInMethod);
  if (method !== "password" && !session.user.emailVerified) return null;
  const email = normalizeEmail(session.user.email);
  const [user] = await db.select().from(portalUsers).where(eq(sql`lower(${portalUsers.email})`, email)).limit(1);
  // Suspension, or turning off the method this session came from, ends it on the next request.
  if (!user || !sessionAllowed(user, session.session.signInMethod)) return null;
  const now = new Date();
  const assignments = await selectActiveAssignments(db, user.id, now);
  const actor: Actor = {
    id: user.id,
    email,
    displayName: user.displayName,
    teacherId: user.teacherId,
    assignments: assignments.filter((row) => isRole(row.role)).map((row) => ({
      role: row.role as Actor["assignments"][number]["role"],
      departmentId: row.departmentId,
      activeFrom: row.activeFrom,
      activeTo: row.activeTo,
    })),
  };
  if (user.status === "invited") await activateInvitedUser(user, now);
  return actor;
}

/**
 * First verified sign-in. The conditional transition and its audit commit
 * together, so concurrent first requests activate and record exactly once; if
 * the audit cannot be written the account stays invited and the request fails.
 */
async function activateInvitedUser(user: { id: number; displayName: string }, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const [activated] = await tx.update(portalUsers).set({ status: "active", lastLoginAt: now, updatedAt: now })
      .where(and(eq(portalUsers.id, user.id), eq(portalUsers.status, "invited"))).returning({ id: portalUsers.id });
    if (!activated) return;
    await tx.insert(auditEvents).values({
      actor: user.displayName, actorUserId: user.id, actorDisplayName: user.displayName, actorKind: "user",
      action: "user.activate", entity: "portal_user", entityId: user.id,
      before: { status: "invited" }, after: { status: "active" },
    });
  });
}

export async function requireActor(): Promise<Actor> {
  const actor = await getOptionalActor();
  if (!actor) throw new AuthenticationError();
  return actor;
}

export async function cseDepartmentId(): Promise<number | null> {
  const [row] = await db.select({ id: departments.id }).from(departments).where(eq(departments.code, "CSE")).limit(1);
  return row?.id ?? null;
}

async function resourceContext(resource?: Resource): Promise<{ departmentId: number | null; teacherId: number | null; teachingGroupId: number | null } | null> {
  if (!resource || resource.kind === "term") return { departmentId: await cseDepartmentId(), teacherId: null, teachingGroupId: null };
  // A malformed id names no resource: deny without sending it to the database.
  const ids = Object.values(resource).filter((value) => typeof value === "number");
  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) return null;
  if (resource.kind === "department") return { departmentId: resource.departmentId, teacherId: null, teachingGroupId: null };
  if (resource.kind === "teacher") {
    const [row] = await db.select({ departmentId: teachers.homeDepartmentId }).from(teachers).where(eq(teachers.id, resource.teacherId)).limit(1);
    return row ? { departmentId: row.departmentId, teacherId: resource.teacherId, teachingGroupId: null } : null;
  }
  if (resource.kind === "extra_load_class") {
    const [row] = await db.select({ teacherId: extraLoadClasses.teacherId, teachingGroupId: extraLoadClasses.teachingGroupId })
      .from(extraLoadClasses).where(eq(extraLoadClasses.id, resource.classId)).limit(1);
    if (!row) return null;
    const base = row.teachingGroupId == null
      ? await resourceContext({ kind: "teacher", teacherId: row.teacherId })
      : await resourceContext({ kind: "teaching_group", teachingGroupId: row.teachingGroupId });
    return base && { ...base, teacherId: row.teacherId };
  }
  let teachingGroupId: number;
  if (resource.kind === "teaching_group") teachingGroupId = resource.teachingGroupId;
  else if (resource.kind === "attendance_session") {
    const [row] = await db.select({ teachingGroupId: attendanceSessions.teachingGroupId })
      .from(attendanceSessions).where(eq(attendanceSessions.id, resource.sessionId)).limit(1);
    if (!row) return null;
    teachingGroupId = row.teachingGroupId;
  } else {
    const [row] = await db.select({ teachingGroupId: meetings.teachingGroupId })
      .from(meetings).where(eq(meetings.id, resource.meetingId)).limit(1);
    if (!row) return null;
    teachingGroupId = row.teachingGroupId;
  }
  const [row] = await db.select({ departmentId: courses.owningDepartmentId })
    .from(teachingGroups).innerJoin(courses, eq(teachingGroups.courseId, courses.id))
    .where(eq(teachingGroups.id, teachingGroupId)).limit(1);
  return row ? { departmentId: row.departmentId ?? await cseDepartmentId(), teacherId: null, teachingGroupId } : null;
}

async function assignedTeacher(teacherId: number, teachingGroupId: number): Promise<boolean> {
  const [allocation] = await db.select({ id: workloadAllocations.id }).from(workloadAllocations)
    .where(and(eq(workloadAllocations.teacherId, teacherId), eq(workloadAllocations.teachingGroupId, teachingGroupId))).limit(1);
  if (allocation) return true;
  const [meeting] = await db.select({ id: meetingTeachers.id }).from(meetingTeachers)
    .innerJoin(meetings, eq(meetingTeachers.meetingId, meetings.id))
    .where(and(eq(meetingTeachers.teacherId, teacherId), eq(meetings.teachingGroupId, teachingGroupId))).limit(1);
  return Boolean(meeting);
}

/**
 * RUT-05A D-6: active class changes that put a teacher in front of a group:
 * substitutes for one routine occurrence and make-ups they teach. Coverage
 * opens only those occurrences' sessions, never the group's other attendance.
 */
async function coveringChangeIds(teacherId: number, teachingGroupId: number): Promise<number[]> {
  const substitutes = await db.select({ id: classChanges.id }).from(classChanges).where(and(eq(classChanges.teachingGroupId, teachingGroupId),
    eq(classChanges.status, "active"), eq(classChanges.kind, "substitute"), eq(classChanges.substituteTeacherId, teacherId)));
  const makeups = await db.select({ id: classChanges.id }).from(classChanges).innerJoin(classChangeTeachers, eq(classChangeTeachers.changeId, classChanges.id))
    .where(and(eq(classChanges.teachingGroupId, teachingGroupId), eq(classChanges.status, "active"), eq(classChanges.kind, "makeup"), eq(classChangeTeachers.teacherId, teacherId)));
  return [...new Set([...substitutes, ...makeups].map((row) => row.id))].sort((a, b) => a - b);
}

/** The class changes through which this actor may take attendance for a group they are not otherwise allowed to (empty when not covering). */
export async function attendanceCoverage(actor: Actor, teachingGroupId: number): Promise<number[]> {
  if (actor.teacherId == null || !Number.isSafeInteger(teachingGroupId) || teachingGroupId <= 0) return [];
  const context = await resourceContext({ kind: "teaching_group", teachingGroupId });
  if (!context || !hasCapability(actor, "take_attendance", context.departmentId)) return [];
  return coveringChangeIds(actor.teacherId, teachingGroupId);
}

export async function can(actor: Actor, capability: Capability, resource?: Resource): Promise<boolean> {
  if (capability === "manage_students" || capability === "manage_institution_profile") return hasCapability(actor, capability, null);
  const context = await resourceContext(resource);
  if (!context || !hasCapability(actor, capability, context.departmentId)) return false;
  const privileged = actor.assignments.some((assignment) =>
    ["system_administrator", "academic_administrator"].includes(assignment.role)
    && hasCapability({ ...actor, assignments: [assignment] }, capability, context.departmentId));
  if (privileged) return true;
  if (capability === "take_attendance") {
    if (actor.teacherId == null || context.teachingGroupId == null) return false;
    if (await assignedTeacher(actor.teacherId, context.teachingGroupId)) return true;
    if (resource?.kind !== "attendance_session") return false;
    const [session] = await db.select({ classChangeId: attendanceSessions.classChangeId }).from(attendanceSessions).where(eq(attendanceSessions.id, resource.sessionId)).limit(1);
    return session?.classChangeId != null && (await coveringChangeIds(actor.teacherId, context.teachingGroupId)).includes(session.classChangeId);
  }
  // LEAVE-01A D-5: teachers apply only for their own linked teacher record.
  if (capability === "apply_leave") return actor.teacherId != null && context.teacherId === actor.teacherId;
  if (capability === "submit_extra_load") {
    return actor.teacherId != null && context.teacherId === actor.teacherId
      && (context.teachingGroupId == null || await assignedTeacher(actor.teacherId, context.teachingGroupId));
  }
  return true;
}

export async function authorize(capability: Capability, resource?: Resource): Promise<Actor> {
  const actor = await requireActor();
  if (!await can(actor, capability, resource)) throw new AuthorizationError();
  return actor;
}

/** The signed-in browser's own session token, so "sign out other devices" can keep it. */
export async function getCurrentSessionToken(): Promise<string | null> {
  if (!authConfigured) return null;
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.session?.token ?? null;
}
