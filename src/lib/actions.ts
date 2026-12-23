"use server";

import { withActiveTermContext as withTermContext } from "./active-term";
import type { TermWriteContext } from "./term-context-value";

/**
 * Server actions — every mutation is validated server-side. Conflict
 * validation runs within the commit path; client-side checks are advisory
 * only (spec §18.3). All actions write an audit event.
 */
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import {
  meetings,
  meetingTeachers,
  teachers,
  meetingRooms,
  teachingGroups,
  teachingGroupOfferings,
  courseOfferings,
  externalCommitments,
  attendanceSessions,
  workloadAllocations,
  auditEvents,
} from "@/db/schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getPortalData, type PortalData } from "./data";
import { analyzeSchedule } from "./conflicts";
import type { MeetingView } from "./serialize";
import { fmtDate, parseTimeToMinutes } from "./time";
import { auditedChange } from "./auth/audit";
import { actionActor, guardAction } from "./auth/action-guard";
import { OUTSIDE_ACTIVE_TERM, isInActiveTerm } from "./term-scope";
import { conflicted, stale, type ActionResult, type ResultIssue } from "./action-result";
import { isForeignKeyViolation } from "./db-errors";
import { lockRooms, RoomAssignmentChanged, roomAssignmentGuard, validateRoomAssignment } from "./room-transaction";
import { assertActiveRooms, lockMoveRooms, retainAssignedRooms } from "./room-lifecycle-transaction";
import { assertGroupMaintenanceClear, assertMeetingMaintenanceClear, assertMaintenanceClear } from "./room-maintenance-transaction";
import {
  extractAuditRevision,
  parseExpectedRevision,
  staleMeetingMessage,
  type MeetingChangeActor,
  type MeetingStaleIntent,
} from "./meeting-revision";

// The shared contract lives in ./action-result; this type-only re-export keeps
// existing `import type { ActionResult } from "@/lib/actions"` consumers working.
export type { ActionResult } from "./action-result";

class MeetingChanged extends Error {
  constructor(
    readonly reason: "changed" | "missing",
    readonly currentRevision: number | null = null,
  ) {
    super(`meeting_${reason}`);
  }
}

async function latestMeetingActor(
  meetingId: number,
  reason: "changed" | "missing",
  currentRevision: number | null,
): Promise<MeetingChangeActor | null> {
  const actions = reason === "missing" ? ["meeting.delete"] : ["meeting.update", "meeting.move"];
  const [row] = await db
    .select({
      actorDisplayName: auditEvents.actorDisplayName,
      actor: auditEvents.actor,
      at: auditEvents.at,
      after: auditEvents.after,
    })
    .from(auditEvents)
    .where(and(eq(auditEvents.entity, "meeting"), eq(auditEvents.entityId, meetingId), inArray(auditEvents.action, actions)))
    .orderBy(desc(auditEvents.id))
    .limit(1);
  if (!row) return null;
  if (reason === "changed") {
    const auditRevision = extractAuditRevision(row.after);
    if (currentRevision == null || auditRevision !== currentRevision) return null;
  }
  const displayName = (row.actorDisplayName ?? row.actor ?? "").trim();
  if (!displayName) return null;
  return { displayName, at: row.at };
}

async function staleMeetingResult(
  meetingId: number,
  reason: "changed" | "missing",
  currentRevision: number | null,
  intent: MeetingStaleIntent,
): Promise<ActionResult> {
  const actor = await latestMeetingActor(meetingId, reason, currentRevision);
  return stale(staleMeetingMessage({ kind: reason, actor, intent }), reason);
}

// ---------------------------------------------------------------------------
// Meeting creation / move / delete
// ---------------------------------------------------------------------------

