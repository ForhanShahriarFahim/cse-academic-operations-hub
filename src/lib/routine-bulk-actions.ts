"use server";

/**
 * RB-02C (#33 L3): Atomic, revision-checked Server Actions for copying a day
 * or batch pattern to another day, bulk-moving several classes together, and
 * atomically undoing a copy.
 *
 * Deadlock-free lock order (matches room-lifecycle-transaction.ts):
 *   1. meetings ascending by id (FOR UPDATE)
 *   2. term_context (FOR SHARE, inside lockRooms)
 *   3. rooms ascending by id (FOR UPDATE, inside lockRooms)
 *
 * Under-lock target-day overlap checks prevent simultaneous PostgreSQL
 * double-submits or two-coordinator races from double-booking rooms, teachers,
 * audiences, or duplicate physical teaching groups.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import {
  attendanceSessions,
  auditEvents,
  courseOfferings,
  courses,
  meetingRooms,
  meetings,
  meetingTeachers,
  teachers,
  teachingGroupOfferings,
  teachingGroups,
} from "@/db/schema";
import { withActiveTermContext as withTermContext } from "./active-term";
import {
  conflicted,
  invalid,
  stale,
  succeeded,
  type ActionResult,
  type ResultIssue,
} from "./action-result";
import { actionActor, guardAction } from "./auth/action-guard";
import { analyzeSchedule } from "./conflicts";
import { getPortalData } from "./data";
import { isForeignKeyViolation } from "./db-errors";
import {
  extractAuditRevision,
  parseExpectedRevision,
  type MeetingChangeActor,
} from "./meeting-revision";
import { assertActiveRooms, retainAssignedRooms } from "./room-lifecycle-transaction";
import {
  assertGroupMaintenanceClear,
  assertMeetingMaintenanceClear,
} from "./room-maintenance-transaction";
import { lockRooms, roomAssignmentGuard, validateRoomAssignment } from "./room-transaction";
import {
  MAX_BULK_CLASSES,
  staleBulkMessage,
  type BulkStaleOperation,
} from "./routine-bulk";
import type { MeetingView } from "./serialize";
import type { TermWriteContext } from "./term-context-value";
import { isInActiveTerm, OUTSIDE_ACTIVE_TERM } from "./term-scope";
import { DAY_NAMES, fmtDate, overlaps } from "./time";

export interface CopyRoutinePatternItem {
  sourceMeetingId: number;
  expectedRevision: number;
  dayOfWeek: number;
  startMinutes: number;
  endMinutes: number;
}

export interface CopyRoutinePatternInput {
  sourceDay: number;
  targetDay: number;
  scopeLabel?: string;
  items: CopyRoutinePatternItem[];
}

export interface CopyRoutinePatternResult extends ActionResult {
  created?: Array<{ meetingId: number; revision: number; courseCode: string }>;
}

export interface BulkMoveItem {
  meetingId: number;
  expectedRevision: number;
  dayOfWeek: number;
  startMinutes: number;
  endMinutes: number;
}

export interface BulkMoveMeetingsInput {
  items: BulkMoveItem[];
  intent?: "move" | "undo";
}

export interface UndoCopiedMeetingsInput {
  items: Array<{ meetingId: number; expectedRevision: number }>;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

class BulkMeetingChanged extends Error {
  constructor(
    readonly meetingId: number,
    readonly courseCode: string | null,
    readonly reason: "changed" | "missing",
    readonly currentRevision: number | null = null,
  ) {
    super(`bulk_meeting_${reason}`);
  }
}

class BulkConflictDetected extends Error {
  constructor(
    message: string,
    readonly issues: ResultIssue[],
  ) {
    super(message);
  }
}

class BulkDeleteBlocked extends Error {
  constructor(
    message: string,
    readonly issues: ResultIssue[],
  ) {
    super(message);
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

async function staleBulkResult(input: {
  operation: BulkStaleOperation;
  meetingId: number;
  courseCode?: string | null;
  reason: "changed" | "missing";
  currentRevision: number | null;
  batchSize?: number;
}): Promise<ActionResult> {
  const actor = await latestMeetingActor(input.meetingId, input.reason, input.currentRevision);
  return stale(
    staleBulkMessage({
      operation: input.operation,
      kind: input.reason,
      courseCode: input.courseCode,
      actor,
      batchSize: input.batchSize,
    }),
    input.reason,
  );
}

/**
 * Check active-term scope and per-meeting `manage_routine` authorization for
 * every meeting ID in the batch. Caller must have already passed base
 * `actionActor("manage_routine")`.
 */
async function guardBatchMeetings(
  meetingIds: readonly number[],
  operation: BulkStaleOperation,
): Promise<ActionResult | null> {
  const sorted = [...new Set(meetingIds)].sort((a, b) => a - b);
  for (const meetingId of sorted) {
    const [exists] = await db
      .select({ id: meetings.id, teachingGroupId: meetings.teachingGroupId })
      .from(meetings)
      .where(eq(meetings.id, meetingId))
      .limit(1);
    if (!exists) {
      return staleBulkResult({
        operation,
        meetingId,
        reason: "missing",
        currentRevision: null,
        batchSize: sorted.length,
      });
    }
    if (!(await isInActiveTerm("meeting", meetingId))) {
      return { ...OUTSIDE_ACTIVE_TERM };
    }
    const scopedDenied = await guardAction("manage_routine", { kind: "meeting", meetingId });
    if (scopedDenied) return scopedDenied;
  }
  return null;
}

