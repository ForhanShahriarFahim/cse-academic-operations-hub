/**
 * LEAVE-01A rules: leave types and allowances, counting days, balances, the
 * application lifecycle, privacy, affected classes and "who is away".
 * Database-free: the server recomputes everything here inside the write
 * transaction, and every screen reads the same projections.
 */
import type { CalendarEntry, CalendarTerm } from "./calendar-records";
import { scheduleOn, shortDate, teacherDay, type ClassChange, type ScheduleContext, type ScheduleEntry, type TeacherBrief } from "./class-changes";
import { HALF_SHORT, LEAVE_HALVES, spanWindow, type LeaveHalf, type LeaveSpan } from "./leave-span";
import { fmtRange } from "./time";

export const LEAVE_STATUSES = ["pending", "approved", "rejected", "withdrawn", "cancelled"] as const;
export type LeaveStatus = typeof LEAVE_STATUSES[number];
export const LEAVE_STATUS_LABELS: Record<LeaveStatus, string> = { pending: "Pending", approved: "Approved", rejected: "Rejected", withdrawn: "Withdrawn", cancelled: "Cancelled" };
export const TYPE_NAME_MIN = 2, TYPE_NAME_MAX = 60, REASON_MIN = 3, REASON_MAX = 500, ARRANGEMENTS_MAX = 300, COMMENT_MAX = 500;
export const ALLOWANCE_MIN = 0.5, ALLOWANCE_MAX = 365, RANGE_MAX_DATES = 90, AWAY_MAX_DAYS = 14;
/** Holidays that are not counted as leave days (D-3). */
export const NON_COUNTED_KINDS = new Set(["public_holiday", "university_holiday"]);

type Errors = Record<string, string>;

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

export function isCivilDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function datesBetween(first: string, last: string): string[] {
  const out: string[] = [];
  for (let d = first; d <= last && out.length <= 400; d = addDays(d, 1)) out.push(d);
  return out;
}
/** D-2: the leave year is the calendar year. */
export const leaveYear = (date: string) => Number(date.slice(0, 4));
/** "Tue 12 Jan" and "Tue 12 Jan 2027", the same style as class changes. */
export const shortDay = (date: string) => shortDate(date);
export const fullDay = (date: string) => `${shortDate(date)} ${date.slice(0, 4)}`;
export function leaveDates(r: Pick<LeaveRequest, "firstDate" | "lastDate" | "half">): string {
  if (r.half) return `${fullDay(r.firstDate)}, ${r.half === "first" ? "first half" : "second half"}`;
  return r.firstDate === r.lastDate ? fullDay(r.firstDate) : `${shortDay(r.firstDate)} – ${fullDay(r.lastDate)}`;
}
export const formatDays = (days: number) => `${Number.isInteger(days) ? days : days.toFixed(1)} ${days === 1 ? "day" : "days"}`;

// ---------------------------------------------------------------------------
// Leave types and allowances (D-1)
// ---------------------------------------------------------------------------

export interface LeaveAllowance { year: number; days: number | null }
export interface LeaveType { id: number; departmentId: number; name: string; halfDays: boolean; status: "active" | "retired"; allowances: LeaveAllowance[]; updatedAt: string }

/** The allowance in force for a year: the latest one effective in or before it. Undefined when none is set yet. */
export function allowanceFor(type: Pick<LeaveType, "allowances">, year: number): LeaveAllowance | undefined {
  return [...type.allowances].filter(a => a.year <= year).sort((a, b) => b.year - a.year)[0];
}
export const allowanceLabel = (a: LeaveAllowance | undefined) => a === undefined ? "Not set" : a.days == null ? "No limit" : formatDays(a.days);

export function parseAllowance(value: unknown, unlimited: unknown): number | null | undefined {
  if (unlimited === true || unlimited === "on" || unlimited === "true") return null;
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value.trim()) : NaN;
  if (!Number.isFinite(n) || n < ALLOWANCE_MIN || n > ALLOWANCE_MAX || n * 2 !== Math.trunc(n * 2)) return undefined;
  return n;
}
const cleanText = (value: unknown) => typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
const multiline = (value: unknown) => typeof value === "string" ? value.trim().replace(/\r\n/g, "\n") : "";