async function buildCandidateView(groupId: number, data: PortalData): Promise<MeetingView | null> {
  const [group] = await db.select().from(teachingGroups).where(eq(teachingGroups.id, groupId));
  if (!group) return null;
  const course = data.courses.find((c) => c.id === group.courseId);
  if (!course) return null;
  const linkedOfferings = await db.select({ offering: courseOfferings }).from(teachingGroupOfferings)
    .innerJoin(courseOfferings, eq(courseOfferings.id, teachingGroupOfferings.offeringId))
    .where(eq(teachingGroupOfferings.teachingGroupId, groupId)).orderBy(teachingGroupOfferings.id);
  const offerings = linkedOfferings.map(({ offering }) => offering);
  const audiences = offerings
    .map((o) => {
      const b = o ? data.batches.find((x) => x.id === o.batchId) : null;
      return b
        ? { batchId: b.id, batchLabel: b.label, stream: b.stream, semester: b.semester, studentCount: b.studentCount, countStatus:b.countStatus }
        : null;
    })
    .filter((a): a is NonNullable<typeof a> => !!a);
  return {
    id: -1,
    teachingGroupId: group.id,
    dayOfWeek: 0,
    startMinutes: 0,
    endMinutes: 0,
    courseCode: course.code,
    courseTitle: course.title,
    courseType: course.courseType,
    courseCredits: course.credits,
    requiredRoomCapability: course.requiredRoomCapability,
    owningDepartmentCode: course.owningDepartmentCode,
    deliveryMode: group.deliveryMode,
    isException: false,
    exceptionNote: null,
    customTimeLabel: null,
    highlightColor: null,
    pendingReconciliation: group.pendingReconciliation,
    teachers: [],
    rooms: [],
    audiences,
    externalAudienceLabel: group.externalAudienceLabel,
    externalStudentCount: group.externalStudentCount,
  };
}

export async function createMeetingAction(formData: FormData, context?: TermWriteContext): Promise<ActionResult> {
  const restore = formData.get("restoreMeetingId");
  return withTermContext(() => restore == null ? createMeetingActionInTerm(formData) : restoreMeetingInTerm(Number(restore)), context ?? formData);
}

type DeletedClass = Pick<typeof meetings.$inferSelect, "teachingGroupId" | "dayOfWeek" | "startMinutes" | "endMinutes" | "effectiveFrom" | "effectiveTo" | "isException" | "exceptionNote" | "customTimeLabel" | "highlightColor" | "status">
  & { teachers: Array<{ teacherId: number; role: string }>; rooms: Array<{ roomId: number; roomRole: string }> };

/**
 * Undo of a delete: puts the class back exactly as its delete event recorded it, dates, roles and an empty
 * teacher or room list included. Nothing comes from the browser except which class; clashes still refuse it.
 */
