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
import { blockingBreaks, type TimeGrid } from "./time-grid";
import { fmtRange } from "./time";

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
  weekday: number | null;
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
  return !!copy && copy.dayOfWeek === meeting.dayOfWeek && copy.startMinutes === meeting.startMinutes && copy.endMinutes === meeting.endMinutes
    && sameIds(copy.roomIds, meeting.rooms.map(r => r.id)) && sameIds(copy.teacherIds, meeting.teachers.map(t => t.id));
}

const CLOSED_STATUSES = new Set(["suspended", "outside_teaching"]);

export function scheduleOn(ctx: ScheduleContext, date: string): DaySchedule {
  const weekday = weekdayOf(date);
  if (weekday == null) return { date, weekday: null, lookup: null, published: false, entries: [], needsReview: [] };
  const lookup = lookupDate(date, ctx.term, ctx.teaching, ctx.calendarEntries);
  const closed = CLOSED_STATUSES.has(lookup.status) ? (lookup.closures.map(entry => entry.title).join(", ") || lookup.label) : null;
  const { published, classes } = routineClassesOn(ctx.routine, date);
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
      key: `r${meeting.id}`, basis: "routine", meetingId: meeting.id, teachingGroupId: meeting.teachingGroupId,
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
      key: `m${change.id}`, basis: "makeup", meetingId: null, teachingGroupId: change.teachingGroupId,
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
  return { date, weekday, lookup, published, entries, needsReview };
}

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

/** Teacher overlaps for a placement, against the schedule for that date and verified external teaching. */
function teacherClashes(ctx: ScheduleContext, schedule: DaySchedule, env: PlacementEnv, p: Placement): CheckItem[] {
  const items: CheckItem[] = [];
  const ignore = new Set(p.ignoreKeys ?? []);
  for (const teacherId of p.teacherIds) {
    const t = ctx.teachers.find(x => x.id === teacherId);
    const name = t?.shortCode ?? `#${teacherId}`;
    if (!t || t.status !== "active") { items.push({ level: "blocker", code: "teacher_inactive", message: `${name} is not an active teacher.` }); continue; }
    const busy = schedule.entries.find(e => e.status === "scheduled" && !ignore.has(e.key) && overlapping(e, p) && e.teachers.some(x => x.id === teacherId));
    if (busy) { items.push({ level: "blocker", code: "teacher_overlap", message: `${name} is teaching ${describe(busy)}.`, entryKey: busy.key }); continue; }
    const external = env.externals.find(row => row.teacherId === teacherId && schedule.weekday != null && externalOn(row, p.classDate, schedule.weekday) && overlapping({ startMinutes: row.startMinutes!, endMinutes: row.endMinutes! }, p));
    if (external) { items.push({ level: "blocker", code: "teacher_external", message: `${name} has a verified ${external.counterpartDepartment} commitment, ${fmtRange(external.startMinutes!, external.endMinutes!)}.` }); continue; }
    items.push({ level: "clear", code: "teacher_free", message: `${name} is free.` });
  }
  return items;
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
  const subtotal = audienceSubtotal(group.audiences, group.externalAudienceLabel, group.externalStudentCount);
  for (const roomId of p.roomIds) {
    const room = ctx.rooms.find(r => r.id === roomId);
    if (!room) { items.push({ level: "blocker", code: "room_missing", message: "That room is not in the directory." }); continue; }
    if (!room.isActive) { items.push({ level: "blocker", code: "room_inactive", message: `${room.code} is inactive.` }); continue; }
    const booked = live.find(e => e.rooms.some(r => r.id === roomId));
    if (booked) { items.push({ level: "blocker", code: "room_overlap", message: `${room.code} is booked: ${describe(booked)}.`, entryKey: booked.key }); continue; }
    const maintenance = env.maintenance.find(m => m.roomId === roomId && maintenanceOnDate(m, p.classDate) && overlapping({ startMinutes: m.startMinutes, endMinutes: m.endMinutes }, p));
    if (maintenance) { items.push({ level: "blocker", code: "room_maintenance", message: `${room.code} is under maintenance ${fmtRange(maintenance.startMinutes, maintenance.endMinutes)}: ${maintenance.reason}` }); continue; }
    const external = env.externals.find(row => row.roomId === roomId && physicalOD(row.kind) && schedule.weekday != null && externalOn(row, p.classDate, schedule.weekday)
      && overlapping({ startMinutes: row.startMinutes!, endMinutes: row.endMinutes! }, p));
    if (external) { items.push({ level: "blocker", code: "room_external", message: `${room.code} is reserved by ${external.counterpartDepartment}, ${fmtRange(external.startMinutes!, external.endMinutes!)}.` }); continue; }
    const fit = roomFit(room, { courseType: group.courseType, requiredRoomCapability: group.requiredRoomCapability, audienceSize: size, audienceKnownSubtotal: size == null ? subtotal : undefined });
    if (fit.length) items.push({ level: "confirm", code: "room_fit", confirmation: "roomFit", message: `${room.code}: ${fit.join("; ")}.` });
    else items.push({ level: "clear", code: "room_free", message: `${room.code} is free.` });
  }
  if (size == null) items.push({ level: "info", code: "size_unknown", message: "The audience size is not fully known, so seating cannot be checked completely." });
  const batches = new Set(group.audiences.map(a => a.batchId));
  const batchClash = live.find(e => e.teachingGroupId === group.id || e.batchIds.some(b => batches.has(b)));
  if (batchClash) items.push({ level: "blocker", code: "batch_overlap", message: `${audienceLabel(group.audiences, group.externalAudienceLabel)} has ${describe(batchClash)}.`, entryKey: batchClash.key });
  else items.push({ level: "clear", code: "batch_free", message: `${audienceLabel(group.audiences, group.externalAudienceLabel)} has no other class at this time.` });
  if (schedule.weekday != null) {
    const hours: string[] = [];
    for (const audience of new Map(group.audiences.map(a => [a.batchId, a])).values()) {
      const own = env.windows.filter(w => w.batchId === audience.batchId && w.dayOfWeek === schedule.weekday && (w.termId == null || w.termId === ctx.term.id));
      const windows = own.length ? own : env.windows.filter(w => w.batchId == null && w.stream === audience.stream && w.dayOfWeek === schedule.weekday && (w.termId == null || w.termId === ctx.term.id));
      const name = `${audience.stream === "DIPLOMA" ? "DIP" : audience.stream} ${audience.batchLabel}`;
      if (!windows.some(w => w.startMinutes <= p.startMinutes && p.endMinutes <= w.endMinutes)) hours.push(`${fmtRange(p.startMinutes, p.endMinutes)} is outside ${name}'s class hours on this day`);
      for (const pause of blockingBreaks(env.timeGrid, audience.stream, audience.batchId, audience.batchLabel, schedule.weekday))
        if (overlapping({ startMinutes: pause.start, endMinutes: pause.end }, p)) hours.push(`it overlaps ${name}'s ${pause.name} (${fmtRange(pause.start, pause.end)})`);
    }
    if (hours.length) items.push({ level: "confirm", code: "class_hours", confirmation: "classHours", message: `${hours.join("; ")}.`.replace(/^./, c => c.toUpperCase()) });
  }
  return items;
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
