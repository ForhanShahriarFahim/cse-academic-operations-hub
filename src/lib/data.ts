/**
 * Server-side data access. All queries are plain Drizzle selects assembled
 * into serialized views — safe to hand to client components.
 */
import { effectiveLimit } from "./teacher-records";
import { requireActiveTerm } from "./active-term";
import { captureActiveContext, assertTermContext, readTermContext, cohortRead } from "./term-context";
import { countStatus, type CountStatus } from "./batch-records";
import type { TermWriteContext } from "./term-context-value";
import { ActiveTermUnavailable } from "./term-state";
import type { MaintenanceContext } from "./room-maintenance";
import { meetingCoversCommitment } from "./commitment-records";
import { db, databaseReadBatch } from "@/db";
import {
  batches,
  batchTermPlacements,
  courses,
  departments,
  teachers,
  rooms,
  roomUnavailability,
  courseOfferings,
  teachingGroups,
  teachingGroupOfferings,
  teachingRequirements,
  meetings,
  meetingTeachers,
  meetingRooms,
  permittedWindows,
  periodPatterns,
  dayPlans,
  externalCommitments,
  workloadAllocations,
  scheduleVersions,
  classRepresentatives,
  departmentContacts,
  routineSourceReconciliations,
} from "@/db/schema";
import { and, eq, desc, inArray, isNull, or } from "drizzle-orm";
import { redirect } from "next/navigation";
import { can, getOptionalActor } from "./auth";
import { publicMetadata } from "./public-routine";
import type { InstitutionHeader } from "./institution-profile";
import { loadInstitutionHeader } from "./institution-store";
import {
  assembleMeetingViews,
  type MeetingView,
  type ExternalCommitmentView,
  normalizePublicationSnapshot,
  type PublicationSnapshotV3,
  type PublicationRoutineMetadata,
} from "./serialize";
import type { DayPlan, PeriodPattern, Stream, TimeGrid } from "./time-grid";
import { representativesOfTerm } from "./routine-contacts";

export interface BatchView {
  id: number;
  stream: "HSC" | "DIPLOMA";
  label: string;
  intake: string | null;
  studentCount: number | null;
  countStatus?: CountStatus;
  status?: string;
  semester: number | null;
  sortOrder: number;
}

export interface TeacherRow {
  id: number;
  shortCode: string;
  fullName: string;
  designation: string | null;
  employmentType: string | null;
  homeDepartmentId: number | null;
  homeDepartmentCode: string | null;
  homeDepartmentName: string | null;
  email: string | null;
  phone: string | null;
  publishPhone: boolean;
  publishEmail: boolean;
  status: string;
  notes: string | null;
  /** The teacher's own advisory limit (TCH-01); null means the department default. */
  advisoryLoadUnits: number | null;
  /** The limit that applies: their own, or the department default. */
  loadLimit: number;
}

export interface RoomRow {
  id: number;
  code: string;
  building: string;
  roomType: string;
  capabilities: string[];
  capacity: number | null;
  owningDepartmentCode: string | null;
  isActive: boolean;
  notes: string | null;
}

export interface CourseRow {
  id: number;
  isActive: boolean;
  code: string;
  title: string;
  credits: number;
  courseType: string;
  semester: number;
  owningDepartmentCode: string | null;
  needsLab: boolean;
  requiredRoomCapability: string | null;
}

export interface GroupCoverage {
  teachingGroupId: number;
  courseCode: string;
  courseTitle: string;
  courseType: string;
  deliveryMode: string;
  audience: string;
  teacherCodes: string[];
  hasTeacherAssignment: boolean;
  expectedWeeklyMinutes: number | null;
  requiredMeetings: number;
  scheduledMeetings: number;
  scheduledMinutes: number;
  status:
    | "teacher_managed"
    | "vacancy"
    | "unscheduled"
    | "partial"
    | "scheduled"
    | "over_scheduled";
  pendingReconciliation: boolean;
  notes: string | null;
}

export interface AllocationView {
  id: number;
  teacherId: number;
  units: number;
  allocationMethod: string;
  policyNote: string | null;
  courseCode: string | null;
  courseTitle: string | null;
  /** Catalog credits of the allocated course; absent when the allocation has no course. */
  courseCredits?: number | null;
  teachingGroupId: number | null;
  externalDepartment: string | null;
  externalCommitmentId: number | null;
}