async function restoreMeetingInTerm(meetingId: number): Promise<ActionResult> {
  const denied = await guardAction("manage_routine");
  if (denied) return denied;
  if (!Number.isSafeInteger(meetingId) || meetingId <= 0) return { ok: false, message: "Invalid class." };
  await db.execute(sql`select pg_advisory_xact_lock(hashtext('meeting-restore'))`);
  const [deletion] = await db.select({ id: auditEvents.id, before: auditEvents.before }).from(auditEvents)
    .where(and(eq(auditEvents.entity, "meeting"), eq(auditEvents.entityId, meetingId), eq(auditEvents.action, "meeting.delete"))).orderBy(desc(auditEvents.id)).limit(1);
  const was = deletion?.before as DeletedClass | null | undefined;
  if (!was || !Array.isArray(was.teachers) || !Array.isArray(was.rooms)) return stale("This class can no longer be restored. Add it again instead.", "missing");
  const scoped = await guardAction("manage_routine", { kind: "teaching_group", teachingGroupId: was.teachingGroupId });
  if (scoped) return scoped;
  if (!await isInActiveTerm("teaching_group", was.teachingGroupId)) return { ...OUTSIDE_ACTIVE_TERM };
  const [restored] = await db.select({ id: auditEvents.id }).from(auditEvents)
    .where(and(eq(auditEvents.action, "meeting.restore"), sql`${auditEvents.detail}->>'deletionId' = ${String(deletion.id)}`)).limit(1);
  if (restored) return stale("This class was already restored. Reload the page.");

  const data = await getPortalData();
  const candidate = await buildCandidateView(was.teachingGroupId, data);
  if (!candidate) return { ok: false, message: "Teaching group not found." };
  const { dayOfWeek, startMinutes, endMinutes, effectiveFrom, effectiveTo } = was;
  const roomIds = was.rooms.map((row) => row.roomId);
  const staff = was.teachers.map((row) => ({ role: row.role, teacher: data.teachers.find((t) => t.id === row.teacherId) }));
  if (staff.some((row) => !row.teacher)) return { ok: false, message: "A teacher of this class no longer exists. Add the class again instead." };
  const inactive = staff.filter((row) => row.teacher!.status === "inactive");
  if (inactive.length) return { ok: false, message: `${inactive.map((row) => row.teacher!.shortCode).join(", ")} ${inactive.length === 1 ? "is" : "are"} inactive. Reactivate on the teacher page before assigning new classes.` };
  Object.assign(candidate, {
    dayOfWeek, startMinutes, endMinutes, isException: was.isException, exceptionNote: was.exceptionNote,
    teachers: staff.map(({ role, teacher: t }) => ({ id: t!.id, shortCode: t!.shortCode, fullName: t!.fullName, homeDepartmentCode: t!.homeDepartmentCode,
      designation: t!.designation, isExternalCse: t!.homeDepartmentCode !== "CSE", role })),
    rooms: data.rooms.filter((r) => roomIds.includes(r.id)).map((r) => ({ id: r.id, code: r.code, building: r.building, roomType: r.roomType, capabilities: r.capabilities, capacity: r.capacity })),
  } satisfies Partial<MeetingView>);
  const issues = analyzeSchedule({
    meetings: [...data.meetings, candidate], externals: data.externals, breaks: data.breaks, grid: data.timeGrid, windows: data.windows,
    maintenance: data.maintenance && { ...data.maintenance, meetingDates: { ...data.maintenance.meetingDates, [candidate.id]: { effectiveFrom, effectiveTo } } },
  }).filter((i) => i.meetingIds.includes(candidate.id));
  const blockers = issues.filter((i) => i.severity === "blocker");
  if (blockers.length > 0) return { ok: false, message: `${blockers.length} blocking conflict(s) — the class was not restored.`, issues };

  const roomFailure = await roomAssignmentGuard(async () => { await auditedChange("meeting.restore", "meeting", async (tx, actor) => {
    await lockRooms(tx, roomIds);
    if (roomIds.length) await validateRoomAssignment(tx, was.teachingGroupId, roomIds);
    const [m] = await tx.insert(meetings).values({
      teachingGroupId: was.teachingGroupId, dayOfWeek, startMinutes, endMinutes, effectiveFrom, effectiveTo,
      isException: was.isException, exceptionNote: was.exceptionNote, customTimeLabel: was.customTimeLabel, highlightColor: was.highlightColor, status: was.status,
    }).returning();
    await assertGroupMaintenanceClear(tx, was.teachingGroupId, roomIds, { dayOfWeek, startMinutes, endMinutes }, m.id);
    if (was.teachers.length) await tx.insert(meetingTeachers).values(was.teachers.map((row) => ({ meetingId: m.id, ...row })));
    if (was.rooms.length) await tx.insert(meetingRooms).values(was.rooms.map((row) => ({ meetingId: m.id, ...row })));
    await retainAssignedRooms(tx, actor, roomIds, `class #${m.id}`);
    return { result: null, entityId: m.id, after: { ...m, teachers: was.teachers, rooms: was.rooms }, detail: { restoredMeetingId: meetingId, deletionId: deletion.id } };
  }); });
  if (roomFailure) return roomFailure;
  revalidatePath("/", "layout");
  return { ok: true, message: `${candidate.courseCode} restored.`, issues };
}