export interface TypeFields { name: string; halfDays: boolean; year: number; days: number | null }
export function parseType(raw: Record<string, unknown>, existing: readonly Pick<LeaveType, "id" | "name">[], editingId: number | null, currentYear: number): { ok: true; value: TypeFields } | { ok: false; errors: Errors } {
  const errors: Errors = {};
  const name = cleanText(raw.name);
  if (name.length < TYPE_NAME_MIN || name.length > TYPE_NAME_MAX) errors.name = `Use ${TYPE_NAME_MIN}–${TYPE_NAME_MAX} characters.`;
  else if (existing.some(t => t.id !== editingId && t.name.toLowerCase() === name.toLowerCase())) errors.name = `A leave type called ${name} already exists.`;
  const days = parseAllowance(raw.days, raw.unlimited);
  if (days === undefined) errors.days = `Enter ${ALLOWANCE_MIN}–${ALLOWANCE_MAX} days in steps of 0.5, or choose No limit.`;
  const year = Number(raw.year);
  if (!Number.isInteger(year) || year < currentYear - 1 || year > currentYear + 5) errors.year = `Choose a year from ${currentYear - 1} to ${currentYear + 5}.`;
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { name, halfDays: raw.halfDays === true || raw.halfDays === "on" || raw.halfDays === "true", year, days: days as number | null } };
}

// ---------------------------------------------------------------------------
// Counting days (D-3)
// ---------------------------------------------------------------------------

export interface TermCalendar { term: Pick<CalendarTerm, "id" | "name" | "startDate" | "endDate">; entries: readonly Pick<CalendarEntry, "kind" | "title" | "startDate" | "endDate" | "followsWeekday">[] }
export interface DayCount { days: number; dates: number; holidays: { date: string; title: string }[]; uncovered: string[] }

export function countLeaveDays(firstDate: string, lastDate: string, half: LeaveHalf | null, calendars: readonly TermCalendar[]): DayCount {
  const dates = datesBetween(firstDate, half ? firstDate : lastDate);
  const holidays: DayCount["holidays"] = [], uncovered: string[] = [];
  let days = 0;
  for (const date of dates) {
    const cal = calendars.find(c => c.term.startDate <= date && date <= c.term.endDate);
    if (!cal) { uncovered.push(date); days += half ? 0.5 : 1; continue; }
    const holiday = cal.entries.find(e => NON_COUNTED_KINDS.has(e.kind) && e.startDate <= date && date <= e.endDate);
    if (holiday) { holidays.push({ date, title: holiday.title }); continue; }
    days += half ? 0.5 : 1;
  }
  return { days, dates: dates.length, holidays, uncovered };
}

export function countText(c: DayCount, half: LeaveHalf | null): string {
  if (half) return c.holidays.length ? `0 days: ${shortDay(c.holidays[0].date)} is a holiday (${c.holidays[0].title})` : "0.5 day";
  const less = c.holidays.length ? `, less ${c.holidays.length} ${c.holidays.length === 1 ? "holiday" : "holidays"} (${c.holidays.map(h => `${shortDay(h.date)}, ${h.title}`).join("; ")})` : "";
  return `${formatDays(c.days)}: ${c.dates} ${c.dates === 1 ? "date" : "dates"}${less}`;
}
export function uncoveredText(c: DayCount): string | null {
  if (!c.uncovered.length) return null;
  const range = c.uncovered.length === 1 ? shortDay(c.uncovered[0]) : `${shortDay(c.uncovered[0])} – ${shortDay(c.uncovered[c.uncovered.length - 1])}`;
  return `No term calendar covers ${range}; ${c.uncovered.length === 1 ? "it is" : "they are"} counted.`;
}

// ---------------------------------------------------------------------------
// Applications
// ---------------------------------------------------------------------------

