/**
 * CAL-01B pure, database-free expected class counts projection (D-5, D-6).
 * One shared projection feeds screen, CSV export and A4 landscape print.
 */
import { routineClassesOn, WEEKDAY_SHORT, type RoutineSlot, type RoutineSource } from "./attendance-schedule";
import { sameRoutineClass } from "./class-changes";
import { lookupDate, type CalendarEntry, type CalendarTerm, type TeachingRange } from "./calendar-records";
import { safeCsv } from "./csv-safe";
import { fmtRange } from "./time";

export const EXPECTED_MAX_SPAN_DAYS = 731;

export interface ExpectedGroupInput {
  id: number;
  courseCode: string;
  courseTitle: string;
  courseType: string;
  audience: string;
  streams: string[];
  teacherCodes: string[];
}

export interface ExpectedChangeInput {
  id: number;
  kind: "cancel" | "makeup" | "substitute";
  status: "active" | "withdrawn";
  classDate: string;
  teachingGroupId: number;
  meetingId: number | null;
  startMinutes: number;
  endMinutes: number;
  copy: { dayOfWeek: number; startMinutes: number; endMinutes: number; roomIds: number[]; teacherIds: number[] } | null;
}

/** A routine class with what D-3 compares: a cancellation counts only while the class is still the one that was cancelled. */
export interface ExpectedSlot extends RoutineSlot { roomIds: number[]; teacherIds: number[] }

export interface ExpectedSessionInput {
  id: number;
  teachingGroupId: number;
  status: string;
}

export interface ExpectedClassCountsInput {
  term: CalendarTerm;
  teaching: TeachingRange | null;
  calendarEntries: readonly CalendarEntry[];
  routine: RoutineSource<ExpectedSlot>;
  publishedVersionNumber: number | null;
  groups: readonly ExpectedGroupInput[];
  changes: readonly ExpectedChangeInput[];
  sessions: readonly ExpectedSessionInput[];
}

export interface ExpectedDaySummary {
  totalDays: number;
  openDays: number;
  suspendedDays: number;
  examContinueDays: number;
  examSuspendedDays: number;
  daySwapDays: number;
}

export interface ExpectedClosedOccurrence {
  date: string;
  titles: string[];
}

export interface ExpectedSwappedOccurrence {
  date: string;
  followsWeekday: number;
  title: string;
}

export interface ExpectedDatedChangeItem {
  date: string;
  kind: "cancel" | "makeup";
  timeLabel: string;
}

export interface ExpectedGroupRow {
  groupId: number;
  courseCode: string;
  courseTitle: string;
  courseType: string;
  audience: string;
  streams: string[];
  teacherCodes: string[];
  weeklySlots: number;
  weeklyMinutes: number;
  slotSummary: string;
  routineOccurrences: number;
  closedByCalendar: number;
  calendarExpected: number;
  cancelledByChange: number;
  makeupCount: number;
  effectiveExpected: number;
  effectiveMinutes: number;
  expectedHours: string;
  recordedSessions: number;
  submittedLockedSessions: number;
  draftReopenedSessions: number;
  closedDates: ExpectedClosedOccurrence[];
  swappedDates: ExpectedSwappedOccurrence[];
  datedChanges: ExpectedDatedChangeItem[];
}

export interface ExpectedReport {
  ready: boolean;
  term: CalendarTerm;
  teaching: TeachingRange | null;
  routineBasis: string;
  daySummary: ExpectedDaySummary | null;
  rows: ExpectedGroupRow[];
  totals: {
    groups: number;
    scheduledGroups: number;
    routineOccurrences: number;
    closedByCalendar: number;
    calendarExpected: number;
    cancelledByChange: number;
    makeupCount: number;
    effectiveExpected: number;
    effectiveMinutes: number;
    recordedSessions: number;
  };
}

function addCivilDays(iso: string, offset: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

function datesInclusive(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end && out.length < EXPECTED_MAX_SPAN_DAYS; d = addCivilDays(d, 1)) out.push(d);
  return out;
}

/** Summarizes the teaching date range without needing routine rows (used on the calendar overview card). */
export function summarizeTeachingRange(
  term: CalendarTerm,
  teaching: TeachingRange | null,
  entries: readonly CalendarEntry[],
): ExpectedDaySummary | null {
  if (!teaching) return null;
  const summary: ExpectedDaySummary = { totalDays: 0, openDays: 0, suspendedDays: 0, examContinueDays: 0, examSuspendedDays: 0, daySwapDays: 0 };
  for (const date of datesInclusive(teaching.start, teaching.end)) {
    const lookup = lookupDate(date, term, teaching, entries);
    summary.totalDays++;
    if (lookup.status === "suspended") summary.suspendedDays++;
    else if (lookup.status === "teaching") summary.openDays++;
    if (lookup.daySwap) summary.daySwapDays++;
    const hasExamContinue = lookup.entries.some((e) => (e.kind === "midterm" || e.kind === "final") && e.regularClasses === "continue");
    const hasExamSuspended = lookup.entries.some((e) => (e.kind === "midterm" || e.kind === "final") && e.regularClasses === "suspended");
    if (hasExamSuspended) summary.examSuspendedDays++;
    else if (hasExamContinue) summary.examContinueDays++;
  }
  return summary;
}