interface PlacedSlotCheck {
  /** Positive existing meeting id for moves, negative temporary id for copies. */
  key: number;
  courseCode: string;
  teachingGroupId: number;
  dayOfWeek: number;
  startMinutes: number;
  endMinutes: number;
  teacherIds: number[];
  roomIds: number[];
  batchIds: number[];
}

/**
 * Authoritative under-lock overlap verification against active-term meetings on
 * the affected target days, after meeting & room locks are acquired.
 * Prevents real concurrent PostgreSQL double-copy or bulk-move double-bookings.
 */
async function assertNoTargetDayOverlapsUnderLock(
  tx: Tx,
  termId: number,
  targetDays: readonly number[],
  excludeMeetingIds: ReadonlySet<number>,
  proposed: readonly PlacedSlotCheck[],
): Promise<void> {
  if (proposed.length === 0 || targetDays.length === 0) return;

  const activeGroups = await tx
    .select({ id: teachingGroups.id, courseCode: courses.code })
    .from(teachingGroups)
    .innerJoin(courses, eq(courses.id, teachingGroups.courseId))
    .where(eq(teachingGroups.termId, termId));
  const groupIds = activeGroups.map((g) => g.id);
  const courseByGroup = new Map(activeGroups.map((g) => [g.id, g.courseCode]));
  if (groupIds.length === 0) return;

  const existingRows = await tx
    .select({
      id: meetings.id,
      teachingGroupId: meetings.teachingGroupId,
      dayOfWeek: meetings.dayOfWeek,
      startMinutes: meetings.startMinutes,
      endMinutes: meetings.endMinutes,
    })
    .from(meetings)
    .where(
      and(
        inArray(meetings.teachingGroupId, groupIds),
        eq(meetings.status, "active"),
        inArray(meetings.dayOfWeek, [...new Set(targetDays)]),
      ),
    );

  const keptExisting = existingRows.filter((row) => !excludeMeetingIds.has(row.id));
  const existingIds = keptExisting.map((r) => r.id);
  const involvedGroupIds = [...new Set([...keptExisting.map((r) => r.teachingGroupId), ...proposed.map((p) => p.teachingGroupId)])];

  const [mtRows, mrRows, audienceRows] = await Promise.all([
    existingIds.length
      ? tx.select({ meetingId: meetingTeachers.meetingId, teacherId: meetingTeachers.teacherId }).from(meetingTeachers).where(inArray(meetingTeachers.meetingId, existingIds))
      : Promise.resolve([]),
    existingIds.length
      ? tx.select({ meetingId: meetingRooms.meetingId, roomId: meetingRooms.roomId }).from(meetingRooms).where(inArray(meetingRooms.meetingId, existingIds))
      : Promise.resolve([]),
    involvedGroupIds.length
      ? tx
          .select({ teachingGroupId: teachingGroupOfferings.teachingGroupId, batchId: courseOfferings.batchId })
          .from(teachingGroupOfferings)
          .innerJoin(courseOfferings, eq(courseOfferings.id, teachingGroupOfferings.offeringId))
          .where(inArray(teachingGroupOfferings.teachingGroupId, involvedGroupIds))
      : Promise.resolve([]),
  ]);

  const teachersByMeeting = new Map<number, number[]>();
  for (const row of mtRows) (teachersByMeeting.get(row.meetingId) ?? teachersByMeeting.set(row.meetingId, []).get(row.meetingId)!).push(row.teacherId);
  const roomsByMeeting = new Map<number, number[]>();
  for (const row of mrRows) (roomsByMeeting.get(row.meetingId) ?? roomsByMeeting.set(row.meetingId, []).get(row.meetingId)!).push(row.roomId);
  const batchesByGroup = new Map<number, number[]>();
  for (const row of audienceRows) (batchesByGroup.get(row.teachingGroupId) ?? batchesByGroup.set(row.teachingGroupId, []).get(row.teachingGroupId)!).push(row.batchId);

  const existingPlaced: PlacedSlotCheck[] = keptExisting.map((row) => ({
    key: row.id,
    courseCode: courseByGroup.get(row.teachingGroupId) ?? `Group #${row.teachingGroupId}`,
    teachingGroupId: row.teachingGroupId,
    dayOfWeek: row.dayOfWeek,
    startMinutes: row.startMinutes,
    endMinutes: row.endMinutes,
    teacherIds: teachersByMeeting.get(row.id) ?? [],
    roomIds: roomsByMeeting.get(row.id) ?? [],
    batchIds: batchesByGroup.get(row.teachingGroupId) ?? [],
  }));

  const proposedWithBatches: PlacedSlotCheck[] = proposed.map((p) => ({
    ...p,
    batchIds: p.batchIds.length ? p.batchIds : (batchesByGroup.get(p.teachingGroupId) ?? []),
  }));

  const issues: ResultIssue[] = [];
  const comparePair = (a: PlacedSlotCheck, b: PlacedSlotCheck) => {
    if (a.dayOfWeek !== b.dayOfWeek) return;
    if (!overlaps(a.startMinutes, a.endMinutes, b.startMinutes, b.endMinutes)) return;
    const dayName = DAY_NAMES[a.dayOfWeek] ?? `Day ${a.dayOfWeek}`;
    if (a.teachingGroupId === b.teachingGroupId) {
      issues.push({
        severity: "blocker",
        title: "Duplicate physical event for one teaching group",
        detail: `${a.courseCode} already has an overlapping class on ${dayName}. Reload the Routine builder to see the latest schedule.`,
      });
      return;
    }
    if (a.teacherIds.some((tid) => b.teacherIds.includes(tid))) {
      issues.push({
        severity: "blocker",
        title: "Teacher double-booked",
        detail: `${a.courseCode} overlaps ${b.courseCode} for the same teacher on ${dayName}. Reload to see the latest schedule.`,
      });
    }
    if (a.roomIds.some((rid) => b.roomIds.includes(rid))) {
      issues.push({
        severity: "blocker",
        title: "Room double-booked",
        detail: `${a.courseCode} overlaps ${b.courseCode} in the same room on ${dayName}. Reload to see the latest schedule.`,
      });
    }
    if (a.batchIds.some((bid) => b.batchIds.includes(bid))) {
      issues.push({
        severity: "blocker",
        title: "Student clash",
        detail: `${a.courseCode} overlaps ${b.courseCode} for the same batch on ${dayName}. Reload to see the latest schedule.`,
      });
    }
  };

  for (let i = 0; i < proposedWithBatches.length; i++) {
    for (let j = i + 1; j < proposedWithBatches.length; j++) {
      comparePair(proposedWithBatches[i], proposedWithBatches[j]);
    }
    for (const existing of existingPlaced) {
      comparePair(proposedWithBatches[i], existing);
    }
  }

  if (issues.length > 0) {
    throw new BulkConflictDetected(
      `${issues.length} blocking conflict(s) appeared while saving — no classes were changed. Reload and review the latest schedule.`,
      issues,
    );
  }
}

