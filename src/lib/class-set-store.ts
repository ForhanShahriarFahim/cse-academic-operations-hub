/**
 * Classes that one person placed together: an earlier term's class times
 * (RUT-06A) or suggested placements (RUT-06B). Saved together with one audit
 * event, and undone together while none of them was changed or used.
 *
 * Lock order: term context (shared, by the caller) → active term row → class
 * rows (Undo) → rooms ascending. The term row lock serializes these saves and
 * their Undo; "no key update" leaves other writers' references to the term free.
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { academicTerms, attendanceSessions, auditEvents, classChanges, courses, meetingRooms, meetings, meetingTeachers, teachingGroups } from "@/db/schema";
import { requireActiveTerm } from "./active-term";
import { conflicted, denied, invalid, stale, succeeded, type ActionResult } from "./action-result";
import { cseDepartmentId } from "./auth";
import { hasCapability, type Actor } from "./auth/policy";
import type { PortalData } from "./data";
import { isForeignKeyViolation } from "./db-errors";
import { assertGroupMaintenanceClear } from "./room-maintenance-transaction";
import { retainAssignedRooms } from "./room-lifecycle-transaction";
import { lockRooms, validateRoomAssignment } from "./room-transaction";
import type { EngineContext } from "./routine-workbench";
import type { MeetingView } from "./serialize";

export type ClassSetTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export interface ClassSetKind { placed: string; undone: string; name: string }
export const CARRIED: ClassSetKind = { placed: "meeting.carry", undone: "meeting.carry_undo", name: "copy" };
export const SUGGESTED: ClassSetKind = { placed: "meeting.suggest", undone: "meeting.suggest_undo", name: "set of placements" };

/** One class to place. `view` carries the group, time, teachers and rooms that were checked. */
export interface NewClass {
  view: MeetingView;
  teachers: Array<{ teacherId: number; role: string }>;
  rooms: Array<{ roomId: number; role: string }>;
  sourceMeetingId?: number;
}
export interface ClassSet { id: number; at: string; actor: string; count: number; detail: Record<string, unknown>; undoNote: string | null }

export const positiveId = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
export const engineOf = (data: PortalData): EngineContext => ({
  meetings: data.meetings, externals: data.externals, breaks: data.breaks, windows: data.windows, grid: data.timeGrid, maintenance: data.maintenance,
});

/** Locks the active term row and the rooms, so what the caller reads next stays true until it commits. */
export async function lockForClassSet(tx: ClassSetTx, roomIds: number[]) {
  const term = await requireActiveTerm();
  await tx.select({ id: academicTerms.id }).from(academicTerms).where(eq(academicTerms.id, term.id)).for("no key update");
  await lockRooms(tx, [...new Set(roomIds)].sort((a, b) => a - b));
}

/** The caller holds the locks above and has checked the whole set for conflicts under them. */
export async function insertClassSet(tx: ClassSetTx, actor: Actor, term: { id: number; name: string }, kind: ClassSetKind, items: NewClass[], source: string, detail: Record<string, unknown>) {
  const checked = new Set<string>();
  for (const item of items) {
    const ids = item.rooms.map((room) => room.roomId), key = `${item.view.teachingGroupId}:${ids.join(",")}`;
    if (!checked.has(key)) { await validateRoomAssignment(tx, item.view.teachingGroupId, ids); checked.add(key); }
    await assertGroupMaintenanceClear(tx, item.view.teachingGroupId, ids, item.view);
  }
  const saved = await tx.insert(meetings).values(items.map(({ view }) => ({
    teachingGroupId: view.teachingGroupId, dayOfWeek: view.dayOfWeek, startMinutes: view.startMinutes, endMinutes: view.endMinutes,
  }))).returning();
  if (saved.length !== items.length || saved.some((row, index) => row.teachingGroupId !== items[index].view.teachingGroupId || row.dayOfWeek !== items[index].view.dayOfWeek || row.startMinutes !== items[index].view.startMinutes)) {
    throw new Error("The database returned the new classes in an unexpected order.");
  }
  await tx.insert(meetingTeachers).values(items.flatMap((item, index) => item.teachers.map((row) => ({ meetingId: saved[index].id, ...row }))));
  await tx.insert(meetingRooms).values(items.flatMap((item, index) => item.rooms.map((row) => ({ meetingId: saved[index].id, roomId: row.roomId, roomRole: row.role }))));
  await retainAssignedRooms(tx, actor, [...new Set(items.flatMap((item) => item.rooms.map((row) => row.roomId)))].sort((a, b) => a - b), `${items.length} classes from ${source}`);
  await tx.insert(auditEvents).values({
    actor: actor.displayName, actorUserId: actor.id, actorDisplayName: actor.displayName, actorKind: "user",
    action: kind.placed, entity: "academic_term", entityId: term.id, before: null,
    after: { count: saved.length, classes: items.map((item, index) => ({
      meetingId: saved[index].id, ...(item.sourceMeetingId === undefined ? {} : { sourceMeetingId: item.sourceMeetingId }), revision: saved[index].revision,
      groupId: item.view.teachingGroupId, course: item.view.courseCode, dayOfWeek: item.view.dayOfWeek, startMinutes: item.view.startMinutes, endMinutes: item.view.endMinutes,
      teacherIds: item.teachers.map((row) => row.teacherId), roomIds: item.rooms.map((row) => row.roomId),
    })) },
    detail: { ...detail, termId: term.id, term: term.name },
  });
  return saved.length;
}

interface PlacedClass { meetingId: number; revision: number }
const placedClasses = (after: unknown): PlacedClass[] => {
  const list = (after as { classes?: unknown } | null)?.classes;
  return Array.isArray(list) ? list as PlacedClass[] : [];
};

