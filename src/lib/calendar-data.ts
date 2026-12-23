import { and, asc, desc, eq, inArray, lt, ne, or } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, databaseReadBatch } from "@/db";
import {
  academicTerms,
  attendanceSessions,
  auditEvents,
  batches,
  classChanges,
  courseOfferings,
  courses,
  meetingRooms,
  meetings,
  meetingTeachers,
  scheduleVersions,
  teachers,
  teachingGroupOfferings,
  teachingGroups,
  termCalendarEntries,
  termCalendars,
  termRollovers,
  workloadAllocations,
} from "@/db/schema";
import { authorize, getOptionalActor, hasCapability, type Actor } from "./auth";
import type { RoutineSource } from "./attendance-schedule";
import { buildCopyProposal, chooseDefaultCopySource, type CopySourceTerm } from "./calendar-copy";
import {
  computeExpectedClassCounts,
  filterExpectedRows,
  parseExpectedFilters,
  summarizeExpectedTotals,
  type ExpectedChangeInput,
  type ExpectedGroupInput,
  type ExpectedSlot,
} from "./calendar-expected";
import type { CalendarEntry, TeachingRange } from "./calendar-records";
import { calendarInteger, readTermCalendar } from "./calendar-store";
import { cohortName } from "./offering-records";
import { isPublishedSnapshot } from "./public-routine";

/** Calendar facts apply across the term, so only a global (university-wide) assignment may edit. */
export const calendarEditor = (actor: Actor) => hasCapability(actor, "manage_terms", null);

/** Editor-only pages: sign in first, then require global term management. */
export async function requireCalendarEditor(next: string) {
  const actor = await getOptionalActor();
  if (!actor) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (!calendarEditor(actor)) redirect("/forbidden");
  return actor;
}

/** Every internal viewer can read and print a term calendar; `canEdit` gates controls. */
export async function getTermCalendar(termValue: string) {
  const actor = await authorize("view_internal_portal");
  const termId = calendarInteger(termValue);
  if (!termId) return null;
  const view = await readTermCalendar(db, termId);
  if (!view) return null;
  const editor = calendarEditor(actor);
  return { ...view, editor, canEdit: editor && view.editable };
}

/** Loads source terms and editable copy proposal for `/terms/[id]/calendar/copy` (D-4). */
export async function getCalendarCopyData(termValue: string, requestedSource?: string | null) {
  const actor = await authorize("view_internal_portal");
  if (!calendarEditor(actor)) return null;
  const termId = calendarInteger(termValue);
  if (!termId) return null;
  const target = await readTermCalendar(db, termId);
  if (!target) return null;

  const [allTerms, allCalendars, entryTermRows, rolloverRows] = await databaseReadBatch([
    () => db.select({ id: academicTerms.id, name: academicTerms.name, status: academicTerms.status, startDate: academicTerms.startDate, endDate: academicTerms.endDate }).from(academicTerms).orderBy(desc(academicTerms.startDate), desc(academicTerms.id)),
    () => db.select({ termId: termCalendars.termId, teachingStart: termCalendars.teachingStart, teachingEnd: termCalendars.teachingEnd }).from(termCalendars),
    () => db.select({ termId: termCalendarEntries.termId }).from(termCalendarEntries),
    () => db.select({ sourceTermId: termRollovers.sourceTermId }).from(termRollovers).where(eq(termRollovers.targetTermId, termId)),
  ]);

  const countByTerm = new Map<number, number>();
  for (const row of entryTermRows) countByTerm.set(row.termId, (countByTerm.get(row.termId) ?? 0) + 1);
  const calByTerm = new Map(allCalendars.map((c) => [c.termId, c]));

  const sources: CopySourceTerm[] = [];
  for (const t of allTerms) {
    if (t.id === termId) continue;
    const cal = calByTerm.get(t.id);
    const entryCount = countByTerm.get(t.id) ?? 0;
    const hasTeaching = !!(cal?.teachingStart && cal.teachingEnd);
    if (!hasTeaching && entryCount === 0) continue;
    sources.push({ id: t.id, name: t.name, status: t.status, startDate: t.startDate, endDate: t.endDate, hasTeaching, entryCount });
  }

  const rolloverSourceId = rolloverRows[0]?.sourceTermId ?? null;
  const requestedId = requestedSource ? calendarInteger(requestedSource) : null;
  const selectedSource = (requestedId ? sources.find((s) => s.id === requestedId) : null)
    ?? chooseDefaultCopySource(target.term, sources, rolloverSourceId);

  const sourceCalendar = selectedSource ? await readTermCalendar(db, selectedSource.id) : null;
  const proposal = sourceCalendar ? buildCopyProposal(sourceCalendar.entries, target.term, target.entries) : null;

  return {
    target,
    canEdit: target.editable,
    sources,
    rolloverSourceId,
    selectedSource,
    sourceCalendar,
    proposal,
  };
}