function validMinuteWindow(day: number, start: number, end: number): boolean {
  return (
    Number.isInteger(day) &&
    day >= 0 &&
    day <= 6 &&
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    end <= 24 * 60 &&
    end > start
  );
}

// ---------------------------------------------------------------------------
// 1. Copy day or batch pattern
// ---------------------------------------------------------------------------

export async function copyRoutinePatternAction(
  input: CopyRoutinePatternInput,
  context?: TermWriteContext,
): Promise<CopyRoutinePatternResult> {
  return withTermContext(() => copyRoutinePatternInTerm(input), context);
}

async function copyRoutinePatternInTerm(
  input: CopyRoutinePatternInput,
): Promise<CopyRoutinePatternResult> {
  const actor = await actionActor("manage_routine");
  if ("ok" in actor) return actor;

  if (!input || !Array.isArray(input.items) || input.items.length === 0) {
    return invalid("Select at least one class to copy.");
  }
  if (input.items.length > MAX_BULK_CLASSES) {
    return invalid(`Copy at most ${MAX_BULK_CLASSES} classes at once.`);
  }
  if (!Number.isInteger(input.sourceDay) || input.sourceDay < 0 || input.sourceDay > 6 || !Number.isInteger(input.targetDay) || input.targetDay < 0 || input.targetDay > 6) {
    return invalid("Choose valid source and target days.");
  }
  if (input.sourceDay === input.targetDay) {
    return invalid("Choose a target day different from the source day.");
  }

  const seenSourceIds = new Set<number>();
  const normalizedItems: CopyRoutinePatternItem[] = [];
  for (const item of input.items) {
    if (!Number.isSafeInteger(item.sourceMeetingId) || item.sourceMeetingId <= 0) {
      return invalid("One of the selected classes is invalid.");
    }
    if (seenSourceIds.has(item.sourceMeetingId)) {
      return invalid("Duplicate source class in copy batch.");
    }
    seenSourceIds.add(item.sourceMeetingId);
    const rev = parseExpectedRevision(item.expectedRevision);
    if (rev == null) {
      return stale(staleBulkMessage({ operation: "copy", kind: "invalid" }), "changed");
    }
    if (item.dayOfWeek !== input.targetDay || !validMinuteWindow(item.dayOfWeek, item.startMinutes, item.endMinutes)) {
      return invalid("Choose valid target times for every class being copied.");
    }
    normalizedItems.push({
      sourceMeetingId: item.sourceMeetingId,
      expectedRevision: rev,
      dayOfWeek: item.dayOfWeek,
      startMinutes: item.startMinutes,
      endMinutes: item.endMinutes,
    });
  }

  const guardFailure = await guardBatchMeetings(
    normalizedItems.map((i) => i.sourceMeetingId),
    "copy",
  );
  if (guardFailure) return guardFailure;

  const data = await getPortalData();
  const meetingById = new Map(data.meetings.map((m) => [m.id, m]));
  const teacherById = new Map(data.teachers.map((t) => [t.id, t]));
  const roomById = new Map(data.rooms.map((r) => [r.id, r]));

  // Fast stale check before conflict analysis.
  for (const item of normalizedItems) {
    const existing = meetingById.get(item.sourceMeetingId);
    if (!existing) {
      return staleBulkResult({
        operation: "copy",
        meetingId: item.sourceMeetingId,
        reason: "missing",
        currentRevision: null,
        batchSize: normalizedItems.length,
      });
    }
    const loadedRev = data.meetingRevisions[item.sourceMeetingId];
    if (loadedRev !== item.expectedRevision) {
      return staleBulkResult({
        operation: "copy",
        meetingId: item.sourceMeetingId,
        courseCode: existing.courseCode,
        reason: "changed",
        currentRevision: loadedRev ?? null,
        batchSize: normalizedItems.length,
      });
    }
    if (existing.teachers.length === 0) {
      return invalid(`${existing.courseCode} has no assigned teacher. Assign a teacher before copying.`);
    }
    const inactive = existing.teachers
      .map((t) => teacherById.get(t.id))
      .filter((t): t is NonNullable<typeof t> => Boolean(t && t.status === "inactive"));
    if (inactive.length > 0) {
      return invalid(`${inactive.map((t) => t.shortCode).join(", ")} ${inactive.length === 1 ? "is" : "are"} inactive. Reactivate or reassign before copying ${existing.courseCode}.`);
    }
    if (existing.rooms.length === 0) {
      return invalid(`${existing.courseCode} has no reserved room. Assign a room before copying.`);
    }
    if (existing.rooms.some((r) => !roomById.get(r.id)?.isActive)) {
      return invalid(`${existing.courseCode} uses an inactive room. Replace the room before copying.`);
    }
  }

  // Combined conflict analysis over all copied candidates together.
  const candidateViews: MeetingView[] = normalizedItems.map((item, index) => {
    const src = meetingById.get(item.sourceMeetingId)!;
    return {
      ...src,
      id: -(index + 1),
      dayOfWeek: item.dayOfWeek,
      startMinutes: item.startMinutes,
      endMinutes: item.endMinutes,
      isException: false,
      exceptionNote: null,
      customTimeLabel: null,
      highlightColor: null,
    };
  });

  const issues = analyzeSchedule({
    meetings: [...data.meetings, ...candidateViews],
    externals: data.externals,
    breaks: data.breaks,
    grid: data.timeGrid,
    maintenance: data.maintenance,
    windows: data.windows,
  }).filter((issue) => issue.meetingIds.some((id) => id < 0));

  const blockers = issues.filter((i) => i.severity === "blocker");
  if (blockers.length > 0) {
    return conflicted(
      `${blockers.length} blocking conflict(s) — copy rejected, no classes were added.`,
      issues,
    );
  }

  let created: Array<{ meetingId: number; revision: number; courseCode: string }> = [];
  let roomFailure: ActionResult | null;
  try {
    roomFailure = await roomAssignmentGuard(async () => {
      created = await db.transaction(async (tx) => {
        const sortedIds = [...seenSourceIds].sort((a, b) => a - b);
        const lockedSources = await tx
          .select()
          .from(meetings)
          .where(inArray(meetings.id, sortedIds))
          .orderBy(asc(meetings.id))
          .for("update");
        const lockedById = new Map(lockedSources.map((row) => [row.id, row]));

        for (const item of normalizedItems) {
          const current = lockedById.get(item.sourceMeetingId);
          const courseCode = meetingById.get(item.sourceMeetingId)?.courseCode ?? null;
          if (!current) {
            throw new BulkMeetingChanged(item.sourceMeetingId, courseCode, "missing", null);
          }
          if (current.revision !== item.expectedRevision) {
            throw new BulkMeetingChanged(item.sourceMeetingId, courseCode, "changed", current.revision);
          }
        }

        const [srcTeachers, srcRooms] = await Promise.all([
          tx.select().from(meetingTeachers).where(inArray(meetingTeachers.meetingId, sortedIds)),
          tx.select().from(meetingRooms).where(inArray(meetingRooms.meetingId, sortedIds)),
        ]);

        const allTeacherIds = [...new Set(srcTeachers.map((r) => r.teacherId))];
        const freshTeachers = allTeacherIds.length
          ? await tx.select({ id: teachers.id, status: teachers.status, shortCode: teachers.shortCode }).from(teachers).where(inArray(teachers.id, allTeacherIds))
          : [];
        const freshTeacherById = new Map(freshTeachers.map((t) => [t.id, t]));

        const allRoomIds = [...new Set(srcRooms.map((r) => r.roomId))].sort((a, b) => a - b);
        await lockRooms(tx, allRoomIds);

        const proposedForLockCheck: PlacedSlotCheck[] = [];
        const copySpecs: Array<{
          item: CopyRoutinePatternItem;
          source: (typeof lockedSources)[number];
          courseCode: string;
          tRows: Array<{ teacherId: number; role: string }>;
          rRows: Array<{ roomId: number; roomRole: string }>;
        }> = [];

        for (let idx = 0; idx < normalizedItems.length; idx++) {
          const item = normalizedItems[idx];
          const source = lockedById.get(item.sourceMeetingId)!;
          const courseCode = meetingById.get(item.sourceMeetingId)!.courseCode;
          const tRows = srcTeachers
            .filter((r) => r.meetingId === item.sourceMeetingId)
            .map((r) => ({ teacherId: r.teacherId, role: r.role }));
          const rRows = srcRooms
            .filter((r) => r.meetingId === item.sourceMeetingId)
            .map((r) => ({ roomId: r.roomId, roomRole: r.roomRole }));

          if (tRows.length === 0 || tRows.some((t) => !freshTeacherById.get(t.teacherId) || freshTeacherById.get(t.teacherId)!.status === "inactive")) {
            throw new BulkConflictDetected(
              `Teacher assignment changed for ${courseCode} — copy rejected, no classes were added.`,
              [{ severity: "blocker", title: "Inactive or missing teacher", detail: `Reload and check teachers on ${courseCode}.` }],
            );
          }
          const itemRoomIds = rRows.map((r) => r.roomId);
          await validateRoomAssignment(tx, source.teachingGroupId, itemRoomIds);
          await assertGroupMaintenanceClear(tx, source.teachingGroupId, itemRoomIds, {
            dayOfWeek: item.dayOfWeek,
            startMinutes: item.startMinutes,
            endMinutes: item.endMinutes,
          });

          proposedForLockCheck.push({
            key: -(idx + 1),
            courseCode,
            teachingGroupId: source.teachingGroupId,
            dayOfWeek: item.dayOfWeek,
            startMinutes: item.startMinutes,
            endMinutes: item.endMinutes,
            teacherIds: tRows.map((t) => t.teacherId),
            roomIds: itemRoomIds,
            batchIds: [],
          });
          copySpecs.push({ item, source, courseCode, tRows, rRows });
        }

        await assertNoTargetDayOverlapsUnderLock(
          tx,
          data.term.id,
          [input.targetDay],
          new Set<number>(),
          proposedForLockCheck,
        );

        const inserted: Array<{ meetingId: number; revision: number; courseCode: string }> = [];
        for (const spec of copySpecs) {
          const [createdRow] = await tx
            .insert(meetings)
            .values({
              teachingGroupId: spec.source.teachingGroupId,
              dayOfWeek: spec.item.dayOfWeek,
              startMinutes: spec.item.startMinutes,
              endMinutes: spec.item.endMinutes,
              isException: false,
              exceptionNote: null,
              customTimeLabel: null,
              highlightColor: null,
            })
            .returning();
          await tx
            .insert(meetingTeachers)
            .values(spec.tRows.map((t) => ({ meetingId: createdRow.id, teacherId: t.teacherId, role: t.role })));
          await tx
            .insert(meetingRooms)
            .values(spec.rRows.map((r) => ({ meetingId: createdRow.id, roomId: r.roomId, roomRole: r.roomRole })));

          await tx.insert(auditEvents).values({
            actor: actor.displayName,
            actorUserId: actor.id,
            actorDisplayName: actor.displayName,
            actorKind: "user",
            action: "meeting.copy",
            entity: "meeting",
            entityId: createdRow.id,
            before: null,
            after: {
              groupId: spec.source.teachingGroupId,
              dayOfWeek: spec.item.dayOfWeek,
              startMinutes: spec.item.startMinutes,
              endMinutes: spec.item.endMinutes,
              teacherIds: spec.tRows.map((t) => t.teacherId),
              roomIds: spec.rRows.map((r) => r.roomId),
              revision: createdRow.revision,
            },
            detail: {
              copiedFromMeetingId: spec.source.id,
              sourceDay: input.sourceDay,
              targetDay: input.targetDay,
            },
          });

          inserted.push({
            meetingId: createdRow.id,
            revision: createdRow.revision,
            courseCode: spec.courseCode,
          });
        }

        await retainAssignedRooms(tx, actor, allRoomIds, `copied pattern (${inserted.length} classes)`);

        await tx.insert(auditEvents).values({
          actor: actor.displayName,
          actorUserId: actor.id,
          actorDisplayName: actor.displayName,
          actorKind: "user",
          action: "meeting.copy_pattern",
          entity: "academic_term",
          entityId: data.term.id,
          before: null,
          after: {
            count: inserted.length,
            sourceDay: input.sourceDay,
            targetDay: input.targetDay,
            createdMeetingIds: inserted.map((i) => i.meetingId),
          },
          detail: {
            scopeLabel: input.scopeLabel?.trim() || null,
            sourceMeetingIds: normalizedItems.map((i) => i.sourceMeetingId),
          },
        });

        return inserted;
      });
    });
  } catch (error) {
    if (error instanceof BulkMeetingChanged) {
      return staleBulkResult({
        operation: "copy",
        meetingId: error.meetingId,
        courseCode: error.courseCode,
        reason: error.reason,
        currentRevision: error.currentRevision,
        batchSize: normalizedItems.length,
      });
    }
    if (error instanceof BulkConflictDetected) {
      return conflicted(error.message, error.issues);
    }
    throw error;
  }

  if (roomFailure) return roomFailure;
  revalidatePath("/", "layout");
  const n = created.length;
  return {
    ...succeeded(
      `Copied ${n} class${n === 1 ? "" : "es"} from ${DAY_NAMES[input.sourceDay]} to ${DAY_NAMES[input.targetDay]}.`,
      { issues },
    ),
    created,
  };
}

