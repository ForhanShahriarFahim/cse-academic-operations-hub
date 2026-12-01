/** RUT-05A: reads of class changes and the context the schedule for a date is computed from. */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, databaseReadBatch } from "@/db";
import { classChangeRooms, classChangeTeachers, classChanges, courseOfferings, courses, portalUsers, teachingGroupOfferings, teachingGroups } from "@/db/schema";
import type { PortalData } from "./data";
import { routineSourceFor } from "./attendance-directory";
import { readTermCalendar } from "./calendar-store";
import { dhakaToday } from "./calendar-records";
import { loadLeaveSpans } from "./leave-store";
import { CHANGE_KINDS, REASON_CATEGORIES, type ClassChange, type GroupInfo, type PlacementEnv, type ReasonCategory, type RoutineCopy, type ScheduleContext } from "./class-changes";

const isCopy = (value: unknown): value is RoutineCopy => {
  const v = value as RoutineCopy | null;
  return !!v && typeof v === "object" && Number.isInteger(v.dayOfWeek) && Number.isInteger(v.startMinutes) && Number.isInteger(v.endMinutes)
    && Array.isArray(v.roomIds) && Array.isArray(v.teacherIds);
};

/** Every class change of a term, oldest first, with rooms, teachers and the names of the people who recorded or withdrew them. */
export async function loadChanges(termId: number): Promise<ClassChange[]> {
  const rows = await db.select().from(classChanges).where(eq(classChanges.termId, termId)).orderBy(asc(classChanges.classDate), asc(classChanges.id));
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const userIds = [...new Set(rows.flatMap(r => [r.recordedByUserId, r.withdrawnByUserId]).filter((id): id is number => id != null))];
  const [roomRows, teacherRows, users] = await databaseReadBatch([
    () => db.select().from(classChangeRooms).where(inArray(classChangeRooms.changeId, ids)).orderBy(asc(classChangeRooms.id)),
    () => db.select().from(classChangeTeachers).where(inArray(classChangeTeachers.changeId, ids)).orderBy(asc(classChangeTeachers.id)),
    () => db.select({ id: portalUsers.id, name: portalUsers.displayName }).from(portalUsers).where(inArray(portalUsers.id, userIds)),
  ]);
  const name = (id: number | null) => id == null ? null : users.find(u => u.id === id)?.name ?? "Unknown user";
  return rows.map(r => ({
    id: r.id, kind: (CHANGE_KINDS as readonly string[]).includes(r.kind) ? r.kind as ClassChange["kind"] : "cancel",
    status: r.status === "withdrawn" ? "withdrawn" : "active", classDate: r.classDate, teachingGroupId: r.teachingGroupId, meetingId: r.meetingId,
    startMinutes: r.startMinutes, endMinutes: r.endMinutes, copy: isCopy(r.routineCopy) ? r.routineCopy : null,
    substituteTeacherId: r.substituteTeacherId, replacesChangeId: r.replacesChangeId,
    reasonCategory: REASON_CATEGORIES.includes(r.reasonCategory as ReasonCategory) ? r.reasonCategory as ReasonCategory : null, note: r.note,
    roomIds: roomRows.filter(x => x.changeId === r.id).map(x => x.roomId), teacherIds: teacherRows.filter(x => x.changeId === r.id).map(x => x.teacherId),
    recordedBy: name(r.recordedByUserId)!, recordedAt: r.recordedAt.toISOString(),
    withdrawnBy: name(r.withdrawnByUserId), withdrawnAt: r.withdrawnAt?.toISOString() ?? null, withdrawReason: r.withdrawReason,
    leaveRequestId: r.leaveRequestId ?? null,
  }));
}