export interface VersionView {
  id: number;
  versionNumber: number;
  state: string;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  publishedAt: string | null;
  publishedBy: string | null;
  changeSummary: string | null;
  meetingCount: number;
}

export interface PortalData {
  writeContext: TermWriteContext;
  maintenance?: MaintenanceContext;
  term: {
    id: number;
    name: string;
    academicYear: number;
    startDate: string;
    endDate: string;
    effectiveFrom: string | null;
    status: string;
  };
  departments: { id: number; code: string; name: string }[];
  teachers: TeacherRow[];
  rooms: RoomRow[];
  courses: CourseRow[];
  /** Every recorded batch, to find names. A routine lists `batchesOfTerm` (RUT-07). */
  batches: BatchView[];
  meetings: MeetingView[];
  /** RB-02B: optimistic concurrency revision per meeting ID, kept out of MeetingView and publication snapshots. */
  meetingRevisions: Record<number, number>;
  externals: ExternalCommitmentView[];
  coveredCommitmentIds?: number[];
  /** Breaks in the stream patterns, for summaries and snapshot compatibility. Validation uses `timeGrid`. */
  breaks: {
    id: number; name: string; scope: string; stream: string | null;
    dayOfWeek: number | null; startMinutes: number; endMinutes: number;
  }[];
  /** The active term's periods, teaching days and batch exceptions (RUT-04). */
  timeGrid: TimeGrid;
  windows: {
    id: number; termId: number | null; batchId: number | null; stream: string; dayOfWeek: number;
    startMinutes: number; endMinutes: number; note: string | null;
  }[];
  allocations: AllocationView[];
  coverage: GroupCoverage[];
  versions: VersionView[];
  publishedSnapshot: PublicationSnapshotV3 | null;
  publishedSnapshotLegacy: boolean;
  publicationMetadata: PublicationRoutineMetadata;
  /** One line for each batch of the term, in print order; without an entry the name is null (CON-01 D-5). */
  classRepresentatives: {
    batchId: number; stream: "HSC" | "DIPLOMA"; batchLabel: string;
    fullName: string | null; phone: string | null; publishPhone: boolean; isActive: boolean; sortOrder: number;
  }[];
  queryContacts: {
    id: number; fullName: string; designation: string; phone: string; email: string | null;
    purpose: string; publishPhone: boolean; sortOrder: number;
  }[];
  sourceReconciliations: { id: number; detail: string; status: string; sourceLabel: string }[];
  /** SET-01C: live institution profile header for working drafts, chrome and new publications. */
  institution: InstitutionHeader;
}

export function timeGridFromRows(
  patternRows: Array<typeof periodPatterns.$inferSelect>,
  planRows: Array<typeof dayPlans.$inferSelect>,
): TimeGrid {
  const patterns: PeriodPattern[] = patternRows.map((row) => ({
    id: row.id, name: row.name, periods: row.periods ?? [], breaks: row.breaks ?? [], updatedAt: row.updatedAt.toISOString(),
  })).sort((a, b) => a.name.localeCompare(b.name));
  const plans: DayPlan[] = planRows.map((row) => ({
    id: row.id, stream: (row.stream === "DIPLOMA" ? "DIPLOMA" : "HSC") as Stream, batchId: row.batchId, dayOfWeek: row.dayOfWeek,
    patternId: row.patternId, reason: row.reason, updatedAt: row.updatedAt.toISOString(),
  }));
  return { patterns, dayPlans: plans };
}

/** One break row per stream-plan break, in the shape older snapshots and summaries use. */
export function streamBreaks(grid: TimeGrid): PortalData["breaks"] {
  let id = 0;
  return grid.dayPlans
    .filter((plan) => plan.batchId == null && plan.patternId != null)
    .sort((a, b) => a.stream.localeCompare(b.stream) || a.dayOfWeek - b.dayOfWeek)
    .flatMap((plan) => (grid.patterns.find((p) => p.id === plan.patternId)?.breaks ?? []).map((item) => ({
      id: ++id, name: item.name, scope: "stream", stream: plan.stream, dayOfWeek: plan.dayOfWeek,
      startMinutes: item.start, endMinutes: item.end,
    })));
}

function toNum(v: string | number | null): number | null {
  if (v == null) return null;
  return Number(v);
}

export async function getActiveTerm() {
  return requireActiveTerm();
}

