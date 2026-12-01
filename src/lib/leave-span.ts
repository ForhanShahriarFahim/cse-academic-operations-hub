/**
 * LEAVE-01A: approved leave as the schedule sees it. Database-free and free of
 * imports so both the class-change rules and the leave rules can use it.
 */

/** D-4: the first half ends and the second half starts at 13:00. */
export const HALF_SPLIT_MINUTES = 13 * 60;
export const LEAVE_HALVES = ["first", "second"] as const;
export type LeaveHalf = typeof LEAVE_HALVES[number];
export const HALF_LABELS: Record<LeaveHalf, string> = { first: "first half (before 13:00)", second: "second half (from 13:00)" };
export const HALF_SHORT: Record<LeaveHalf, string> = { first: "Morning", second: "Afternoon" };

/** Approved leave for one teacher: whole dates, or one half of one date. */
export interface LeaveSpan { requestId: number; teacherId: number; firstDate: string; lastDate: string; half: LeaveHalf | null }

/** The minutes of a date a span covers, or null when it does not cover the date. */
export function spanWindow(span: Pick<LeaveSpan, "firstDate" | "lastDate" | "half">, date: string): { startMinutes: number; endMinutes: number } | null {
  if (date < span.firstDate || date > span.lastDate) return null;
  if (span.half === "first") return { startMinutes: 0, endMinutes: HALF_SPLIT_MINUTES };
  if (span.half === "second") return { startMinutes: HALF_SPLIT_MINUTES, endMinutes: 24 * 60 };
  return { startMinutes: 0, endMinutes: 24 * 60 };
}

/** Does approved leave cover any part of this window on this date? */
export function spanCovers(span: Pick<LeaveSpan, "firstDate" | "lastDate" | "half">, date: string, window: { startMinutes: number; endMinutes: number }): boolean {
  const w = spanWindow(span, date);
  return !!w && window.startMinutes < w.endMinutes && w.startMinutes < window.endMinutes;
}

/** The approved leave of one teacher that overlaps a window, if any. */
export function leaveAt(spans: readonly LeaveSpan[] | undefined, teacherId: number, date: string, window: { startMinutes: number; endMinutes: number }): LeaveSpan | null {
  return spans?.find(span => span.teacherId === teacherId && spanCovers(span, date, window)) ?? null;
}