export interface LeaveRequest {
  id: number;
  teacherId: number;
  departmentId: number | null;
  typeId: number;
  firstDate: string;
  lastDate: string;
  half: LeaveHalf | null;
  days: number;
  reason: string;
  arrangements: string | null;
  status: LeaveStatus;
  applicantUserId: number | null;
  recordedByUserId: number;
  decidedByUserId: number | null;
  decisionComment: string | null;
  decidedAt: string | null;
  cancelReason: string | null;
  cancelledByUserId: number | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApplicationFields { typeId: number; firstDate: string; lastDate: string; half: LeaveHalf | null; reason: string; arrangements: string | null }
export type ApplicationParse = { ok: true; value: ApplicationFields } | { ok: false; errors: Errors };

/** Field rules for an application (refusals that need no other records). */
export function parseApplication(raw: Record<string, unknown>, types: readonly Pick<LeaveType, "id" | "name" | "halfDays" | "status">[]): ApplicationParse {
  const errors: Errors = {};
  const typeId = Number(raw.typeId);
  const type = types.find(t => t.id === typeId);
  if (!type) errors.typeId = "Choose a leave type.";
  else if (type.status !== "active") errors.typeId = `${type.name} is retired and cannot be chosen.`;
  const halfRaw = raw.length === "half" ? raw.half : null;
  const half = halfRaw == null || halfRaw === "" ? null : (LEAVE_HALVES as readonly string[]).includes(String(halfRaw)) ? String(halfRaw) as LeaveHalf : undefined;
  if (raw.length === "half" && !half) errors.half = "Choose the first or second half.";
  if (half && type && !type.halfDays) errors.half = `${type.name} cannot be taken as a half day.`;
  const firstDate = isCivilDate(raw.firstDate) ? raw.firstDate : null;
  if (!firstDate) errors.firstDate = "Enter a valid date.";
  const lastDate = half ? firstDate : isCivilDate(raw.lastDate) ? raw.lastDate : null;
  if (!half && !lastDate) errors.lastDate = "Enter a valid date.";
  if (firstDate && lastDate && !errors.firstDate && !errors.lastDate) {
    if (lastDate < firstDate) errors.lastDate = "The last date cannot be before the first date.";
    else if (leaveYear(firstDate) !== leaveYear(lastDate)) errors.lastDate = "Leave cannot cross 31 December. Apply for each year separately.";
    else if (datesBetween(firstDate, lastDate).length > RANGE_MAX_DATES) errors.lastDate = `Apply for at most ${RANGE_MAX_DATES} dates at a time.`;
  }
  const reason = multiline(raw.reason);
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) errors.reason = `Give a reason of ${REASON_MIN}–${REASON_MAX} characters.`;
  const arrangements = multiline(raw.arrangements);
  if (arrangements.length > ARRANGEMENTS_MAX) errors.arrangements = `Keep the note to ${ARRANGEMENTS_MAX} characters.`;
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { typeId, firstDate: firstDate!, lastDate: lastDate!, half: half ?? null, reason, arrangements: arrangements || null } };
}

const live = (r: Pick<LeaveRequest, "status">) => r.status === "pending" || r.status === "approved";
/** Two requests share time when their dates meet, unless they are opposite halves of one date. */
export function requestsOverlap(a: Pick<LeaveRequest, "firstDate" | "lastDate" | "half">, b: Pick<LeaveRequest, "firstDate" | "lastDate" | "half">): boolean {
  if (a.firstDate > b.lastDate || b.firstDate > a.lastDate) return false;
  return !(a.half && b.half && a.half !== b.half);
}
/** The teacher's own pending or approved leave that overlaps, if any. */
export function overlapping(requests: readonly LeaveRequest[], teacherId: number, value: Pick<LeaveRequest, "firstDate" | "lastDate" | "half">, ignoreId: number | null = null): LeaveRequest | undefined {
  return requests.find(r => r.teacherId === teacherId && r.id !== ignoreId && live(r) && requestsOverlap(r, value));
}
export const overlapMessage = (r: LeaveRequest) => `You already have leave on ${leaveDates(r)}.`;
/** Teachers who may have leave recorded (not inactive, not placeholders). */
export const canHaveLeave = (status: string) => status === "active" || status === "on_leave";

// ---------------------------------------------------------------------------
// Balances
// ---------------------------------------------------------------------------

export interface Balance { typeId: number; typeName: string; year: number; allowance: number | null | undefined; taken: number; upcoming: number; pending: number; remaining: number | null }

/** Taken = approved leave that has started; upcoming = approved, not started; remaining excludes pending. */
export function balanceFor(type: Pick<LeaveType, "id" | "name" | "allowances">, year: number, requests: readonly LeaveRequest[], teacherId: number, today: string): Balance {
  const mine = requests.filter(r => r.teacherId === teacherId && r.typeId === type.id && leaveYear(r.firstDate) === year);
  const sum = (rows: LeaveRequest[]) => rows.reduce((n, r) => n + r.days, 0);
  const taken = sum(mine.filter(r => r.status === "approved" && r.firstDate <= today));
  const upcoming = sum(mine.filter(r => r.status === "approved" && r.firstDate > today));
  const pending = sum(mine.filter(r => r.status === "pending"));
  const allowance = allowanceFor(type, year);
  return { typeId: type.id, typeName: type.name, year, allowance: allowance?.days, taken, upcoming, pending,
    remaining: allowance == null || allowance.days == null ? null : allowance.days - taken - upcoming };
}