/** Whether the edit being undone started from a class with no teacher or no room (imported classes can lack either). */
async function emptyBefore(meetingId: number, revision: number): Promise<{ teachers: boolean; rooms: boolean }> {
  const [last] = await db.select({ before: auditEvents.before, after: auditEvents.after }).from(auditEvents)
    .where(and(eq(auditEvents.entity, "meeting"), eq(auditEvents.entityId, meetingId), eq(auditEvents.action, "meeting.update"))).orderBy(desc(auditEvents.id)).limit(1);
  const before = last?.before as { teacherIds?: unknown; roomIds?: unknown } | null | undefined;
  if (!before || extractAuditRevision(last.after) !== revision) return { teachers: false, rooms: false };
  const empty = (value: unknown) => Array.isArray(value) && value.length === 0;
  return { teachers: empty(before.teacherIds), rooms: empty(before.roomIds) };
}
async function createMeetingActionInTerm(formData: FormData): Promise<ActionResult> {
  const groupId = Number(formData.get("teachingGroupId"));
  const denied = await guardAction("manage_routine", { kind: "teaching_group", teachingGroupId: groupId });
  if (denied) return denied;
  const dayOfWeek = Number(formData.get("dayOfWeek"));
  const start = parseTimeToMinutes(String(formData.get("startTime") ?? ""));
  const end = parseTimeToMinutes(String(formData.get("endTime") ?? ""));
  const selectedIds = (name: string) => [...new Set(formData.getAll(name).map((v) => Number(v)))].filter((n) => Number.isSafeInteger(n) && n > 0);
  const teacherIds = selectedIds("teacherIds");
  const roomIds = selectedIds("roomIds");
  const isException = formData.get("isException") === "on";
  const exceptionNote = String(formData.get("exceptionNote") ?? "").trim() || null;
  const customTimeLabel = String(formData.get("customTimeLabel") ?? "").trim() || null;

  if (!Number.isInteger(groupId) || groupId <= 0) return { ok: false, message: "Select a teaching group." };
  if (!await isInActiveTerm("teaching_group", groupId)) return { ...OUTSIDE_ACTIVE_TERM };
  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) return { ok: false, message: "Invalid day." };
  if (start == null || end == null) return { ok: false, message: "Enter valid times, e.g. 9:30 AM and 10:45 AM." };
  if (end <= start) return { ok: false, message: "End time must be after start time." };
  if (teacherIds.length === 0) return { ok: false, message: "Assign at least one teacher." };
  if (roomIds.length === 0) return { ok: false, message: "Reserve at least one room." };

  const data = await getPortalData();
  const inactive = data.teachers.filter((t) => teacherIds.includes(t.id) && t.status === "inactive");
  if (inactive.length) return { ok: false, message: `${inactive.map((t) => t.shortCode).join(", ")} ${inactive.length === 1 ? "is" : "are"} inactive. Reactivate on the teacher page before assigning new classes.` };
  const candidate = await buildCandidateView(groupId, data);
  if (!candidate) return { ok: false, message: "Teaching group not found." };
  candidate.dayOfWeek = dayOfWeek;
  candidate.startMinutes = start;
  candidate.endMinutes = end;
  candidate.isException = isException;
  candidate.exceptionNote = exceptionNote;
  candidate.teachers = data.teachers
    .filter((t) => teacherIds.includes(t.id))
    .map((t) => ({
      id: t.id, shortCode: t.shortCode, fullName: t.fullName,
      homeDepartmentCode: t.homeDepartmentCode, designation: t.designation,
      isExternalCse: t.homeDepartmentCode !== "CSE", role: "instructor",
    }));
  candidate.rooms = data.rooms
    .filter((r) => roomIds.includes(r.id))
    .map((r) => ({ id: r.id, code: r.code, building: r.building, roomType: r.roomType, capabilities: r.capabilities, capacity: r.capacity }));

  const issues = analyzeSchedule({
    meetings: [...data.meetings, candidate],
    externals: data.externals,
    breaks: data.breaks,
    grid: data.timeGrid,
    maintenance: data.maintenance,
    windows: data.windows,
  }).filter((i) => i.meetingIds.includes(-1));
  const blockers = issues.filter((i) => i.severity === "blocker");
  if (blockers.length > 0) {
    return { ok: false, message: `${blockers.length} blocking conflict(s) — placement rejected.`, issues };
  }

  const roomFailure = await roomAssignmentGuard(async () => { await auditedChange("meeting.create", "meeting", async (tx, actor) => {
    await lockRooms(tx, roomIds);
    await validateRoomAssignment(tx, groupId, roomIds);
    await assertGroupMaintenanceClear(tx, groupId, roomIds, { dayOfWeek, startMinutes: start, endMinutes: end });
    const [m] = await tx.insert(meetings).values({
      teachingGroupId: groupId, dayOfWeek, startMinutes: start, endMinutes: end,
      isException, exceptionNote, customTimeLabel,
    }).returning();
    await tx.insert(meetingTeachers).values(teacherIds.map((tid) => ({ meetingId: m.id, teacherId: tid })));
    await tx.insert(meetingRooms).values(roomIds.map((rid) => ({ meetingId: m.id, roomId: rid })));
    await retainAssignedRooms(tx, actor, roomIds, `class #${m.id}`);
    return { result: null, entityId: m.id, after: { groupId, dayOfWeek, start, end, teacherIds, roomIds, revision: m.revision } };
  }); });
  if (roomFailure) return roomFailure;

  revalidatePath("/", "layout");
  return { ok: true, message: "Meeting scheduled.", issues };
}

export async function moveMeetingAction(
  meetingId: number,
  dayOfWeek: number,
  startMinutes: number,
  endMinutes: number,
  expectedRevision: number,
  context?: TermWriteContext,
  intent: "move" | "undo" = "move",
): Promise<ActionResult> {
  return withTermContext(() => moveMeetingActionInTerm(meetingId, dayOfWeek, startMinutes, endMinutes, expectedRevision, intent), context);
}
async function guardMeetingManage(meetingId: number): Promise<ActionResult | "missing" | null> {
  const baseDenied = await guardAction("manage_routine");
  if (baseDenied) return baseDenied;
  if (!Number.isInteger(meetingId) || meetingId <= 0) return { ok: false, message: "Invalid meeting." };
  const [exists] = await db.select({ id: meetings.id }).from(meetings).where(eq(meetings.id, meetingId)).limit(1);
  if (!exists) return "missing";
  const scopedDenied = await guardAction("manage_routine", { kind: "meeting", meetingId });
  if (scopedDenied) return scopedDenied;
  return null;
}

