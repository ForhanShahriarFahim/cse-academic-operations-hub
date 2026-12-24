/**
 * RUT-05A dated class changes: field rules, the schedule for a date and the
 * placement checks. Database-free: the server recomputes everything here inside
 * the write transaction, and every screen reads the same projection.
 *
 * Schedule for a date = routine classes in force (published while in force,
 * otherwise the working draft) → calendar closures → active class changes.
 */
import { routineClassesOn, weekdayOf, type RoutineSource } from "./attendance-schedule";
import { lookupDate, type CalendarEntry, type CalendarTerm, type Lookup, type TeachingRange } from "./calendar-records";
import { maintenanceOnDate, physicalOD, type MaintenanceEntry } from "./room-maintenance";
import { roomFit } from "./room-records";
import type { AudienceRef, ExternalCommitmentView, MeetingView } from "./serialize";
import { blockingBreaks, periodsFor, type TimeGrid } from "./time-grid";
import { fmtRange } from "./time";
import { leaveAt, type LeaveSpan } from "./leave-span";

export const CHANGE_KINDS = ["cancel", "makeup", "substitute"] as const;
export type ChangeKind = typeof CHANGE_KINDS[number];
export const CHANGE_KIND_LABELS: Record<ChangeKind, string> = { cancel: "Cancelled", makeup: "Make-up", substitute: "Substitute" };
export const REASON_CATEGORIES = ["teacher_unavailable", "department_event", "room_unavailable", "other"] as const;
export type ReasonCategory = typeof REASON_CATEGORIES[number];
export const REASON_LABELS: Record<ReasonCategory, string> = {
  teacher_unavailable: "Teacher unavailable", department_event: "Department event", room_unavailable: "Room unavailable", other: "Other",
};
export const NOTE_MIN = 3, NOTE_MAX = 300, STEP_MINUTES = 5, UPCOMING_DAYS = 14;
export const NOTE_HINT = `${NOTE_MIN}–${NOTE_MAX} characters. Do not include student marks, grades or contact details.`;

/** Confirmations a coordinator ticks in words before a save (D-5). */
export const CONFIRMATIONS = ["holdAnyway", "classHours", "roomFit", "pastDate"] as const;
export type Confirmation = typeof CONFIRMATIONS[number];
export const CONFIRMATION_LABELS: Record<Confirmation, string> = {
  holdAnyway: "Hold this class anyway",
  classHours: "Hold this class outside class hours anyway",
  roomFit: "Use this room anyway",
  pastDate: "Record this change for a past date",
};

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

/** The routine class as it was when a cancel or substitute was recorded (D-3). */
export interface RoutineCopy {
  source: "published" | "draft";
  version: number | null;
  dayOfWeek: number;
  startMinutes: number;
  endMinutes: number;
  roomIds: number[];
  teacherIds: number[];
  /** Substitute only: the routine teachers the substitute replaces. */
  replacedTeacherIds?: number[];
}

export interface ClassChange {
  id: number;
  kind: ChangeKind;
  status: "active" | "withdrawn";
  classDate: string;
  teachingGroupId: number;
  meetingId: number | null;
  startMinutes: number;
  endMinutes: number;
  copy: RoutineCopy | null;
  substituteTeacherId: number | null;
  replacesChangeId: number | null;
  reasonCategory: ReasonCategory | null;
  note: string | null;
  /** Make-up rooms and teachers. */
  roomIds: number[];
  teacherIds: number[];
  recordedBy: string;
  recordedAt: string;
  withdrawnBy: string | null;
  withdrawnAt: string | null;
  withdrawReason: string | null;
  /** LEAVE-01A D-7: the leave this change was made for. */
  leaveRequestId?: number | null;
}

export interface GroupInfo {
  id: number;
  courseCode: string;
  courseTitle: string;
  courseType: string;
  requiredRoomCapability: string | null;
  audiences: Pick<AudienceRef, "batchId" | "batchLabel" | "stream" | "studentCount">[];
  externalAudienceLabel: string | null;
  externalStudentCount: number | null;
  /** Teachers assigned by allocation or by a routine class. */
  teacherIds: number[];
}

export interface TeacherBrief { id: number; shortCode: string; fullName: string; status: string }
export interface RoomBrief { id: number; code: string; building: string; roomType: string; capabilities: string[]; capacity: number | null; isActive: boolean }

export interface ScheduleContext {
  routine: RoutineSource<MeetingView>;
  publishedVersion: number | null;
  term: CalendarTerm;
  teaching: Pick<TeachingRange, "start" | "end"> | null;
  calendarEntries: readonly CalendarEntry[];
  changes: readonly ClassChange[];
  groups: readonly GroupInfo[];
  teachers: readonly TeacherBrief[];
  rooms: readonly RoomBrief[];
  /** LEAVE-01A: approved leave, which makes a teacher busy (never type or reason). */
  leave?: readonly LeaveSpan[];
}

// ---------------------------------------------------------------------------
// Schedule for a date
// ---------------------------------------------------------------------------

export type EntryStatus = "scheduled" | "cancelled" | "closed";
export interface ScheduleEntry {
  key: string;
  basis: "routine" | "makeup";
  meetingId: number | null;
  teachingGroupId: number;
  /** Effective routine weekday of this class (for routine entries, matches meeting.dayOfWeek even on a day swap). */
  dayOfWeek?: number;
  startMinutes: number;
  endMinutes: number;
  courseCode: string;
  courseTitle: string;
  courseType: string;
  requiredRoomCapability: string | null;
  audience: string;
  batchIds: number[];
  audienceSize: number | null;
  audienceKnownSubtotal: number;
  rooms: RoomBrief[];
  /** Who teaches on this date (substitute applied). */
  teachers: TeacherBrief[];
  /** Routine teachers before any substitute. */
  routineTeachers: TeacherBrief[];
  cancellation: ClassChange | null;
  substitute: ClassChange | null;
  makeup: ClassChange | null;
  /** For a make-up: the cancellation it replaces. */
  replaces: ClassChange | null;
  /** For a cancelled routine class: its active make-up, if any. */
  replacedBy: ClassChange | null;
  closed: string | null;
  status: EntryStatus;
}
export interface DaySchedule {
  date: string;
  /** Effective routine weekday on this date (follows day swap when active, else calendarWeekday). */
  weekday: number | null;
  /** Natural civil weekday of `date` (0 = Saturday … 6 = Friday). */
  calendarWeekday?: number | null;
  /** Active whole-day routine swap on `date`, if any (CAL-01B D-1). */
  daySwap?: CalendarEntry | null;
  lookup: Lookup<CalendarEntry> | null;
  published: boolean;
  entries: ScheduleEntry[];
  /** Active cancel/substitute changes on this date whose routine class no longer matches the copy (D-3). */
  needsReview: ClassChange[];
}

const sorted = (values: readonly number[]) => [...new Set(values)].sort((a, b) => a - b);
const sameIds = (a: readonly number[], b: readonly number[]) => { const x = sorted(a), y = sorted(b); return x.length === y.length && x.every((v, i) => v === y[i]); };

export function audienceLabel(audiences: GroupInfo["audiences"], external: string | null): string {
  const parts = [...new Map(audiences.map(a => [a.batchId, a])).values()].map(a => `${a.stream === "DIPLOMA" ? "DIP" : a.stream} ${a.batchLabel}`);
  if (external?.trim()) parts.push(external.trim());
  return parts.join(" + ") || "No batch linked";
}
function audienceSize(audiences: GroupInfo["audiences"], external: string | null, externalCount: number | null): number | null {
  let total = 0;
  for (const a of new Map(audiences.map(a => [a.batchId, a])).values()) { if (a.studentCount == null) return null; total += a.studentCount; }
  if (external?.trim()) { if (externalCount == null) return null; total += externalCount; }
  return total;
}
function audienceSubtotal(audiences: GroupInfo["audiences"], external: string | null, externalCount: number | null): number {
  return [...new Map(audiences.map(a => [a.batchId, a])).values()].reduce((n, a) => n + (a.studentCount ?? 0), 0) + (external?.trim() ? externalCount ?? 0 : 0);
}