/**
 * Loads one consistent expected class counts projection for any term (draft, active, completed).
 * Uses zero student PII and zero private teacher contacts. Shared by screen, CSV and A4 print (D-5, D-6).
 */
export async function loadExpectedClassCounts(termId: number, search: Record<string, string | string[] | undefined>) {
  const calendar = await readTermCalendar(db, termId);
  if (!calendar) return null;

  const [termRows, versionRows, groupRows, offeringLinks, meetingRows, mtRows, allocRows, changeRows, sessionRows, roomRows] = await databaseReadBatch([
    () => db.select({ effectiveFrom: academicTerms.effectiveFrom }).from(academicTerms).where(eq(academicTerms.id, termId)).limit(1),
    () => db.select({ versionNumber: scheduleVersions.versionNumber, effectiveFrom: scheduleVersions.effectiveFrom, effectiveTo: scheduleVersions.effectiveTo, snapshot: scheduleVersions.snapshot })
      .from(scheduleVersions).where(and(eq(scheduleVersions.termId, termId), eq(scheduleVersions.state, "published"))).orderBy(desc(scheduleVersions.versionNumber)).limit(1),
    () => db.select({
      id: teachingGroups.id,
      courseCode: courses.code,
      courseTitle: courses.title,
      courseType: courses.courseType,
      externalAudienceLabel: teachingGroups.externalAudienceLabel,
    }).from(teachingGroups).innerJoin(courses, eq(courses.id, teachingGroups.courseId)).where(eq(teachingGroups.termId, termId)).orderBy(asc(courses.code), asc(teachingGroups.id)),
    () => db.select({
      groupId: teachingGroupOfferings.teachingGroupId,
      stream: batches.stream,
      label: batches.label,
      batchId: batches.id,
    }).from(teachingGroupOfferings)
      .innerJoin(teachingGroups, eq(teachingGroups.id, teachingGroupOfferings.teachingGroupId))
      .innerJoin(courseOfferings, eq(courseOfferings.id, teachingGroupOfferings.offeringId))
      .innerJoin(batches, eq(batches.id, courseOfferings.batchId))
      .where(and(eq(teachingGroups.termId, termId), eq(courseOfferings.termId, termId)))
      .orderBy(asc(batches.stream), asc(batches.sortOrder), asc(batches.label)),
    () => db.select({
      id: meetings.id,
      teachingGroupId: meetings.teachingGroupId,
      dayOfWeek: meetings.dayOfWeek,
      startMinutes: meetings.startMinutes,
      endMinutes: meetings.endMinutes,
      effectiveFrom: meetings.effectiveFrom,
      effectiveTo: meetings.effectiveTo,
    }).from(meetings).innerJoin(teachingGroups, eq(teachingGroups.id, meetings.teachingGroupId)).where(eq(teachingGroups.termId, termId)).orderBy(asc(meetings.id)),
    () => db.select({
      groupId: meetings.teachingGroupId,
      meetingId: meetingTeachers.meetingId,
      teacherId: meetingTeachers.teacherId,
      shortCode: teachers.shortCode,
    }).from(meetingTeachers)
      .innerJoin(meetings, eq(meetings.id, meetingTeachers.meetingId))
      .innerJoin(teachingGroups, eq(teachingGroups.id, meetings.teachingGroupId))
      .innerJoin(teachers, eq(teachers.id, meetingTeachers.teacherId))
      .where(eq(teachingGroups.termId, termId)),
    () => db.select({
      groupId: workloadAllocations.teachingGroupId,
      shortCode: teachers.shortCode,
    }).from(workloadAllocations)
      .innerJoin(teachingGroups, eq(teachingGroups.id, workloadAllocations.teachingGroupId))
      .innerJoin(teachers, eq(teachers.id, workloadAllocations.teacherId))
      .where(eq(teachingGroups.termId, termId)),
    () => db.select({
      id: classChanges.id,
      kind: classChanges.kind,
      status: classChanges.status,
      classDate: classChanges.classDate,
      teachingGroupId: classChanges.teachingGroupId,
      meetingId: classChanges.meetingId,
      startMinutes: classChanges.startMinutes,
      endMinutes: classChanges.endMinutes,
      routineCopy: classChanges.routineCopy,
    }).from(classChanges).where(and(eq(classChanges.termId, termId), eq(classChanges.status, "active"))),
    () => db.select({
      id: attendanceSessions.id,
      teachingGroupId: attendanceSessions.teachingGroupId,
      status: attendanceSessions.status,
    }).from(attendanceSessions).where(and(eq(attendanceSessions.termId, termId), ne(attendanceSessions.status, "voided"))),
    () => db.select({ meetingId: meetingRooms.meetingId, roomId: meetingRooms.roomId }).from(meetingRooms)
      .innerJoin(meetings, eq(meetings.id, meetingRooms.meetingId))
      .innerJoin(teachingGroups, eq(teachingGroups.id, meetings.teachingGroupId))
      .where(eq(teachingGroups.termId, termId)),
  ]);

  const pub = versionRows[0];
  const pubSnap = pub && isPublishedSnapshot(pub.snapshot) && pub.snapshot.term.id === termId ? pub.snapshot : null;

  const draftDates: Record<number, { effectiveFrom: string | null; effectiveTo: string | null }> = {};
  const draftSlots: ExpectedSlot[] = meetingRows.map((m) => {
    if (m.effectiveFrom || m.effectiveTo) {
      draftDates[m.id] = { effectiveFrom: m.effectiveFrom ?? null, effectiveTo: m.effectiveTo ?? null };
    }
    return { id: m.id, teachingGroupId: m.teachingGroupId, dayOfWeek: m.dayOfWeek, startMinutes: m.startMinutes, endMinutes: m.endMinutes,
      roomIds: roomRows.filter((row) => row.meetingId === m.id).map((row) => row.roomId), teacherIds: mtRows.filter((row) => row.meetingId === m.id).map((row) => row.teacherId) };
  });

  const publishedSlots: ExpectedSlot[] | null = pubSnap
    ? pubSnap.meetings.map((m) => ({
        id: m.id,
        teachingGroupId: m.teachingGroupId,
        dayOfWeek: m.dayOfWeek,
        startMinutes: m.startMinutes,
        endMinutes: m.endMinutes,
        roomIds: m.rooms.map((room) => room.id),
        teacherIds: m.teachers.map((teacher) => teacher.id),
      }))
    : null;

  const routine: RoutineSource<ExpectedSlot> = {
    termStart: calendar.term.startDate,
    termEnd: calendar.term.endDate,
    termEffectiveFrom: termRows[0]?.effectiveFrom ?? null,
    published: pubSnap && publishedSlots ? { from: pub.effectiveFrom ?? pubSnap.term.effectiveFrom ?? null, to: pub.effectiveTo ?? null, meetings: publishedSlots } : null,
    draft: draftSlots,
    draftDates,
  };

  // Teacher short codes from published snapshot (if present) + draft meetings + workload allocations.
  const teachersByGroup = new Map<number, Set<string>>();
  const addTeacher = (groupId: number, code: string) => {
    const set = teachersByGroup.get(groupId) ?? new Set<string>();
    set.add(code);
    teachersByGroup.set(groupId, set);
  };
  for (const row of mtRows) addTeacher(row.groupId, row.shortCode);
  for (const row of allocRows) if (row.groupId != null) addTeacher(row.groupId, row.shortCode);
  if (pubSnap) {
    for (const m of pubSnap.meetings) {
      if (m.teachingGroupId == null) continue;
      for (const t of m.teachers) addTeacher(m.teachingGroupId, t.shortCode);
    }
  }

  const groups: ExpectedGroupInput[] = groupRows.map((g) => {
    const uniqueBatches = [...new Map(offeringLinks.filter((l) => l.groupId === g.id).map((l) => [l.batchId, l])).values()];
    const parts = uniqueBatches.map((b) => cohortName({ stream: b.stream, label: b.label }));
    if (g.externalAudienceLabel?.trim()) parts.push(g.externalAudienceLabel.trim());
    return {
      id: g.id,
      courseCode: g.courseCode,
      courseTitle: g.courseTitle,
      courseType: g.courseType,
      audience: parts.join(" + ") || "No batch linked",
      streams: [...new Set(uniqueBatches.map((b) => b.stream))],
      teacherCodes: [...(teachersByGroup.get(g.id) ?? [])].sort(),
    };
  });

  const changes: ExpectedChangeInput[] = changeRows.map((c) => {
    const rawCopy = c.routineCopy as { dayOfWeek?: unknown; startMinutes?: unknown; endMinutes?: unknown; roomIds?: unknown; teacherIds?: unknown } | null;
    const ids = (value: unknown) => Array.isArray(value) ? value.filter((id): id is number => typeof id === "number") : [];
    const copy = rawCopy && typeof rawCopy === "object" && typeof rawCopy.dayOfWeek === "number" && typeof rawCopy.startMinutes === "number" && typeof rawCopy.endMinutes === "number"
      ? { dayOfWeek: rawCopy.dayOfWeek, startMinutes: rawCopy.startMinutes, endMinutes: rawCopy.endMinutes, roomIds: ids(rawCopy.roomIds), teacherIds: ids(rawCopy.teacherIds) }
      : null;
    return {
      id: c.id,
      kind: c.kind === "cancel" || c.kind === "makeup" || c.kind === "substitute" ? c.kind : "cancel",
      status: c.status === "withdrawn" ? "withdrawn" : "active",
      classDate: c.classDate,
      teachingGroupId: c.teachingGroupId,
      meetingId: c.meetingId,
      startMinutes: c.startMinutes,
      endMinutes: c.endMinutes,
      copy,
    };
  });

  const report = computeExpectedClassCounts({
    term: calendar.term,
    teaching: calendar.teaching,
    calendarEntries: calendar.entries,
    routine,
    publishedVersionNumber: pubSnap ? pub.versionNumber : null,
    groups,
    changes,
    sessions: sessionRows,
  });

  const filters = parseExpectedFilters(search);
  const filteredRows = filterExpectedRows(report.rows, filters);
  const filteredTotals = summarizeExpectedTotals(filteredRows);

  return { calendar, report, filters, filteredRows, filteredTotals };
}