// ---------------------------------------------------------------------------
// 2. Bulk move meetings (and Undo bulk move)
// ---------------------------------------------------------------------------

export async function bulkMoveMeetingsAction(
  input: BulkMoveMeetingsInput,
  context?: TermWriteContext,
): Promise<ActionResult> {
  return withTermContext(() => bulkMoveMeetingsInTerm(input), context);
}

async function bulkMoveMeetingsInTerm(input: BulkMoveMeetingsInput): Promise<ActionResult> {
  const actor = await actionActor("manage_routine");
  if ("ok" in actor) return actor;

  const intent = input?.intent === "undo" ? "undo" : "move";
  const staleOp: BulkStaleOperation = intent === "undo" ? "undo_move" : "move";

  if (!input || !Array.isArray(input.items) || input.items.length === 0) {
    return invalid("Select at least one class to move.");
  }
  if (input.items.length > MAX_BULK_CLASSES) {
    return invalid(`Move at most ${MAX_BULK_CLASSES} classes at once.`);
  }

  const seenIds = new Set<number>();
  const normalizedItems: BulkMoveItem[] = [];
  for (const item of input.items) {
    if (!Number.isSafeInteger(item.meetingId) || item.meetingId <= 0) {
      return invalid("One of the selected classes is invalid.");
    }
    if (seenIds.has(item.meetingId)) {
      return invalid("Duplicate class in bulk move request.");
    }
    seenIds.add(item.meetingId);
    const rev = parseExpectedRevision(item.expectedRevision);
    if (rev == null) {
      return stale(staleBulkMessage({ operation: staleOp, kind: "invalid" }), "changed");
    }
    if (!validMinuteWindow(item.dayOfWeek, item.startMinutes, item.endMinutes)) {
      return invalid("Choose valid target days and exact times for every selected class.");
    }
    normalizedItems.push({
      meetingId: item.meetingId,
      expectedRevision: rev,
      dayOfWeek: item.dayOfWeek,
      startMinutes: item.startMinutes,
      endMinutes: item.endMinutes,
    });
  }

  const guardFailure = await guardBatchMeetings(
    normalizedItems.map((i) => i.meetingId),
    staleOp,
  );
  if (guardFailure) return guardFailure;

  const data = await getPortalData();
  const meetingById = new Map(data.meetings.map((m) => [m.id, m]));

  // Fast stale check before conflict analysis.
  for (const item of normalizedItems) {
    const existing = meetingById.get(item.meetingId);
    if (!existing) {
      return staleBulkResult({
        operation: staleOp,
        meetingId: item.meetingId,
        reason: "missing",
        currentRevision: null,
        batchSize: normalizedItems.length,
      });
    }
    const loadedRev = data.meetingRevisions[item.meetingId];
    if (loadedRev !== item.expectedRevision) {
      return staleBulkResult({
        operation: staleOp,
        meetingId: item.meetingId,
        courseCode: existing.courseCode,
        reason: "changed",
        currentRevision: loadedRev ?? null,
        batchSize: normalizedItems.length,
      });
    }
  }

  // Combined conflict analysis over all moved meetings simultaneously.
  const movedViews: MeetingView[] = normalizedItems.map((item) => ({
    ...meetingById.get(item.meetingId)!,
    dayOfWeek: item.dayOfWeek,
    startMinutes: item.startMinutes,
    endMinutes: item.endMinutes,
  }));

  const issues = analyzeSchedule({
    meetings: [...data.meetings.filter((m) => !seenIds.has(m.id)), ...movedViews],
    externals: data.externals,
    breaks: data.breaks,
    grid: data.timeGrid,
    maintenance: data.maintenance,
    windows: data.windows,
  }).filter((issue) => issue.meetingIds.some((id) => seenIds.has(id)));

  const blockers = issues.filter((i) => i.severity === "blocker");
  if (blockers.length > 0) {
    return conflicted(
      `${blockers.length} blocking conflict(s) — move rejected, original placements kept.`,
      issues,
    );
  }

  let roomFailure: ActionResult | null;
  try {
    roomFailure = await roomAssignmentGuard(async () => {
      await db.transaction(async (tx) => {
        const sortedIds = [...seenIds].sort((a, b) => a - b);
        const lockedRows = await tx
          .select()
          .from(meetings)
          .where(inArray(meetings.id, sortedIds))
          .orderBy(asc(meetings.id))
          .for("update");
        const lockedById = new Map(lockedRows.map((row) => [row.id, row]));

        for (const item of normalizedItems) {
          const current = lockedById.get(item.meetingId);
          const courseCode = meetingById.get(item.meetingId)?.courseCode ?? null;
          if (!current) {
            throw new BulkMeetingChanged(item.meetingId, courseCode, "missing", null);
          }
          if (current.revision !== item.expectedRevision) {
            throw new BulkMeetingChanged(item.meetingId, courseCode, "changed", current.revision);
          }
        }

        const [assignedTeachers, assignedRooms] = await Promise.all([
          tx.select({ meetingId: meetingTeachers.meetingId, teacherId: meetingTeachers.teacherId }).from(meetingTeachers).where(inArray(meetingTeachers.meetingId, sortedIds)),
          tx.select({ meetingId: meetingRooms.meetingId, roomId: meetingRooms.roomId }).from(meetingRooms).where(inArray(meetingRooms.meetingId, sortedIds)),
        ]);

        const allRoomIds = [...new Set(assignedRooms.map((r) => r.roomId))].sort((a, b) => a - b);
        await lockRooms(tx, allRoomIds);
        await assertActiveRooms(tx, allRoomIds);

        for (const item of normalizedItems) {
          await assertMeetingMaintenanceClear(tx, item.meetingId, {
            dayOfWeek: item.dayOfWeek,
            startMinutes: item.startMinutes,
            endMinutes: item.endMinutes,
          });
        }

        const proposedForLockCheck: PlacedSlotCheck[] = normalizedItems.map((item) => {
          const current = lockedById.get(item.meetingId)!;
          return {
            key: item.meetingId,
            courseCode: meetingById.get(item.meetingId)!.courseCode,
            teachingGroupId: current.teachingGroupId,
            dayOfWeek: item.dayOfWeek,
            startMinutes: item.startMinutes,
            endMinutes: item.endMinutes,
            teacherIds: assignedTeachers.filter((t) => t.meetingId === item.meetingId).map((t) => t.teacherId),
            roomIds: assignedRooms.filter((r) => r.meetingId === item.meetingId).map((r) => r.roomId),
            batchIds: [],
          };
        });

        await assertNoTargetDayOverlapsUnderLock(
          tx,
          data.term.id,
          normalizedItems.map((i) => i.dayOfWeek),
          seenIds,
          proposedForLockCheck,
        );

        const summaryBefore: Array<Record<string, number>> = [];
        const summaryAfter: Array<Record<string, number>> = [];

        for (const item of normalizedItems) {
          const current = lockedById.get(item.meetingId)!;
          const [updatedRow] = await tx
            .update(meetings)
            .set({
              dayOfWeek: item.dayOfWeek,
              startMinutes: item.startMinutes,
              endMinutes: item.endMinutes,
              revision: sql`${meetings.revision} + 1`,
            })
            .where(and(eq(meetings.id, item.meetingId), eq(meetings.revision, item.expectedRevision)))
            .returning({ revision: meetings.revision });

          if (!updatedRow) {
            const courseCode = meetingById.get(item.meetingId)?.courseCode ?? null;
            throw new BulkMeetingChanged(item.meetingId, courseCode, "changed", null);
          }

          const beforeEntry = {
            meetingId: item.meetingId,
            dayOfWeek: current.dayOfWeek,
            startMinutes: current.startMinutes,
            endMinutes: current.endMinutes,
            revision: current.revision,
          };
          const afterEntry = {
            meetingId: item.meetingId,
            dayOfWeek: item.dayOfWeek,
            startMinutes: item.startMinutes,
            endMinutes: item.endMinutes,
            revision: updatedRow.revision,
          };
          summaryBefore.push(beforeEntry);
          summaryAfter.push(afterEntry);

          // Uses action "meeting.move" with after.revision so RB-02B latestMeetingActor
          // attributes subsequent single-class edits accurately.
          await tx.insert(auditEvents).values({
            actor: actor.displayName,
            actorUserId: actor.id,
            actorDisplayName: actor.displayName,
            actorKind: "user",
            action: "meeting.move",
            entity: "meeting",
            entityId: item.meetingId,
            before: {
              dayOfWeek: current.dayOfWeek,
              startMinutes: current.startMinutes,
              endMinutes: current.endMinutes,
              revision: current.revision,
            },
            after: {
              dayOfWeek: item.dayOfWeek,
              startMinutes: item.startMinutes,
              endMinutes: item.endMinutes,
              revision: updatedRow.revision,
            },
            detail: { bulkMove: true, intent, batchSize: normalizedItems.length },
          });
        }

        await tx.insert(auditEvents).values({
          actor: actor.displayName,
          actorUserId: actor.id,
          actorDisplayName: actor.displayName,
          actorKind: "user",
          action: "meeting.bulk_move",
          entity: "academic_term",
          entityId: data.term.id,
          before: summaryBefore,
          after: summaryAfter,
          detail: { intent, count: normalizedItems.length },
        });
      });
    });
  } catch (error) {
    if (error instanceof BulkMeetingChanged) {
      return staleBulkResult({
        operation: staleOp,
        meetingId: error.meetingId,
        courseCode: error.courseCode,
        reason: error.reason,
        currentRevision: error.currentRevision,
        batchSize: normalizedItems.length,
      });
    }
    if (error instanceof BulkConflictDetected) {
      return conflicted(error.message, error.issues);
    }
    throw error;
  }

  if (roomFailure) return roomFailure;
  revalidatePath("/", "layout");
  const n = normalizedItems.length;
  const targetDays = [...new Set(normalizedItems.map((i) => i.dayOfWeek))];
  const message =
    intent === "undo"
      ? `Restored ${n} class${n === 1 ? "" : "es"} to their previous times.`
      : targetDays.length === 1
        ? `Moved ${n} class${n === 1 ? "" : "es"} on ${DAY_NAMES[targetDays[0]]}.`
        : `Moved ${n} class${n === 1 ? "" : "es"}.`;
  return succeeded(message, { issues });
}