/** A copy of a routine class for storing with a cancel or substitute. */
export function copyOf(meeting: Pick<MeetingView, "dayOfWeek" | "startMinutes" | "endMinutes" | "rooms" | "teachers">, published: boolean, version: number | null): RoutineCopy {
  return { source: published ? "published" : "draft", version: published ? version : null, dayOfWeek: meeting.dayOfWeek, startMinutes: meeting.startMinutes,
    endMinutes: meeting.endMinutes, roomIds: sorted(meeting.rooms.map(r => r.id)), teacherIds: sorted(meeting.teachers.map(t => t.id)) };
}
/** Does the routine class still match the copy recorded with the change? Version and source may differ; the class must not. */
export function copyMatches(copy: RoutineCopy | null, meeting: Pick<MeetingView, "dayOfWeek" | "startMinutes" | "endMinutes" | "rooms" | "teachers">): boolean {
  return sameRoutineClass(copy, { ...meeting, roomIds: meeting.rooms.map(r => r.id), teacherIds: meeting.teachers.map(t => t.id) });
}
export type RoutineFacts = Pick<RoutineCopy, "dayOfWeek" | "startMinutes" | "endMinutes" | "roomIds" | "teacherIds">;
/** The one comparison behind D-3, shared with the expected-class report. */
export function sameRoutineClass(copy: RoutineFacts | null, slot: RoutineFacts): boolean {
  return !!copy && copy.dayOfWeek === slot.dayOfWeek && copy.startMinutes === slot.startMinutes && copy.endMinutes === slot.endMinutes
    && sameIds(copy.roomIds, slot.roomIds) && sameIds(copy.teacherIds, slot.teacherIds);
}

const CLOSED_STATUSES = new Set(["suspended", "outside_teaching"]);

export function scheduleOn(ctx: ScheduleContext, date: string): DaySchedule {
  const calendarWeekday = weekdayOf(date);
  if (calendarWeekday == null) return { date, weekday: null, calendarWeekday: null, daySwap: null, lookup: null, published: false, entries: [], needsReview: [] };
  const lookup = lookupDate(date, ctx.term, ctx.teaching, ctx.calendarEntries);
  const weekday = lookup.effectiveWeekday ?? calendarWeekday;
  const closed = CLOSED_STATUSES.has(lookup.status) ? (lookup.closures.map(entry => entry.title).join(", ") || lookup.label) : null;
  const { published, classes } = routineClassesOn(ctx.routine, date, undefined, weekday);
  const teacher = (id: number): TeacherBrief => ctx.teachers.find(t => t.id === id) ?? { id, shortCode: `#${id}`, fullName: "Unknown teacher", status: "unknown" };
  const room = (id: number): RoomBrief => ctx.rooms.find(r => r.id === id) ?? { id, code: `#${id}`, building: "", roomType: "", capabilities: [], capacity: null, isActive: false };
  const active = ctx.changes.filter(change => change.status === "active" && change.classDate === date);
  const needsReview: ClassChange[] = [];
  const applied = new Map<number, { cancel?: ClassChange; substitute?: ClassChange }>();
  for (const change of active) {
    if (change.kind === "makeup" || change.meetingId == null) continue;
    const meeting = classes.find(m => m.id === change.meetingId);
    if (!meeting || !copyMatches(change.copy, meeting) || meeting.teachingGroupId !== change.teachingGroupId) { needsReview.push(change); continue; }
    const slot = applied.get(meeting.id) ?? {};
    slot[change.kind === "cancel" ? "cancel" : "substitute"] = change;
    applied.set(meeting.id, slot);
  }
  const makeups = active.filter(change => change.kind === "makeup");
  const entries: ScheduleEntry[] = classes.map(meeting => {
    const changes = applied.get(meeting.id) ?? {};
    const routineTeachers = meeting.teachers.map(t => teacher(t.id));
    const replaced = new Set(changes.substitute?.copy?.replacedTeacherIds ?? []);
    const teachers = changes.substitute?.substituteTeacherId != null
      ? [...routineTeachers.filter(t => !replaced.has(t.id)), teacher(changes.substitute.substituteTeacherId)]
      : routineTeachers;
    const cancellation = changes.cancel ?? null;
    return {
      key: `r${meeting.id}`, basis: "routine", meetingId: meeting.id, teachingGroupId: meeting.teachingGroupId, dayOfWeek: meeting.dayOfWeek,
      startMinutes: meeting.startMinutes, endMinutes: meeting.endMinutes, courseCode: meeting.courseCode, courseTitle: meeting.courseTitle,
      courseType: meeting.courseType, requiredRoomCapability: meeting.requiredRoomCapability,
      audience: audienceLabel(meeting.audiences, meeting.externalAudienceLabel), batchIds: sorted(meeting.audiences.map(a => a.batchId)),
      audienceSize: audienceSize(meeting.audiences, meeting.externalAudienceLabel, meeting.externalStudentCount),
      audienceKnownSubtotal: audienceSubtotal(meeting.audiences, meeting.externalAudienceLabel, meeting.externalStudentCount),
      rooms: meeting.rooms.map(r => room(r.id)), teachers, routineTeachers,
      cancellation, substitute: changes.substitute ?? null, makeup: null, replaces: null,
      replacedBy: cancellation ? makeups.find(m => m.replacesChangeId === cancellation.id) ?? ctx.changes.find(m => m.status === "active" && m.kind === "makeup" && m.replacesChangeId === cancellation.id) ?? null : null,
      closed, status: cancellation ? "cancelled" : closed ? "closed" : "scheduled",
    } satisfies ScheduleEntry;
  });
  for (const change of makeups) {
    const group = ctx.groups.find(g => g.id === change.teachingGroupId);
    entries.push({
      key: `m${change.id}`, basis: "makeup", meetingId: null, teachingGroupId: change.teachingGroupId, dayOfWeek: weekday,
      startMinutes: change.startMinutes, endMinutes: change.endMinutes,
      courseCode: group?.courseCode ?? `Group ${change.teachingGroupId}`, courseTitle: group?.courseTitle ?? "Unknown class group",
      courseType: group?.courseType ?? "theory", requiredRoomCapability: group?.requiredRoomCapability ?? null,
      audience: group ? audienceLabel(group.audiences, group.externalAudienceLabel) : "Unknown audience",
      batchIds: sorted(group?.audiences.map(a => a.batchId) ?? []),
      audienceSize: group ? audienceSize(group.audiences, group.externalAudienceLabel, group.externalStudentCount) : null,
      audienceKnownSubtotal: group ? audienceSubtotal(group.audiences, group.externalAudienceLabel, group.externalStudentCount) : 0,
      rooms: change.roomIds.map(room), teachers: change.teacherIds.map(teacher), routineTeachers: [],
      cancellation: null, substitute: null, makeup: change,
      replaces: change.replacesChangeId != null ? ctx.changes.find(c => c.id === change.replacesChangeId) ?? null : null, replacedBy: null,
      closed: null, status: "scheduled",
    });
  }
  entries.sort((a, b) => a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes || a.courseCode.localeCompare(b.courseCode) || a.key.localeCompare(b.key));
  return { date, weekday, calendarWeekday, daySwap: lookup.daySwap, lookup, published, entries, needsReview };
}

/** Active changes of one group that are in force: a cancel or substitute that needs review is not applied (D-3). */
export function appliedChanges(ctx: ScheduleContext, groupId: number): ClassChange[] {
  const active = ctx.changes.filter(c => c.status === "active" && c.teachingGroupId === groupId);
  const review = new Set([...new Set(active.filter(c => c.kind !== "makeup").map(c => c.classDate))].flatMap(date => scheduleOn(ctx, date).needsReview.map(c => c.id)));
  return active.filter(c => !review.has(c.id));
}

