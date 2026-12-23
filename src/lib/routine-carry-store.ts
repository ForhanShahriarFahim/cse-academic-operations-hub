/**
 * RUT-06A: the reviewed copy of an earlier term's class times into the active
 * term, and its Undo. The page and the save build the same review, so a save
 * refuses unless what the person saw is still true under the locks.
 *
 * Lock order: term context (shared, by the caller) → active term row → class
 * rows (Undo) → rooms ascending. The term row lock serializes copies and Undo;
 * "no key update" leaves other writers' references to the term free.
 */
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  academicTerms, attendanceSessions, auditEvents, classChanges, courseOfferings, meetingRooms, meetings, meetingTeachers, teachingGroupOfferings, teachingGroups,
} from "@/db/schema";
import { requireActiveTerm } from "./active-term";
import { conflicted, invalid, stale, succeeded, type ActionResult } from "./action-result";
import { hasCapability, type Actor } from "./auth/policy";
import { groupReason } from "./class-group-records";
import { getClassGroupStartReview } from "./class-group-start-store";
import { analyzeSchedule } from "./conflicts";
import { getPortalData, type PortalData } from "./data";
import { isForeignKeyViolation } from "./db-errors";
import { assertGroupMaintenanceClear } from "./room-maintenance-transaction";
import { retainAssignedRooms } from "./room-lifecycle-transaction";
import { lockRooms, roomAssignmentGuard, validateRoomAssignment } from "./room-transaction";
import {
  alreadyPlaced, carriedTeachers, selectionProblems, sortCarry,
  type CarryChoice, type CarryClass, type SkipReason,
} from "./routine-carry";
import type { EngineContext } from "./routine-workbench";
import type { MeetingView } from "./serialize";
import { cohortRead } from "./term-context";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const CARRY = "meeting.carry", CARRY_UNDO = "meeting.carry_undo";

/** One class as the page shows it. */
export interface CarryRow {
  id: number; day: number; start: number; end: number; course: string; title: string;
  audience: string; teachers: string; rooms: string; previousTeachers: string | null;
}
export interface CarryReview {
  fingerprint: string;
  rows: CarryRow[];
  ready: number[];
  choices: CarryChoice[];
  blocked: Array<{ id: number; reasons: string[] }>;
  skipped: Array<{ id: number; reason: SkipReason; detail: string }>;
  /** Classes of the earlier term that this routine already has. */
  present: number;
  hasGroups: boolean;
}
export interface CarryCopy { id: number; at: string; actor: string; source: string; count: number; undoable: boolean }

interface Candidate extends CarryClass { rooms: Array<{ roomId: number; role: string }>; teacherRoles: Array<{ teacherId: number; role: string }> }

const engineOf = (data: PortalData): EngineContext => ({
  meetings: data.meetings, externals: data.externals, breaks: data.breaks, windows: data.windows, grid: data.timeGrid, maintenance: data.maintenance,
});
const audienceText = (view: MeetingView) => [
  ...view.audiences.map((audience) => `${audience.stream === "HSC" ? "HSC" : "Diploma"}-${audience.batchLabel}`),
  ...(view.externalAudienceLabel ? [view.externalAudienceLabel] : []),
].join(" + ");