async function moveMeetingActionInTerm(
  meetingId: number,
  dayOfWeek: number,
  startMinutes: number,
  endMinutes: number,
  expectedRevision: number,
  intent: "move" | "undo",
): Promise<ActionResult> {
  const access = await guardMeetingManage(meetingId);
  if (access && access !== "missing") return access;
  const expected = parseExpectedRevision(expectedRevision);
  if (expected == null) return stale(staleMeetingMessage({ kind: "invalid" }), "changed");
  if (access === "missing") return staleMeetingResult(meetingId, "missing", null, intent);
  if (!await isInActiveTerm("meeting", meetingId)) return { ...OUTSIDE_ACTIVE_TERM };
  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6 || !Number.isInteger(startMinutes) || !Number.isInteger(endMinutes) || startMinutes < 0 || endMinutes > 1440) return { ok: false, message: "Choose a valid day and exact times." };
  if (endMinutes <= startMinutes) return { ok: false, message: "End time must be after start time." };
  const data = await getPortalData();
  const existing = data.meetings.find((m) => m.id === meetingId);
  if (!existing) return staleMeetingResult(meetingId, "missing", null, intent);
  const loadedRevision = data.meetingRevisions[meetingId];
  if (loadedRevision !== expected) return staleMeetingResult(meetingId, "changed", loadedRevision ?? null, intent);

  const moved: MeetingView = { ...existing, dayOfWeek, startMinutes, endMinutes };
  const issues = analyzeSchedule({
    meetings: [...data.meetings.filter((m) => m.id !== meetingId), moved],
    externals: data.externals,
    breaks: data.breaks,
    grid: data.timeGrid,
    maintenance: data.maintenance,
    windows: data.windows,
  }).filter((i) => i.meetingIds.includes(meetingId));
  const blockers = issues.filter((i) => i.severity === "blocker");
  if (blockers.length > 0) {
    return { ok: false, message: `${blockers.length} blocking conflict(s) — move rejected, original placement kept.`, issues };
  }

  let roomFailure: ActionResult | null;
  try {
    roomFailure = await roomAssignmentGuard(async () => { await auditedChange("meeting.move", "meeting", async (tx) => {
      const [current] = await tx.select().from(meetings).where(eq(meetings.id, meetingId)).for("update");
      if (!current) throw new MeetingChanged("missing", null);
      if (current.revision !== expected) throw new MeetingChanged("changed", current.revision);
      await lockMoveRooms(tx, [meetingId]);
      await assertMeetingMaintenanceClear(tx, meetingId, { dayOfWeek, startMinutes, endMinutes });
      const [updatedRow] = await tx.update(meetings)
        .set({ dayOfWeek, startMinutes, endMinutes, revision: sql`${meetings.revision} + 1` })
        .where(and(eq(meetings.id, meetingId), eq(meetings.revision, expected)))
        .returning({ revision: meetings.revision });
      if (!updatedRow) throw new MeetingChanged("changed", null);
      return { result: null, entityId: meetingId,
        before: { dayOfWeek: current.dayOfWeek, startMinutes: current.startMinutes, endMinutes: current.endMinutes, revision: current.revision },
        after: { dayOfWeek, startMinutes, endMinutes, revision: updatedRow.revision } };
    }); });
  } catch (error) {
    if (error instanceof MeetingChanged) return staleMeetingResult(meetingId, error.reason, error.currentRevision, intent);
    throw error;
  }
  if (roomFailure) return roomFailure;
  revalidatePath("/", "layout");
  return { ok: true, message: "Meeting moved.", issues };
}

export interface MeetingUpdate {
  dayOfWeek: number;
  startMinutes: number;
  endMinutes: number;
  teacherIds: number[];
  roomIds: number[];
  isException: boolean;
  exceptionNote: string | null;
}

/**
 * Change a class's day, times, teachers, rooms and exception note as one
 * validated, audited change (UX-01 amendment A, RB-02B optimistic revision).
 * Teachers kept on the class keep their role; newly added teachers are instructors.
 */
