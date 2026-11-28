import { and, eq, inArray, ne } from "drizzle-orm";
import { db, databaseReadBatch } from "@/db";
import { attendanceSessions, courseOfferings, meetingTeachers, meetings, teachingGroupOfferings, teachingGroups, workloadAllocations } from "@/db/schema";
import { hasCapability, ROLE_CAPABILITIES, type Actor } from "./auth/policy";
import { type PortalData } from "./data";
import { cohortName, offeringOffered } from "./offering-records";
import { routineClassesOn, type RoutineSource } from "./attendance-schedule";
import { dhakaToday } from "./room-lifecycle";
import type { AttendanceGroup, BrowseBatch } from "./attendance-selection";
import { scheduleOn, teacherDay, type ScheduleContext, type ScheduleEntry } from "./class-changes";

export function attendanceEntry(actor: Actor, now: Date) {
  const current = actor.assignments.filter(assignment => assignment.activeFrom <= now
    && (!assignment.activeTo || now < assignment.activeTo));
  const capabilities = new Set<string>(current.flatMap(({ role }) => [...ROLE_CAPABILITIES[role]]));
  return {
    teacher: actor.teacherId != null && capabilities.has("take_attendance"),
    administrator: capabilities.has("manage_rosters"),
  };
}

/** RUT-05A D-6: class groups a teacher covers through an active substitute or make-up. */
export function coveredGroupIds(ctx: Pick<ScheduleContext, "changes">, teacherId: number | null): Set<number> {
  if (teacherId == null) return new Set();
  return new Set(ctx.changes.filter(change => change.status === "active"
    && (change.kind === "substitute" ? change.substituteTeacherId === teacherId : change.kind === "makeup" && change.teacherIds.includes(teacherId)))
    .map(change => change.teachingGroupId));
}