async function buildReview(data: PortalData, actor: Actor, requestedSource: number | null) {
  const start = await getClassGroupStartReview(db, data.term.id, requestedSource);
  const source = start?.source ?? null;
  const terms = { sources: start?.sources ?? [], source };
  if (!start?.review || !source) return { ...terms, review: null, candidates: new Map<number, Candidate>() };

  const classes = await db.select({
    id: meetings.id, groupId: meetings.teachingGroupId, day: meetings.dayOfWeek, start: meetings.startMinutes, end: meetings.endMinutes,
    exception: meetings.isException, revision: meetings.revision,
  }).from(meetings).innerJoin(teachingGroups, eq(teachingGroups.id, meetings.teachingGroupId))
    .where(and(eq(teachingGroups.termId, source.id), eq(meetings.status, "active")))
    .orderBy(asc(meetings.dayOfWeek), asc(meetings.startMinutes), asc(meetings.id));
  const ids = classes.map((row) => row.id);
  const teacherRows = ids.length ? await db.select().from(meetingTeachers).where(inArray(meetingTeachers.meetingId, ids)).orderBy(asc(meetingTeachers.id)) : [];
  const roomRows = ids.length ? await db.select().from(meetingRooms).where(inArray(meetingRooms.meetingId, ids)).orderBy(asc(meetingRooms.id)) : [];
  const targetGroups = new Map((await db.select().from(teachingGroups).where(eq(teachingGroups.termId, data.term.id))).map((row) => [row.id, row]));

  const groupRows = new Map(start.review.rows.map((row) => [row.sourceGroupId, row]));
  const teacherById = new Map(data.teachers.map((row) => [row.id, row]));
  const roomById = new Map(data.rooms.map((row) => [row.id, row]));
  const courseById = new Map(data.courses.map((row) => [row.id, row]));
  const batchById = new Map(data.batches.map((row) => [row.id, row]));
  const departmentId = new Map(data.departments.map((row) => [row.code, row.id]));
  const coverage = new Map(data.coverage.map((row) => [row.teachingGroupId, row]));
  const cohortIds = await groupBatches(data.term.id);

  const rows: CarryRow[] = [], skipped: CarryReview["skipped"] = [], candidates: Candidate[] = [];
  let present = 0;
  for (const row of classes) {
    const match = groupRows.get(row.groupId)!;
    const ownTeachers = teacherRows.filter((item) => item.meetingId === row.id).map((item) => ({ teacherId: item.teacherId, role: item.role }));
    const ownRooms = roomRows.filter((item) => item.meetingId === row.id).map((item) => ({ roomId: item.roomId, role: item.roomRole }));
    const code = (id: number) => teacherById.get(id)?.shortCode ?? `#${id}`;
    const roomCode = (id: number) => roomById.get(id)?.code ?? `#${id}`;
    const before = { id: row.id, day: row.day, start: row.start, end: row.end, course: match.course.code, title: match.course.title };
    const skip = (reason: SkipReason, detail: string, audience = match.destinationAudience.join(" + ") || match.priorAudience.join(" + ")) => {
      rows.push({ ...before, audience, teachers: ownTeachers.map((item) => code(item.teacherId)).join(" + "), rooms: ownRooms.map((item) => roomCode(item.roomId)).join(", "), previousTeachers: null });
      skipped.push({ id: row.id, reason, detail });
    };

    const group = match.destinationGroupId === null ? undefined : targetGroups.get(match.destinationGroupId);
    const course = courseById.get(match.courseId);
    if (!group || !course) { skip("group", match.problems.join(" ") || "The class group has not been started in this term yet."); continue; }

    const audiences = (cohortIds.get(group.id) ?? []).flatMap((id) => { const batch = batchById.get(id); return batch ? [batch] : []; });
    const currentTeachers = (match.current?.rows ?? []).map((item) => item.teacherId);
    const roles = carriedTeachers(ownTeachers, match.previous.rows.map((item) => item.teacherId), currentTeachers);
    const view: MeetingView = {
      id: -row.id, teachingGroupId: group.id, dayOfWeek: row.day, startMinutes: row.start, endMinutes: row.end,
      courseCode: course.code, courseTitle: course.title, courseType: course.courseType, courseCredits: course.credits,
      requiredRoomCapability: course.requiredRoomCapability, owningDepartmentCode: course.owningDepartmentCode, deliveryMode: group.deliveryMode,
      isException: false, exceptionNote: null, customTimeLabel: null, highlightColor: null, pendingReconciliation: group.pendingReconciliation,
      teachers: roles.flatMap(({ teacherId, role }) => { const t = teacherById.get(teacherId); return t ? [{ id: t.id, shortCode: t.shortCode, fullName: t.fullName, homeDepartmentCode: t.homeDepartmentCode, designation: t.designation, isExternalCse: t.homeDepartmentCode !== "CSE", role }] : []; }),
      rooms: ownRooms.flatMap(({ roomId }) => { const r = roomById.get(roomId); return r ? [{ id: r.id, code: r.code, building: r.building, roomType: r.roomType, capabilities: r.capabilities, capacity: r.capacity }] : []; }),
      audiences: audiences.map((batch) => ({ batchId: batch.id, batchLabel: batch.label, stream: batch.stream, semester: batch.semester, studentCount: batch.studentCount, countStatus: batch.countStatus })),
      externalAudienceLabel: group.externalAudienceLabel, externalStudentCount: group.externalStudentCount,
    };
    if (alreadyPlaced(view, data.meetings)) { present++; continue; }
    const audience = audienceText(view), need = coverage.get(group.id);
    if (need && need.requiredMeetings > 0 && need.scheduledMeetings >= need.requiredMeetings) { skip("complete", `It needs ${need.requiredMeetings} a week and has ${need.scheduledMeetings}.`, audience); continue; }
    if (row.exception) { skip("exception", "Place it in the Routine builder if it is still wanted.", audience); continue; }
    const owner = course.owningDepartmentCode === null ? departmentId.get("CSE") ?? null : departmentId.get(course.owningDepartmentCode) ?? null;
    if (!hasCapability(actor, "manage_routine", owner)) { skip("permission", `The course belongs to ${course.owningDepartmentCode}.`, audience); continue; }
    const inactiveBatches = audiences.filter((batch) => batch.status !== "active");
    if (!course.isActive || inactiveBatches.length || !audiences.length) { skip("inactive", !course.isActive ? `${course.code} is inactive.` : inactiveBatches.length ? `${inactiveBatches.map((batch) => batch.label).join(", ")} is not active.` : "The class group has no batch.", audience); continue; }
    const inactiveTeachers = view.teachers.filter((teacher) => teacherById.get(teacher.id)?.status === "inactive");
    if (!view.teachers.length || inactiveTeachers.length) { skip("teacher", view.teachers.length ? `${inactiveTeachers.map((teacher) => teacher.shortCode).join(", ")} is inactive.` : "The class group has no teacher.", audience); continue; }
    const closedRooms = view.rooms.filter((room) => !roomById.get(room.id)?.isActive);
    if (!view.rooms.length || closedRooms.length) { skip("room", view.rooms.length ? `${closedRooms.map((room) => room.code).join(", ")} is inactive.` : "No room was recorded.", audience); continue; }

    const was = ownTeachers.map((item) => code(item.teacherId)), now = view.teachers.map((teacher) => teacher.shortCode);
    const changed = [...was].sort().join("|") !== [...now].sort().join("|");
    rows.push({ ...before, audience, teachers: now.join(" + "), rooms: view.rooms.map((room) => room.code).join(", "), previousTeachers: changed ? was.join(" + ") || "no teacher" : null });
    candidates.push({ sourceId: row.id, view, previousTeachers: changed ? was : null, rooms: ownRooms, teacherRoles: roles });
  }

  const remaining = new Map(data.coverage.map((item) => [item.teachingGroupId, item.requiredMeetings > 0 ? item.requiredMeetings - item.scheduledMeetings : null]));
  const sorted = sortCarry(candidates, engineOf(data), remaining);
  const facts = { rows, skipped, present, ...sorted };
  const review: CarryReview = {
    // Roles and room order are saved but not shown, so they are part of the evidence too.
    fingerprint: createHash("sha256").update(JSON.stringify([data.writeContext, source, facts, classes.map((row) => [row.id, row.revision]),
      candidates.map((item) => [item.sourceId, item.view.teachingGroupId, item.teacherRoles, item.rooms])])).digest("hex"),
    ...facts, hasGroups: targetGroups.size > 0,
  };
  return { ...terms, review, candidates: new Map(candidates.map((item) => [item.sourceId, item])) };
}

