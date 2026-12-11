/**
 * ATT-03B schedule basis, routine-for-date, calendar check, phase suggestion and
 * roll-call helpers. Database-free: the server recomputes these on every write,
 * and the attendance screen uses the same rules for its suggestions.
 */
import { lookupDate, type CalendarEntry, type CalendarTerm, type Lookup, type TeachingRange } from "./calendar-records";
import { parseReason, REASON_MAX, REASON_MIN } from "./attendance-lifecycle";
import { fmtRange } from "./time";

export const SCHEDULE_BASES = ["routine", "unscheduled", "unrecorded", "class_change"] as const;
export type ScheduleBasis = typeof SCHEDULE_BASES[number];
export const UNSCHEDULED_KINDS = ["makeup", "extra", "moved", "other"] as const;
export type UnscheduledKind = typeof UNSCHEDULED_KINDS[number];
export const UNSCHEDULED_KIND_LABELS: Record<UnscheduledKind, string> = {
  makeup: "Makeup for a missed class", extra: "Extra class", moved: "Moved from its routine time", other: "Other",
};
const KIND_SHORT: Record<UnscheduledKind, string> = { makeup: "Makeup", extra: "Extra", moved: "Moved", other: "Other" };
export const isUnscheduledKind = (value: unknown): value is UnscheduledKind => UNSCHEDULED_KINDS.includes(value as UnscheduledKind);
export const UNSCHEDULED_REASON_HINT = `${REASON_MIN}–${REASON_MAX} characters. Do not include student marks, grades or contact details.`;

/** Bangladesh academic week: 0 = Saturday … 6 = Friday, as stored on routine classes. */
export const WEEKDAY_SHORT = ["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"] as const;
export const WEEKDAY_PLURAL = ["Saturdays", "Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays"] as const;
export function weekdayOf(date: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const value = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (value.toISOString().slice(0, 10) !== date) return null;
  return (value.getUTCDay() + 1) % 7;
}

export interface RoutineSlot { id: number; teachingGroupId: number; dayOfWeek: number; startMinutes: number; endMinutes: number }
/** The routine a date is read from: the published snapshot while in force, otherwise the working draft with class dates. */
export interface RoutineSource<T extends RoutineSlot = RoutineSlot> {
  termStart: string; termEnd: string; termEffectiveFrom: string | null;
  published: { from: string | null; to: string | null; meetings: readonly T[] } | null;
  draft: readonly T[];
  draftDates: Readonly<Record<number, { effectiveFrom: string | null; effectiveTo: string | null } | undefined>>;
}

/** Routine classes that apply on `date`, optionally for one group or swapped routine weekday, sorted by time. Mirrors the ATT-01 Today rule for any date. */
export function routineClassesOn<T extends RoutineSlot>(source: RoutineSource<T>, date: string, groupId?: number, weekdayOverride?: number | null): { published: boolean; classes: T[] } {
  const natural = weekdayOf(date);
  const weekday = weekdayOverride != null ? weekdayOverride : natural;
  const published = !!source.published && (!source.published.from || source.published.from <= date) && (!source.published.to || date <= source.published.to);
  if (natural == null || weekday == null || date < source.termStart || date > source.termEnd) return { published, classes: [] };
  const classes = (published ? source.published!.meetings : source.draft).filter(meeting => {
    if (!meeting || meeting.dayOfWeek !== weekday || (groupId !== undefined && meeting.teachingGroupId !== groupId)) return false;
    if (published) return true;
    const bounds = source.draftDates[meeting.id];
    const from = bounds?.effectiveFrom ?? source.termEffectiveFrom;
    return (!from || from <= date) && (!bounds?.effectiveTo || date <= bounds.effectiveTo);
  });
  return { published, classes: [...classes].sort((a, b) => a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes || a.id - b.id) };
}

export const routineLabel = (slot: Pick<RoutineSlot, "dayOfWeek" | "startMinutes" | "endMinutes">) =>
  `Routine · ${WEEKDAY_SHORT[slot.dayOfWeek] ?? "?"} ${fmtRange(slot.startMinutes, slot.endMinutes)}`;

export interface CalendarCheck<T extends CalendarEntry = CalendarEntry> extends Lookup<T> {
  /** D-8: closures and dates outside teaching dates need "Hold this class anyway". */
  needsConfirmation: boolean;
  /** Dates outside the term are refused with no override. */
  refused: boolean;
}
export function calendarCheck<T extends CalendarEntry>(date: string, term: CalendarTerm, teaching: Pick<TeachingRange, "start" | "end"> | null, entries: readonly T[]): CalendarCheck<T> {
  const lookup = lookupDate(date, term, teaching, entries);
  return { ...lookup, needsConfirmation: lookup.status === "suspended" || lookup.status === "outside_teaching", refused: lookup.status === "outside_term" };
}

