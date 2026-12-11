/**
 * LEAVE-01B month calendar (D-5) and teacher week (D-6). Database-free. Both
 * take leave already reduced by `viewFor`, so privacy is decided in one place:
 * public viewers only ever pass approved leave without a type.
 */
import { followsRoutineLabel, kindLabel } from "./calendar-records";
import { scheduleOn, teacherDay, type ScheduleContext, type ScheduleEntry } from "./class-changes";
import { addDays, datesBetween, shortDay, type LeaveStatus, type TermCalendar } from "./leave";
import type { LeaveHalf } from "./leave-span";
import { fmtRange } from "./time";

/** More names than this end in "+ N more" (D-5). */
export const CALENDAR_NAMES_SHOWN = 4;
export const WEEKDAY_SHORT = ["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"] as const;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** 0 = Saturday … 6 = Friday, the portal's week. */
export const satIndex = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 1) % 7;
export const weekStartOf = (date: string) => addDays(date, -satIndex(date));

export const isMonth = (value: unknown): value is string => typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && Number(value.slice(0, 4)) >= 2000 && Number(value.slice(0, 4)) <= 2200;
export const parseMonth = (value: unknown, today: string) => isMonth(value) ? value : today.slice(0, 7);
export function shiftMonth(month: string, by: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by;
  return `${Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, "0")}`;
}
export function monthBounds(month: string): { first: string; last: string } {
  const first = `${month}-01`;
  return { first, last: addDays(`${shiftMonth(month, 1)}-01`, -1) };
}
export const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** Saturday-first weeks that cover the month; dates outside it fill the first and last weeks. */
export function monthWeeks(month: string): string[][] {
  const { first, last } = monthBounds(month);
  const weeks: string[][] = [];
  for (let start = weekStartOf(first); start <= last; start = addDays(start, 7)) weeks.push(datesBetween(start, addDays(start, 6)));
  return weeks;
}

/** Term calendar entries on a date, in words ("Victory Day · Public holiday"). */
export function calendarEntriesOn(calendars: readonly TermCalendar[], date: string): string[] {
  const seen = new Set<string>();
  for (const cal of calendars) for (const e of cal.entries) {
    if (e.startDate <= date && date <= e.endDate) {
      const label = e.kind === "day_swap" && e.followsWeekday != null
        ? `${e.title} · Day swap (${followsRoutineLabel(e.followsWeekday)})`
        : e.title.trim().toLowerCase() === kindLabel(e.kind).toLowerCase() ? e.title : `${e.title} · ${kindLabel(e.kind)}`;
      seen.add(label);
    }
  }
  return [...seen];
}
export const coveredByTerm = (calendars: readonly TermCalendar[], date: string) => calendars.some(c => c.term.startDate <= date && date <= c.term.endDate);

/** Leave as one viewer may see it (from `viewFor`): pending only reaches those allowed, the type only the full audience. */
export interface VisibleLeave { id: number; teacherId: number; firstDate: string; lastDate: string; half: LeaveHalf | null; status: LeaveStatus; typeName: string | null }
export const coversDate = (l: Pick<VisibleLeave, "firstDate" | "lastDate">, date: string) => l.firstDate <= date && date <= l.lastDate;
const showable = (l: VisibleLeave) => l.status === "approved" || l.status === "pending";
export const halfMark = (half: LeaveHalf | null) => half === "first" ? "½ AM" : half === "second" ? "½ PM" : "";

export interface CalendarMark { requestId: number; teacherId: number; code: string; name: string; half: LeaveHalf | null; pending: boolean; label: string }
export interface CalendarCell { date: string; inMonth: boolean; entries: string[]; marks: CalendarMark[]; hidden: number; uncovered: boolean }

/**
 * The month grid. `approvedOnly` is used for the print (D-5). `match` narrows the
 * names shown (search); it never changes what a viewer may see.
 */