/** For pages every portal user may open: a change must not reveal that leave is behind it (LEAVE-01A D-6). */
export const withoutLeaveLink = <T extends ClassChange | null>(change: T): T => change && { ...change, leaveRequestId: null };
export const entryWithoutLeaveLinks = (entry: ScheduleEntry): ScheduleEntry => ({ ...entry, cancellation: withoutLeaveLink(entry.cancellation), substitute: withoutLeaveLink(entry.substitute),
  makeup: withoutLeaveLink(entry.makeup), replaces: withoutLeaveLink(entry.replaces), replacedBy: withoutLeaveLink(entry.replacedBy) });

/** Entries for one teacher: classes they teach that date, and their classes covered by someone else. */
export function teacherDay(schedule: DaySchedule, teacherId: number) {
  return schedule.entries.flatMap(entry => {
    const teaching = entry.teachers.some(t => t.id === teacherId);
    const covered = !teaching && entry.routineTeachers.some(t => t.id === teacherId);
    if (!teaching && !covered) return [];
    const covering = teaching && entry.substitute?.substituteTeacherId === teacherId;
    return [{ entry, role: covered ? "covered" as const : covering ? "covering" as const : "teaching" as const }];
  });
}

// ---------------------------------------------------------------------------
// Input parsing
// ---------------------------------------------------------------------------

export type ChangeInput =
  | { kind: "cancel"; classDate: string; meetingId: number; reasonCategory: ReasonCategory; note: string }
  | { kind: "substitute"; classDate: string; meetingId: number; substituteTeacherId: number; replacedTeacherIds: number[]; note: string }
  | { kind: "makeup"; classDate: string; teachingGroupId: number; startMinutes: number; endMinutes: number; roomIds: number[]; teacherIds: number[]; replacesChangeId: number | null; note: string | null };
export type ChangeParse = { ok: true; value: ChangeInput; confirmations: Confirmation[] } | { ok: false; errors: Record<string, string> };

const id = (value: unknown): number | null => {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d{1,9}$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const ids = (value: unknown): number[] | null => {
  const list = Array.isArray(value) ? value : typeof value === "string" && value.trim() ? value.split(",") : [];
  const parsed = list.map(id);
  return parsed.every((v): v is number => v != null) ? sorted(parsed) : null;
};
export function parseNote(value: unknown, required: boolean): string | null | undefined {
  if (value == null || (typeof value === "string" && value.trim() === "")) return required ? undefined : null;
  if (typeof value !== "string") return undefined;
  const text = value.trim().replace(/\s+/g, " ");
  return text.length >= NOTE_MIN && text.length <= NOTE_MAX ? text : undefined;
}
export function parseClassDate(value: unknown): string | null {
  return typeof value === "string" && weekdayOf(value.trim()) != null ? value.trim() : null;
}
/** "HH:MM" on a 5-minute step. */
export function parseClock(value: unknown): number | null {
  const match = typeof value === "string" ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim()) : null;
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes % STEP_MINUTES === 0 ? minutes : null;
}
export const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export function parseChange(raw: Record<string, unknown>): ChangeParse {
  const errors: Record<string, string> = {};
  const kind = raw.kind;
  const classDate = parseClassDate(raw.classDate);
  if (!classDate) errors.classDate = "Choose a real date.";
  const confirmations = (Array.isArray(raw.confirmations) ? raw.confirmations : []).filter((c): c is Confirmation => CONFIRMATIONS.includes(c as Confirmation));
  const noteMessage = `Enter a note of ${NOTE_MIN}–${NOTE_MAX} characters.`;
  if (kind === "cancel") {
    const meetingId = id(raw.meetingId); if (!meetingId) errors.meetingId = "Choose a routine class.";
    const reasonCategory = REASON_CATEGORIES.includes(raw.reasonCategory as ReasonCategory) ? raw.reasonCategory as ReasonCategory : null;
    if (!reasonCategory) errors.reasonCategory = "Choose a reason.";
    const note = parseNote(raw.note, true); if (!note) errors.note = noteMessage;
    if (Object.keys(errors).length) return { ok: false, errors };
    return { ok: true, confirmations, value: { kind, classDate: classDate!, meetingId: meetingId!, reasonCategory: reasonCategory!, note: note! } };
  }
  if (kind === "substitute") {
    const meetingId = id(raw.meetingId); if (!meetingId) errors.meetingId = "Choose a routine class.";
    const substituteTeacherId = id(raw.substituteTeacherId); if (!substituteTeacherId) errors.substituteTeacherId = "Choose the substitute teacher.";
    const replaced = ids(raw.replacedTeacherIds); if (!replaced || !replaced.length) errors.replacedTeacherIds = "Choose the teacher being replaced.";
    const note = parseNote(raw.note, true); if (!note) errors.note = noteMessage;
    if (Object.keys(errors).length) return { ok: false, errors };
    return { ok: true, confirmations, value: { kind, classDate: classDate!, meetingId: meetingId!, substituteTeacherId: substituteTeacherId!, replacedTeacherIds: replaced!, note: note! } };
  }
  if (kind === "makeup") {
    const teachingGroupId = id(raw.teachingGroupId); if (!teachingGroupId) errors.teachingGroupId = "Choose a class group.";
    const startMinutes = parseClock(raw.startTime), endMinutes = parseClock(raw.endTime);
    if (startMinutes == null) errors.startTime = "Enter a start time on a 5-minute step.";
    if (endMinutes == null) errors.endTime = "Enter an end time on a 5-minute step.";
    else if (startMinutes != null && endMinutes <= startMinutes) errors.endTime = "End after the start time.";
    const roomIds = ids(raw.roomIds); if (!roomIds?.length) errors.roomIds = "Choose at least one room.";
    const teacherIds = ids(raw.teacherIds); if (!teacherIds?.length) errors.teacherIds = "Choose at least one teacher.";
    const replacesRaw = raw.replacesChangeId == null || raw.replacesChangeId === "" ? null : id(raw.replacesChangeId);
    if (raw.replacesChangeId != null && raw.replacesChangeId !== "" && replacesRaw == null) errors.replacesChangeId = "Choose a cancelled class or Stand-alone.";
    const note = parseNote(raw.note, replacesRaw == null);
    if (note === undefined) errors.note = replacesRaw == null ? `A stand-alone make-up needs a reason of ${NOTE_MIN}–${NOTE_MAX} characters.` : `Keep the note to ${NOTE_MIN}–${NOTE_MAX} characters, or leave it empty.`;
    if (Object.keys(errors).length) return { ok: false, errors };
    return { ok: true, confirmations, value: { kind, classDate: classDate!, teachingGroupId: teachingGroupId!, startMinutes: startMinutes!, endMinutes: endMinutes!,
      roomIds: roomIds!, teacherIds: teacherIds!, replacesChangeId: replacesRaw, note: note ?? null } };
  }
  return { ok: false, errors: { kind: "Choose cancel, make-up or substitute." } };
}

// ---------------------------------------------------------------------------
// Checks (D-5)
// ---------------------------------------------------------------------------

export interface CheckItem { level: "blocker" | "confirm" | "info" | "clear"; code: string; message: string; confirmation?: Confirmation; entryKey?: string }
export interface PlacementEnv {
  maintenance: readonly MaintenanceEntry[];
  externals: readonly (ExternalCommitmentView & { lifecycleStatus?: string })[];
  timeGrid: TimeGrid;
  windows: readonly { termId: number | null; batchId: number | null; stream: string; dayOfWeek: number; startMinutes: number; endMinutes: number }[];
  today: string;
}
export interface Placement {
  classDate: string; teachingGroupId: number; startMinutes: number; endMinutes: number; roomIds: number[]; teacherIds: number[];
  /** Entries that are the change itself (substitute: its own routine class). */
  ignoreKeys?: string[];
}

