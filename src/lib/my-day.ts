/**
 * TASK-01A My day rules. Database-free: the schedule for a date (RUT-05A), sessions as plain
 * rows and approved leave spans come in; lists and states come out. D-3–D-6.
 */
import { addDays, scheduleOn, teacherDay, type ScheduleContext, type ScheduleEntry } from "./class-changes";
import { leaveAt } from "./leave-span";
import { exactSlotSession } from "./attendance-selection";

/** D-4: the last 14 days, today included, as My routine's past changes. */
export const LOOKBACK_DAYS = 14;
/** D-6: the 7 days after today. */
export const UPCOMING_COUNT = 7;
/** Groups in Needs your action show this many items, then "Show all N". */
export const GROUP_LIMIT = 5;

export type DayRole = "teaching" | "covering" | "covered";

/** An attendance session as My day needs it. */
export interface SessionRef {
  id: number; groupId: number; classDate: string; status: string;
  startMinutes: number | null; endMinutes: number | null; meetingId: number | null; scheduleBasis: string; classChangeId: number | null;
}

/** The Attendance slot key (`attendanceAgenda`): date, entry key, start and end. */
export const slotKeyOf = (date: string, entry: Pick<ScheduleEntry, "key" | "startMinutes" | "endMinutes">) =>
  `${date}.${entry.key}.${entry.startMinutes}.${entry.endMinutes}`;

/** The date a slot key names, if it is well formed. */
export function slotDate(slotKey: unknown): string | null {
  if (typeof slotKey !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})\.[rm]\d{1,10}\.\d{1,4}\.\d{1,4}$/.exec(slotKey);
  return match ? match[1] : null;
}

/** Minutes since midnight in Asia/Dhaka. */
export function dhakaMinutes(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const part = (type: string) => Number(parts.find(item => item.type === type)?.value ?? 0);
  return part("hour") * 60 + part("minute");
}

/** How a session is matched to a class: the existing Today rule (ATT-03B, RUT-05A). */
export function sessionFor(sessions: readonly SessionRef[], date: string, entry: ScheduleEntry): SessionRef | undefined {
  const sameDate = sessions.filter(session => session.classDate === date && session.status !== "voided");
  return exactSlotSession(sameDate, { id: entry.meetingId ?? undefined, teachingGroupId: entry.teachingGroupId,
    startMinutes: entry.startMinutes, endMinutes: entry.endMinutes, changeId: entry.basis === "makeup" ? entry.makeup?.id : undefined });
}

export interface HeldClass { date: string; entry: ScheduleEntry; role: "teaching" | "covering"; slotKey: string }

/**
 * Classes this teacher held on a date (D-4): on the schedule (not cancelled or closed), taught or covered
 * by them (not handed to a substitute), in a group they may take attendance for, and not on their approved leave.
 */
export function heldOn(ctx: ScheduleContext, date: string, teacherId: number, groupIds: ReadonlySet<number>): HeldClass[] {
  if (date < ctx.term.startDate || date > ctx.term.endDate) return [];
  return teacherDay(scheduleOn(ctx, date), teacherId).flatMap(({ entry, role }) => {
    if (role === "covered" || entry.status !== "scheduled" || !groupIds.has(entry.teachingGroupId)) return [];
    if (leaveAt(ctx.leave, teacherId, date, entry)) return [];
    return [{ date, entry, role, slotKey: slotKeyOf(date, entry) }];
  });
}

const ended = (date: string, entry: Pick<ScheduleEntry, "endMinutes">, today: string, nowMinutes: number) =>
  date < today || (date === today && entry.endMinutes <= nowMinutes);

/** D-4: held classes in the last 14 days, ended by now, with no session that is not voided. Newest first. */
export function rollCallsNotTaken(ctx: ScheduleContext, sessions: readonly SessionRef[], teacherId: number, groupIds: ReadonlySet<number>,
  today: string, nowMinutes: number): HeldClass[] {
  const result: HeldClass[] = [];
  for (let i = 0; i < LOOKBACK_DAYS; i++) {
    const date = addDays(today, -i);
    const held = heldOn(ctx, date, teacherId, groupIds).filter(c => ended(c.date, c.entry, today, nowMinutes) && !sessionFor(sessions, date, c.entry));
    result.push(...held.sort((a, b) => b.entry.startMinutes - a.entry.startMinutes));
  }
  return result;
}

/**
 * Attendance (AC-03): may this teacher start a roll-call from this slot? Today's classes follow Today's rule;
 * a past date must be in the window and pass the same held-class rules. Returns the class or null.
 */
export function startableSlot(ctx: ScheduleContext, slotKey: unknown, teacherId: number | null, groupIds: ReadonlySet<number>, today: string): HeldClass | null {
  const date = slotDate(slotKey);
  if (teacherId == null || !date || date > today || date < addDays(today, -(LOOKBACK_DAYS - 1))) return null;
  return heldOn(ctx, date, teacherId, groupIds).find(c => c.slotKey === slotKey) ?? null;
}

export type RollCallState = "not_started" | "draft" | "submitted" | "locked" | "none";
export const ROLL_CALL_LABELS: Record<RollCallState, string> = {
  not_started: "Roll-call not started", draft: "Draft", submitted: "Submitted", locked: "Locked", none: "No roll-call",
};

/** Today's timeline state for one class (D-5). Reopened sessions read as Draft: they are editable again. */
export function rollCallState(sessions: readonly SessionRef[], date: string, entry: ScheduleEntry, role: DayRole): { state: RollCallState; session: SessionRef | null } {
  if (role === "covered" || entry.status !== "scheduled") return { state: "none", session: null };
  const session = sessionFor(sessions, date, entry) ?? null;
  if (!session) return { state: "not_started", session: null };
  const state: RollCallState = session.status === "locked" ? "locked" : session.status === "submitted" ? "submitted" : "draft";
  return { state, session };
}

/** The class in progress ("Now"), otherwise the next one to start ("Next"), among classes still held. */
export function nowAndNext(entries: readonly { key: string; startMinutes: number; endMinutes: number; live: boolean }[], nowMinutes: number): { now: string | null; next: string | null } {
  const live = entries.filter(e => e.live);
  const now = live.find(e => e.startMinutes <= nowMinutes && nowMinutes < e.endMinutes);
  if (now) return { now: now.key, next: null };
  const next = live.filter(e => e.startMinutes > nowMinutes).sort((a, b) => a.startMinutes - b.startMinutes)[0];
  return { now: null, next: next?.key ?? null };
}

/** The first items of a group and how many more there are. */
export function limited<T>(items: readonly T[], showAll: boolean, limit = GROUP_LIMIT): { shown: T[]; hidden: number } {
  return showAll || items.length <= limit ? { shown: [...items], hidden: 0 } : { shown: items.slice(0, limit), hidden: items.length - limit };
}

/** Approved leave that has started or starts within the next 14 days and is not over (D-3). */
export const leaveInWindow = (r: { firstDate: string; lastDate: string }, today: string) =>
  r.lastDate >= today && r.firstDate <= addDays(today, LOOKBACK_DAYS - 1);