/** Why a balance has no remaining days: the type has no limit, or nobody has set its allowance for that year. */
export const noRemainingLabel = (balance: Pick<Balance, "allowance">): string => balance.allowance === undefined ? "allowance not set" : "no limit";

/** D-3: exceeding the balance warns, it never refuses. Null when within the allowance or unlimited. */
export function balanceWarning(balance: Balance, extraDays: number): string | null {
  if (balance.remaining == null) return null;
  const left = balance.remaining;
  const after = left - extraDays;
  if (after >= 0) return null;
  return `This is ${formatDays(-after)} more than the remaining ${formatDays(Math.max(left, 0))}${left < 0 ? " (already over)" : ""}.`;
}

// ---------------------------------------------------------------------------
// Lifecycle and permissions (D-5)
// ---------------------------------------------------------------------------

export interface LeaveActor { userId: number; teacherId: number | null; canApply: boolean; approveDepartments: "all" | number[]; manageDepartments: "all" | number[] }
const inDept = (set: "all" | number[], departmentId: number | null) => set === "all" || (departmentId != null && set.includes(departmentId));
export const canApproveFor = (actor: LeaveActor, departmentId: number | null) => inDept(actor.approveDepartments, departmentId);
export const canManageFor = (actor: LeaveActor, departmentId: number | null) => inDept(actor.manageDepartments, departmentId);
export const isOwn = (actor: LeaveActor, r: Pick<LeaveRequest, "teacherId">) => actor.teacherId != null && actor.teacherId === r.teacherId;
export const isParty = (actor: LeaveActor, r: Pick<LeaveRequest, "teacherId" | "applicantUserId" | "recordedByUserId">) =>
  isOwn(actor, r) || r.applicantUserId === actor.userId || r.recordedByUserId === actor.userId;

export type LeaveCommand = "approve" | "reject" | "withdraw" | "cancel";
/** Why an actor may not run a command now; null when allowed. Rechecked on the server inside the lock. */
export function commandRefusal(actor: LeaveActor, r: LeaveRequest, command: LeaveCommand, today: string): string | null {
  switch (command) {
    case "approve":
    case "reject":
      if (!canApproveFor(actor, r.departmentId)) return "You cannot decide leave for this teacher.";
      if (isOwn(actor, r)) return "You cannot decide your own leave.";
      if (r.status !== "pending") return `This application is ${LEAVE_STATUS_LABELS[r.status].toLowerCase()} and cannot be decided.`;
      return null;
    case "withdraw":
      if (r.status !== "pending") return "Only a pending application can be withdrawn.";
      if (!isParty(actor, r)) return "Only the applicant or whoever recorded it can withdraw this application.";
      return null;
    case "cancel":
      if (r.status !== "approved") return "Only approved leave can be cancelled.";
      if (today < r.firstDate) return isParty(actor, r) || (canApproveFor(actor, r.departmentId) && !isOwn(actor, r)) ? null : "You cannot cancel this leave.";
      if (isOwn(actor, r)) return "This leave has started. Ask an approver to cancel it.";
      return canApproveFor(actor, r.departmentId) ? null : "Only an approver can cancel leave that has started.";
  }
}
/** Is a cancellation reason required? After the first date, yes (3–500). */
export const cancelNeedsReason = (r: Pick<LeaveRequest, "firstDate">, today: string) => today >= r.firstDate;

export function parseComment(value: unknown, required: boolean): string | null | undefined {
  const text = multiline(value);
  if (!text) return required ? undefined : null;
  if (text.length < REASON_MIN || text.length > COMMENT_MAX) return undefined;
  return text;
}
export const COMMENT_HINT = `${REASON_MIN}–${COMMENT_MAX} characters.`;

// ---------------------------------------------------------------------------
// Privacy (D-6)
// ---------------------------------------------------------------------------