export function leaveCalendar(month: string, leave: readonly VisibleLeave[], teachers: readonly { id: number; shortCode: string; fullName: string }[],
  calendars: readonly TermCalendar[], options: { approvedOnly?: boolean; match?: (t: { shortCode: string; fullName: string }) => boolean; limit?: number } = {}): CalendarCell[][] {
  const limit = options.limit ?? CALENDAR_NAMES_SHOWN;
  const rows = leave.filter(l => showable(l) && (!options.approvedOnly || l.status === "approved"));
  return monthWeeks(month).map(week => week.map(date => {
    const marks = rows.filter(l => coversDate(l, date)).flatMap(l => {
      const t = teachers.find(x => x.id === l.teacherId);
      if (!t || (options.match && !options.match(t))) return [];
      const pending = l.status === "pending";
      return [{ requestId: l.id, teacherId: l.teacherId, code: t.shortCode, name: t.fullName, half: l.half, pending,
        label: `${t.shortCode}${l.half ? ` ${halfMark(l.half)}` : ""}${pending ? " Pending" : ""}` }];
    }).sort((a, b) => Number(a.pending) - Number(b.pending) || a.code.localeCompare(b.code));
    return { date, inMonth: date.slice(0, 7) === month, entries: calendarEntriesOn(calendars, date), marks: marks.slice(0, limit), hidden: Math.max(marks.length - limit, 0), uncovered: !coveredByTerm(calendars, date) };
  }));
}

/** Days of the month the phone list shows: those with leave or a calendar entry. */
export const agendaDays = (weeks: CalendarCell[][]) => weeks.flat().filter(c => c.inMonth && (c.marks.length || c.hidden || c.entries.length));

/** Dates of the month that no term calendar covers, as one short phrase, or null. */
export function uncoveredRange(weeks: CalendarCell[][]): string | null {
  const dates = weeks.flat().filter(c => c.inMonth && c.uncovered).map(c => c.date);
  if (!dates.length) return null;
  return dates.length === 1 ? shortDay(dates[0]) : `${shortDay(dates[0])} – ${shortDay(dates.at(-1)!)}`;
}

// ---------------------------------------------------------------------------
// Teacher week (D-6)
// ---------------------------------------------------------------------------

export type WeekTone = "normal" | "cancelled" | "closed" | "makeup" | "substitute" | "covering";
export interface WeekClass { entry: ScheduleEntry; tone: WeekTone; label: string | null; time: string; rooms: string }
export interface WeekDay { date: string; weekday: string; outsideTerm: boolean; entries: string[]; leave: VisibleLeave[]; classes: WeekClass[] }

const codes = (list: readonly { shortCode: string }[]) => list.map(t => t.shortCode).join(", ");

/** One class as this teacher's week shows it, with its change marked. */
export function weekClass(entry: ScheduleEntry, role: "teaching" | "covered" | "covering", teacherId: number): WeekClass {
  const base = { entry, time: fmtRange(entry.startMinutes, entry.endMinutes), rooms: entry.rooms.map(r => r.code).join(" / ") };
  if (entry.status === "closed") return { ...base, tone: "closed", label: `Closed (${entry.closed})` };
  if (entry.status === "cancelled") return { ...base, tone: "cancelled", label: entry.replacedBy ? `Cancelled · make-up ${shortDay(entry.replacedBy.classDate)}` : "Cancelled" };
  if (role === "covered") return { ...base, tone: "substitute", label: `Substitute: ${codes(entry.teachers.filter(t => t.id !== teacherId && !entry.routineTeachers.some(r => r.id === t.id))) || "recorded"}` };
  if (role === "covering") return { ...base, tone: "covering", label: `Covering for ${codes(entry.routineTeachers.filter(t => !entry.teachers.some(x => x.id === t.id))) || codes(entry.routineTeachers)}` };
  if (entry.basis === "makeup") return { ...base, tone: "makeup", label: entry.replaces ? `Make-up for ${shortDay(entry.replaces.classDate)}` : "Make-up" };
  return { ...base, tone: "normal", label: null };
}

/** Saturday to Friday from `start`: leave, calendar entries and the classes on the schedule for each date. */
export function teacherWeek(ctx: ScheduleContext, teacherId: number, start: string, leave: readonly VisibleLeave[], calendars: readonly TermCalendar[]): WeekDay[] {
  return datesBetween(start, addDays(start, 6)).map(date => {
    const outsideTerm = date < ctx.term.startDate || date > ctx.term.endDate;
    const classes = outsideTerm ? [] : teacherDay(scheduleOn(ctx, date), teacherId).map(x => weekClass(x.entry, x.role, teacherId));
    return { date, weekday: WEEKDAY_SHORT[satIndex(date)], outsideTerm, entries: calendarEntriesOn(calendars, date),
      leave: leave.filter(l => l.teacherId === teacherId && showable(l) && coversDate(l, date)), classes };
  });
}

export const leaveWords = (l: Pick<VisibleLeave, "half" | "status" | "typeName">) =>
  `${l.typeName ?? "On leave"}${l.half === "first" ? " (morning)" : l.half === "second" ? " (afternoon)" : ""}${l.status === "pending" ? " · Pending" : ""}`;