export function formatHours(minutes: number): string {
  return (minutes / 60).toFixed(1);
}

/**
 * Computes exact per-group expected class counts strictly across `[teaching.start, teaching.end]`.
 * Never guesses dates when `teaching` is null.
 */
export function computeExpectedClassCounts(input: ExpectedClassCountsInput): ExpectedReport {
  const { term, teaching, calendarEntries, routine, publishedVersionNumber, groups, changes, sessions } = input;
  const defaultBasis = routine.published && publishedVersionNumber != null
    ? `Published routine v${publishedVersionNumber}`
    : "Working draft routine (not yet published)";

  if (!teaching) {
    return {
      ready: false,
      term,
      teaching: null,
      routineBasis: defaultBasis,
      daySummary: null,
      rows: [],
      totals: {
        groups: groups.length,
        scheduledGroups: 0,
        routineOccurrences: 0,
        closedByCalendar: 0,
        calendarExpected: 0,
        cancelledByChange: 0,
        makeupCount: 0,
        effectiveExpected: 0,
        effectiveMinutes: 0,
        recordedSessions: 0,
      },
    };
  }

  const daySummary: ExpectedDaySummary = { totalDays: 0, openDays: 0, suspendedDays: 0, examContinueDays: 0, examSuspendedDays: 0, daySwapDays: 0 };
  const primarySlots = routine.published ? routine.published.meetings : routine.draft;
  const slotsByGroup = new Map<number, RoutineSlot[]>();
  for (const slot of primarySlots) {
    const list = slotsByGroup.get(slot.teachingGroupId) ?? [];
    list.push(slot);
    slotsByGroup.set(slot.teachingGroupId, list);
  }

  const activeCancelsByDate = new Map<string, ExpectedChangeInput[]>();
  const activeMakeupsByGroup = new Map<number, ExpectedChangeInput[]>();
  for (const change of changes) {
    if (change.status !== "active") continue;
    if (change.kind === "cancel" && change.meetingId != null) {
      const list = activeCancelsByDate.get(change.classDate) ?? [];
      list.push(change);
      activeCancelsByDate.set(change.classDate, list);
    } else if (change.kind === "makeup" && change.classDate >= term.startDate && change.classDate <= term.endDate) {
      const list = activeMakeupsByGroup.get(change.teachingGroupId) ?? [];
      list.push(change);
      activeMakeupsByGroup.set(change.teachingGroupId, list);
    }
  }

  const sessionCounts = new Map<number, { total: number; submittedLocked: number; draftReopened: number }>();
  for (const session of sessions) {
    if (session.status === "voided") continue;
    const bucket = sessionCounts.get(session.teachingGroupId) ?? { total: 0, submittedLocked: 0, draftReopened: 0 };
    bucket.total++;
    if (session.status === "submitted" || session.status === "locked") bucket.submittedLocked++;
    else bucket.draftReopened++;
    sessionCounts.set(session.teachingGroupId, bucket);
  }

  interface Acc {
    routineOccurrences: number;
    closedByCalendar: number;
    cancelledByChange: number;
    effectiveMinutes: number;
    closedDates: ExpectedClosedOccurrence[];
    swappedDates: ExpectedSwappedOccurrence[];
    datedChanges: ExpectedDatedChangeItem[];
  }
  const accByGroup = new Map<number, Acc>();
  const accOf = (groupId: number): Acc => {
    let acc = accByGroup.get(groupId);
    if (!acc) {
      acc = { routineOccurrences: 0, closedByCalendar: 0, cancelledByChange: 0, effectiveMinutes: 0, closedDates: [], swappedDates: [], datedChanges: [] };
      accByGroup.set(groupId, acc);
    }
    return acc;
  };

  let usedPublished = false;
  let usedDraft = false;

  for (const date of datesInclusive(teaching.start, teaching.end)) {
    const lookup = lookupDate(date, term, teaching, calendarEntries);
    daySummary.totalDays++;
    if (lookup.status === "suspended") daySummary.suspendedDays++;
    else if (lookup.status === "teaching") daySummary.openDays++;
    if (lookup.daySwap) daySummary.daySwapDays++;
    const hasExamContinue = lookup.entries.some((e) => (e.kind === "midterm" || e.kind === "final") && e.regularClasses === "continue");
    const hasExamSuspended = lookup.entries.some((e) => (e.kind === "midterm" || e.kind === "final") && e.regularClasses === "suspended");
    if (hasExamSuspended) daySummary.examSuspendedDays++;
    else if (hasExamContinue) daySummary.examContinueDays++;

    const { published, classes } = routineClassesOn(routine, date, undefined, lookup.effectiveWeekday);
    if (published) usedPublished = true;
    else usedDraft = true;

    const cancelsToday = activeCancelsByDate.get(date) ?? [];
    for (const meeting of classes) {
      const acc = accOf(meeting.teachingGroupId);
      acc.routineOccurrences++;
      if (lookup.daySwap && lookup.daySwap.followsWeekday != null) {
        acc.swappedDates.push({ date, followsWeekday: lookup.daySwap.followsWeekday, title: lookup.daySwap.title });
      }
      if (lookup.status === "suspended") {
        acc.closedByCalendar++;
        acc.closedDates.push({ date, titles: lookup.closures.map((c) => c.title) });
        continue;
      }
      // Never double-subtract: only count a cancel change on an otherwise-open occurrence.
      const cancelled = cancelsToday.find(
        (c) =>
          c.meetingId === meeting.id &&
          c.teachingGroupId === meeting.teachingGroupId &&
          sameRoutineClass(c.copy, meeting),
      );
      if (cancelled) {
        acc.cancelledByChange++;
        acc.datedChanges.push({ date, kind: "cancel", timeLabel: fmtRange(meeting.startMinutes, meeting.endMinutes) });
      } else {
        acc.effectiveMinutes += Math.max(0, meeting.endMinutes - meeting.startMinutes);
      }
    }
  }

  const routineBasis = usedPublished && usedDraft && publishedVersionNumber != null
    ? `Published routine v${publishedVersionNumber} (working draft outside publication window)`
    : usedPublished && publishedVersionNumber != null
      ? `Published routine v${publishedVersionNumber}`
      : "Working draft routine (not yet published)";

  const rows: ExpectedGroupRow[] = groups.map((group) => {
    const acc = accByGroup.get(group.id) ?? { routineOccurrences: 0, closedByCalendar: 0, cancelledByChange: 0, effectiveMinutes: 0, closedDates: [], swappedDates: [], datedChanges: [] };
    const makeups = [...(activeMakeupsByGroup.get(group.id) ?? [])].sort((a, b) => a.classDate.localeCompare(b.classDate) || a.startMinutes - b.startMinutes || a.id - b.id);
    const makeupMinutes = makeups.reduce((sum, m) => sum + Math.max(0, m.endMinutes - m.startMinutes), 0);
    const datedChanges = [
      ...acc.datedChanges,
      ...makeups.map((m): ExpectedDatedChangeItem => ({ date: m.classDate, kind: "makeup", timeLabel: fmtRange(m.startMinutes, m.endMinutes) })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));

    const slots = [...(slotsByGroup.get(group.id) ?? [])].sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinutes - b.startMinutes || a.id - b.id);
    const weeklyMinutes = slots.reduce((sum, s) => sum + Math.max(0, s.endMinutes - s.startMinutes), 0);
    const slotSummary = slots.map((s) => `${WEEKDAY_SHORT[s.dayOfWeek] ?? "?"} ${fmtRange(s.startMinutes, s.endMinutes)}`).join(", ");

    const calendarExpected = acc.routineOccurrences - acc.closedByCalendar;
    const effectiveExpected = calendarExpected - acc.cancelledByChange + makeups.length;
    const effectiveMinutes = acc.effectiveMinutes + makeupMinutes;
    const sess = sessionCounts.get(group.id) ?? { total: 0, submittedLocked: 0, draftReopened: 0 };

    return {
      groupId: group.id,
      courseCode: group.courseCode,
      courseTitle: group.courseTitle,
      courseType: group.courseType,
      audience: group.audience,
      streams: [...new Set(group.streams)].sort(),
      teacherCodes: [...new Set(group.teacherCodes)].sort(),
      weeklySlots: slots.length,
      weeklyMinutes,
      slotSummary,
      routineOccurrences: acc.routineOccurrences,
      closedByCalendar: acc.closedByCalendar,
      calendarExpected,
      cancelledByChange: acc.cancelledByChange,
      makeupCount: makeups.length,
      effectiveExpected,
      effectiveMinutes,
      expectedHours: formatHours(effectiveMinutes),
      recordedSessions: sess.total,
      submittedLockedSessions: sess.submittedLocked,
      draftReopenedSessions: sess.draftReopened,
      closedDates: acc.closedDates,
      swappedDates: acc.swappedDates,
      datedChanges,
    };
  }).sort((a, b) => a.courseCode.localeCompare(b.courseCode) || a.audience.localeCompare(b.audience) || a.groupId - b.groupId);

  return {
    ready: true,
    term,
    teaching,
    routineBasis,
    daySummary,
    rows,
    totals: summarizeExpectedTotals(rows),
  };
}