const overlapping = (a: { startMinutes: number; endMinutes: number }, b: { startMinutes: number; endMinutes: number }) => a.startMinutes < b.endMinutes && b.startMinutes < a.endMinutes;
const describe = (entry: ScheduleEntry) => `${entry.courseCode} · ${entry.audience}, ${fmtRange(entry.startMinutes, entry.endMinutes)}${entry.basis === "makeup" ? " (make-up)" : ""}`;
function externalOn(row: PlacementEnv["externals"][number], date: string, weekday: number) {
  return row.verificationStatus === "verified" && (row.lifecycleStatus ?? "active") === "active" && row.dayOfWeek === weekday
    && row.startMinutes != null && row.endMinutes != null && (!row.effectiveFrom || row.effectiveFrom <= date) && (!row.effectiveTo || date <= row.effectiveTo);
}

type Window = Pick<Placement, "classDate" | "startMinutes" | "endMinutes" | "ignoreKeys">;

/** One teacher at one time on the schedule for that date. Shared by the save checks and RUT-05B search, so they cannot disagree. */
function teacherItem(ctx: ScheduleContext, schedule: DaySchedule, env: PlacementEnv, p: Window, teacherId: number): CheckItem {
  const ignore = new Set(p.ignoreKeys ?? []);
  const t = ctx.teachers.find(x => x.id === teacherId);
  const name = t?.shortCode ?? `#${teacherId}`;
  if (!t || t.status !== "active") return { level: "blocker", code: "teacher_inactive", message: `${name} is not an active teacher.` };
  if (leaveAt(ctx.leave, teacherId, p.classDate, p)) return { level: "blocker", code: "teacher_on_leave", message: `${name} is on leave.` };
  const busy = schedule.entries.find(e => e.status === "scheduled" && !ignore.has(e.key) && overlapping(e, p) && e.teachers.some(x => x.id === teacherId));
  if (busy) return { level: "blocker", code: "teacher_overlap", message: `${name} is teaching ${describe(busy)}.`, entryKey: busy.key };
  const external = env.externals.find(row => row.teacherId === teacherId && schedule.weekday != null && externalOn(row, p.classDate, schedule.weekday) && overlapping({ startMinutes: row.startMinutes!, endMinutes: row.endMinutes! }, p));
  if (external) return { level: "blocker", code: "teacher_external", message: `${name} has a verified ${external.counterpartDepartment} commitment, ${fmtRange(external.startMinutes!, external.endMinutes!)}.` };
  return { level: "clear", code: "teacher_free", message: `${name} is free.` };
}

/** Teacher overlaps for a placement, against the schedule for that date and verified external teaching. */
function teacherClashes(ctx: ScheduleContext, schedule: DaySchedule, env: PlacementEnv, p: Placement): CheckItem[] {
  return p.teacherIds.map(teacherId => teacherItem(ctx, schedule, env, p, teacherId));
}

/** What a room needs to seat: a class group's audience, or the RUT-05B search filters. */
type RoomUse = { group: GroupInfo } | { group: null; seats: number | null; capability: string | null };

/** One room at one time on the schedule for that date (RUT-05A make-up rules). Shared with RUT-05B search. */
function roomItem(ctx: ScheduleContext, schedule: DaySchedule, env: PlacementEnv, p: Window, roomId: number, use: RoomUse): CheckItem {
  const ignore = new Set(p.ignoreKeys ?? []);
  const room = ctx.rooms.find(r => r.id === roomId);
  if (!room) return { level: "blocker", code: "room_missing", message: "That room is not in the directory." };
  if (!room.isActive) return { level: "blocker", code: "room_inactive", message: `${room.code} is inactive.` };
  const booked = schedule.entries.find(e => e.status === "scheduled" && !ignore.has(e.key) && overlapping(e, p) && e.rooms.some(r => r.id === roomId));
  if (booked) return { level: "blocker", code: "room_overlap", message: `${room.code} is booked: ${describe(booked)}.`, entryKey: booked.key };
  const maintenance = env.maintenance.find(m => m.roomId === roomId && maintenanceOnDate(m, p.classDate) && overlapping({ startMinutes: m.startMinutes, endMinutes: m.endMinutes }, p));
  if (maintenance) return { level: "blocker", code: "room_maintenance", message: `${room.code} is under maintenance ${fmtRange(maintenance.startMinutes, maintenance.endMinutes)}: ${maintenance.reason}` };
  const external = env.externals.find(row => row.roomId === roomId && physicalOD(row.kind) && schedule.weekday != null && externalOn(row, p.classDate, schedule.weekday)
    && overlapping({ startMinutes: row.startMinutes!, endMinutes: row.endMinutes! }, p));
  if (external) return { level: "blocker", code: "room_external", message: `${room.code} is reserved by ${external.counterpartDepartment}, ${fmtRange(external.startMinutes!, external.endMinutes!)}.` };
  if (use.group) {
    const g = use.group;
    const size = audienceSize(g.audiences, g.externalAudienceLabel, g.externalStudentCount);
    const subtotal = audienceSubtotal(g.audiences, g.externalAudienceLabel, g.externalStudentCount);
    const fit = roomFit(room, { courseType: g.courseType, requiredRoomCapability: g.requiredRoomCapability, audienceSize: size, audienceKnownSubtotal: size == null ? subtotal : undefined });
    if (fit.length) return { level: "confirm", code: "room_fit", confirmation: "roomFit", message: `${room.code}: ${fit.join("; ")}.` };
  }
  return { level: "clear", code: "room_free", message: `${room.code} is free.` };
}

function dateItems(ctx: ScheduleContext, schedule: DaySchedule, env: PlacementEnv, date: string): CheckItem[] {
  const items: CheckItem[] = [];
  if (date < ctx.term.startDate || date > ctx.term.endDate) items.push({ level: "blocker", code: "outside_term", message: `Choose a date within ${ctx.term.name}.` });
  else if (schedule.lookup && CLOSED_STATUSES.has(schedule.lookup.status)) items.push({ level: "confirm", code: "closure", confirmation: "holdAnyway", message: `${schedule.lookup.label}${schedule.lookup.closures.length ? `: ${schedule.lookup.closures.map(e => e.title).join(", ")}` : ""}.` });
  if (date < env.today) items.push({ level: "confirm", code: "past", confirmation: "pastDate", message: "This date has already passed." });
  return items;
}

/** Checks for a make-up placement. A cancelled class frees its slot. */
export function checkMakeup(ctx: ScheduleContext, schedule: DaySchedule, env: PlacementEnv, p: Placement): CheckItem[] {
  const items: CheckItem[] = [...dateItems(ctx, schedule, env, p.classDate)];
  const group = ctx.groups.find(g => g.id === p.teachingGroupId);
  if (!group) return [...items, { level: "blocker", code: "group", message: "That class group is not part of this term." }];
  const ignore = new Set(p.ignoreKeys ?? []);
  const live = schedule.entries.filter(e => e.status === "scheduled" && !ignore.has(e.key) && overlapping(e, p));
  items.push(...teacherClashes(ctx, schedule, env, p));
  const size = audienceSize(group.audiences, group.externalAudienceLabel, group.externalStudentCount);
  for (const roomId of p.roomIds) items.push(roomItem(ctx, schedule, env, p, roomId, { group }));
  if (size == null) items.push({ level: "info", code: "size_unknown", message: "The audience size is not fully known, so seating cannot be checked completely." });
  const batchClash = batchClashFor(live, group);
  if (batchClash) items.push({ level: "blocker", code: "batch_overlap", message: `${audienceLabel(group.audiences, group.externalAudienceLabel)} has ${describe(batchClash)}.`, entryKey: batchClash.key });
  else items.push({ level: "clear", code: "batch_free", message: `${audienceLabel(group.audiences, group.externalAudienceLabel)} has no other class at this time.` });
  if (schedule.weekday != null) {
    const hours = classHourProblems(ctx, env, group, schedule.weekday, p);
    if (hours.length) items.push({ level: "confirm", code: "class_hours", confirmation: "classHours", message: `${hours.join("; ")}.`.replace(/^./, c => c.toUpperCase()) });
  }
  return items;
}