export interface PhaseSuggestion { phase: "midterm" | "final"; examStart: string; examEnd: string }
/** Before the first midterm exam day → midterm; after the last → final; inside the exams or with none recorded → no suggestion. */
export function suggestPhase(date: string, entries: readonly Pick<CalendarEntry, "kind" | "startDate" | "endDate">[]): PhaseSuggestion | null {
  const midterms = entries.filter(entry => entry.kind === "midterm");
  if (!midterms.length || weekdayOf(date) == null) return null;
  const examStart = midterms.reduce((min, entry) => entry.startDate < min ? entry.startDate : min, midterms[0].startDate);
  const examEnd = midterms.reduce((max, entry) => entry.endDate > max ? entry.endDate : max, midterms[0].endDate);
  if (date < examStart) return { phase: "midterm", examStart, examEnd };
  if (date > examEnd) return { phase: "final", examStart, examEnd };
  return null;
}

export type BasisInput = { basis: "routine"; meetingId: number } | { basis: "unscheduled"; kind: UnscheduledKind; reason: string } | { basis: "class_change"; changeId: number };
export type BasisParse = { ok: true; value: BasisInput } | { ok: false; field: "basis" | "meetingId" | "changeId" | "unscheduledKind" | "unscheduledReason"; message: string };
/** D-1: every new session is a routine class or unscheduled with a kind and reason. */
export function parseBasis(raw: { basis?: unknown; meetingId?: unknown; changeId?: unknown; kind?: unknown; reason?: unknown }): BasisParse {
  // RUT-05A: a make-up recorded on Class changes.
  if (raw.basis === "class_change") {
    const id = typeof raw.changeId === "string" && /^\d+$/.test(raw.changeId) ? Number(raw.changeId) : raw.changeId;
    if (!Number.isSafeInteger(id) || (id as number) <= 0) return { ok: false, field: "changeId", message: "Choose the make-up class." };
    if (raw.kind || raw.reason || raw.meetingId) return { ok: false, field: "basis", message: "A make-up takes no routine class, kind or reason." };
    return { ok: true, value: { basis: "class_change", changeId: id as number } };
  }
  if (raw.basis === "routine") {
    const id = typeof raw.meetingId === "string" && /^\d+$/.test(raw.meetingId) ? Number(raw.meetingId) : raw.meetingId;
    if (!Number.isSafeInteger(id) || (id as number) <= 0) return { ok: false, field: "meetingId", message: "Choose a routine class, or choose Unscheduled class." };
    if (raw.kind || raw.reason) return { ok: false, field: "basis", message: "A routine class takes no unscheduled kind or reason." };
    return { ok: true, value: { basis: "routine", meetingId: id as number } };
  }
  if (raw.basis === "unscheduled") {
    if (!isUnscheduledKind(raw.kind)) return { ok: false, field: "unscheduledKind", message: "Choose what kind of unscheduled class this is." };
    const reason = parseReason(raw.reason, "required");
    if (!reason) return { ok: false, field: "unscheduledReason", message: `Enter a reason of ${REASON_MIN}–${REASON_MAX} characters.` };
    return { ok: true, value: { basis: "unscheduled", kind: raw.kind, reason } };
  }
  return { ok: false, field: "basis", message: "Choose a routine class, a make-up or Unscheduled class." };
}

export interface BasisView { scheduleBasis: string; unscheduledKind: string | null; unscheduledReason: string | null; routine: Pick<RoutineSlot, "dayOfWeek" | "startMinutes" | "endMinutes"> | null }
/** The basis in words for chips, headers and history. */
export function basisLabel(view: BasisView): string {
  if (view.scheduleBasis === "routine") return view.routine ? routineLabel(view.routine) : "Routine class";
  if (view.scheduleBasis === "unscheduled") {
    const kind = isUnscheduledKind(view.unscheduledKind) ? KIND_SHORT[view.unscheduledKind] : "Other";
    return `Unscheduled · ${kind}${view.unscheduledReason ? ` — ${view.unscheduledReason}` : ""}`;
  }
  if (view.scheduleBasis === "class_change") return view.routine ? `Make-up · ${WEEKDAY_SHORT[view.routine.dayOfWeek] ?? "?"} ${fmtRange(view.routine.startMinutes, view.routine.endMinutes)}` : "Make-up";
  return "Schedule not recorded";
}

/** Roll-call search: student ID or name, ignoring case and spaces. */
const searchKey = (value: string) => value.toLowerCase().replace(/\s+/g, "");
export function matchesStudent(student: { studentCode: string; fullName: string }, query: string): boolean {
  const key = searchKey(query);
  return !key || searchKey(student.studentCode).includes(key) || searchKey(student.fullName).includes(key);
}

export interface Tally { present: number; absent: number; late: number; excused: number }
export function tally(statuses: Iterable<string>): Tally {
  const counts: Tally = { present: 0, absent: 0, late: 0, excused: 0 };
  for (const status of statuses) if (status in counts) counts[status as keyof Tally] += 1;
  return counts;
}