export async function attendanceDirectory(data: PortalData, actor: Actor, now: Date, covering: ReadonlySet<number> = new Set()) {
  const termId = data.term.id;
  const teacherId = actor.teacherId;
  const [groupRows, offerings, links, scheduled, allocated] = await databaseReadBatch([
    () => db.select().from(teachingGroups).where(eq(teachingGroups.termId, termId)).orderBy(teachingGroups.id),
    () => db.select().from(courseOfferings).where(eq(courseOfferings.termId, termId)),
    () => db.select({ groupId: teachingGroupOfferings.teachingGroupId, offeringId: teachingGroupOfferings.offeringId })
      .from(teachingGroupOfferings).innerJoin(teachingGroups, eq(teachingGroups.id, teachingGroupOfferings.teachingGroupId))
      .where(eq(teachingGroups.termId, termId)).orderBy(teachingGroupOfferings.id),
    () => teacherId == null ? Promise.resolve([]) : db.select({ groupId: meetings.teachingGroupId }).from(meetingTeachers)
      .innerJoin(meetings, eq(meetings.id, meetingTeachers.meetingId))
      .innerJoin(teachingGroups, eq(teachingGroups.id, meetings.teachingGroupId))
      .where(and(eq(teachingGroups.termId, termId), eq(meetingTeachers.teacherId, teacherId))),
    () => teacherId == null ? Promise.resolve([]) : db.select({ groupId: workloadAllocations.teachingGroupId }).from(workloadAllocations)
      .innerJoin(teachingGroups, eq(teachingGroups.id, workloadAllocations.teachingGroupId))
      .where(and(eq(teachingGroups.termId, termId), eq(workloadAllocations.teacherId, teacherId))),
  ]);
  const assignedIds = new Set([...scheduled, ...allocated].map(row => row.groupId));
  const courses = new Map(data.courses.map(course => [course.id, course]));
  const batchesById = new Map(data.batches.map(batch => [batch.id, batch]));
  const placements = new Map(data.batches.filter(batch => batch.semester != null).map(batch => [batch.id, batch]));
  const offeringsById = new Map(offerings.map(offering => [offering.id, offering]));
  const offeringsByGroup = new Map<number, number[]>();
  for (const link of links) {
    const offeringIds = offeringsByGroup.get(link.groupId) ?? [];
    offeringIds.push(link.offeringId);
    offeringsByGroup.set(link.groupId, offeringIds);
  }
  const cse = data.departments.find(department => department.code === "CSE");
  const owners = new Map(data.departments.map(department => [department.code, department]));
  const ownerFor = (code: string | null) => code ? owners.get(code) : cse;
  const authorizedDepartments = new Map<string, string>();
  const batchChoices = new Map<string, BrowseBatch>();
  const externalKeys = new Map<string, string>();
  const groups: AttendanceGroup[] = [];

  function saveBatch(department: string, stream: string, value: string, label: string, offered: boolean) {
    const key = `${department}/${stream}/${value}`;
    batchChoices.set(key, { department, stream, value, label, offered: offered || !!batchChoices.get(key)?.offered });
  }

  function savePlacement(department: string, batch: NonNullable<ReturnType<typeof placements.get>>, offered: boolean) {
    saveBatch(department, batch.stream.toLowerCase(), String(batch.id), `${cohortName(batch)} · Semester ${batch.semester}`, offered);
  }

  for (const department of data.departments) {
    if (hasCapability(actor, "manage_rosters", department.id, now)) {
      authorizedDepartments.set(String(department.id), department.code);
    }
  }
  if (cse && authorizedDepartments.has(String(cse.id))) {
    for (const batch of placements.values()) {
      if (batch.status === "active") savePlacement(String(cse.id), batch, false);
    }
  }
  for (const offering of offerings) {
    const course = courses.get(offering.courseId);
    const owner = course && ownerFor(course.owningDepartmentCode);
    const batch = placements.get(offering.batchId);
    if (owner && batch && authorizedDepartments.has(String(owner.id)) && offeringOffered(offering.status)) {
      savePlacement(String(owner.id), batch, true);
    }
  }
  for (const group of groupRows) {
    const course = courses.get(group.courseId);
    if (!course) continue;
    const owner = ownerFor(course.owningDepartmentCode);
    const departmentId = owner?.id ?? null;
    const department = owner ? String(owner.id) : "unassigned";
    const assigned = assignedIds.has(group.id) && hasCapability(actor, "take_attendance", departmentId, now);
    const manages = hasCapability(actor, "manage_rosters", departmentId, now);
    // A covering teacher sees the group for its covered sessions only; it adds no browse filters.
    const covers = !assigned && !manages && covering.has(group.id) && actor.teacherId != null;
    if (!assigned && !manages && !covers) continue;
    if (!covers) authorizedDepartments.set(department, owner?.code ?? "Unassigned department");
    const audiences = new Set<string>();
    const batches = new Set<string>();
    for (const id of offeringsByGroup.get(group.id) ?? []) {
      const offering = offeringsById.get(id);
      if (!offering || offering.courseId !== group.courseId) continue;
      const batch = batchesById.get(offering.batchId);
      if (batch) audiences.add(cohortName(batch));
      const placement = placements.get(offering.batchId);
      if (!placement || !offeringOffered(offering.status)) continue;
      batches.add(String(placement.id));
      if (!covers) savePlacement(department, placement, true);
    }
    const external = group.externalAudienceLabel?.trim();
    if (external) audiences.add(external);
    if (external || batches.size === 0) {
      const label = external || "No batch linked";
      const key = JSON.stringify([department, external]);
      const value = external ? externalKeys.get(key) ?? `external-${group.id}` : "unlinked";
      externalKeys.set(key, value);
      batches.add(value);
      if (!covers) saveBatch(department, "other", value, label, true);
    }
    groups.push({ id: group.id, courseCode: course.code, courseTitle: course.title,
      audience: [...audiences].join(" + ") || "No batch linked", department, assigned, batches: covers ? [] : [...batches], ...(covers ? { covering: true } : {}) });
  }
  return {
    groups: groups.sort((a, b) => a.courseCode.localeCompare(b.courseCode) || a.audience.localeCompare(b.audience) || a.id - b.id),
    departments: [...authorizedDepartments].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
    batches: [...batchChoices.values()].sort((a, b) => a.label.localeCompare(b.label)),
  };
}