function batchClashFor(live: readonly ScheduleEntry[], group: GroupInfo): ScheduleEntry | undefined {
  const batches = new Set(group.audiences.map(a => a.batchId));
  return live.find(e => e.teachingGroupId === group.id || e.batchIds.some(b => batches.has(b)));
}
const uniqueAudiences = (group: GroupInfo) => [...new Map(group.audiences.map(a => [a.batchId, a])).values()];
const batchName = (a: GroupInfo["audiences"][number]) => `${a.stream === "DIPLOMA" ? "DIP" : a.stream} ${a.batchLabel}`;
/** The class hours (permitted windows) of one batch on a weekday: its own windows, otherwise its stream's. */
function batchWindows(ctx: ScheduleContext, env: PlacementEnv, audience: GroupInfo["audiences"][number], weekday: number) {
  const inTerm = (w: PlacementEnv["windows"][number]) => w.dayOfWeek === weekday && (w.termId == null || w.termId === ctx.term.id);
  const own = env.windows.filter(w => w.batchId === audience.batchId && inTerm(w));
  return own.length ? own : env.windows.filter(w => w.batchId == null && w.stream === audience.stream && inTerm(w));
}
/** Why a time is outside a group's class hours or crosses a blocking break; empty when it fits. */
function classHourProblems(ctx: ScheduleContext, env: PlacementEnv, group: GroupInfo, weekday: number, p: { startMinutes: number; endMinutes: number }): string[] {
  const hours: string[] = [];
  for (const audience of uniqueAudiences(group)) {
    const name = batchName(audience);
    if (!batchWindows(ctx, env, audience, weekday).some(w => w.startMinutes <= p.startMinutes && p.endMinutes <= w.endMinutes)) hours.push(`${fmtRange(p.startMinutes, p.endMinutes)} is outside ${name}'s class hours on this day`);
    for (const pause of blockingBreaks(env.timeGrid, audience.stream, audience.batchId, audience.batchLabel, weekday))
      if (overlapping({ startMinutes: pause.start, endMinutes: pause.end }, p)) hours.push(`it overlaps ${name}'s ${pause.name} (${fmtRange(pause.start, pause.end)})`);
  }
  return hours;
}

/** Checks for a substitute on one routine class. */
export function checkSubstitute(ctx: ScheduleContext, schedule: DaySchedule, env: PlacementEnv, entry: ScheduleEntry, substituteTeacherId: number): CheckItem[] {
  return [...dateItems(ctx, schedule, env, schedule.date),
    ...teacherClashes(ctx, schedule, env, { classDate: schedule.date, teachingGroupId: entry.teachingGroupId, startMinutes: entry.startMinutes, endMinutes: entry.endMinutes,
      roomIds: entry.rooms.map(r => r.id), teacherIds: [substituteTeacherId], ignoreKeys: [entry.key] })];
}

export const blockers = (items: readonly CheckItem[]) => items.filter(i => i.level === "blocker");
export const neededConfirmations = (items: readonly CheckItem[]) => [...new Set(items.flatMap(i => i.level === "confirm" && i.confirmation ? [i.confirmation] : []))];
export const missingConfirmations = (items: readonly CheckItem[], given: readonly Confirmation[]) => neededConfirmations(items).filter(c => !given.includes(c));

// ---------------------------------------------------------------------------
// Refusals for recording and withdrawing
// ---------------------------------------------------------------------------

export type Refusal = { field: string; message: string } | null;

/** The routine entry a cancel or substitute names, or why it cannot be changed. */
export function routineTarget(schedule: DaySchedule, meetingId: number): { entry: ScheduleEntry | null; refusal: Refusal } {
  const entry = schedule.entries.find(e => e.basis === "routine" && e.meetingId === meetingId) ?? null;
  if (!entry) return { entry, refusal: { field: "meetingId", message: "That routine class is not scheduled on this date. Reload and choose again; nothing was saved." } };
  return { entry, refusal: null };
}

export function cancelRefusal(schedule: DaySchedule, meetingId: number): Refusal {
  const { entry, refusal } = routineTarget(schedule, meetingId);
  if (refusal) return refusal;
  if (entry!.cancellation) return { field: "meetingId", message: "This class is already cancelled on this date." };
  if (entry!.substitute) return { field: "meetingId", message: "This class has a substitute on this date. Withdraw the substitute first." };
  if (schedule.needsReview.some(c => c.meetingId === meetingId)) return { field: "meetingId", message: "A change on this class needs review. Withdraw it first." };
  return null;
}

export function substituteRefusal(ctx: ScheduleContext, schedule: DaySchedule, input: Extract<ChangeInput, { kind: "substitute" }>): Refusal {
  const { entry, refusal } = routineTarget(schedule, input.meetingId);
  if (refusal) return refusal;
  if (entry!.cancellation) return { field: "meetingId", message: "This class is cancelled on this date. Withdraw the cancellation first." };
  if (entry!.substitute) return { field: "meetingId", message: "This class already has a substitute on this date. Withdraw it first." };
  if (schedule.needsReview.some(c => c.meetingId === input.meetingId)) return { field: "meetingId", message: "A change on this class needs review. Withdraw it first." };
  const routineIds = entry!.routineTeachers.map(t => t.id);
  if (input.replacedTeacherIds.some(id => !routineIds.includes(id))) return { field: "replacedTeacherIds", message: "Choose a teacher of this routine class to replace." };
  if (routineIds.includes(input.substituteTeacherId)) return { field: "substituteTeacherId", message: "Choose a teacher who is not already teaching this class." };
  if (!ctx.teachers.some(t => t.id === input.substituteTeacherId && t.status === "active")) return { field: "substituteTeacherId", message: "Choose an active teacher." };
  return null;
}

export function makeupRefusal(ctx: ScheduleContext, input: Extract<ChangeInput, { kind: "makeup" }>): Refusal {
  const group = ctx.groups.find(g => g.id === input.teachingGroupId);
  if (!group) return { field: "teachingGroupId", message: "That class group is not part of this term." };
  if (input.replacesChangeId != null) {
    const cancelled = ctx.changes.find(c => c.id === input.replacesChangeId);
    if (!cancelled || cancelled.kind !== "cancel" || cancelled.status !== "active" || cancelled.teachingGroupId !== group.id)
      return { field: "replacesChangeId", message: "Choose an active cancellation of this class group, or Stand-alone." };
    if (ctx.changes.some(c => c.kind === "makeup" && c.status === "active" && c.replacesChangeId === cancelled.id))
      return { field: "replacesChangeId", message: "That cancelled class already has a make-up." };
  }
  return null;
}

export function withdrawRefusal(change: ClassChange | undefined): string | null {
  if (!change) return "That class change is not part of the active term.";
  if (change.status !== "active") return "This class change is already withdrawn.";
  return null;
}

/**
 * Why a cancel or substitute cannot be withdrawn: its class would return onto a room, teacher or batch that
 * another dated change has taken meanwhile (owner decision, 23 December 2026). Clashes inside the weekly
 * routine itself are not this change's doing and do not count.
 */