export async function getExpectedClassCountsData(termValue: string, search: Record<string, string | string[] | undefined>) {
  const actor = await authorize("view_internal_portal");
  const termId = calendarInteger(termValue);
  if (!termId) return null;
  const loaded = await loadExpectedClassCounts(termId, search);
  if (!loaded) return null;
  const editor = calendarEditor(actor);
  return { ...loaded, editor, canEdit: editor && loaded.calendar.editable };
}

export interface CalendarChange {
  id: number;
  at: string;
  actor: string;
  action: string;
  reason: string | null;
  title: string | null;
  detail: Record<string, unknown>;
  before: unknown;
  after: unknown;
}
export async function getCalendarChanges(termId: number, before?: number): Promise<{ changes: CalendarChange[]; next: number | null }> {
  const actor = await authorize("view_internal_portal");
  if (!calendarEditor(actor)) throw new Error("Calendar history is available to term managers only.");
  if (!calendarInteger(String(termId)) || before !== undefined && !calendarInteger(String(before))) throw new Error("Invalid calendar history cursor.");
  const base = and(eq(auditEvents.entity, "term_calendar"), eq(auditEvents.entityId, termId));
  const [cursor] = before ? await db.select().from(auditEvents).where(and(base, eq(auditEvents.id, before))) : [];
  if (before && !cursor) throw new Error("This cursor does not belong to this term.");
  const rows = await db.select().from(auditEvents).where(and(base, cursor ? or(lt(auditEvents.at, cursor.at), and(eq(auditEvents.at, cursor.at), lt(auditEvents.id, cursor.id))) : undefined)).orderBy(desc(auditEvents.at), desc(auditEvents.id)).limit(21);
  const text = (value: unknown) => typeof value === "string" ? value : null;
  return {
    changes: rows.slice(0, 20).map(row => {
      const detail = (row.detail ?? {}) as Record<string, unknown>;
      return { id: row.id, at: row.at.toISOString(), actor: row.actorDisplayName ?? row.actor, action: row.action, reason: text(detail.reason), title: text(detail.title), detail, before: row.before, after: row.after };
    }),
    next: rows.length > 20 ? rows[19].id : null,
  };
}

/** History rows carry stored JSON; read them defensively. */
export function storedTeaching(value: unknown): TeachingRange | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  return typeof raw.start === "string" && typeof raw.end === "string" && typeof raw.source === "string" ? { start: raw.start, end: raw.end, source: raw.source, sourceUrl: typeof raw.sourceUrl === "string" ? raw.sourceUrl : null } : null;
}
export function storedEntry(value: unknown): Omit<CalendarEntry, "id"> | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>, text = (item: unknown) => typeof item === "string" ? item : null;
  if (!text(raw.kind) || !text(raw.title) || !text(raw.startDate) || !text(raw.endDate) || !text(raw.source)) return null;
  return {
    kind: raw.kind as string,
    title: raw.title as string,
    startDate: raw.startDate as string,
    endDate: raw.endDate as string,
    regularClasses: text(raw.regularClasses),
    followsWeekday: typeof raw.followsWeekday === "number" ? raw.followsWeekday : null,
    source: raw.source as string,
    sourceUrl: text(raw.sourceUrl),
  };
}