/**
 * Shell summary for the active term: its name and the version number that is
 * currently published, if any. Reads only small columns (never snapshots).
 */
export async function getTermPublicationState(): Promise<{ termName: string; publishedVersion: number | null } | null> {
  const { state, generation } = await readTermContext();
  if (state.kind === "ambiguous") throw new ActiveTermUnavailable(state.kind);
  if (state.kind === "none") return null;
  const term = state.term;
  const versions = await db.select({ versionNumber: scheduleVersions.versionNumber, state: scheduleVersions.state })
    .from(scheduleVersions).where(eq(scheduleVersions.termId, term.id)).orderBy(desc(scheduleVersions.versionNumber));
  await assertTermContext({ activeTermId: term.id, generation });
  return { termName: term.name, publishedVersion: versions.find((version) => version.state === "published")?.versionNumber ?? null };
}

export async function getPortalData(): Promise<PortalData> {
  const actor = await getOptionalActor();
  if (!actor) redirect("/login");
  if (!await can(actor, "view_internal_portal")) redirect("/forbidden");
  const privateContacts = await can(actor, "view_private_contacts");
  return loadPortalData(privateContacts);
}

/**
 * GOV-01A: the data a publication is built from, with publication contacts
 * unredacted, so the coordinator, approver and publisher fingerprint the same
 * content. Only people who may submit, approve or publish can load it.
 */
export async function getPublicationData(): Promise<PortalData> {
  const actor = await getOptionalActor();
  if (!actor) redirect("/login");
  if (!await can(actor, "manage_routine") && !await can(actor, "approve_publication")) redirect("/forbidden");
  return loadPortalData(true);
}

// This entry point exists only for the trusted first-run/seed CLI (db:prepare, db:reset, db:load-source) and the
// review-data CLI (which refuses anything but the disposable review copy). It is
// not used by pages, route handlers, or Server Actions.
export async function getPortalDataForSeed(): Promise<PortalData> {
  if (!/(?:^|[\\/])(?:prepare|seed|load-source|review-publishable)\.ts$/i.test(process.argv[1] ?? "")) {
    throw new Error("Seed-only data access is unavailable outside the database CLI.");
  }
  return loadPortalData(true);
}