export function withdrawClash(ctx: ScheduleContext, change: ClassChange): string | null {
  if (change.kind === "makeup" || change.meetingId == null) return null;
  const mine = (e: ScheduleEntry) => e.basis === "routine" && e.meetingId === change.meetingId;
  const now = scheduleOn(ctx, change.classDate).entries.find(mine);
  if (!now || (now.cancellation?.id !== change.id && now.substitute?.id !== change.id)) return null;
  const after = scheduleOn({ ...ctx, changes: ctx.changes.filter(c => c.id !== change.id) }, change.classDate);
  const back = after.entries.find(mine);
  if (!back || back.status !== "scheduled") return null;
  const cancelled = change.kind === "cancel";
  const teachers = back.teachers.filter(t => cancelled || !now.teachers.some(x => x.id === t.id));
  for (const other of after.entries) {
    if (other === back || other.status !== "scheduled" || !overlapping(other, back)) continue;
    const makeup = other.basis === "makeup";
    const teacher = teachers.find(t => other.teachers.some(x => x.id === t.id) && (makeup || other.substitute?.substituteTeacherId === t.id));
    const room = cancelled && makeup ? back.rooms.find(r => other.rooms.some(x => x.id === r.id)) : undefined;
    const batch = cancelled && makeup && (other.teachingGroupId === back.teachingGroupId || other.batchIds.some(b => back.batchIds.includes(b)));
    const taken = [room?.code, teacher?.shortCode, batch ? back.audience : null].filter(Boolean).join(", ");
    if (taken) return `${describe(other)} now uses ${taken} at this time. Withdraw or move that change first; nothing was changed.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Upcoming and review lists
// ---------------------------------------------------------------------------

export const addDays = (date: string, days: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

/** Active changes from `from` for `days` days, plus every active change in the term that needs review. */
export function upcomingChanges(ctx: ScheduleContext, from: string, days = UPCOMING_DAYS) {
  const to = addDays(from, days - 1);
  const dates = [...new Set(ctx.changes.filter(c => c.status === "active").map(c => c.classDate))];
  const review = new Set<number>();
  for (const date of dates) for (const change of scheduleOn(ctx, date).needsReview) review.add(change.id);
  const upcoming = ctx.changes.filter(c => c.status === "active" && c.classDate >= from && c.classDate <= to)
    .sort((a, b) => a.classDate.localeCompare(b.classDate) || a.startMinutes - b.startMinutes || a.id - b.id);
  return { from, to, upcoming, needsReview: ctx.changes.filter(c => review.has(c.id)).sort((a, b) => a.classDate.localeCompare(b.classDate) || a.id - b.id) };
}

export type TeacherChangeKind = "cancelled" | "makeup" | "covering" | "covered";
export interface TeacherChange { date: string; kind: TeacherChangeKind; entry: ScheduleEntry }
/** RUT-05A My routine: a teacher's cancelled classes, make-ups and covered or covering classes from `from` for `days` days. */
export function teacherChanges(ctx: ScheduleContext, teacherId: number, from: string, days = UPCOMING_DAYS): TeacherChange[] {
  const dates = new Set(ctx.changes.filter(c => c.status === "active").map(c => c.classDate));
  const result: TeacherChange[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    if (!dates.has(date)) continue;
    for (const { entry, role } of teacherDay(scheduleOn(ctx, date), teacherId)) {
      // The calendar closed the day after the substitute was recorded: nobody teaches it.
      if (entry.status === "closed") continue;
      const kind: TeacherChangeKind | null = entry.status === "cancelled" ? "cancelled" : role === "covered" ? "covered" : role === "covering" ? "covering" : entry.basis === "makeup" ? "makeup" : null;
      if (kind) result.push({ date, kind, entry });
    }
  }
  return result;
}

/** A short description of a change for lists and audit details. */
export function changeSummary(ctx: Pick<ScheduleContext, "groups" | "teachers">, change: ClassChange): string {
  const group = ctx.groups.find(g => g.id === change.teachingGroupId);
  const what = group ? `${group.courseCode} · ${audienceLabel(group.audiences, group.externalAudienceLabel)}` : `Group ${change.teachingGroupId}`;
  const time = fmtRange(change.startMinutes, change.endMinutes);
  if (change.kind === "substitute") {
    const sub = ctx.teachers.find(t => t.id === change.substituteTeacherId)?.shortCode ?? "substitute";
    const replaced = (change.copy?.replacedTeacherIds ?? []).map(id => ctx.teachers.find(t => t.id === id)?.shortCode ?? `#${id}`).join(", ");
    return `${what}, ${time}: ${sub} for ${replaced}`;
  }
  return `${what}, ${time}`;
}

// ---------------------------------------------------------------------------
// RUT-05B: who and what is free, suggested make-up times and change notices
// ---------------------------------------------------------------------------

export const LENGTH_MIN = 30, LENGTH_MAX = 240, NOTICE_MAX_DAYS = 14, FALLBACK_STEP = 30;
export const LEAVE_NOTE = "Approved leave is included. Pending applications are not.";

export interface AvailabilityQuery {
  classDate: string; startMinutes: number; endMinutes: number;
  /** Ranks teachers and judges room fit. */
  teachingGroupId?: number | null;
  /** Without a group: rooms must have these seats and capability. */
  seats?: number | null; capability?: string | null;
  /** Entries that are the change being made (a substitute's own class). */
  ignoreKeys?: string[];
}
export type TeacherTier = "assigned" | "course" | "other";
export const TIER_LABELS: Record<TeacherTier, string> = { assigned: "Assigned to this group", course: "Teaches this course", other: "" };
type EntryBrief = Pick<ScheduleEntry, "courseCode" | "startMinutes" | "endMinutes">;
export interface TeacherVerdict {
  teacher: TeacherBrief; status: "free" | "busy"; reason: string | null; entryKey: string | null;
  tier: TeacherTier; classesThatDay: number; before: EntryBrief | null; after: EntryBrief | null;
}
export interface RoomVerdict { room: RoomBrief; status: "free" | "confirm" | "unavailable"; reason: string | null; entryKey: string | null }
export interface Availability { date: string; closure: string | null; outsideTerm: boolean; teachers: TeacherVerdict[]; rooms: RoomVerdict[] }

const tierOrder: Record<TeacherTier, number> = { assigned: 0, course: 1, other: 2 };
const roomOrder: Record<RoomVerdict["status"], number> = { free: 0, confirm: 1, unavailable: 2 };

/** The calendar warning for a date, or null on a teaching day. */
export function closureNote(schedule: DaySchedule): string | null {
  return schedule.lookup && CLOSED_STATUSES.has(schedule.lookup.status)
    ? `${schedule.lookup.label}${schedule.lookup.closures.length ? `: ${schedule.lookup.closures.map(e => e.title).join(", ")}` : ""}`
    : null;
}