/** ATT-03B: the routine a date is read from (published while in force, otherwise the working draft). */
export function routineSourceFor(data: PortalData): RoutineSource<PortalData["meetings"][number]> {
  const publication = data.versions.find(version => version.state === "published");
  const snapshot = data.publishedSnapshot;
  const current = snapshot?.term.id === data.term.id ? snapshot : null;
  return {
    termStart: data.term.startDate, termEnd: data.term.endDate, termEffectiveFrom: data.term.effectiveFrom ?? null,
    published: current ? { from: publication?.effectiveFrom ?? current.term.effectiveFrom ?? null, to: publication?.effectiveTo ?? null,
      meetings: current.meetings.filter(meeting => !!meeting && Array.isArray(meeting.rooms) && Array.isArray(meeting.teachers)) } : null,
    draft: data.meetings,
    draftDates: data.maintenance?.meetingDates ?? {},
  };
}

export function attendanceToday(data: PortalData, teacherId: number | null, groups: AttendanceGroup[], now: Date) {
  const date = dhakaToday(now);
  const eligible = new Set(groups.filter(group => group.assigned).map(group => group.id));
  const { published, classes } = routineClassesOn(routineSourceFor(data), date);
  const slots = classes.filter(meeting => eligible.has(meeting.teachingGroupId)
    && Array.isArray(meeting.rooms) && Array.isArray(meeting.teachers) && meeting.teachers.some(teacher => teacher?.id === teacherId));
  return { date, published, slots };
}

export interface AgendaItem {
  entry: ScheduleEntry;
  role: "teaching" | "covering" | "covered";
  slotKey: string;
  /** A roll-call can start from Today: not cancelled, not on a closure, not handed to a substitute. */
  startable: boolean;
}

/** RUT-05A: the teacher's classes on a date from the schedule (routine, calendar, class changes). */
export function attendanceAgenda(ctx: ScheduleContext, date: string, teacherId: number | null, groups: AttendanceGroup[]) {
  const schedule = scheduleOn(ctx, date);
  const visible = new Set(groups.filter(group => group.assigned || group.covering).map(group => group.id));
  const items: AgendaItem[] = teacherId == null ? [] : teacherDay(schedule, teacherId).filter(({ entry }) => visible.has(entry.teachingGroupId))
    .map(({ entry, role }) => ({ entry, role, slotKey: `${date}.${entry.key}.${entry.startMinutes}.${entry.endMinutes}`,
      startable: role !== "covered" && entry.status === "scheduled" }));
  return { date, published: schedule.published, items };
}

export async function todayAttendanceSessions(termId: number, date: string, groupIds: number[]) {
  if (!groupIds.length) return [];
  return db.select({ id: attendanceSessions.id, groupId: attendanceSessions.teachingGroupId,
    startMinutes: attendanceSessions.startMinutes, endMinutes: attendanceSessions.endMinutes, meetingId: attendanceSessions.meetingId, scheduleBasis: attendanceSessions.scheduleBasis,
    classChangeId: attendanceSessions.classChangeId })
    .from(attendanceSessions).where(and(eq(attendanceSessions.termId, termId),
      eq(attendanceSessions.classDate, date), inArray(attendanceSessions.teachingGroupId, groupIds), ne(attendanceSessions.status, "voided")));
}

export function attendanceSlotKey(date: string, slot: { id: number; startMinutes: number; endMinutes: number }) {
  return `${date}.${slot.id}.${slot.startMinutes}.${slot.endMinutes}`;
}