export async function updateMeetingAction(
  meetingId: number,
  update: MeetingUpdate,
  expectedRevision: number,
  context?: TermWriteContext,
  intent: "save" | "undo" = "save",
): Promise<ActionResult> {
  return withTermContext(() => updateMeetingActionInTerm(meetingId, update, expectedRevision, intent), context);
}
async function updateMeetingActionInTerm(
  meetingId: number,
  update: MeetingUpdate,
  expectedRevision: number,
  intent: "save" | "undo",
): Promise<ActionResult> {
  const access = await guardMeetingManage(meetingId);
  if (access && access !== "missing") return access;
  const expected = parseExpectedRevision(expectedRevision);
  if (expected == null) return stale(staleMeetingMessage({ kind: "invalid" }), "changed");
  if (access === "missing") return staleMeetingResult(meetingId, "missing", null, intent);
  if (!await isInActiveTerm("meeting", meetingId)) return { ...OUTSIDE_ACTIVE_TERM };
  const { dayOfWeek, startMinutes, endMinutes } = update;
  const teacherIds = [...new Set(update.teacherIds)].filter((id) => Number.isInteger(id) && id > 0);
  const roomIds = [...new Set(update.roomIds)].filter((id) => Number.isInteger(id) && id > 0);
  const exceptionNote = update.exceptionNote?.trim() || null;
  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) return { ok: false, message: "Invalid day." };
  if (!Number.isInteger(startMinutes) || !Number.isInteger(endMinutes) || startMinutes < 0 || endMinutes > 24 * 60) {
    return { ok: false, message: "Enter valid times, e.g. 9:30 AM and 10:45 AM." };
  }
  if (endMinutes <= startMinutes) return { ok: false, message: "End time must be after start time." };
  const was = intent === "undo" && (!teacherIds.length || !roomIds.length) ? await emptyBefore(meetingId, expected) : null;
  if (teacherIds.length === 0 && !was?.teachers) return { ok: false, message: "Assign at least one teacher." };
  if (roomIds.length === 0 && !was?.rooms) return { ok: false, message: "Reserve at least one room." };
  if (update.isException && !exceptionNote) return { ok: false, message: "Add a note explaining the approved exception." };

  const data = await getPortalData();
  const existing = data.meetings.find((m) => m.id === meetingId);
  if (!existing) return staleMeetingResult(meetingId, "missing", null, intent);
  const loadedRevision = data.meetingRevisions[meetingId];
  if (loadedRevision !== expected) return staleMeetingResult(meetingId, "changed", loadedRevision ?? null, intent);
  const teachers = data.teachers.filter((t) => teacherIds.includes(t.id));
  const rooms = data.rooms.filter((r) => roomIds.includes(r.id) && r.isActive);
  if (teachers.length !== teacherIds.length) return { ok: false, message: "One of the selected teachers no longer exists. Reload and try again." };
  const inactive = teachers.filter((t) => t.status === "inactive" && !existing.teachers.some((current) => current.id === t.id));
  if (inactive.length) return { ok: false, message: `${inactive.map((t) => t.shortCode).join(", ")} ${inactive.length === 1 ? "is" : "are"} inactive. Reactivate on the teacher page before assigning new classes.` };
  if (rooms.length !== roomIds.length) return { ok: false, message: "One of the selected rooms is not available. Reload and try again." };

  const roleOf = new Map(existing.teachers.map((t) => [t.id, t.role]));
  const updated: MeetingView = {
    ...existing,
    dayOfWeek, startMinutes, endMinutes,
    isException: update.isException,
    exceptionNote,
    teachers: teachers.map((t) => ({
      id: t.id, shortCode: t.shortCode, fullName: t.fullName,
      homeDepartmentCode: t.homeDepartmentCode, designation: t.designation,
      isExternalCse: t.homeDepartmentCode !== "CSE", role: roleOf.get(t.id) ?? "instructor",
    })),
    rooms: rooms.map((r) => ({ id: r.id, code: r.code, building: r.building, roomType: r.roomType, capabilities: r.capabilities, capacity: r.capacity })),
  };
  const issues = analyzeSchedule({
    meetings: [...data.meetings.filter((m) => m.id !== meetingId), updated],
    externals: data.externals,
    breaks: data.breaks,
    grid: data.timeGrid,
    maintenance: data.maintenance,
    windows: data.windows,
  }).filter((i) => i.meetingIds.includes(meetingId));
  const blockers = issues.filter((i) => i.severity === "blocker");
  if (blockers.length > 0) {
    return { ok: false, message: `${blockers.length} blocking conflict(s) — change rejected, the class is unchanged.`, issues };
  }

  const beforeBase = {
    dayOfWeek: existing.dayOfWeek, startMinutes: existing.startMinutes, endMinutes: existing.endMinutes,
    teacherIds: existing.teachers.map((t) => t.id), roomIds: existing.rooms.map((r) => r.id),
    isException: existing.isException, exceptionNote: existing.exceptionNote ?? null,
  };
  let roomFailure: ActionResult | null;
  try {
    roomFailure = await roomAssignmentGuard(async () => { await auditedChange("meeting.update", "meeting", async (tx, actor) => {
      const [current] = await tx.select().from(meetings).where(eq(meetings.id, meetingId)).for("update");
      if (!current) throw new MeetingChanged("missing", null);
      if (current.revision !== expected) throw new MeetingChanged("changed", current.revision);
      const storedRooms = await tx.select({ roomId: meetingRooms.roomId }).from(meetingRooms).where(eq(meetingRooms.meetingId, meetingId));
      await lockRooms(tx, [...roomIds, ...storedRooms.map((row) => row.roomId)]);
      if (roomIds.length) await validateRoomAssignment(tx, current.teachingGroupId, roomIds);
      await assertGroupMaintenanceClear(tx, current.teachingGroupId, roomIds, { dayOfWeek, startMinutes, endMinutes }, meetingId);
      const [updatedRow] = await tx.update(meetings)
        .set({ dayOfWeek, startMinutes, endMinutes, isException: update.isException, exceptionNote, revision: sql`${meetings.revision} + 1` })
        .where(and(eq(meetings.id, meetingId), eq(meetings.revision, expected)))
        .returning({ revision: meetings.revision });
      if (!updatedRow) throw new MeetingChanged("changed", null);
      await tx.delete(meetingTeachers).where(eq(meetingTeachers.meetingId, meetingId));
      if (updated.teachers.length) await tx.insert(meetingTeachers).values(updated.teachers.map((t) => ({ meetingId, teacherId: t.id, role: t.role })));
      // Rooms kept on the class keep their role (primary / alternative / segment).
      const previousRooms = await tx.select({ roomId: meetingRooms.roomId, roomRole: meetingRooms.roomRole })
        .from(meetingRooms).where(eq(meetingRooms.meetingId, meetingId));
      const roomRoleOf = new Map(previousRooms.map((row) => [row.roomId, row.roomRole]));
      await tx.delete(meetingRooms).where(eq(meetingRooms.meetingId, meetingId));
      if (roomIds.length) await tx.insert(meetingRooms).values(roomIds.map((roomId) => ({ meetingId, roomId, roomRole: roomRoleOf.get(roomId) ?? "primary" })));
      await retainAssignedRooms(tx, actor, roomIds, `class #${meetingId}`);
      return { result: null, entityId: meetingId, before: { ...beforeBase, revision: current.revision },
        after: { dayOfWeek, startMinutes, endMinutes, teacherIds, roomIds, isException: update.isException, exceptionNote, revision: updatedRow.revision } };
    }); });
  } catch (error) {
    if (error instanceof MeetingChanged) return staleMeetingResult(meetingId, error.reason, error.currentRevision, intent);
    throw error;
  }
  if (roomFailure) return roomFailure;
  revalidatePath("/", "layout");
  return { ok: true, message: `${existing.courseCode} updated.`, issues };
}