// ---------------------------------------------------------------------------
// 3. Atomic Undo of copied classes
// ---------------------------------------------------------------------------

export async function undoCopiedMeetingsAction(
  input: UndoCopiedMeetingsInput,
  context?: TermWriteContext,
): Promise<ActionResult> {
  return withTermContext(() => undoCopiedMeetingsInTerm(input), context);
}

async function undoCopiedMeetingsInTerm(input: UndoCopiedMeetingsInput): Promise<ActionResult> {
  const actor = await actionActor("manage_routine");
  if ("ok" in actor) return actor;

  if (!input || !Array.isArray(input.items) || input.items.length === 0) {
    return invalid("Nothing to undo.");
  }
  if (input.items.length > MAX_BULK_CLASSES) {
    return invalid(`Undo at most ${MAX_BULK_CLASSES} classes at once.`);
  }

  const seenIds = new Set<number>();
  const normalizedItems: Array<{ meetingId: number; expectedRevision: number }> = [];
  for (const item of input.items) {
    if (!Number.isSafeInteger(item.meetingId) || item.meetingId <= 0 || seenIds.has(item.meetingId)) {
      return invalid("Invalid class list for undo.");
    }
    seenIds.add(item.meetingId);
    const rev = parseExpectedRevision(item.expectedRevision);
    if (rev == null) {
      return stale(staleBulkMessage({ operation: "undo_copy", kind: "invalid" }), "changed");
    }
    normalizedItems.push({ meetingId: item.meetingId, expectedRevision: rev });
  }

  const guardFailure = await guardBatchMeetings(
    normalizedItems.map((i) => i.meetingId),
    "undo_copy",
  );
  if (guardFailure) return guardFailure;

  const data = await getPortalData();
  const courseByMeetingId = new Map(data.meetings.map((m) => [m.id, m.courseCode]));

  try {
    await db.transaction(async (tx) => {
      const sortedIds = [...seenIds].sort((a, b) => a - b);
      const lockedRows = await tx
        .select()
        .from(meetings)
        .where(inArray(meetings.id, sortedIds))
        .orderBy(asc(meetings.id))
        .for("update");
      const lockedById = new Map(lockedRows.map((row) => [row.id, row]));

      for (const item of normalizedItems) {
        const current = lockedById.get(item.meetingId);
        const courseCode = courseByMeetingId.get(item.meetingId) ?? null;
        if (!current) {
          throw new BulkMeetingChanged(item.meetingId, courseCode, "missing", null);
        }
        if (current.revision !== item.expectedRevision) {
          throw new BulkMeetingChanged(item.meetingId, courseCode, "changed", current.revision);
        }
      }

      const referencedRooms = await tx
        .select({ roomId: meetingRooms.roomId })
        .from(meetingRooms)
        .where(inArray(meetingRooms.meetingId, sortedIds));
      await lockRooms(tx, referencedRooms.map((r) => r.roomId));

      // BUG-27 guard: refuse undo if attendance was recorded on any copied class.
      const sessions = await tx
        .select({ meetingId: attendanceSessions.meetingId, classDate: attendanceSessions.classDate })
        .from(attendanceSessions)
        .where(inArray(attendanceSessions.meetingId, sortedIds))
        .orderBy(attendanceSessions.classDate);
      if (sessions.length > 0) {
        const dates = [...new Set(sessions.map((s) => s.classDate))];
        const listed = dates.slice(0, 5).map(fmtDate).join(", ") + (dates.length > 5 ? ` and ${dates.length - 5} more` : "");
        throw new BulkDeleteBlocked(
          "Copied classes cannot be undone because attendance was already recorded against one of them. All copied classes were kept.",
          [{
            severity: "blocker",
            title: "Attendance recorded",
            detail: `Attendance was taken on ${listed}. Keep the classes or remove unaffected ones individually.`,
          }],
        );
      }

      await tx.delete(meetingTeachers).where(inArray(meetingTeachers.meetingId, sortedIds));
      await tx.delete(meetingRooms).where(inArray(meetingRooms.meetingId, sortedIds));

      for (const item of normalizedItems) {
        const previous = lockedById.get(item.meetingId)!;
        const deleted = await tx
          .delete(meetings)
          .where(and(eq(meetings.id, item.meetingId), eq(meetings.revision, item.expectedRevision)))
          .returning({ id: meetings.id });
        if (deleted.length !== 1) {
          throw new BulkMeetingChanged(item.meetingId, courseByMeetingId.get(item.meetingId) ?? null, "changed", null);
        }
        await tx.insert(auditEvents).values({
          actor: actor.displayName,
          actorUserId: actor.id,
          actorDisplayName: actor.displayName,
          actorKind: "user",
          action: "meeting.delete",
          entity: "meeting",
          entityId: item.meetingId,
          before: previous,
          after: null,
          detail: { undoCopy: true, batchSize: normalizedItems.length },
        });
      }

      await tx.insert(auditEvents).values({
        actor: actor.displayName,
        actorUserId: actor.id,
        actorDisplayName: actor.displayName,
        actorKind: "user",
        action: "meeting.copy_undo",
        entity: "academic_term",
        entityId: data.term.id,
        before: { meetingIds: sortedIds },
        after: null,
        detail: { count: sortedIds.length },
      });
    });
  } catch (error) {
    if (error instanceof BulkMeetingChanged) {
      return staleBulkResult({
        operation: "undo_copy",
        meetingId: error.meetingId,
        courseCode: error.courseCode,
        reason: error.reason,
        currentRevision: error.currentRevision,
        batchSize: normalizedItems.length,
      });
    }
    if (error instanceof BulkDeleteBlocked) {
      return conflicted(error.message, error.issues);
    }
    if (isForeignKeyViolation(error)) {
      return conflicted(
        "Copied classes cannot be undone because another record started using one of them.",
        [{ severity: "blocker", title: "In use", detail: "Reload the Routine builder to see what changed." }],
      );
    }
    throw error;
  }

  revalidatePath("/", "layout");
  const n = normalizedItems.length;
  return succeeded(`Removed ${n} copied class${n === 1 ? "" : "es"} from the working draft.`);
}
