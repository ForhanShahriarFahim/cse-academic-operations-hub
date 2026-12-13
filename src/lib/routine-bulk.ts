/**
 * Pure, database-free planning and validation helpers for RB-02C (#33 L3):
 * copying a day or batch pattern to another day, and bulk-moving several
 * classes at once with one combined conflict-engine preview.
 *
 * Shared by the Routine builder UI and server actions. Never imports @/db.
 */
import { analyzeSchedule, type Issue } from "./conflicts";
import { formatDhakaTime, type MeetingChangeActor } from "./meeting-revision";
import type { EngineContext, WorkbenchRoom, WorkbenchTeacher } from "./routine-workbench";
import type { MeetingView } from "./serialize";
import { DAY_NAMES, DAY_SHORT, fmtRange, fmtRangeShort } from "./time";
import {
  effectivePlan,
  GRID_DAY_END,
  GRID_DAY_START,
  type GridPeriod,
  type Stream,
  type TimeGrid,
} from "./time-grid";

export const MAX_BULK_CLASSES = 60;

export type TimeMappingMode = "period_position" | "exact_time";

export type BulkMoveTarget =
  | { kind: "day"; targetDay: number; mappingMode: TimeMappingMode }
  | { kind: "period_step"; delta: number }
  | { kind: "minutes"; delta: number };

export type TimeMapResult =
  | { ok: true; startMinutes: number; endMinutes: number; note: string; unchanged: boolean }
  | { ok: false; reason: string };

export type BulkRowStatus = "ready" | "warning" | "blocked" | "skipped" | "unchanged";

export interface BulkNoticeItem {
  title: string;
  detail: string;
}

export interface CoverageSnapshot {
  teachingGroupId: number;
  requiredMeetings: number;
  scheduledMeetings: number;
  expectedWeeklyMinutes: number | null;
  scheduledMinutes: number;
  status: string;
}

export interface CopyCandidate {
  meeting: MeetingView;
  isMerged: boolean;
  otherBatches: string[];
  alreadyMetRequirement: boolean;
  defaultSelected: boolean;
  coverageBefore: CoverageSnapshot | null;
}

export interface CopyOperation {
  sourceMeetingId: number;
  dayOfWeek: number;
  startMinutes: number;
  endMinutes: number;
}

export interface CopyPreviewRow {
  sourceMeetingId: number;
  candidateId: number;
  meeting: MeetingView;
  selected: boolean;
  isMerged: boolean;
  otherBatches: string[];
  alreadyMetRequirement: boolean;
  targetDay: number;
  targetStart: number | null;
  targetEnd: number | null;
  mappingNote: string;
  status: BulkRowStatus;
  blockers: BulkNoticeItem[];
  warnings: BulkNoticeItem[];
  coverageNote: string | null;
}

export interface CopyPreviewResult {
  sourceDay: number;
  targetDay: number;
  rows: CopyPreviewRow[];
  summary: {
    total: number;
    selected: number;
    ready: number;
    warning: number;
    blocked: number;
    skipped: number;
  };
  canApply: boolean;
  limitError: string | null;
  operations: CopyOperation[];
}

export interface BulkMoveOperation {
  meetingId: number;
  dayOfWeek: number;
  startMinutes: number;
  endMinutes: number;
}

export interface BulkMovePreviewRow {
  meetingId: number;
  meeting: MeetingView;
  selected: boolean;
  isMerged: boolean;
  targetDay: number;
  targetStart: number | null;
  targetEnd: number | null;
  mappingNote: string;
  status: BulkRowStatus;
  blockers: BulkNoticeItem[];
  warnings: BulkNoticeItem[];
}

export interface BulkMovePreviewResult {
  rows: BulkMovePreviewRow[];
  summary: {
    total: number;
    selected: number;
    ready: number;
    warning: number;
    blocked: number;
    skipped: number;
    unchanged: number;
  };
  canApply: boolean;
  limitError: string | null;
  operations: BulkMoveOperation[];
}

export type BulkStaleOperation = "copy" | "move" | "undo_move" | "undo_copy";

const batchTag = (stream: string, label: string) => `${stream === "HSC" ? "HSC" : "DIP"}-${label}`;