/** RUT-05B D-1/D-2: every active teacher and room at a time on a date, with reasons, using the same rules as the save checks. */
export function availabilityAt(ctx: ScheduleContext, schedule: DaySchedule, env: PlacementEnv, q: AvailabilityQuery): Availability {
  const outsideTerm = q.classDate < ctx.term.startDate || q.classDate > ctx.term.endDate || schedule.weekday == null;
  const base = { date: q.classDate, closure: closureNote(schedule), outsideTerm };
  if (outsideTerm) return { ...base, teachers: [], rooms: [] };
  const w: Window = { classDate: q.classDate, startMinutes: q.startMinutes, endMinutes: q.endMinutes, ignoreKeys: q.ignoreKeys };
  const group = q.teachingGroupId != null ? ctx.groups.find(g => g.id === q.teachingGroupId) ?? null : null;
  const courseTeachers = new Set(group ? ctx.groups.filter(g => g.id !== group.id && g.courseCode === group.courseCode).flatMap(g => g.teacherIds) : []);
  const ignore = new Set(q.ignoreKeys ?? []);
  const live = schedule.entries.filter(e => e.status === "scheduled" && !ignore.has(e.key));
  const pick = (e: ScheduleEntry | undefined): EntryBrief | null => e ? { courseCode: e.courseCode, startMinutes: e.startMinutes, endMinutes: e.endMinutes } : null;
  const teachers = ctx.teachers.filter(t => t.status === "active").map((teacher): TeacherVerdict => {
    const item = teacherItem(ctx, schedule, env, w, teacher.id);
    const own = live.filter(e => e.teachers.some(t => t.id === teacher.id));
    const before = own.filter(e => e.endMinutes <= q.startMinutes).sort((a, b) => b.endMinutes - a.endMinutes)[0];
    const after = own.filter(e => e.startMinutes >= q.endMinutes).sort((a, b) => a.startMinutes - b.startMinutes)[0];
    return {
      teacher, status: item.level === "clear" ? "free" : "busy", reason: item.level === "clear" ? null : item.message, entryKey: item.entryKey ?? null,
      tier: group?.teacherIds.includes(teacher.id) ? "assigned" : courseTeachers.has(teacher.id) ? "course" : "other",
      classesThatDay: own.length, before: pick(before), after: pick(after),
    };
  }).sort((a, b) => (a.status === b.status ? 0 : a.status === "free" ? -1 : 1)
    || (a.status === "free" ? tierOrder[a.tier] - tierOrder[b.tier] || a.classesThatDay - b.classesThatDay : 0)
    || a.teacher.shortCode.localeCompare(b.teacher.shortCode));
  const need = group ? audienceSubtotal(group.audiences, group.externalAudienceLabel, group.externalStudentCount) : q.seats ?? 0;
  const seats = (r: RoomBrief) => r.capacity == null ? 2 : r.capacity >= need ? 0 : 1;
  const rooms = ctx.rooms.filter(r => r.isActive)
    .filter(r => group || ((!q.seats || (r.capacity != null && r.capacity >= q.seats)) && (!q.capability || r.capabilities.includes(q.capability))))
    .map((room): RoomVerdict => {
      const item = roomItem(ctx, schedule, env, w, room.id, group ? { group } : { group: null, seats: q.seats ?? null, capability: q.capability ?? null });
      return { room, status: item.level === "clear" ? "free" : item.level === "confirm" ? "confirm" : "unavailable", reason: item.level === "clear" ? null : item.message, entryKey: item.entryKey ?? null };
    })
    .sort((a, b) => roomOrder[a.status] - roomOrder[b.status] || seats(a.room) - seats(b.room)
      || (a.room.capacity ?? 0) - (b.room.capacity ?? 0) || a.room.code.localeCompare(b.room.code));
  return { ...base, teachers, rooms };
}

export interface SlotQuery { classDate: string; teachingGroupId: number; durationMinutes: number }
export interface MakeupSlot {
  startMinutes: number; endMinutes: number;
  freeTeachers: TeacherBrief[]; assignedCount: number;
  freeRooms: number; bestRoom: RoomBrief | null; bestNeedsConfirmation: boolean;
  complete: boolean;
}
export interface SlotResult { slots: MakeupSlot[]; skipped: { startMinutes: number; reason: string }[]; message: string | null; closure: string | null }

export function parseLength(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d{1,3}$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isInteger(n) && n >= LENGTH_MIN && n <= LENGTH_MAX && n % STEP_MINUTES === 0 ? n : null;
}

/** The length to offer first: the replaced cancellation's, otherwise the group's routine class length. */
export function defaultLength(ctx: ScheduleContext, teachingGroupId: number, replacesChangeId: number | null): number {
  const replaced = replacesChangeId != null ? ctx.changes.find(c => c.id === replacesChangeId) : undefined;
  const meetings = ctx.routine.published?.meetings.length ? ctx.routine.published.meetings : ctx.routine.draft;
  const routine = meetings.find(m => m.teachingGroupId === teachingGroupId);
  const length = replaced ? replaced.endMinutes - replaced.startMinutes : routine ? routine.endMinutes - routine.startMinutes : 75;
  return Math.min(LENGTH_MAX, Math.max(LENGTH_MIN, Math.round(length / STEP_MINUTES) * STEP_MINUTES));
}

/** RUT-05B D-3: candidate make-up starts for one class group on one date. Suggestions never save; the full check runs on Save change. */
export function makeupSlots(ctx: ScheduleContext, schedule: DaySchedule, env: PlacementEnv, q: SlotQuery): SlotResult {
  const closure = closureNote(schedule);
  const none = (message: string): SlotResult => ({ slots: [], skipped: [], closure, message });
  const group = ctx.groups.find(g => g.id === q.teachingGroupId);
  if (!group) return none("Choose a class group of this term.");
  if (q.classDate < ctx.term.startDate || q.classDate > ctx.term.endDate || schedule.weekday == null) return none(`Choose a date within ${ctx.term.name}.`);
  const weekday = schedule.weekday;
  const audiences = uniqueAudiences(group);
  if (!audiences.length) return none("This class group has no batch linked, so its class hours are unknown.");
  let starts = periodsFor(env.timeGrid, audiences, weekday).map(p => p.start);
  if (!starts.length) {
    starts = audiences.flatMap(a => batchWindows(ctx, env, a, weekday)).flatMap(w => {
      const out: number[] = [];
      for (let s = w.startMinutes; s + q.durationMinutes <= w.endMinutes; s += FALLBACK_STEP) out.push(s);
      return out;
    });
  }
  starts = [...new Set(starts)].sort((a, b) => a - b);
  const label = audienceLabel(group.audiences, group.externalAudienceLabel);
  if (!starts.length) return none(`${label} has no class hours on this day.`);
  const live = schedule.entries.filter(e => e.status === "scheduled");
  const slots: MakeupSlot[] = [], skipped: SlotResult["skipped"] = [];
  for (const start of starts) {
    const p = { startMinutes: start, endMinutes: start + q.durationMinutes };
    if (p.endMinutes > 24 * 60) continue;
    const hours = classHourProblems(ctx, env, group, weekday, p);
    if (hours.length) { skipped.push({ startMinutes: start, reason: hours.join("; ") }); continue; }
    const clash = batchClashFor(live.filter(e => overlapping(e, p)), group);
    if (clash) { skipped.push({ startMinutes: start, reason: `${label} has ${describe(clash)}` }); continue; }
    const found = availabilityAt(ctx, schedule, env, { classDate: q.classDate, ...p, teachingGroupId: group.id });
    const freeTeachers = found.teachers.filter(t => t.status === "free" && t.tier === "assigned").map(t => t.teacher);
    const free = found.rooms.filter(r => r.status === "free");
    const best = free[0] ?? found.rooms.find(r => r.status === "confirm") ?? null;
    slots.push({ ...p, freeTeachers, assignedCount: group.teacherIds.length, freeRooms: free.length, bestRoom: best?.room ?? null,
      bestNeedsConfirmation: best?.status === "confirm", complete: freeTeachers.length > 0 && best != null });
  }
  slots.sort((a, b) => Number(b.complete) - Number(a.complete) || a.startMinutes - b.startMinutes);
  return { slots, skipped, closure, message: slots.length ? null : `No ${q.durationMinutes}-minute start fits ${label}'s day on this date. Try a shorter length or another date.` };
}

// Change notices (D-4) -------------------------------------------------------

export interface NoticeQuery { from: string; to: string; batchId: number | null; teacherId: number | null; pagePerBatch: boolean }
export type NoticeParse = { ok: true; value: NoticeQuery } | { ok: false; errors: Record<string, string>; value: Partial<NoticeQuery> };
const dayCount = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

export function parseNoticeQuery(raw: Record<string, unknown>, term: Pick<CalendarTerm, "name" | "startDate" | "endDate">, fallback: string): NoticeParse {
  const errors: Record<string, string> = {};
  const blank = (v: unknown) => v == null || v === "";
  const from = blank(raw.from) ? fallback : parseClassDate(raw.from);
  const to = blank(raw.to) ? from : parseClassDate(raw.to);
  if (!from) errors.from = "Choose a real start date.";
  if (!to) errors.to = "Choose a real end date.";
  if (from && to) {
    if (to < from) errors.to = "End on or after the start date.";
    else if (dayCount(from, to) > NOTICE_MAX_DAYS) errors.to = `Choose at most ${NOTICE_MAX_DAYS} days.`;
    if (from < term.startDate || to > term.endDate) errors.from = `Choose dates within ${term.name} (${term.startDate} to ${term.endDate}).`;
  }
  const batchId = blank(raw.batch) ? null : id(raw.batch);
  if (!blank(raw.batch) && batchId == null) errors.batch = "Choose a listed batch.";
  const teacherId = blank(raw.teacher) ? null : id(raw.teacher);
  if (!blank(raw.teacher) && teacherId == null) errors.teacher = "Choose a listed teacher.";
  if (batchId != null && teacherId != null) errors.teacher = "Choose a batch or a teacher, not both.";
  const value = { from: from ?? undefined, to: to ?? undefined, batchId, teacherId, pagePerBatch: raw.pages === "batch" };
  return Object.keys(errors).length ? { ok: false, errors, value } : { ok: true, value: value as NoticeQuery };
}