export async function deleteMeetingAction(
  meetingId: number,
  expectedRevision: number,
  context?: TermWriteContext,
): Promise<ActionResult> {
  return withTermContext(() => deleteMeetingActionInTerm(meetingId, expectedRevision), context);
}
async function deleteMeetingActionInTerm(meetingId: number, expectedRevision: number): Promise<ActionResult> {
  const access = await guardMeetingManage(meetingId);
  if (access && access !== "missing") return access;
  const expected = parseExpectedRevision(expectedRevision);
  if (expected == null) return stale(staleMeetingMessage({ kind: "invalid" }), "changed");
  if (access === "missing") return staleMeetingResult(meetingId, "missing", null, "delete");
  if (!await isInActiveTerm("meeting", meetingId)) return { ...OUTSIDE_ACTIVE_TERM };
  try {
    await auditedChange("meeting.delete", "meeting", async (tx) => {
      const [previous] = await tx.select().from(meetings).where(eq(meetings.id, meetingId)).for("update");
      if (!previous) throw new MeetingChanged("missing", null);
      if (previous.revision !== expected) throw new MeetingChanged("changed", previous.revision);
      const referencedRooms = await tx.select({ roomId: meetingRooms.roomId, roomRole: meetingRooms.roomRole }).from(meetingRooms).where(eq(meetingRooms.meetingId, meetingId));
      await lockRooms(tx, referencedRooms.map((row) => row.roomId));
      const sessions = await tx.select({ classDate: attendanceSessions.classDate }).from(attendanceSessions)
        .where(eq(attendanceSessions.meetingId, meetingId)).orderBy(attendanceSessions.classDate);
      if (sessions.length) {
        const dates = [...new Set(sessions.map((session) => session.classDate))];
        const listed = dates.slice(0, 5).map(fmtDate).join(", ") + (dates.length > 5 ? ` and ${dates.length - 5} more` : "");
        throw new DeleteBlocked(MEETING_IN_USE, [{
          severity: "blocker",
          title: "Attendance recorded",
          detail: `Attendance was taken in this class on ${listed}. Keep the class, or change its time instead.`,
        }]);
      }
      const staff = await tx.delete(meetingTeachers).where(eq(meetingTeachers.meetingId, meetingId)).returning({ teacherId: meetingTeachers.teacherId, role: meetingTeachers.role });
      await tx.delete(meetingRooms).where(eq(meetingRooms.meetingId, meetingId));
      const deleted = await tx.delete(meetings)
        .where(and(eq(meetings.id, meetingId), eq(meetings.revision, expected)))
        .returning({ id: meetings.id });
      if (deleted.length !== 1) throw new MeetingChanged("changed", null);
      return { result: null, entityId: meetingId, before: { ...previous, teachers: staff, rooms: referencedRooms } };
    });
  } catch (error) {
    if (error instanceof MeetingChanged) return staleMeetingResult(meetingId, error.reason, error.currentRevision, "delete");
    const blocked = blockedDelete(error, "class");
    if (blocked) return blocked;
    throw error;
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Meeting removed from the working draft." };
}

// ---------------------------------------------------------------------------
// External commitments (OD)
// ---------------------------------------------------------------------------

// Create, edit, verify, return, archive and reactivate live in ./commitment-actions (OD-01A).
// Hard delete stays here with its BUG-27 workload guard.
export async function deleteExternalAction(id: number, context?: TermWriteContext): Promise<ActionResult> {
  return withTermContext(() => deleteExternalActionInTerm(id), context);
}
async function deleteExternalActionInTerm(id: number): Promise<ActionResult> {
  const denied = await guardAction("manage_external_commitments");
  if (denied) return denied;
  if (!await isInActiveTerm("external_commitment", id)) return { ...OUTSIDE_ACTIVE_TERM };
  try {
    await auditedChange("external.delete", "external_commitment", async (tx) => {
      const [reference] = await tx.select({ roomId: externalCommitments.roomId }).from(externalCommitments).where(eq(externalCommitments.id, id)).for("update");
      if (reference?.roomId) await lockRooms(tx, [reference.roomId]);
      const allocations = await tx.select({ shortCode: teachers.shortCode, units: workloadAllocations.units })
        .from(workloadAllocations).innerJoin(teachers, eq(teachers.id, workloadAllocations.teacherId))
        .where(eq(workloadAllocations.externalCommitmentId, id)).orderBy(teachers.shortCode);
      if (allocations.length) {
        throw new DeleteBlocked(EXTERNAL_IN_USE, allocations.map((allocation) => ({
          severity: "blocker" as const,
          title: "Counts toward workload",
          detail: `${allocation.shortCode}'s workload counts this commitment (${allocation.units} units).`,
        })));
      }
      const [previous] = await tx.delete(externalCommitments).where(eq(externalCommitments.id, id)).returning();
      return { result: null, entityId: id, before: previous ?? null };
    });
  } catch (error) {
    const blocked = blockedDelete(error, "commitment");
    if (blocked) return blocked;
    throw error;
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Commitment removed." };
}

// A delete refused because other records still use the row (BUG-27). Thrown inside
// the audited transaction so nothing is deleted and no audit event is written.
const MEETING_IN_USE = "This class can't be removed: attendance is recorded against it.";
const EXTERNAL_IN_USE = "This commitment can't be removed: it counts toward teaching workload.";

class DeleteBlocked extends Error {
  constructor(message: string, readonly issues: ResultIssue[]) { super(message); }
}

/** The conflict result for a blocked delete, including a reference that appeared after the check. */
function blockedDelete(error: unknown, what: "class" | "commitment"): ActionResult | null {
  if (error instanceof DeleteBlocked) return conflicted(error.message, error.issues);
  if (isForeignKeyViolation(error)) {
    return conflicted(`This ${what} can't be removed: another record uses it.`, [{ severity: "blocker", title: "In use", detail: "Another record started using it just now. Reload the page to see what." }]);
  }
  return null;
}

// Publication moved to GOV-01A reviewed requests (publication-review-actions.ts);
// nothing publishes without an approved, unchanged request.