export function formatAudienceShort(m: Pick<MeetingView, "audiences" | "externalAudienceLabel">): string {
  const parts = m.audiences.map((a) => batchTag(a.stream, a.batchLabel));
  if (m.externalAudienceLabel) parts.push(m.externalAudienceLabel);
  return parts.join(" + ") || "No audience";
}

export function isMergedMeeting(m: Pick<MeetingView, "audiences" | "externalAudienceLabel">): boolean {
  return m.audiences.length > 1 || Boolean(m.externalAudienceLabel);
}

export function dedupeMeetingIds(ids: readonly number[]): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const id of ids) {
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Contiguous period index run [first, last] exactly matching [startMinutes, endMinutes], or null. */
export function periodIndexRun(
  periods: readonly GridPeriod[],
  startMinutes: number,
  endMinutes: number,
): [number, number] | null {
  const first = periods.findIndex((p) => p.start === startMinutes);
  if (first < 0) return null;
  const last = periods.findIndex((p, index) => index >= first && p.end === endMinutes);
  return last >= first ? [first, last] : null;
}

function primaryAudienceOf(
  m: Pick<MeetingView, "audiences">,
  preferredStream?: Stream,
): MeetingView["audiences"][number] | null {
  if (preferredStream) {
    const match = m.audiences.find((a) => a.stream === preferredStream);
    if (match) return match;
  }
  return m.audiences[0] ?? null;
}

/**
 * Map a meeting's timing onto `targetDay` using either period-position alignment
 * or exact clock times (D-2).
 */
export function mapTimeToDay(input: {
  meeting: Pick<MeetingView, "dayOfWeek" | "startMinutes" | "endMinutes" | "audiences">;
  targetDay: number;
  grid: TimeGrid;
  mode: TimeMappingMode;
  preferredStream?: Stream;
}): TimeMapResult {
  const { meeting, targetDay, grid, mode, preferredStream } = input;
  if (!Number.isInteger(targetDay) || targetDay < 0 || targetDay > 6) {
    return { ok: false, reason: "Choose a valid target day." };
  }
  if (mode === "exact_time") {
    const unchanged = targetDay === meeting.dayOfWeek;
    return {
      ok: true,
      startMinutes: meeting.startMinutes,
      endMinutes: meeting.endMinutes,
      note: unchanged ? "Same day and time" : "Exact time kept",
      unchanged,
    };
  }

  const primary = primaryAudienceOf(meeting, preferredStream);
  if (!primary) {
    const unchanged = targetDay === meeting.dayOfWeek;
    return {
      ok: true,
      startMinutes: meeting.startMinutes,
      endMinutes: meeting.endMinutes,
      note: unchanged ? "Same day and time" : "Exact time kept",
      unchanged,
    };
  }

  const sourcePlan = effectivePlan(grid, primary.stream, primary.batchId, meeting.dayOfWeek);
  const targetPlan = effectivePlan(grid, primary.stream, primary.batchId, targetDay);
  const audienceName = batchTag(primary.stream, primary.batchLabel);

  if (!targetPlan.pattern || targetPlan.pattern.periods.length === 0) {
    return { ok: false, reason: `${audienceName} has no classes planned on ${DAY_NAMES[targetDay]}.` };
  }

  const run = sourcePlan.pattern
    ? periodIndexRun(sourcePlan.pattern.periods, meeting.startMinutes, meeting.endMinutes)
    : null;

  if (!run) {
    const unchanged = targetDay === meeting.dayOfWeek;
    return {
      ok: true,
      startMinutes: meeting.startMinutes,
      endMinutes: meeting.endMinutes,
      note: unchanged ? "Same day and time" : "Exact time kept (custom time)",
      unchanged,
    };
  }

  const [first, last] = run;
  const targetPeriods = targetPlan.pattern.periods;
  if (last >= targetPeriods.length) {
    return {
      ok: false,
      reason: `No Period ${last + 1} on ${DAY_NAMES[targetDay]} (only ${targetPeriods.length} period${targetPeriods.length === 1 ? "" : "s"}).`,
    };
  }

  const startMinutes = targetPeriods[first].start;
  const endMinutes = targetPeriods[last].end;
  const periodLabel = first === last ? `Period ${first + 1}` : `Periods ${first + 1}–${last + 1}`;
  const sameClock = startMinutes === meeting.startMinutes && endMinutes === meeting.endMinutes;
  const unchanged = targetDay === meeting.dayOfWeek && sameClock;
  const note = unchanged
    ? "Same day and time"
    : sameClock
      ? `${periodLabel} (same time)`
      : `${periodLabel} (from ${DAY_SHORT[meeting.dayOfWeek]} ${fmtRangeShort(meeting.startMinutes, meeting.endMinutes)})`;

  return { ok: true, startMinutes, endMinutes, note, unchanged };
}

/**
 * Shift a meeting on its current day by a period step or a minute delta (D-1, D-2).
 */
export function shiftTime(input: {
  meeting: Pick<MeetingView, "dayOfWeek" | "startMinutes" | "endMinutes" | "audiences">;
  grid: TimeGrid;
  shift: { kind: "period_step"; delta: number } | { kind: "minutes"; delta: number };
}): TimeMapResult {
  const { meeting, grid, shift } = input;
  if (!Number.isInteger(shift.delta)) {
    return { ok: false, reason: "Enter a whole-number shift." };
  }
  if (shift.delta === 0) {
    return {
      ok: true,
      startMinutes: meeting.startMinutes,
      endMinutes: meeting.endMinutes,
      note: "No change",
      unchanged: true,
    };
  }

  if (shift.kind === "minutes") {
    const startMinutes = meeting.startMinutes + shift.delta;
    const endMinutes = meeting.endMinutes + shift.delta;
    if (startMinutes < GRID_DAY_START || endMinutes > GRID_DAY_END || endMinutes <= startMinutes) {
      return {
        ok: false,
        reason: `Shifted time falls outside 7:00 AM–9:00 PM on ${DAY_NAMES[meeting.dayOfWeek]}.`,
      };
    }
    const sign = shift.delta > 0 ? "+" : "";
    return {
      ok: true,
      startMinutes,
      endMinutes,
      note: `${sign}${shift.delta} min`,
      unchanged: false,
    };
  }

  const primary = primaryAudienceOf(meeting);
  if (!primary) {
    return { ok: false, reason: "No period pattern for this class — shift by minutes instead." };
  }
  const plan = effectivePlan(grid, primary.stream, primary.batchId, meeting.dayOfWeek);
  if (!plan.pattern || plan.pattern.periods.length === 0) {
    return { ok: false, reason: `${batchTag(primary.stream, primary.batchLabel)} has no periods on ${DAY_NAMES[meeting.dayOfWeek]}.` };
  }
  const run = periodIndexRun(plan.pattern.periods, meeting.startMinutes, meeting.endMinutes);
  if (!run) {
    return { ok: false, reason: "Custom time cannot shift by periods — shift by minutes or edit individually." };
  }
  const [first, last] = run;
  const nextFirst = first + shift.delta;
  const nextLast = last + shift.delta;
  if (nextFirst < 0 || nextLast >= plan.pattern.periods.length) {
    return {
      ok: false,
      reason: `No Period ${nextFirst < 0 ? 0 : nextLast + 1} on ${DAY_NAMES[meeting.dayOfWeek]} (only ${plan.pattern.periods.length} period${plan.pattern.periods.length === 1 ? "" : "s"}).`,
    };
  }
  const startMinutes = plan.pattern.periods[nextFirst].start;
  const endMinutes = plan.pattern.periods[nextLast].end;
  const sign = shift.delta > 0 ? "+" : "";
  const label = nextFirst === nextLast ? `Period ${nextFirst + 1}` : `Periods ${nextFirst + 1}–${nextLast + 1}`;
  return {
    ok: true,
    startMinutes,
    endMinutes,
    note: `${label} (${sign}${shift.delta} period${Math.abs(shift.delta) === 1 ? "" : "s"})`,
    unchanged: false,
  };
}

function meetsWeeklyRequirement(cov: CoverageSnapshot | null): boolean {
  if (!cov) return false;
  if (cov.requiredMeetings > 0 && cov.scheduledMeetings >= cov.requiredMeetings) return true;
  if (cov.expectedWeeklyMinutes != null && cov.expectedWeeklyMinutes > 0 && cov.scheduledMinutes >= cov.expectedWeeklyMinutes) {
    return true;
  }
  return false;
}

/**
 * Build the canonical, deduplicated list of source classes for Copy day/batch pattern (D-3).
 */
export function selectCopyCandidates(input: {
  meetings: readonly MeetingView[];
  stream: Stream;
  sourceDay: number;
  batchId?: number | null;
  coverageByGroup: ReadonlyMap<number, CoverageSnapshot>;
}): CopyCandidate[] {
  const { meetings, stream, sourceDay, batchId = null, coverageByGroup } = input;
  const byId = new Map<number, MeetingView>();
  for (const m of meetings) {
    if (m.dayOfWeek !== sourceDay) continue;
    const inStream = m.audiences.some((a) => a.stream === stream);
    if (!inStream) continue;
    if (batchId != null && !m.audiences.some((a) => a.batchId === batchId)) continue;
    if (!byId.has(m.id)) byId.set(m.id, m);
  }

  const ordered = [...byId.values()].sort(
    (a, b) =>
      a.startMinutes - b.startMinutes ||
      a.endMinutes - b.endMinutes ||
      a.courseCode.localeCompare(b.courseCode) ||
      a.id - b.id,
  );

  // Track cumulative counts in case one group appears twice on the same source day.
  const addedPerGroup = new Map<number, { count: number; minutes: number }>();

  return ordered.map((m) => {
    const baseCov = coverageByGroup.get(m.teachingGroupId) ?? null;
    const prevAdded = addedPerGroup.get(m.teachingGroupId) ?? { count: 0, minutes: 0 };
    const effectiveCov: CoverageSnapshot | null = baseCov
      ? {
          ...baseCov,
          scheduledMeetings: baseCov.scheduledMeetings + prevAdded.count,
          scheduledMinutes: baseCov.scheduledMinutes + prevAdded.minutes,
        }
      : null;
    const alreadyMet = meetsWeeklyRequirement(effectiveCov);
    if (!alreadyMet) {
      addedPerGroup.set(m.teachingGroupId, {
        count: prevAdded.count + 1,
        minutes: prevAdded.minutes + (m.endMinutes - m.startMinutes),
      });
    }
    const otherBatches = batchId != null
      ? [
          ...m.audiences.filter((a) => a.batchId !== batchId).map((a) => batchTag(a.stream, a.batchLabel)),
          ...(m.externalAudienceLabel ? [m.externalAudienceLabel] : []),
        ]
      : [];
    return {
      meeting: m,
      isMerged: isMergedMeeting(m),
      otherBatches,
      alreadyMetRequirement: alreadyMet,
      defaultSelected: !alreadyMet,
      coverageBefore: baseCov,
    };
  });
}

function issueToNotice(issue: Issue): BulkNoticeItem {
  return { title: issue.title, detail: issue.detail };
}

function copyStructuralBlockers(
  m: MeetingView,
  teacherById: ReadonlyMap<number, WorkbenchTeacher>,
  roomById: ReadonlyMap<number, WorkbenchRoom>,
): BulkNoticeItem[] {
  const blockers: BulkNoticeItem[] = [];
  if (m.teachers.length === 0) {
    blockers.push({ title: "No teacher assigned", detail: "Assign at least one active teacher before copying this class." });
  } else {
    const inactive = m.teachers
      .map((t) => teacherById.get(t.id))
      .filter((t): t is WorkbenchTeacher => Boolean(t && t.status === "inactive"));
    if (inactive.length > 0) {
      blockers.push({
        title: "Inactive teacher",
        detail: `${inactive.map((t) => t.shortCode).join(", ")} ${inactive.length === 1 ? "is" : "are"} inactive and cannot be assigned to copied classes.`,
      });
    }
  }
  if (m.rooms.length === 0) {
    blockers.push({ title: "No room reserved", detail: "Reserve at least one active room before copying this class." });
  } else {
    const unavailable = m.rooms.filter((r) => {
      const current = roomById.get(r.id);
      return !current || current.isActive === false;
    });
    if (unavailable.length > 0) {
      blockers.push({
        title: "Inactive room",
        detail: `${unavailable.map((r) => r.code).join(", ")} ${unavailable.length === 1 ? "is" : "are"} inactive and cannot be reserved for copied classes.`,
      });
    }
  }
  return blockers;
}

/**
 * Run one combined conflict-engine preview for Copy day or batch pattern (D-1–D-5).
 */
export function previewCopyPattern(input: {
  sourceDay: number;
  targetDay: number;
  stream: Stream;
  candidates: readonly CopyCandidate[];
  selectedIds: ReadonlySet<number>;
  mappingMode: TimeMappingMode;
  teachers: readonly WorkbenchTeacher[];
  rooms: readonly WorkbenchRoom[];
  coverageByGroup: ReadonlyMap<number, CoverageSnapshot>;
  context: EngineContext;
}): CopyPreviewResult {
  const { sourceDay, targetDay, stream, candidates, selectedIds, mappingMode, teachers, rooms, coverageByGroup, context } = input;
  const teacherById = new Map(teachers.map((t) => [t.id, t]));
  const roomById = new Map(rooms.map((r) => [r.id, r]));

  const sameDayError = targetDay === sourceDay ? "Choose a different target day." : null;
  const selectedCountRaw = candidates.filter((c) => selectedIds.has(c.meeting.id)).length;
  const limitError = sameDayError ?? (selectedCountRaw > MAX_BULK_CLASSES ? `Copy at most ${MAX_BULK_CLASSES} classes at once.` : null);

  interface DraftEntry {
    candidate: CopyCandidate;
    candidateId: number;
    selected: boolean;
    mapped: TimeMapResult;
    structuralBlockers: BulkNoticeItem[];
    candidateView: MeetingView | null;
  }

  const drafts: DraftEntry[] = candidates.map((candidate, index) => {
    const candidateId = -(index + 1);
    const selected = selectedIds.has(candidate.meeting.id);
    const mapped = sameDayError
      ? ({ ok: false, reason: sameDayError } as const)
      : mapTimeToDay({
          meeting: candidate.meeting,
          targetDay,
          grid: context.grid,
          mode: mappingMode,
          preferredStream: stream,
        });
    const structuralBlockers = copyStructuralBlockers(candidate.meeting, teacherById, roomById);

    const candidateView: MeetingView | null =
      selected && mapped.ok && structuralBlockers.length === 0
        ? {
            ...candidate.meeting,
            id: candidateId,
            dayOfWeek: targetDay,
            startMinutes: mapped.startMinutes,
            endMinutes: mapped.endMinutes,
            isException: false,
            exceptionNote: null,
            customTimeLabel: null,
            highlightColor: null,
          }
        : null;

    return { candidate, candidateId, selected, mapped, structuralBlockers, candidateView };
  });

  const activeCandidates = drafts.map((d) => d.candidateView).filter((v): v is MeetingView => v !== null);
  const engineIssues =
    activeCandidates.length > 0
      ? analyzeSchedule({
          meetings: [...context.meetings, ...activeCandidates],
          externals: context.externals,
          breaks: context.breaks,
          windows: context.windows,
          grid: context.grid,
          maintenance: context.maintenance,
        })
      : [];

  // Cumulative coverage projection across checked rows.
  const addedCounts = new Map<number, { count: number; minutes: number }>();
  for (const d of drafts) {
    if (!d.selected || !d.mapped.ok) continue;
    const prev = addedCounts.get(d.candidate.meeting.teachingGroupId) ?? { count: 0, minutes: 0 };
    addedCounts.set(d.candidate.meeting.teachingGroupId, {
      count: prev.count + 1,
      minutes: prev.minutes + (d.mapped.endMinutes - d.mapped.startMinutes),
    });
  }

  const rows: CopyPreviewRow[] = drafts.map((d) => {
    const m = d.candidate.meeting;
    const blockers: BulkNoticeItem[] = [];
    const warnings: BulkNoticeItem[] = [];

    if (!d.mapped.ok) {
      blockers.push({ title: "No matching target period", detail: d.mapped.reason });
    }
    for (const b of d.structuralBlockers) blockers.push(b);

    if (d.selected && d.candidateView) {
      const related = engineIssues.filter((issue) => issue.meetingIds.includes(d.candidateId));
      for (const issue of related) {
        if (issue.severity === "blocker") blockers.push(issueToNotice(issue));
        else warnings.push(issueToNotice(issue));
      }

      // Same teaching group already meets elsewhere on targetDay (non-overlapping advisory).
      const sameDayExisting = context.meetings.filter(
        (existing) =>
          existing.teachingGroupId === m.teachingGroupId &&
          existing.dayOfWeek === targetDay &&
          !(existing.startMinutes < d.candidateView!.endMinutes && existing.endMinutes > d.candidateView!.startMinutes),
      );
      if (sameDayExisting.length > 0) {
        const times = sameDayExisting.map((x) => fmtRange(x.startMinutes, x.endMinutes)).join(", ");
        warnings.push({
          title: `Already meets on ${DAY_NAMES[targetDay]}`,
          detail: `${m.courseCode} already meets on ${DAY_NAMES[targetDay]} at ${times}. Confirm two sessions on the same day is intended.`,
        });
      }
    }

    const baseCov = coverageByGroup.get(m.teachingGroupId) ?? null;
    const added = addedCounts.get(m.teachingGroupId) ?? { count: 0, minutes: 0 };
    let coverageNote: string | null = null;
    if (baseCov && baseCov.requiredMeetings > 0) {
      if (d.selected) {
        const afterCount = baseCov.scheduledMeetings + added.count;
        coverageNote = `Weekly: ${baseCov.scheduledMeetings}/${baseCov.requiredMeetings} → ${afterCount}/${baseCov.requiredMeetings}`;
        if (afterCount > baseCov.requiredMeetings) {
          warnings.push({
            title: "Exceeds weekly requirement",
            detail: `${m.courseCode} will have ${afterCount} meetings/week (required ${baseCov.requiredMeetings}).`,
          });
        }
      } else if (d.candidate.alreadyMetRequirement) {
        coverageNote = `Already meets weekly requirement (${baseCov.scheduledMeetings}/${baseCov.requiredMeetings})`;
      } else {
        coverageNote = `Weekly: ${baseCov.scheduledMeetings}/${baseCov.requiredMeetings}`;
      }
    } else if (d.candidate.alreadyMetRequirement && !d.selected) {
      coverageNote = "Already meets weekly requirement";
    }

    if (d.selected && d.candidate.otherBatches.length > 0) {
      warnings.push({
        title: "Merged class",
        detail: `Copies one shared class for ${formatAudienceShort(m)}.`,
      });
    }

    const status: BulkRowStatus = !d.selected
      ? "skipped"
      : blockers.length > 0
        ? "blocked"
        : warnings.length > 0
          ? "warning"
          : "ready";

    return {
      sourceMeetingId: m.id,
      candidateId: d.candidateId,
      meeting: m,
      selected: d.selected,
      isMerged: d.candidate.isMerged,
      otherBatches: d.candidate.otherBatches,
      alreadyMetRequirement: d.candidate.alreadyMetRequirement,
      targetDay,
      targetStart: d.mapped.ok ? d.mapped.startMinutes : null,
      targetEnd: d.mapped.ok ? d.mapped.endMinutes : null,
      mappingNote: d.mapped.ok ? d.mapped.note : d.mapped.reason,
      status,
      blockers,
      warnings,
      coverageNote,
    };
  });

  const summary = {
    total: rows.length,
    selected: rows.filter((r) => r.selected).length,
    ready: rows.filter((r) => r.status === "ready").length,
    warning: rows.filter((r) => r.status === "warning").length,
    blocked: rows.filter((r) => r.status === "blocked").length,
    skipped: rows.filter((r) => r.status === "skipped").length,
  };

  const operations: CopyOperation[] = rows
    .filter((r) => r.selected && r.status !== "blocked" && r.targetStart != null && r.targetEnd != null)
    .map((r) => ({
      sourceMeetingId: r.sourceMeetingId,
      dayOfWeek: r.targetDay,
      startMinutes: r.targetStart!,
      endMinutes: r.targetEnd!,
    }));

  const canApply = !limitError && summary.selected > 0 && summary.blocked === 0 && operations.length === summary.selected;

  return { sourceDay, targetDay, rows, summary, canApply, limitError, operations };
}

/**
 * Run one combined conflict-engine preview for Bulk Move (D-1, D-2, D-4, D-5).
 * Removes all checked moved classes from their old positions before running
 * `analyzeSchedule`, so chained shifts (e.g. Period 1→2 + Period 2→3) pass cleanly.
 */
export function previewBulkMove(input: {
  meetings: readonly MeetingView[];
  selectedIds: readonly number[];
  includedIds: ReadonlySet<number>;
  target: BulkMoveTarget;
  rooms: readonly WorkbenchRoom[];
  context: EngineContext;
}): BulkMovePreviewResult {
  const { meetings, selectedIds, includedIds, target, rooms, context } = input;
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const uniqueIds = dedupeMeetingIds(selectedIds);
  const byId = new Map(meetings.map((m) => [m.id, m]));

  const picked = uniqueIds
    .map((id) => byId.get(id))
    .filter((m): m is MeetingView => Boolean(m))
    .sort(
      (a, b) =>
        a.dayOfWeek - b.dayOfWeek ||
        a.startMinutes - b.startMinutes ||
        a.endMinutes - b.endMinutes ||
        a.courseCode.localeCompare(b.courseCode) ||
        a.id - b.id,
    );

  const includedCount = picked.filter((m) => includedIds.has(m.id)).length;
  const limitError = includedCount > MAX_BULK_CLASSES ? `Move at most ${MAX_BULK_CLASSES} classes at once.` : null;

  interface MoveDraft {
    meeting: MeetingView;
    selected: boolean;
    targetDay: number;
    mapped: TimeMapResult;
    roomBlockers: BulkNoticeItem[];
    movedView: MeetingView | null;
  }

  const drafts: MoveDraft[] = picked.map((m) => {
    const selected = includedIds.has(m.id);
    const targetDay = target.kind === "day" ? target.targetDay : m.dayOfWeek;
    const mapped: TimeMapResult =
      target.kind === "day"
        ? mapTimeToDay({ meeting: m, targetDay: target.targetDay, grid: context.grid, mode: target.mappingMode })
        : shiftTime({ meeting: m, grid: context.grid, shift: target });

    const inactiveRooms = m.rooms.filter((r) => {
      const current = roomById.get(r.id);
      return !current || current.isActive === false;
    });
    const roomBlockers: BulkNoticeItem[] =
      inactiveRooms.length > 0
        ? [{
            title: "Inactive room",
            detail: `${inactiveRooms.map((r) => r.code).join(", ")} ${inactiveRooms.length === 1 ? "is" : "are"} inactive. Replace the room before moving this class.`,
          }]
        : [];

    const movedView: MeetingView | null =
      selected && mapped.ok && !mapped.unchanged && roomBlockers.length === 0
        ? {
            ...m,
            dayOfWeek: targetDay,
            startMinutes: mapped.startMinutes,
            endMinutes: mapped.endMinutes,
          }
        : null;

    return { meeting: m, selected, targetDay, mapped, roomBlockers, movedView };
  });

  const movedIdSet = new Set(drafts.filter((d) => d.movedView != null).map((d) => d.meeting.id));
  const combinedMeetings =
    movedIdSet.size > 0
      ? [
          ...context.meetings.filter((m) => !movedIdSet.has(m.id)),
          ...drafts.map((d) => d.movedView).filter((v): v is MeetingView => v !== null),
        ]
      : context.meetings;

  const engineIssues =
    movedIdSet.size > 0
      ? analyzeSchedule({
          meetings: combinedMeetings,
          externals: context.externals,
          breaks: context.breaks,
          windows: context.windows,
          grid: context.grid,
          maintenance: context.maintenance,
        })
      : [];

  const rows: BulkMovePreviewRow[] = drafts.map((d) => {
    const m = d.meeting;
    const blockers: BulkNoticeItem[] = [];
    const warnings: BulkNoticeItem[] = [];

    if (!d.mapped.ok) {
      blockers.push({ title: "Cannot move to target time", detail: d.mapped.reason });
    }
    for (const b of d.roomBlockers) blockers.push(b);

    if (d.selected && d.movedView) {
      const related = engineIssues.filter((issue) => issue.meetingIds.includes(m.id));
      for (const issue of related) {
        if (issue.severity === "blocker") blockers.push(issueToNotice(issue));
        else warnings.push(issueToNotice(issue));
      }
      if (m.isException && d.targetDay !== m.dayOfWeek) {
        warnings.push({
          title: "Carries approved exception",
          detail: `This class has an approved exception from ${DAY_NAMES[m.dayOfWeek]}. Review the exception note after moving.`,
        });
      }
    }

    const status: BulkRowStatus = !d.selected
      ? "skipped"
      : d.mapped.ok && d.mapped.unchanged
        ? "unchanged"
        : blockers.length > 0
          ? "blocked"
          : warnings.length > 0
            ? "warning"
            : "ready";

    return {
      meetingId: m.id,
      meeting: m,
      selected: d.selected,
      isMerged: isMergedMeeting(m),
      targetDay: d.targetDay,
      targetStart: d.mapped.ok ? d.mapped.startMinutes : null,
      targetEnd: d.mapped.ok ? d.mapped.endMinutes : null,
      mappingNote: d.mapped.ok ? d.mapped.note : d.mapped.reason,
      status,
      blockers,
      warnings,
    };
  });

  const summary = {
    total: rows.length,
    selected: rows.filter((r) => r.selected).length,
    ready: rows.filter((r) => r.status === "ready").length,
    warning: rows.filter((r) => r.status === "warning").length,
    blocked: rows.filter((r) => r.status === "blocked").length,
    skipped: rows.filter((r) => r.status === "skipped").length,
    unchanged: rows.filter((r) => r.status === "unchanged").length,
  };

  const operations: BulkMoveOperation[] = rows
    .filter((r) => r.selected && (r.status === "ready" || r.status === "warning") && r.targetStart != null && r.targetEnd != null)
    .map((r) => ({
      meetingId: r.meetingId,
      dayOfWeek: r.targetDay,
      startMinutes: r.targetStart!,
      endMinutes: r.targetEnd!,
    }));

  const canApply = !limitError && operations.length > 0 && summary.blocked === 0;

  return { rows, summary, canApply, limitError, operations };
}

function cleanActorName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/**
 * Plain-language stale message for bulk operations.
 * Invariant: NEVER contains the words "term" or "context" (see TermWriteProvider).
 */
export function staleBulkMessage(input: {
  operation: BulkStaleOperation;
  kind: "invalid" | "changed" | "missing";
  courseCode?: string | null;
  actor?: MeetingChangeActor | null;
  batchSize?: number;
}): string {
  if (input.kind === "invalid") {
    return "Reload the Routine builder before running this bulk change.";
  }

  const label = input.courseCode?.trim() || "One of the selected classes";
  const actorName = input.actor ? cleanActorName(input.actor.displayName) : "";
  const atTime = input.actor ? formatDhakaTime(input.actor.at) : "";
  const hasWhoWhen = Boolean(actorName && atTime);
  const count = input.batchSize && input.batchSize > 1 ? `None of the ${input.batchSize} classes were` : "Nothing was";

  if (input.operation === "undo_copy") {
    if (input.kind === "missing") {
      return hasWhoWhen
        ? `${actorName} removed ${label} at ${atTime} after it was copied. Remaining copied classes were kept intact.`
        : `${label} was removed from the working draft after it was copied. Remaining copied classes were kept intact.`;
    }
    return hasWhoWhen
      ? `${actorName} changed ${label} at ${atTime} after it was copied. All copied classes were kept intact.`
      : `${label} changed after it was copied. All copied classes were kept intact.`;
  }

  if (input.operation === "undo_move") {
    if (input.kind === "missing") {
      return hasWhoWhen
        ? `${actorName} removed ${label} at ${atTime} after your move. Nothing was undone.`
        : `${label} was removed from the working draft after your move. Nothing was undone.`;
    }
    return hasWhoWhen
      ? `${actorName} changed ${label} at ${atTime} after your move. Nothing was undone.`
      : `${label} changed after your move. Nothing was undone.`;
  }

  if (input.operation === "copy") {
    if (input.kind === "missing") {
      return hasWhoWhen
        ? `${actorName} removed ${label} at ${atTime}. Nothing was copied.`
        : `${label} was removed from the working draft. Nothing was copied.`;
    }
    return hasWhoWhen
      ? `${actorName} changed ${label} at ${atTime}. Nothing was copied.`
      : `${label} changed after you opened the preview. Nothing was copied.`;
  }

  // operation === "move"
  if (input.kind === "missing") {
    return hasWhoWhen
      ? `${actorName} removed ${label} at ${atTime}. ${count} moved.`
      : `${label} was removed from the working draft. ${count} moved.`;
  }
  return hasWhoWhen
    ? `${actorName} changed ${label} at ${atTime}. ${count} moved.`
    : `${label} changed after you opened the preview. ${count} moved.`;
}