export function summarizeExpectedTotals(rows: readonly ExpectedGroupRow[]) {
  return {
    groups: rows.length,
    scheduledGroups: rows.filter((r) => r.weeklySlots > 0).length,
    routineOccurrences: rows.reduce((s, r) => s + r.routineOccurrences, 0),
    closedByCalendar: rows.reduce((s, r) => s + r.closedByCalendar, 0),
    calendarExpected: rows.reduce((s, r) => s + r.calendarExpected, 0),
    cancelledByChange: rows.reduce((s, r) => s + r.cancelledByChange, 0),
    makeupCount: rows.reduce((s, r) => s + r.makeupCount, 0),
    effectiveExpected: rows.reduce((s, r) => s + r.effectiveExpected, 0),
    effectiveMinutes: rows.reduce((s, r) => s + r.effectiveMinutes, 0),
    recordedSessions: rows.reduce((s, r) => s + r.recordedSessions, 0),
  };
}

export interface ExpectedFilters {
  stream: "all" | "HSC" | "DIPLOMA" | "other";
  type: "all" | "theory" | "sessional";
  q: string;
}

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

export function parseExpectedFilters(search: Record<string, string | string[] | undefined>): ExpectedFilters {
  const rawStream = one(search.stream);
  const rawType = one(search.type);
  const stream = rawStream === "HSC" || rawStream === "DIPLOMA" || rawStream === "other" ? rawStream : "all";
  const type = rawType === "theory" || rawType === "sessional" ? rawType : "all";
  const q = one(search.q).trim().slice(0, 120);
  return { stream, type, q };
}