/** The active term's batches by class group. */
async function groupBatches(termId: number) {
  const links = await db.select({ groupId: teachingGroupOfferings.teachingGroupId, batchId: courseOfferings.batchId })
    .from(teachingGroupOfferings).innerJoin(courseOfferings, eq(courseOfferings.id, teachingGroupOfferings.offeringId))
    .innerJoin(teachingGroups, eq(teachingGroups.id, teachingGroupOfferings.teachingGroupId))
    .where(eq(teachingGroups.termId, termId)).orderBy(asc(courseOfferings.batchId));
  const byGroup = new Map<number, number[]>();
  for (const link of links) byGroup.set(link.groupId, [...new Set([...(byGroup.get(link.groupId) ?? []), link.batchId])]);
  return byGroup;
}

interface CopiedClass { meetingId: number; sourceMeetingId: number; revision: number }
const copiedClasses = (after: unknown): CopiedClass[] => {
  const list = (after as { classes?: unknown } | null)?.classes;
  return Array.isArray(list) ? list as CopiedClass[] : [];
};

/** The newest copy of this term that was not undone. */
async function latestCopy(termId: number) {
  const events = await db.select().from(auditEvents)
    .where(and(eq(auditEvents.entity, "academic_term"), eq(auditEvents.entityId, termId), inArray(auditEvents.action, [CARRY, CARRY_UNDO])))
    .orderBy(desc(auditEvents.id));
  const undone = new Set(events.filter((event) => event.action === CARRY_UNDO).map((event) => (event.detail as { copyId?: number } | null)?.copyId));
  return events.find((event) => event.action === CARRY && !undone.has(event.id)) ?? null;
}