async function loadPortalData(privateContacts: boolean): Promise<PortalData> {
  return cohortRead(()=>loadPortalDataSnapshot(privateContacts));
}
async function loadPortalDataSnapshot(privateContacts: boolean): Promise<PortalData> {
  const { term, writeContext } = await captureActiveContext();
  // Ownership is the group's term, including cancelled meetings and legacy
  // cross-term offering links. Keep the existing projection rules below.
  const termGroupIds = db.select({ id: teachingGroups.id }).from(teachingGroups).where(eq(teachingGroups.termId, term.id));
  const termMeetingIds = db.select({ id: meetings.id }).from(meetings).where(inArray(meetings.teachingGroupId, termGroupIds));

  const [
    deptRows, teacherRows, roomRows, courseRows, batchRows, placementRows,
    offeringRows, groupRows, linkRows, requirementRows, meetingRows, mtRows,
    mrRows, patternRows, dayPlanRows, windowRows, ecRows, allocationRows, versionRows,
    representativeRows, contactRows, reconciliationRows, maintenanceRows, institution,
  ] = await databaseReadBatch([
    () => db.select().from(departments),
    () => db.select().from(teachers),
    () => db.select().from(rooms),
    () => db.select().from(courses),
    () => db.select().from(batches),
    () => db.select().from(batchTermPlacements).where(eq(batchTermPlacements.termId, term.id)),
    () => db.select().from(courseOfferings).where(eq(courseOfferings.termId, term.id)),
    () => db.select().from(teachingGroups).where(eq(teachingGroups.termId, term.id)),
    () => db.select().from(teachingGroupOfferings).where(inArray(teachingGroupOfferings.teachingGroupId, termGroupIds)),
    () => db.select().from(teachingRequirements).where(inArray(teachingRequirements.teachingGroupId, termGroupIds)),
    () => db.select().from(meetings).where(inArray(meetings.teachingGroupId, termGroupIds)),
    () => db.select().from(meetingTeachers).where(inArray(meetingTeachers.meetingId, termMeetingIds)),
    () => db.select().from(meetingRooms).where(inArray(meetingRooms.meetingId, termMeetingIds)),
    () => db.select().from(periodPatterns).where(eq(periodPatterns.termId, term.id)),
    () => db.select().from(dayPlans).where(eq(dayPlans.termId, term.id)),
    () => db.select().from(permittedWindows).where(or(eq(permittedWindows.termId, term.id), isNull(permittedWindows.termId))),
    // OD-01A: archived commitments leave planning (conflicts, OD row, teacher routine, publications).
    () => db.select().from(externalCommitments).where(and(eq(externalCommitments.termId, term.id), eq(externalCommitments.lifecycleStatus, "active"))),
    () => db.select().from(workloadAllocations).where(eq(workloadAllocations.termId, term.id)),
    () => db.select().from(scheduleVersions).where(eq(scheduleVersions.termId, term.id))
      .orderBy(desc(scheduleVersions.versionNumber)),
    () => db.select().from(classRepresentatives).where(eq(classRepresentatives.termId, term.id)),
    () => db.select().from(departmentContacts).where(eq(departmentContacts.termId, term.id)),
    () => db.select().from(routineSourceReconciliations).where(eq(routineSourceReconciliations.termId, term.id)),
    () => db.select().from(roomUnavailability).orderBy(roomUnavailability.id),
    () => loadInstitutionHeader(),
  ]);

  const deptById = new Map(deptRows.map((d) => [d.id, d]));
  const semesterByBatch = new Map(placementRows.map((p) => [p.batchId, p.semester]));

  const meetingViews = assembleMeetingViews({
    meetings: meetingRows,
    groups: groupRows,
    courses: courseRows,
    departments: deptRows,
    links: linkRows,
    offerings: offeringRows,
    batches: batchRows,
    placements: placementRows,
    meetingTeachers: mtRows,
    meetingRooms: mrRows,
    teachers: teacherRows,
    rooms: roomRows,
  });

  const meetingDates = Object.fromEntries(meetingRows.map((m) => [m.id, { effectiveFrom: m.effectiveFrom, effectiveTo: m.effectiveTo }]));
  const coveredCommitmentIds: number[] = [];
  const externals: ExternalCommitmentView[] = ecRows.flatMap((e) => {
    if (e.linkedTeachingGroupId !== null && meetingViews.some((m) => m.teachingGroupId === e.linkedTeachingGroupId
      && meetingCoversCommitment(e, { ...m, ...meetingDates[m.id] }, { termStart: term.startDate, termEnd: term.endDate }))) {
      coveredCommitmentIds.push(e.id);
      return [];
    }
    const t = e.teacherId ? teacherRows.find((x) => x.id === e.teacherId) : null;
    const r = e.roomId ? roomRows.find((x) => x.id === e.roomId) : null;
    return [{
      id: e.id,
      kind: e.kind,
      completenessLevel: e.completenessLevel,
      counterpartDepartment: e.counterpartDepartment,
      teacherId: e.teacherId,
      teacherShortCode: t?.shortCode ?? null,
      teacherName: t?.fullName ?? null,
      roomId: e.roomId,
      roomCode: r?.code ?? null,
      courseLabel: e.courseLabel,
      audienceLabel: e.audienceLabel,
      dayOfWeek: e.dayOfWeek,
      startMinutes: e.startMinutes,
      endMinutes: e.endMinutes,
      credits: toNum(e.credits),
      verificationStatus: e.verificationStatus,
      source: e.source,
      lastVerifiedAt: e.lastVerifiedAt ? e.lastVerifiedAt.toISOString() : null,
      notes: e.notes,
      ...(e.effectiveFrom !== null ? { effectiveFrom: e.effectiveFrom, effectiveTo: e.effectiveTo } : {}),
      ...(e.linkedTeachingGroupId !== null ? { linkNeedsReview: true as const } : {}),
    }];
  });

  // Coverage tracking against teaching requirements (spec §10.4).
  const scheduledByGroup = new Map<number, { minutes: number; count: number }>();
  for (const m of meetingViews) {
    const cur = scheduledByGroup.get(m.teachingGroupId) ?? { minutes: 0, count: 0 };
    cur.minutes += m.endMinutes - m.startMinutes;
    cur.count += 1;
    scheduledByGroup.set(m.teachingGroupId, cur);
  }
  const offeringById = new Map(offeringRows.map((o) => [o.id, o]));
  const batchById = new Map(batchRows.map((b) => [b.id, b]));
  const courseById = new Map(courseRows.map((c) => [c.id, c]));
  const linksByGroup = new Map<number, number[]>();
  for (const l of linkRows) {
    const arr = linksByGroup.get(l.teachingGroupId) ?? [];
    arr.push(l.offeringId);
    linksByGroup.set(l.teachingGroupId, arr);
  }
  // Teacher assignment = any meeting teacher OR any workload allocation.
  const teachersByGroup = new Map<number, Set<string>>();
  for (const m of meetingViews) {
    const set = teachersByGroup.get(m.teachingGroupId) ?? new Set<string>();
    for (const t of m.teachers) set.add(t.shortCode);
    teachersByGroup.set(m.teachingGroupId, set);
  }
  const groupCourse = new Map(groupRows.map((g) => [g.id, g.courseId]));

  const coverage: GroupCoverage[] = groupRows.map((g) => {
    const sched = scheduledByGroup.get(g.id) ?? { minutes: 0, count: 0 };
    const req = requirementRows.find((r) => r.teachingGroupId === g.id);
    const audienceLabels = (linksByGroup.get(g.id) ?? [])
      .map((oid) => offeringById.get(oid))
      .filter((o): o is NonNullable<typeof o> => !!o)
      .map((o) => batchById.get(o.batchId))
      .filter((b): b is NonNullable<typeof b> => !!b)
      .map((b) => `${b.stream === "HSC" ? "HSC" : "DIP"}-${b.label}`);
    if (g.externalAudienceLabel) audienceLabels.push(g.externalAudienceLabel);
    const course = courseById.get(g.courseId);
    const hasTeacher = (teachersByGroup.get(g.id)?.size ?? 0) > 0
      || allocationRows.some((a) => a.teachingGroupId === g.id);

    let status: GroupCoverage["status"];
    if (g.deliveryMode === "teacher_managed") status = "teacher_managed";
    else if (!hasTeacher) status = "vacancy";
    else if (sched.count === 0) status = "unscheduled";
    else if (req?.expectedWeeklyMinutes && sched.minutes > req.expectedWeeklyMinutes) status = "over_scheduled";
    else if (req?.expectedWeeklyMinutes && sched.minutes < req.expectedWeeklyMinutes) status = "partial";
    else status = "scheduled";

    return {
      teachingGroupId: g.id,
      courseCode: course?.code ?? "?",
      courseTitle: course?.title ?? "?",
      courseType: course?.courseType ?? "theory",
      deliveryMode: g.deliveryMode,
      audience: audienceLabels.join(" + "),
      teacherCodes: [...(teachersByGroup.get(g.id) ?? [])],
      hasTeacherAssignment: hasTeacher,
      expectedWeeklyMinutes: req?.expectedWeeklyMinutes ?? null,
      requiredMeetings: req?.requiredMeetingsPerWeek ?? 0,
      scheduledMeetings: sched.count,
      scheduledMinutes: sched.minutes,
      status,
      pendingReconciliation: g.pendingReconciliation,
      notes: g.notes,
    };
  });

  const allocations: AllocationView[] = allocationRows.map((a) => {
    const course = a.teachingGroupId ? courseById.get(groupCourse.get(a.teachingGroupId) ?? -1) : null;
    const ec = a.externalCommitmentId ? ecRows.find((e) => e.id === a.externalCommitmentId) : null;
    return {
      id: a.id,
      teacherId: a.teacherId,
      units: Number(a.units),
      allocationMethod: a.allocationMethod,
      policyNote: a.policyNote,
      courseCode: course?.code ?? null,
      courseTitle: course?.title ?? null,
      courseCredits: course ? Number(course.credits) : null,
      teachingGroupId: a.teachingGroupId,
      externalDepartment: ec?.counterpartDepartment ?? null,
      externalCommitmentId: a.externalCommitmentId,
    };
  });

  const published = versionRows.find((v) => v.state === "published");
  const batchViews: BatchView[] = batchRows
    .map((b) => ({
      id: b.id,
      stream: b.stream as "HSC" | "DIPLOMA",
      label: b.label,
      intake: b.intake,
      status: b.status,
      studentCount: placementRows.find(p=>p.batchId===b.id)?.studentCount ?? null,
      countStatus: countStatus(placementRows.find(p=>p.batchId===b.id)??{studentCount:null}),
      semester: semesterByBatch.get(b.id) ?? null,
      sortOrder: b.sortOrder,
    }))
    .sort((a, b) => b.sortOrder - a.sortOrder);
  const timeGrid = timeGridFromRows(patternRows, dayPlanRows);
  const breakViews = streamBreaks(timeGrid);
  const representatives = representativesOfTerm(batchViews.filter((batch) => semesterByBatch.has(batch.id)), representativeRows);
  const publicationMetadata: PublicationRoutineMetadata = {
    // Opted-out teacher contacts are left out here too, so the draft sheet matches the published routine (FIX-02 D-5).
    teachers: teacherRows.map((teacher) => ({
      shortCode: teacher.shortCode,
      fullName: teacher.fullName,
      designation: teacher.designation,
      departmentCode: teacher.homeDepartmentId ? deptById.get(teacher.homeDepartmentId)?.code ?? null : null,
      phone: teacher.publishPhone ? teacher.phonePrivate : null,
      email: teacher.publishEmail ? teacher.email : null,
      status: teacher.status,
    })),
    courses: courseRows.map((course) => ({
      code: course.code,
      title: course.title,
      credits: Number(course.credits),
      courseType: course.courseType,
      semester: course.semester,
    })),
    // A number that is not to be printed is left out here too, so the draft sheet equals the published one (CON-01 D-3).
    classRepresentatives: representatives.map(({ stream, batchLabel, fullName, phone, publishPhone, sortOrder }) => ({ stream, batchLabel, fullName, phone: publishPhone ? phone : null, sortOrder })),
    queryContacts: contactRows.map((contact) => ({
      fullName: contact.fullName,
      designation: contact.designation,
      phone: contact.publishPhone ? contact.phone : "",
      email: contact.email,
      sortOrder: contact.sortOrder,
    })),
    sourceReconciliations: reconciliationRows.map((item) => ({
      detail: item.detail,
      status: item.status,
      sourceLabel: item.sourceLabel,
    })),
  };
  const normalizedPublished = published?.snapshot
    ? normalizePublicationSnapshot(published.snapshot, {
        term: {
          id: term.id,
          name: term.name,
          academicYear: term.academicYear,
          effectiveFrom: term.effectiveFrom,
        },
        batches: batchViews,
        breaks: breakViews,
        externals,
        issues: [],
        metadata: publicationMetadata,
      })
    : null;

  await assertTermContext(writeContext);
  return {
    writeContext,
    term: {
      id: term.id,
      name: term.name,
      academicYear: term.academicYear,
      startDate: term.startDate,
      endDate: term.endDate,
      effectiveFrom: term.effectiveFrom,
      status: term.status,
    },
    maintenance: { termStart: term.startDate, termEnd: term.endDate, entries: maintenanceRows.map(({ id, roomId, startDate, endDate, weekdays, startMinutes, endMinutes, reason, revision, cancelled }) => ({ id, roomId, startDate, endDate, weekdays, startMinutes, endMinutes, reason, revision, cancelled })), meetingDates: Object.fromEntries(meetingRows.filter((m) => meetingViews.some((v) => v.id === m.id)).map((m) => [m.id, { effectiveFrom: m.effectiveFrom, effectiveTo: m.effectiveTo }])) },
    departments: deptRows.map((d) => ({ id: d.id, code: d.code, name: d.name })),
    teachers: teacherRows.map((t) => ({
      id: t.id,
      shortCode: t.shortCode,
      fullName: t.fullName,
      designation: t.designation,
      employmentType: t.employmentType,
      homeDepartmentId: t.homeDepartmentId,
      homeDepartmentCode: t.homeDepartmentId ? deptById.get(t.homeDepartmentId)?.code ?? null : null,
      homeDepartmentName: t.homeDepartmentId ? deptById.get(t.homeDepartmentId)?.name ?? null : null,
      email: privateContacts ? t.email : null,
      phone: privateContacts ? t.phonePrivate : null,
      publishPhone: t.publishPhone,
      publishEmail: t.publishEmail,
      status: t.status,
      notes: t.notes,
      advisoryLoadUnits: t.advisoryLoadUnits == null ? null : Number(t.advisoryLoadUnits),
      loadLimit: effectiveLimit(t.advisoryLoadUnits),
    })),
    rooms: roomRows.map((r) => ({
      id: r.id,
      code: r.code,
      building: r.building,
      roomType: r.roomType,
      capabilities: Array.isArray(r.capabilities) ? r.capabilities.filter((value): value is string => typeof value === "string") : [],
      capacity: r.capacity,
      owningDepartmentCode: r.owningDepartmentId ? deptById.get(r.owningDepartmentId)?.code ?? null : null,
      isActive: r.isActive,
      notes: r.notes,
    })),
    courses: courseRows.map((c) => ({
      id: c.id,
      isActive: c.isActive,
      code: c.code,
      title: c.title,
      credits: Number(c.credits),
      courseType: c.courseType,
      semester: c.semester,
      owningDepartmentCode: c.owningDepartmentId ? deptById.get(c.owningDepartmentId)?.code ?? null : null,
      needsLab: c.needsLab,
      requiredRoomCapability: c.requiredRoomCapability,
    })),
    batches: batchViews,
    meetings: meetingViews,
    meetingRevisions: Object.fromEntries(meetingRows.map((m) => [m.id, m.revision])),
    externals,
    ...(coveredCommitmentIds.length ? { coveredCommitmentIds } : {}),
    breaks: breakViews,
    timeGrid,
    windows: windowRows.filter((w) => w.termId == null || w.termId === term.id).map((w) => ({
      id: w.id, termId: w.termId, batchId: w.batchId, stream: w.stream, dayOfWeek: w.dayOfWeek,
      startMinutes: w.startMinutes, endMinutes: w.endMinutes,
      note: w.requiresExceptionNote,
    })),
    allocations,
    coverage: coverage.sort((a, b) => a.courseCode.localeCompare(b.courseCode) || a.audience.localeCompare(b.audience)),
    versions: versionRows.map((v) => ({
      id: v.id,
      versionNumber: v.versionNumber,
      state: v.state,
      effectiveFrom: v.effectiveFrom,
      effectiveTo: v.effectiveTo,
      publishedAt: v.publishedAt ? v.publishedAt.toISOString() : null,
      publishedBy: v.publishedBy,
      changeSummary: v.changeSummary,
      meetingCount: v.snapshot && typeof v.snapshot === "object"
        ? ((v.snapshot as { meetings?: unknown[] }).meetings?.length ?? 0)
        : 0,
    })),
    publishedSnapshot: normalizedPublished?.snapshot
      ? {
          ...normalizedPublished.snapshot,
          metadata: privateContacts
            ? normalizedPublished.snapshot.metadata
            : normalizedPublished.snapshot.schemaVersion === 6 && normalizedPublished.snapshot.publicContacts
              ? {
                  courses: normalizedPublished.snapshot.metadata.courses,
                  teachers: normalizedPublished.snapshot.publicContacts.teachers.map((t) => ({
                    shortCode: t.shortCode, fullName: t.fullName, designation: t.designation,
                    departmentCode: null, phone: t.phone, email: t.email, status: "active",
                  })),
                  classRepresentatives: normalizedPublished.snapshot.publicContacts.classRepresentatives.map((r) => ({ ...r })),
                  queryContacts: normalizedPublished.snapshot.publicContacts.queryContacts.map((q) => ({
                    fullName: q.fullName, designation: q.designation, phone: q.phone ?? "", email: null, sortOrder: q.sortOrder,
                  })),
                  sourceReconciliations: [],
                  vacancyCodes: normalizedPublished.snapshot.publicContacts.vacancyCodes,
                  contactsRedacted: !normalizedPublished.snapshot.publicContacts.enabled,
                }
              : publicMetadata(normalizedPublished.snapshot.metadata),
        }
      : null,
    publishedSnapshotLegacy: normalizedPublished?.legacyContext ?? false,
    publicationMetadata: privateContacts ? publicationMetadata : publicMetadata(publicationMetadata),
    classRepresentatives: representatives.map((representative) => ({ ...representative, phone: privateContacts ? representative.phone : null })),
    queryContacts: contactRows.map((contact) => ({
      id: contact.id,
      fullName: contact.fullName,
      designation: contact.designation,
      phone: privateContacts ? contact.phone : "",
      email: privateContacts ? contact.email : null,
      purpose: contact.purpose,
      publishPhone: contact.publishPhone,
      sortOrder: contact.sortOrder,
    })).sort((a, b) => a.sortOrder - b.sortOrder),
    sourceReconciliations: reconciliationRows.map((item) => ({
      id: item.id,
      detail: item.detail,
      status: item.status,
      sourceLabel: item.sourceLabel,
    })),
    institution,
  };
}