export function filterExpectedRows(rows: readonly ExpectedGroupRow[], filters: ExpectedFilters): ExpectedGroupRow[] {
  const needle = filters.q.toLowerCase();
  return rows.filter((row) => {
    if (filters.stream === "HSC" && !row.streams.includes("HSC")) return false;
    if (filters.stream === "DIPLOMA" && !row.streams.includes("DIPLOMA")) return false;
    if (filters.stream === "other" && (row.streams.includes("HSC") || row.streams.includes("DIPLOMA"))) return false;
    if (filters.type !== "all" && row.courseType !== filters.type) return false;
    if (needle) {
      const hay = `${row.courseCode} ${row.courseTitle} ${row.audience} ${row.teacherCodes.join(" ")}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

export function expectedFilterQuery(filters: ExpectedFilters): string {
  const params = new URLSearchParams();
  if (filters.stream !== "all") params.set("stream", filters.stream);
  if (filters.type !== "all") params.set("type", filters.type);
  if (filters.q) params.set("q", filters.q);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function expectedFilterSummary(filters: ExpectedFilters): string {
  const stream = filters.stream === "all" ? "All streams" : filters.stream === "other" ? "External / other" : filters.stream;
  const type = filters.type === "all" ? "All types" : filters.type === "theory" ? "Theory" : "Sessional";
  return filters.q ? `${stream} · ${type} · Search “${filters.q}”` : `${stream} · ${type}`;
}

export const EXPECTED_CSV_HEADERS = [
  "Course code",
  "Course title",
  "Type",
  "Audience",
  "Teachers",
  "Weekly slots",
  "Routine occurrences",
  "Closed by calendar",
  "Calendar expected",
  "Cancelled changes",
  "Make-up changes",
  "Effective expected",
  "Expected hours",
  "Recorded roll-calls",
  "Routine basis",
] as const;

export function expectedCountsCsv(report: Pick<ExpectedReport, "routineBasis">, rows: readonly ExpectedGroupRow[]): string {
  return safeCsv([
    [...EXPECTED_CSV_HEADERS],
    ...rows.map((r) => [
      r.courseCode,
      r.courseTitle,
      r.courseType,
      r.audience,
      r.teacherCodes.join(", "),
      r.weeklySlots,
      r.routineOccurrences,
      r.closedByCalendar,
      r.calendarExpected,
      r.cancelledByChange,
      r.makeupCount,
      r.effectiveExpected,
      r.expectedHours,
      r.recordedSessions,
      report.routineBasis,
    ]),
  ]);
}

export function expectedCsvFilename(term: Pick<CalendarTerm, "id" | "name">): string {
  const slug = term.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `expected-class-counts-${slug || `term-${term.id}`}.csv`;
}