/** Why a copy can no longer be undone as a whole; null while it can. */
async function undoBlock(classes: CopiedClass[], current: Array<{ id: number; revision: number }>): Promise<string | null> {
  const revisions = new Map(current.map((row) => [row.id, row.revision]));
  const changed = classes.filter((item) => revisions.get(item.meetingId) !== item.revision).length;
  if (changed) return `${changed} copied class${changed === 1 ? " was" : "es were"} changed or removed since.`;
  const ids = classes.map((item) => item.meetingId);
  const [session] = await db.select({ id: attendanceSessions.id }).from(attendanceSessions).where(inArray(attendanceSessions.meetingId, ids)).limit(1);
  if (session) return "Attendance was taken in a copied class.";
  const [change] = await db.select({ id: classChanges.id }).from(classChanges).where(and(inArray(classChanges.meetingId, ids), eq(classChanges.status, "active"))).limit(1);
  return change ? "A dated change was recorded for a copied class." : null;
}

/** Page data. The page has already required `manage_routine`. */
export async function getCarryPage(actor: Actor, requestedSource: number | null) {
  return cohortRead(async () => {
    const data = await getPortalData();
    const { sources, source, review } = await buildReview(data, actor, requestedSource);
    const event = await latestCopy(data.term.id);
    let copy: (CarryCopy & { undoNote: string | null }) | null = null;
    if (event) {
      const classes = copiedClasses(event.after);
      const current = classes.length ? await db.select({ id: meetings.id, revision: meetings.revision }).from(meetings).where(inArray(meetings.id, classes.map((item) => item.meetingId))) : [];
      const undoNote = await undoBlock(classes, current);
      copy = { id: event.id, at: event.at.toISOString(), actor: event.actorDisplayName ?? event.actor, source: String((event.detail as { sourceTerm?: string } | null)?.sourceTerm ?? "an earlier term"), count: classes.length, undoable: undoNote === null, undoNote };
    }
    return { writeContext: data.writeContext, term: data.term, sources, source, review, copy };
  });
}

const positiveId = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const lockTerm = (tx: Tx, termId: number) => tx.select({ id: academicTerms.id }).from(academicTerms).where(eq(academicTerms.id, termId)).for("no key update");
const CHANGED = "The classes or class groups changed since you opened this page. Nothing was copied. Reload the review and choose again.";

export interface CarryInput { sourceTermId: number; fingerprint: string; reason: string; classIds: number[] }

/** Caller holds the shared term context and an ambient transaction, and has authorized the actor. */
export async function saveCarry(actor: Actor, input: CarryInput): Promise<ActionResult> {
  if (!input || !positiveId(input.sourceTermId) || typeof input.fingerprint !== "string" || !Array.isArray(input.classIds)) return invalid("Open the review again before copying.");
  const reason = groupReason(input.reason);
  if (!reason) return invalid("Enter a reason using 1–300 plain-text characters.", { reason: ["Enter a reason."] });
  const selected = new Set(input.classIds);
  if (!selected.size || selected.size !== input.classIds.length || !input.classIds.every(positiveId)) return invalid("Tick at least one class to copy.");

  let result: ActionResult | null = null;
  const roomFailure = await roomAssignmentGuard(async () => { result = await db.transaction(async (tx) => {
    const term = await requireActiveTerm();
    await lockTerm(tx, term.id);
    const roomIds = [...new Set((await tx.select({ roomId: meetingRooms.roomId }).from(meetingRooms).where(inArray(meetingRooms.meetingId, [...selected]))).map((row) => row.roomId))].sort((a, b) => a - b);
    await lockRooms(tx, roomIds);

    // Everything below reads what is true now that the locks are held.
    const data = await getPortalData();
    const { source, review, candidates } = await buildReview(data, actor, input.sourceTermId);
    if (!source || !review || review.fingerprint !== input.fingerprint) return stale(CHANGED);
    const chosen = [...candidates.values()].filter((item) => selected.has(item.sourceId));
    if (chosen.length !== selected.size) return invalid("One of the ticked classes cannot be copied. Reload the review.");
    const rowById = new Map(review.rows.map((row) => [row.id, row]));
    const problems = selectionProblems(selected, review.choices, (id) => `${rowById.get(id)!.course} (${rowById.get(id)!.audience})`);
    const issues = analyzeSchedule({ ...engineOf(data), meetings: [...data.meetings, ...chosen.map((item) => item.view)] }).filter((issue) => issue.severity === "blocker" && issue.meetingIds.some((id) => id < 0));
    if (problems.length || issues.length) return conflicted("Nothing was copied, because some of the ticked classes clash.", problems.length
      ? problems.map((detail) => ({ severity: "blocker" as const, title: "These classes cannot be copied together", detail })) : issues);

    const checked = new Set<string>();
    for (const item of chosen) {
      const ids = item.rooms.map((room) => room.roomId), key = `${item.view.teachingGroupId}:${ids.join(",")}`;
      if (!checked.has(key)) { await validateRoomAssignment(tx, item.view.teachingGroupId, ids); checked.add(key); }
      await assertGroupMaintenanceClear(tx, item.view.teachingGroupId, ids, item.view);
    }

    const saved = await tx.insert(meetings).values(chosen.map(({ view }) => ({
      teachingGroupId: view.teachingGroupId, dayOfWeek: view.dayOfWeek, startMinutes: view.startMinutes, endMinutes: view.endMinutes,
    }))).returning();
    if (saved.length !== chosen.length || saved.some((row, index) => row.teachingGroupId !== chosen[index].view.teachingGroupId || row.dayOfWeek !== chosen[index].view.dayOfWeek || row.startMinutes !== chosen[index].view.startMinutes)) {
      throw new Error("The database returned the copied classes in an unexpected order.");
    }
    await tx.insert(meetingTeachers).values(chosen.flatMap((item, index) => item.teacherRoles.map((row) => ({ meetingId: saved[index].id, ...row }))));
    await tx.insert(meetingRooms).values(chosen.flatMap((item, index) => item.rooms.map((row) => ({ meetingId: saved[index].id, roomId: row.roomId, roomRole: row.role }))));
    await retainAssignedRooms(tx, actor, roomIds, `${chosen.length} classes copied from ${source.name}`);
    await tx.insert(auditEvents).values({
      actor: actor.displayName, actorUserId: actor.id, actorDisplayName: actor.displayName, actorKind: "user",
      action: CARRY, entity: "academic_term", entityId: data.term.id, before: null,
      after: { count: saved.length, classes: chosen.map((item, index) => ({
        meetingId: saved[index].id, sourceMeetingId: item.sourceId, revision: saved[index].revision, groupId: item.view.teachingGroupId, course: item.view.courseCode,
        dayOfWeek: item.view.dayOfWeek, startMinutes: item.view.startMinutes, endMinutes: item.view.endMinutes,
        teacherIds: item.teacherRoles.map((row) => row.teacherId), roomIds: item.rooms.map((row) => row.roomId),
      })) },
      detail: { reason, sourceTermId: source.id, sourceTerm: source.name, termId: data.term.id, term: data.term.name },
    });
    return succeeded(`${saved.length} class${saved.length === 1 ? "" : "es"} copied from ${source.name}.`, { entityId: data.term.id });
  }); });
  return roomFailure ?? result!;
}