export type LeaveAudience = "full" | "coordinator" | "public";
/** What one actor may see of one request. */
export function audienceFor(actor: LeaveActor, r: LeaveRequest, canArrange: boolean): LeaveAudience {
  if (isParty(actor, r) || canApproveFor(actor, r.departmentId) || canManageFor(actor, r.departmentId)) return "full";
  return canArrange ? "coordinator" : "public";
}
export interface LeaveView {
  id: number; teacherId: number; firstDate: string; lastDate: string; half: LeaveHalf | null; status: LeaveStatus; audience: LeaveAudience;
  typeName: string | null; days: number | null; reason: string | null; arrangements: string | null; decisionComment: string | null; cancelReason: string | null;
}
/** One projection used by every reader. Null when the actor may not see the request at all. */
export function viewFor(r: LeaveRequest, audience: LeaveAudience, typeName: string): LeaveView | null {
  if (audience === "public" && r.status !== "approved") return null;
  if (audience === "coordinator" && !live(r)) return null;
  const full = audience === "full";
  return {
    id: r.id, teacherId: r.teacherId, firstDate: r.firstDate, lastDate: r.lastDate, half: r.half, status: r.status, audience,
    typeName: full ? typeName : null, days: full ? r.days : null, reason: full ? r.reason : null,
    arrangements: audience === "public" ? null : r.arrangements, decisionComment: full ? r.decisionComment : null, cancelReason: full ? r.cancelReason : null,
  };
}
export const typeLabel = (v: Pick<LeaveView, "typeName">) => v.typeName ?? "Leave";

/** Approved leave as spans for the free-teacher rule. */
export const spansOf = (requests: readonly Pick<LeaveRequest, "id" | "teacherId" | "firstDate" | "lastDate" | "half" | "status">[]): LeaveSpan[] =>
  requests.filter(r => r.status === "approved").map(r => ({ requestId: r.id, teacherId: r.teacherId, firstDate: r.firstDate, lastDate: r.lastDate, half: r.half }));

// ---------------------------------------------------------------------------
// Affected classes (D-7)
// ---------------------------------------------------------------------------

export type Arrangement = "not_arranged" | "cancelled" | "substitute" | "closed";
export interface AffectedClass {
  date: string; entry: ScheduleEntry; arrangement: Arrangement; label: string;
  /** The change that arranged it, and whether it was made for this leave. */
  change: ClassChange | null; linked: boolean;
}
export interface Affected { rows: AffectedClass[]; outsideTerm: string[]; toArrange: number; arranged: number }

/** Classes the teacher teaches on the schedule for each date (and half) of the request, with live arrangements. */
export function affectedClasses(ctx: ScheduleContext, r: Pick<LeaveRequest, "id" | "teacherId" | "firstDate" | "lastDate" | "half">): Affected {
  const rows: AffectedClass[] = [], outsideTerm: string[] = [];
  for (const date of datesBetween(r.firstDate, r.lastDate)) {
    if (date < ctx.term.startDate || date > ctx.term.endDate) { outsideTerm.push(date); continue; }
    const window = spanWindow(r, date)!;
    for (const { entry, role } of teacherDay(scheduleOn(ctx, date), r.teacherId)) {
      if (!(entry.startMinutes < window.endMinutes && window.startMinutes < entry.endMinutes)) continue;
      let arrangement: Arrangement, label: string, change: ClassChange | null = null;
      if (entry.status === "closed") { arrangement = "closed"; label = `Closed (${entry.closed})`; }
      else if (entry.status === "cancelled") {
        arrangement = "cancelled"; change = entry.cancellation;
        label = entry.replacedBy ? `Cancelled · make-up ${shortDay(entry.replacedBy.classDate)} ${fmtRange(entry.replacedBy.startMinutes, entry.replacedBy.endMinutes)}` : "Cancelled";
      } else if (role === "covered") {
        arrangement = "substitute"; change = entry.substitute;
        label = `Substitute: ${entry.teachers.filter(t => !entry.routineTeachers.some(x => x.id === t.id)).map(t => t.shortCode).join(", ") || "recorded"}`;
      } else { arrangement = "not_arranged"; label = role === "covering" ? "Not arranged (they were to cover this class)" : "Not arranged"; }
      rows.push({ date, entry, arrangement, label, change, linked: change?.leaveRequestId === r.id });
    }
  }
  const toArrange = rows.filter(x => x.arrangement !== "closed").length;
  return { rows, outsideTerm, toArrange, arranged: rows.filter(x => x.arrangement === "cancelled" || x.arrangement === "substitute").length };
}