/** Class groups of the term with their audiences and assigned teachers, for make-ups. */
export async function loadGroupInfos(data: PortalData): Promise<GroupInfo[]> {
  const [groupRows, links] = await databaseReadBatch([
    () => db.select({ id: teachingGroups.id, courseId: teachingGroups.courseId, externalAudienceLabel: teachingGroups.externalAudienceLabel,
      externalStudentCount: teachingGroups.externalStudentCount, code: courses.code, title: courses.title, courseType: courses.courseType,
      requiredRoomCapability: courses.requiredRoomCapability })
      .from(teachingGroups).innerJoin(courses, eq(courses.id, teachingGroups.courseId)).where(eq(teachingGroups.termId, data.term.id)).orderBy(asc(teachingGroups.id)),
    () => db.select({ groupId: teachingGroupOfferings.teachingGroupId, batchId: courseOfferings.batchId, courseId: courseOfferings.courseId })
      .from(teachingGroupOfferings).innerJoin(courseOfferings, eq(courseOfferings.id, teachingGroupOfferings.offeringId))
      .innerJoin(teachingGroups, eq(teachingGroups.id, teachingGroupOfferings.teachingGroupId))
      .where(and(eq(teachingGroups.termId, data.term.id), eq(courseOfferings.termId, data.term.id))),
  ]);
  return groupRows.map(group => {
    const audiences = links.filter(l => l.groupId === group.id && l.courseId === group.courseId).flatMap(l => {
      const batch = data.batches.find(b => b.id === l.batchId);
      return batch ? [{ batchId: batch.id, batchLabel: batch.label, stream: batch.stream, studentCount: batch.studentCount }] : [];
    });
    const teacherIds = [...new Set([
      ...data.allocations.filter(a => a.teachingGroupId === group.id).map(a => a.teacherId),
      ...data.meetings.filter(m => m.teachingGroupId === group.id).flatMap(m => m.teachers.map(t => t.id)),
    ])].sort((a, b) => a - b);
    return { id: group.id, courseCode: group.code, courseTitle: group.title, courseType: group.courseType, requiredRoomCapability: group.requiredRoomCapability,
      audiences, externalAudienceLabel: group.externalAudienceLabel, externalStudentCount: group.externalStudentCount, teacherIds };
  }).sort((a, b) => a.courseCode.localeCompare(b.courseCode) || a.id - b.id);
}

export interface ClassChangeState { ctx: ScheduleContext; env: PlacementEnv; today: string }

/** Everything the schedule for a date and the placement checks need, read in one place for pages and actions. */
export async function loadClassChangeState(data: PortalData, now = new Date()): Promise<ClassChangeState> {
  const [calendar, changes, groups, leave] = await databaseReadBatch([() => readTermCalendar(db, data.term.id), () => loadChanges(data.term.id), () => loadGroupInfos(data),
    () => loadLeaveSpans(data.term.startDate, data.term.endDate)]);
  const published = data.versions.find(v => v.state === "published");
  const today = dhakaToday(now);
  const ctx: ScheduleContext = {
    routine: routineSourceFor(data), publishedVersion: published?.versionNumber ?? null,
    term: calendar?.term ?? { id: data.term.id, name: data.term.name, status: data.term.status, startDate: data.term.startDate, endDate: data.term.endDate },
    teaching: calendar?.teaching ?? null, calendarEntries: calendar?.entries ?? [], changes, groups,
    teachers: data.teachers.map(({ id, shortCode, fullName, status }) => ({ id, shortCode, fullName, status })),
    rooms: data.rooms.map(({ id, code, building, roomType, capabilities, capacity, isActive }) => ({ id, code, building, roomType, capabilities, capacity, isActive })),
    leave,
  };
  const env: PlacementEnv = { maintenance: data.maintenance?.entries ?? [], externals: data.externals, timeGrid: data.timeGrid, windows: data.windows, today };
  return { ctx, env, today };
}

const CLASS_CHANGE_LOCK = 61051;
/** The per-term class-change lock (RUT-05A). RUT-05B extra-load links take it too, so a claim and a withdrawal cannot cross. */
export const lockClassChanges = (termId: number) => db.execute(sql`select pg_advisory_xact_lock(${CLASS_CHANGE_LOCK}::integer, ${termId}::integer)`);