export interface NoticeRow {
  changeId: number; date: string; kind: ChangeKind; courseCode: string; courseTitle: string; batch: string; batchIds: number[];
  startMinutes: number; routine: string; now: string; reason: string;
}
export interface Notice { rows: NoticeRow[]; needsReview: number; changeCount: number; latestChangeId: number | null }
const codeList = (list: readonly { shortCode: string }[]) => list.map(t => t.shortCode).join(", ");
const roomList = (list: readonly { code: string }[]) => list.map(r => r.code).join(" / ");
const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Tue 2 Dec" for an ISO date. */
export const shortDate = (date: string) => { const d = new Date(`${date}T00:00:00Z`); return `${WEEKDAY_NAMES[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()]}`; };

/** RUT-05B D-4: the rows of a change notice. Screen, A4 print and CSV all use these. Notes, recorders, withdrawn and Needs review changes are left out. */
export function noticeRows(ctx: ScheduleContext, q: NoticeQuery): Notice {
  const rows: NoticeRow[] = [];
  let needsReview = 0;
  const forBatch = (batchIds: readonly number[]) => q.batchId == null || batchIds.includes(q.batchId);
  for (let date = q.from; date <= q.to; date = addDays(date, 1)) {
    const day = scheduleOn(ctx, date);
    for (const change of day.needsReview) {
      const group = ctx.groups.find(g => g.id === change.teachingGroupId);
      const teacherHit = q.teacherId == null || !!change.copy?.teacherIds.includes(q.teacherId) || change.substituteTeacherId === q.teacherId;
      if (forBatch(group?.audiences.map(a => a.batchId) ?? []) && teacherHit) needsReview++;
    }
    for (const e of day.entries) {
      if (!forBatch(e.batchIds)) continue;
      if (q.teacherId != null && ![...e.teachers, ...e.routineTeachers].some(t => t.id === q.teacherId)) continue;
      const routineText = `${fmtRange(e.startMinutes, e.endMinutes)} · ${roomList(e.rooms)} · ${codeList(e.routineTeachers)}`;
      const base = { date, courseCode: e.courseCode, courseTitle: e.courseTitle, batch: e.audience, batchIds: e.batchIds, startMinutes: e.startMinutes };
      if (e.cancellation) rows.push({ ...base, changeId: e.cancellation.id, kind: "cancel", routine: routineText,
        now: e.replacedBy ? `Not held · make-up ${shortDate(e.replacedBy.classDate)} ${fmtRange(e.replacedBy.startMinutes, e.replacedBy.endMinutes)}` : "Not held",
        reason: e.cancellation.reasonCategory ? REASON_LABELS[e.cancellation.reasonCategory] : "—" });
      else if (e.substitute) rows.push({ ...base, changeId: e.substitute.id, kind: "substitute", routine: routineText,
        now: e.status === "closed" ? `Not held · ${e.closed}` : `Taught by ${codeList(e.teachers.filter(t => t.id === e.substitute!.substituteTeacherId))}`, reason: "—" });
      else if (e.makeup) rows.push({ ...base, changeId: e.makeup.id, kind: "makeup",
        routine: e.replaces ? `Replaces ${shortDate(e.replaces.classDate)} ${fmtRange(e.replaces.startMinutes, e.replaces.endMinutes)}` : "Stand-alone",
        now: `${fmtRange(e.startMinutes, e.endMinutes)} · ${roomList(e.rooms)} · ${codeList(e.teachers)}`, reason: "—" });
    }
  }
  rows.sort((a, b) => q.pagePerBatch
    ? a.batch.localeCompare(b.batch) || a.date.localeCompare(b.date) || a.startMinutes - b.startMinutes || a.changeId - b.changeId
    : a.date.localeCompare(b.date) || a.batch.localeCompare(b.batch) || a.startMinutes - b.startMinutes || a.changeId - b.changeId);
  const ids = [...new Set(rows.map(r => r.changeId))];
  return { rows, needsReview, changeCount: ids.length, latestChangeId: ids.length ? Math.max(...ids) : null };
}

export const NOTICE_CSV_HEADERS = ["date", "weekday", "change", "course_code", "course_title", "batch", "routine", "now", "reason", "change_id"] as const;
export function noticeCsvRows(notice: Notice): (string | number)[][] {
  return notice.rows.map(r => [r.date, shortDate(r.date).split(" ")[0], CHANGE_KIND_LABELS[r.kind], r.courseCode, r.courseTitle, r.batch, r.routine, r.now, r.reason, r.changeId]);
}

// Extra-load links (D-6) ------------------------------------------------------

export type ClaimCheck = { ok: true; change: ClassChange; entry: ScheduleEntry; role: "makeup" | "covering" } | { ok: false; reason: string };

/**
 * RUT-05B D-6: may this teacher record this class change as extra load? Only an
 * active make-up they taught, or a class they covered as substitute, on or before
 * today, that is applied on its date (not Needs review) and not already recorded.
 * The extra-load threshold is checked separately, as for any extra class.
 */
/** `recorded`: whether it is recorded already, or the teacher's extra classes; one recorded by hand at that time counts too. */
export type RecordedExtra = { classChangeId: number | null; classDate: string; startMinutes: number; endMinutes: number };
export function claimableChange(ctx: ScheduleContext, changeId: number, teacherId: number, today: string, recorded: boolean | readonly RecordedExtra[]): ClaimCheck {
  const change = ctx.changes.find(c => c.id === changeId);
  if (!change) return { ok: false, reason: "That class change is not part of this term." };
  if (change.status !== "active") return { ok: false, reason: "This class change was withdrawn." };
  if (change.kind === "cancel") return { ok: false, reason: "A cancelled class cannot be recorded as extra load." };
  if (change.classDate > today) return { ok: false, reason: "Available after the class date." };
  const entry = scheduleOn(ctx, change.classDate).entries.find(e => (change.kind === "makeup" ? e.makeup : e.substitute)?.id === change.id);
  if (!entry) return { ok: false, reason: "This change needs review, so it cannot be recorded as extra load." };
  if (entry.status === "cancelled") return { ok: false, reason: "A cancelled class cannot be recorded as extra load." };
  if (entry.status === "closed") return { ok: false, reason: `The calendar has no classes on this date (${entry.closed}), so it cannot be recorded as extra load.` };
  const taught = change.kind === "makeup" ? entry.teachers.some(t => t.id === teacherId) : change.substituteTeacherId === teacherId;
  if (!taught) return { ok: false, reason: change.kind === "makeup" ? "This teacher did not teach this make-up." : "This teacher did not cover this class." };
  const done = typeof recorded === "boolean" ? recorded : recorded.some(r => r.classChangeId === changeId || (r.classDate === change.classDate && overlapping(r, entry)));
  if (done) return { ok: false, reason: "Recorded as extra load." };
  return { ok: true, change, entry, role: change.kind === "makeup" ? "makeup" : "covering" };
}

/** RUT-05B My routine: this teacher's make-ups and covered classes from `from` back `days` days, newest first. */
export function pastTeacherChanges(ctx: ScheduleContext, teacherId: number, today: string, days = UPCOMING_DAYS): TeacherChange[] {
  const from = addDays(today, -(days - 1));
  return teacherChanges(ctx, teacherId, from, days).filter(c => c.kind === "makeup" || c.kind === "covering").reverse();
}