/** Does a class-change link to this leave make sense? Checked on the server before saving the link. */
export function linkRefusal(r: Pick<LeaveRequest, "teacherId" | "firstDate" | "lastDate" | "half" | "status"> | undefined, entry: ScheduleEntry | null, date: string): string | null {
  if (!r) return "That leave application does not exist.";
  if (!live(r)) return "That leave is no longer pending or approved.";
  const window = spanWindow(r, date);
  if (!window) return "That leave does not cover this date.";
  if (!entry || !entry.routineTeachers.concat(entry.teachers).some(t => t.id === r.teacherId)) return "That teacher does not teach this class.";
  if (!(entry.startMinutes < window.endMinutes && window.startMinutes < entry.endMinutes)) return "That leave does not cover this class's time.";
  return null;
}

// ---------------------------------------------------------------------------
// Who is away
// ---------------------------------------------------------------------------

export interface AwayPerson { teacher: TeacherBrief; leave: LeaveSpan | null; classes: { entry: ScheduleEntry; covering: boolean }[] }
export interface AwayDay { date: string; outsideTerm: boolean; closure: string | null; onLeave: AwayPerson[]; teaching: AwayPerson[]; free: AwayPerson[] }

/** One date: each teacher who may have leave (plus any departed teacher with approved leave on that date, matching Leave calendar), as On leave, Teaching (with classes) or Free. */
export function awayOn(ctx: ScheduleContext, spans: readonly LeaveSpan[], date: string): AwayDay {
  const outsideTerm = date < ctx.term.startDate || date > ctx.term.endDate;
  const schedule = outsideTerm ? null : scheduleOn(ctx, date);
  const day: AwayDay = { date, outsideTerm, closure: schedule?.entries.find(e => e.status === "closed")?.closed ?? null, onLeave: [], teaching: [], free: [] };
  for (const teacher of [...ctx.teachers].sort((a, b) => a.shortCode.localeCompare(b.shortCode))) {
    const leave = spans.find(s => s.teacherId === teacher.id && spanWindow(s, date)) ?? null;
    if (!canHaveLeave(teacher.status) && !leave) continue;
    const classes = schedule ? teacherDay(schedule, teacher.id).filter(x => x.role !== "covered" && x.entry.status === "scheduled").map(x => ({ entry: x.entry, covering: x.role === "covering" })) : [];
    const person = { teacher, leave, classes };
    if (leave) day.onLeave.push(person); else if (classes.length) day.teaching.push(person); else day.free.push(person);
  }
  return day;
}

export interface AwayCell { kind: "leave" | "half" | "classes" | "free" | "closed" | "outside"; classes: number; label: string }
export function awayCell(day: AwayDay, teacherId: number): AwayCell {
  const p = [...day.onLeave, ...day.teaching, ...day.free].find(x => x.teacher.id === teacherId);
  if (!p) return { kind: "outside", classes: 0, label: "" };
  if (p.leave) return p.leave.half ? { kind: "half", classes: p.classes.length, label: `½ Leave${p.classes.length ? ` · ${p.classes.length}` : ""}` } : { kind: "leave", classes: 0, label: "Leave" };
  if (day.outsideTerm) return { kind: "outside", classes: 0, label: "" };
  if (day.closure && !p.classes.length) return { kind: "closed", classes: 0, label: "Closed" };
  return p.classes.length ? { kind: "classes", classes: p.classes.length, label: String(p.classes.length) } : { kind: "free", classes: 0, label: "" };
}
export const halfShort = (half: LeaveHalf | null) => half ? HALF_SHORT[half] : null;

export function parseAwayQuery(raw: Record<string, unknown>, today: string): { ok: true; from: string; to: string } | { ok: false; error: string; from: string; to: string } {
  const from = isCivilDate(raw.date) ? raw.date : today;
  const to = isCivilDate(raw.to) && raw.to !== "" ? raw.to : from;
  if (to < from) return { ok: false, error: "The end date cannot be before the start date.", from, to: from };
  if (datesBetween(from, to).length > AWAY_MAX_DAYS) return { ok: false, error: `Choose at most ${AWAY_MAX_DAYS} days.`, from, to: from };
  return { ok: true, from, to };
}