/** Remove exactly the classes of one copy, only while none of them was changed or used. */
export async function undoCarry(actor: Actor, copyId: number): Promise<ActionResult> {
  if (!positiveId(copyId)) return invalid("Choose a copy to undo.");
  try {
    return await db.transaction(async (tx) => {
      const term = await requireActiveTerm();
      await lockTerm(tx, term.id);
      const event = await latestCopy(term.id);
      if (!event || event.id !== copyId) return stale("This copy was already undone, or a newer copy exists. Reload the page.");
      const classes = copiedClasses(event.after), ids = classes.map((item) => item.meetingId).sort((a, b) => a - b);
      const current = await tx.select().from(meetings).where(inArray(meetings.id, ids)).orderBy(asc(meetings.id)).for("update");
      const roomIds = (await tx.select({ roomId: meetingRooms.roomId }).from(meetingRooms).where(inArray(meetingRooms.meetingId, ids))).map((row) => row.roomId);
      await lockRooms(tx, roomIds);
      const blocked = await undoBlock(classes, current);
      if (blocked) return conflicted("The copy was not undone. All copied classes were kept.", [{ severity: "blocker", title: "A copied class is in use", detail: `${blocked} Change or delete classes in the Routine builder instead.` }]);
      await tx.delete(meetingTeachers).where(inArray(meetingTeachers.meetingId, ids));
      await tx.delete(meetingRooms).where(inArray(meetingRooms.meetingId, ids));
      await tx.delete(meetings).where(inArray(meetings.id, ids));
      await tx.insert(auditEvents).values({
        actor: actor.displayName, actorUserId: actor.id, actorDisplayName: actor.displayName, actorKind: "user",
        action: CARRY_UNDO, entity: "academic_term", entityId: term.id, before: event.after, after: null, detail: { copyId, count: ids.length, term: term.name },
      });
      return succeeded(`The copy was undone. ${ids.length} class${ids.length === 1 ? " was" : "es were"} removed.`, { entityId: term.id });
    });
  } catch (error) {
    if (isForeignKeyViolation(error)) return conflicted("The copy was not undone. All copied classes were kept.", [{ severity: "blocker", title: "A copied class is in use", detail: "Another record started using one of the classes. Reload the page." }]);
    throw error;
  }
}