/** The newest set of this kind that was not undone. */
async function latestEvent(termId: number, kind: ClassSetKind) {
  const events = await db.select().from(auditEvents)
    .where(and(eq(auditEvents.entity, "academic_term"), eq(auditEvents.entityId, termId), inArray(auditEvents.action, [kind.placed, kind.undone])))
    .orderBy(desc(auditEvents.id));
  const undone = new Set(events.filter((event) => event.action === kind.undone).map((event) => (event.detail as { setId?: number } | null)?.setId));
  return events.find((event) => event.action === kind.placed && !undone.has(event.id)) ?? null;
}

/** Why a set can no longer be undone as a whole; null while it can. */
async function undoBlock(classes: PlacedClass[], current: Array<{ id: number; revision: number }>): Promise<string | null> {
  const revisions = new Map(current.map((row) => [row.id, row.revision]));
  const changed = classes.filter((item) => revisions.get(item.meetingId) !== item.revision).length;
  if (changed) return `${changed} of these classes ${changed === 1 ? "was" : "were"} changed or removed since.`;
  const ids = classes.map((item) => item.meetingId);
  const [session] = await db.select({ id: attendanceSessions.id }).from(attendanceSessions).where(inArray(attendanceSessions.meetingId, ids)).limit(1);
  if (session) return "Attendance was taken in one of these classes.";
  const [change] = await db.select({ id: classChanges.id }).from(classChanges).where(and(inArray(classChanges.meetingId, ids), eq(classChanges.status, "active"))).limit(1);
  return change ? "A dated change was recorded for one of these classes." : null;
}

const OTHER_DEPARTMENT = "This set includes classes of another department, which you cannot change. Ask someone who manages the whole routine to undo it.";
/** As in the Routine builder, the right to remove a class comes from its course's department (none means CSE). */
async function mayUndo(actor: Actor, classIds: number[]): Promise<boolean> {
  if (!classIds.length) return true;
  const owners = await db.selectDistinct({ departmentId: courses.owningDepartmentId }).from(meetings)
    .innerJoin(teachingGroups, eq(teachingGroups.id, meetings.teachingGroupId)).innerJoin(courses, eq(courses.id, teachingGroups.courseId))
    .where(inArray(meetings.id, classIds));
  const cse = owners.some((owner) => owner.departmentId == null) ? await cseDepartmentId() : null;
  return owners.every((owner) => hasCapability(actor, "manage_routine", owner.departmentId ?? cse));
}

/** The set that the page offers to undo, or explains why it cannot. */
export async function latestClassSet(actor: Actor, termId: number, kind: ClassSetKind): Promise<ClassSet | null> {
  const event = await latestEvent(termId, kind);
  if (!event) return null;
  const classes = placedClasses(event.after);
  const current = classes.length ? await db.select({ id: meetings.id, revision: meetings.revision }).from(meetings).where(inArray(meetings.id, classes.map((item) => item.meetingId))) : [];
  return {
    id: event.id, at: event.at.toISOString(), actor: event.actorDisplayName ?? event.actor, count: classes.length,
    detail: (event.detail ?? {}) as Record<string, unknown>, undoNote: await undoBlock(classes, current) ?? (await mayUndo(actor, classes.map((item) => item.meetingId)) ? null : OTHER_DEPARTMENT),
  };
}

/** Remove exactly the classes of one set, only while none of them was changed or used. */
export async function undoClassSet(actor: Actor, setId: number, kind: ClassSetKind): Promise<ActionResult> {
  if (!positiveId(setId)) return invalid(`Choose a ${kind.name} to undo.`);
  const refused = (detail: string) => conflicted(`The ${kind.name} was not undone. All of its classes were kept.`, [{ severity: "blocker", title: "A class is in use", detail }]);
  try {
    return await db.transaction(async (tx) => {
      await lockForClassSet(tx, []);
      const term = await requireActiveTerm();
      const event = await latestEvent(term.id, kind);
      if (!event || event.id !== setId) return stale(`This ${kind.name} was already undone, or a newer one exists. Reload the page.`);
      const classes = placedClasses(event.after), ids = classes.map((item) => item.meetingId);
      if (!await mayUndo(actor, ids)) return denied(OTHER_DEPARTMENT, "forbidden");
      const current = await tx.select().from(meetings).where(inArray(meetings.id, ids)).orderBy(asc(meetings.id)).for("update");
      await lockRooms(tx, (await tx.select({ roomId: meetingRooms.roomId }).from(meetingRooms).where(inArray(meetingRooms.meetingId, ids))).map((row) => row.roomId));
      const blocked = await undoBlock(classes, current);
      if (blocked) return refused(`${blocked} Change or delete classes in the Routine builder instead.`);
      await tx.delete(meetingTeachers).where(inArray(meetingTeachers.meetingId, ids));
      await tx.delete(meetingRooms).where(inArray(meetingRooms.meetingId, ids));
      await tx.delete(meetings).where(inArray(meetings.id, ids));
      await tx.insert(auditEvents).values({
        actor: actor.displayName, actorUserId: actor.id, actorDisplayName: actor.displayName, actorKind: "user",
        action: kind.undone, entity: "academic_term", entityId: term.id, before: event.after, after: null, detail: { setId, count: ids.length, term: term.name },
      });
      return succeeded(`The ${kind.name} was undone. ${ids.length} class${ids.length === 1 ? " was" : "es were"} removed.`, { entityId: term.id });
    });
  } catch (error) {
    if (isForeignKeyViolation(error)) return refused("Another record started using one of the classes. Reload the page.");
    throw error;
  }
}
