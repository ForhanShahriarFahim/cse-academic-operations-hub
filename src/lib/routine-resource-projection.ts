/**
 * RB-02A (#33 L1): Pure, database-free projection for Teacher rows and Room
 * rows in the Routine builder. Computes cross-stream day tabs, exact-minute
 * timeline axes, deterministic non-overlapping lanes, contiguous free gaps,
 * OD/maintenance overlays, mode-specific filters, "Free during" availability
 * parity, and "Where does it fit?" resource bands.
 */
import type { Issue } from "./conflicts";
import { blocksRoom, blocksTeacher } from "./commitment-records";
import { maintenanceOverlap, type MaintenanceContext, type MaintenanceEntry } from "./room-maintenance";
import { subtractIntervals, unionIntervals, type Interval } from "./room-occupancy";
import {
  NEW_MEETING_ID,
  candidateMeeting,
  knownAudienceSize,
  precheck,
  roomAvailability,
  suitableRooms,
  teacherAvailability,
  type EngineContext,
  type GroupTemplate,
  type WorkbenchRoom,
  type WorkbenchTeacher,
} from "./routine-workbench";
import type { ExternalCommitmentView, MeetingView } from "./serialize";
import { isAssignable, isPlaceholder } from "./teacher-records";
import { fmtRange, overlaps } from "./time";
import { patternById, periodsFor, streamDays, STREAMS, type PeriodPattern, type Stream, type TimeGrid } from "./time-grid";

export type BuilderRowMode = "batches" | "teachers" | "rooms";
export type TeacherScopeFilter = "active" | "busy" | "clashes" | "all";
export type TeacherDepartmentFilter = "all" | "CSE" | "other";
export type RoomScopeFilter = "active" | "busy" | "issues" | "all";
export type RoomTypeFilter = "all" | "classroom" | "lab" | "computer" | "microprocessor" | "networking" | "theory";

export interface PeriodPreset {
  key: string;
  start: number;
  end: number;
  streams: Stream[];
  label: string;
}

export interface CommonBreakBand {
  name: string;
  start: number;
  end: number;
}

export interface TimelineAxis {
  start: number;
  end: number;
  hours: number[];
}

export interface FreeGap extends Interval {
  defaultStart: number;
  defaultEnd: number;
}

export interface ResourceMeetingItem {
  kind: "meeting";
  key: string;
  start: number;
  end: number;
  lane: number;
  meeting: MeetingView;
  status: "blocker" | "warning" | "clear";
  merged: boolean;
}

export interface ResourceExternalItem {
  kind: "external";
  key: string;
  start: number;
  end: number;
  lane: number;
  external: ExternalCommitmentView;
  status: "blocker" | "clear";
}

export interface ResourceMaintenanceItem {
  kind: "maintenance";
  key: string;
  start: number;
  end: number;
  lane: number;
  entry: MaintenanceEntry;
  firstDate: string;
  lastDate: string;
  occurrences: number;
  status: "blocker" | "clear";
}

export type ResourceItem = ResourceMeetingItem | ResourceExternalItem | ResourceMaintenanceItem;

export interface TeacherRowProjection {
  id: number;
  unassigned: boolean;
  assignable: boolean;
  defaultVisible: boolean;
  teacher: WorkbenchTeacher | null;
  code: string;
  title: string;
  departmentCode: string | null;
  status: string;
  items: ResourceItem[];
  laneCount: number;
  freeGaps: FreeGap[];
  classCount: number;
  externalCount: number;
  clashCount: number;
  totalMinutes: number;
}

export interface RoomRowProjection {
  id: number;
  unassigned: boolean;
  assignable: boolean;
  defaultVisible: boolean;
  room: WorkbenchRoom | null;
  code: string;
  building: string | null;
  roomType: string | null;
  capabilities: string[];
  capacity: number | null;
  owningDepartmentCode: string | null;
  isActive: boolean;
  items: ResourceItem[];
  laneCount: number;
  freeGaps: FreeGap[];
  classCount: number;
  externalCount: number;
  maintenanceCount: number;
  clashCount: number;
  totalMinutes: number;
}

export interface ResourceDayProjection<R> {
  mode: "teachers" | "rooms";
  dayOfWeek: number;
  axis: TimelineAxis | null;
  teachingSpan: Interval | null;
  presets: PeriodPreset[];
  commonBreaks: CommonBreakBand[];
  rows: R[];
  dayBlockerCount: number;
  dayMeetingCount: number;
}

export interface TeacherRowFilters {
  scope: TeacherScopeFilter;
  department: TeacherDepartmentFilter;
  freePresetKey: string;
  query: string;
}

export interface RoomRowFilters {
  typeFilter: RoomTypeFilter;
  scope: RoomScopeFilter;
  freePresetKey: string;
  query: string;
}

export interface ResourceFitBand {
  start: number;
  end: number;
  teacherIds: number[];
  roomId: number;
}

type SearchParams = Record<string, string | string[] | undefined>;

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Parses `rows=batches|teachers|rooms`, forcing `batches` when `view === "week"`. */
export function parseBuilderRowMode(params: SearchParams, view: "day" | "week"): BuilderRowMode {
  if (view === "week") return "batches";
  const raw = one(params.rows);
  return raw === "teachers" || raw === "rooms" ? raw : "batches";
}

/** Resolves the selected weekday for Teacher/Room views across all streams' teaching days. */
export function parseResourceDay(params: SearchParams, days: number[], fallbackDay: number): number {
  const raw = one(params.day);
  if (raw != null && raw !== "") {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && days.includes(parsed)) return parsed;
  }
  if (days.includes(fallbackDay)) return fallbackDay;
  return days[0] ?? 0;
}

/** Union of all teaching days across streams plus any day holding meetings or timed blocking OD. */
export function resourceDays(
  grid: TimeGrid,
  meetings: readonly MeetingView[],
  externals: readonly ExternalCommitmentView[],
): number[] {
  const set = new Set<number>();
  for (const stream of STREAMS) {
    for (const day of streamDays(grid, stream)) set.add(day);
  }
  for (const m of meetings) {
    if (Number.isInteger(m.dayOfWeek) && m.dayOfWeek >= 0 && m.dayOfWeek <= 6) set.add(m.dayOfWeek);
  }
  for (const e of externals) {
    if ((blocksTeacher(e) || blocksRoom(e)) && e.dayOfWeek != null && e.dayOfWeek >= 0 && e.dayOfWeek <= 6 && e.startMinutes != null && e.endMinutes != null) {
      set.add(e.dayOfWeek);
    }
  }
  return [...set].sort((a, b) => a - b);
}

/** Cross-stream blocking clash count per weekday for Teacher/Room day tabs. */
export function resourceBlockersByDay(issues: readonly Issue[], days: readonly number[]): Record<number, number> {
  return Object.fromEntries(
    days.map((day) => [day, issues.filter((issue) => issue.severity === "blocker" && issue.dayOfWeek === day).length]),
  );
}

function activePatternsOnDay(grid: TimeGrid, day: number): Array<{ stream: Stream; pattern: PeriodPattern }> {
  const list: Array<{ stream: Stream; pattern: PeriodPattern }> = [];
  const seen = new Set<string>();
  for (const plan of grid.dayPlans) {
    if (plan.dayOfWeek !== day || plan.patternId == null) continue;
    const pattern = patternById(grid, plan.patternId);
    if (!pattern) continue;
    const key = `${plan.stream}:${pattern.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ stream: plan.stream, pattern });
  }
  return list;
}

/** Distinct period intervals configured on `day` across active stream/batch patterns. */
export function dayPeriodPresets(grid: TimeGrid, day: number): PeriodPreset[] {
  const byKey = new Map<string, { start: number; end: number; streams: Set<Stream> }>();
  for (const { stream, pattern } of activePatternsOnDay(grid, day)) {
    for (const period of pattern.periods) {
      const key = `${period.start}-${period.end}`;
      const existing = byKey.get(key) ?? { start: period.start, end: period.end, streams: new Set<Stream>() };
      existing.streams.add(stream);
      byKey.set(key, existing);
    }
  }
  return [...byKey.entries()]
    .map(([key, item]) => {
      const streams = STREAMS.filter((s) => item.streams.has(s));
      const streamTag = streams.map((s) => (s === "HSC" ? "HSC" : "Diploma")).join(" & ");
      return {
        key,
        start: item.start,
        end: item.end,
        streams,
        label: `${fmtRange(item.start, item.end)} (${streamTag})`,
      };
    })
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * Blocking breaks shared across EVERY active pattern on `day` (e.g. Friday Jumu'ah).
 * Never returns a single stream's gap when another stream teaches during that time.
 */
export function commonBlockingBreaks(grid: TimeGrid, day: number): CommonBreakBand[] {
  const entries = activePatternsOnDay(grid, day);
  const patterns = [...new Map(entries.map((e) => [e.pattern.id, e.pattern])).values()];
  if (patterns.length === 0) return [];
  const firstBreaks = patterns[0].breaks.filter((b) => b.blocksClasses && b.end > b.start);
  if (firstBreaks.length === 0) return [];

  let shared: Interval[] = unionIntervals(firstBreaks.map((b) => ({ start: b.start, end: b.end })));
  for (let i = 1; i < patterns.length; i++) {
    const nextBreaks = unionIntervals(
      patterns[i].breaks.filter((b) => b.blocksClasses && b.end > b.start).map((b) => ({ start: b.start, end: b.end })),
    );
    shared = shared.flatMap((a) =>
      nextBreaks
        .map((b) => ({ start: Math.max(a.start, b.start), end: Math.min(a.end, b.end) }))
        .filter((iv) => iv.end > iv.start),
    );
    if (shared.length === 0) return [];
  }
  return unionIntervals(shared).map((iv) => {
    const match = firstBreaks.find((b) => overlaps(b.start, b.end, iv.start, iv.end));
    return { name: match?.name ?? "Break", start: iv.start, end: iv.end };
  });
}

function dayTeachingSpan(grid: TimeGrid, day: number): Interval | null {
  const periods = activePatternsOnDay(grid, day).flatMap((entry) => entry.pattern.periods);
  if (periods.length === 0) return null;
  return {
    start: Math.min(...periods.map((p) => p.start)),
    end: Math.max(...periods.map((p) => p.end)),
  };
}

/** Computes clean hourly axis bounds encompassing every configured period/break and every item on `day`. */
export function computeDayAxis(
  grid: TimeGrid,
  day: number,
  intervals: readonly Interval[],
): TimelineAxis | null {
  const all: Interval[] = [];
  for (const { pattern } of activePatternsOnDay(grid, day)) {
    for (const p of pattern.periods) if (p.end > p.start) all.push({ start: p.start, end: p.end });
    for (const b of pattern.breaks) if (b.end > b.start) all.push({ start: b.start, end: b.end });
  }
  for (const iv of intervals) {
    if (iv.end > iv.start) all.push(iv);
  }
  if (all.length === 0) return null;
  const rawMin = Math.min(...all.map((iv) => iv.start));
  const rawMax = Math.max(...all.map((iv) => iv.end));
  const start = Math.max(0, Math.floor(rawMin / 60) * 60);
  const end = Math.min(24 * 60, Math.max(start + 60, Math.ceil(rawMax / 60) * 60));
  const hours: number[] = [];
  for (let m = start; m < end; m += 60) hours.push(m);
  return { start, end, hours };
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type ResourceItemInput = DistributiveOmit<ResourceItem, "lane">;

const kindRank = (item: ResourceItemInput) => (item.kind === "meeting" ? 0 : item.kind === "external" ? 1 : 2);

/** Deterministic half-open `[start, end)` lane packing so overlapping cards never cover each other. */
export function assignLanes(items: readonly ResourceItemInput[]): { items: ResourceItem[]; laneCount: number } {
  const sorted = [...items].sort(
    (a, b) => a.start - b.start || b.end - a.end || kindRank(a) - kindRank(b) || a.key.localeCompare(b.key),
  );
  const laneEnds: number[] = [];
  const packed: ResourceItem[] = [];
  for (const item of sorted) {
    let lane = laneEnds.findIndex((laneEnd) => laneEnd <= item.start);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(item.end);
    } else {
      laneEnds[lane] = item.end;
    }
    packed.push({ ...item, lane } as ResourceItem);
  }
  return { items: packed, laneCount: Math.max(1, laneEnds.length) };
}

/** Contiguous free gaps inside the day's teaching span (or axis when no patterns exist), with snap-to-period defaults. */
export function computeFreeGaps(
  span: Interval | null,
  busy: readonly Interval[],
  commonBreaks: readonly CommonBreakBand[],
  presets: readonly PeriodPreset[],
): FreeGap[] {
  if (!span || span.end <= span.start) return [];
  const blocked = [...busy, ...commonBreaks.map((b) => ({ start: b.start, end: b.end }))];
  const free = subtractIntervals([span], blocked).filter((iv) => iv.end - iv.start >= 15);
  return free.map((gap) => {
    const fittingPreset = presets.find((p) => p.start >= gap.start && p.end <= gap.end);
    const defaultStart = fittingPreset ? fittingPreset.start : gap.start;
    const defaultEnd = fittingPreset ? fittingPreset.end : Math.min(gap.end, gap.start + 75);
    return { ...gap, defaultStart, defaultEnd };
  });
}

function meetingStatus(meetingId: number, issues: readonly Issue[]): "blocker" | "warning" | "clear" {
  const related = issues.filter((issue) => issue.meetingIds.includes(meetingId));
  if (related.some((issue) => issue.severity === "blocker")) return "blocker";
  if (related.some((issue) => issue.severity === "warning")) return "warning";
  return "clear";
}

function isMergedMeeting(m: MeetingView): boolean {
  return m.audiences.length > 1 || (m.audiences.length >= 1 && !!m.externalAudienceLabel);
}

function rowBlockerCount(
  issues: readonly Issue[],
  day: number,
  meetingIds: ReadonlySet<number>,
  externalIds: ReadonlySet<number>,
  roomId?: number,
): number {
  const ids = new Set<string>();
  for (const issue of issues) {
    if (issue.severity !== "blocker") continue;
    if (issue.dayOfWeek != null && issue.dayOfWeek !== day) continue;
    const hitsMeeting = issue.meetingIds.some((id) => meetingIds.has(id));
    const hitsExternal = issue.externalId != null && externalIds.has(issue.externalId);
    const hitsRoomMaint = roomId != null && issue.type === "room_maintenance" && issue.roomId === roomId;
    if (hitsMeeting || hitsExternal || hitsRoomMaint) ids.add(issue.id);
  }
  return ids.size;
}

const naturalCmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** Builds the complete cross-stream Teacher rows projection for one weekday. */
export function projectTeacherRows(input: {
  day: number;
  teachers: readonly WorkbenchTeacher[];
  meetings: readonly MeetingView[];
  externals: readonly ExternalCommitmentView[];
  issues: readonly Issue[];
  grid: TimeGrid;
}): ResourceDayProjection<TeacherRowProjection> {
  const { day, teachers, meetings, externals, issues, grid } = input;
  const dayMeetings = meetings.filter((m) => m.dayOfWeek === day);
  const teacherExternals = externals.filter(
    (e) => blocksTeacher(e) && e.dayOfWeek === day && e.startMinutes != null && e.endMinutes != null,
  );

  const presets = dayPeriodPresets(grid, day);
  const commonBreaks = commonBlockingBreaks(grid, day);
  const teachingSpan = dayTeachingSpan(grid, day);
  const axisIntervals: Interval[] = [
    ...dayMeetings.map((m) => ({ start: m.startMinutes, end: m.endMinutes })),
    ...teacherExternals.map((e) => ({ start: e.startMinutes!, end: e.endMinutes! })),
  ];
  const axis = computeDayAxis(grid, day, axisIntervals);
  const freeSpan = teachingSpan ?? (axis ? { start: axis.start, end: axis.end } : null);

  const sortedTeachers = [...teachers].sort((a, b) => {
    const groupOf = (t: WorkbenchTeacher) => {
      const status = t.status ?? "active";
      if (!isAssignable(status)) return 2;
      return t.homeDepartmentCode === "CSE" ? 0 : 1;
    };
    return (
      groupOf(a) - groupOf(b)
      || naturalCmp(a.homeDepartmentCode ?? "ZZZ", b.homeDepartmentCode ?? "ZZZ")
      || naturalCmp(a.shortCode, b.shortCode)
    );
  });

  const rows: TeacherRowProjection[] = [];

  const unassignedMeetings = dayMeetings.filter((m) => m.teachers.length === 0);
  if (unassignedMeetings.length > 0) {
    const rawItems: ResourceItemInput[] = unassignedMeetings.map((m) => ({
      kind: "meeting",
      key: `m-${m.id}`,
      start: m.startMinutes,
      end: m.endMinutes,
      meeting: m,
      status: meetingStatus(m.id, issues),
      merged: isMergedMeeting(m),
    }));
    const { items, laneCount } = assignLanes(rawItems);
    const mIds = new Set(unassignedMeetings.map((m) => m.id));
    rows.push({
      id: -1,
      unassigned: true,
      assignable: false,
      defaultVisible: true,
      teacher: null,
      code: "No teacher assigned",
      title: "Classes missing a teacher",
      departmentCode: null,
      status: "unassigned",
      items,
      laneCount,
      freeGaps: [],
      classCount: unassignedMeetings.length,
      externalCount: 0,
      clashCount: rowBlockerCount(issues, day, mIds, new Set()),
      totalMinutes: unassignedMeetings.reduce((sum, m) => sum + (m.endMinutes - m.startMinutes), 0),
    });
  }

  for (const teacher of sortedTeachers) {
    const seen = new Set<number>();
    const tMeetings = dayMeetings.filter((m) => {
      if (seen.has(m.id) || !m.teachers.some((x) => x.id === teacher.id)) return false;
      seen.add(m.id);
      return true;
    });
    const tExternals = teacherExternals.filter((e) => e.teacherId === teacher.id);
    const rawItems: ResourceItemInput[] = [
      ...tMeetings.map<ResourceItemInput>((m) => ({
        kind: "meeting",
        key: `m-${m.id}`,
        start: m.startMinutes,
        end: m.endMinutes,
        meeting: m,
        status: meetingStatus(m.id, issues),
        merged: isMergedMeeting(m),
      })),
      ...tExternals.map<ResourceItemInput>((e) => {
        const hasBlocker = issues.some(
          (i) => i.severity === "blocker" && (i.dayOfWeek == null || i.dayOfWeek === day)
            && (i.externalId === e.id || (i.type === "external_teacher_conflict" && tMeetings.some((m) => i.meetingIds.includes(m.id) && overlaps(m.startMinutes, m.endMinutes, e.startMinutes!, e.endMinutes!)))),
        );
        return {
          kind: "external",
          key: `e-${e.id}`,
          start: e.startMinutes!,
          end: e.endMinutes!,
          external: e,
          status: hasBlocker ? "blocker" : "clear",
        };
      }),
    ];
    const { items, laneCount } = assignLanes(rawItems);
    const status = teacher.status ?? "active";
    const assignable = isAssignable(status);
    const busy = rawItems.map((i) => ({ start: i.start, end: i.end }));
    const freeGaps = assignable ? computeFreeGaps(freeSpan, busy, commonBreaks, presets) : [];
    const mIds = new Set(tMeetings.map((m) => m.id));
    const eIds = new Set(tExternals.map((e) => e.id));

    rows.push({
      id: teacher.id,
      unassigned: false,
      assignable,
      defaultVisible: assignable || tMeetings.length > 0 || tExternals.length > 0,
      teacher,
      code: teacher.shortCode,
      title: teacher.fullName,
      departmentCode: teacher.homeDepartmentCode,
      status,
      items,
      laneCount,
      freeGaps,
      classCount: tMeetings.length,
      externalCount: tExternals.length,
      clashCount: rowBlockerCount(issues, day, mIds, eIds),
      totalMinutes: tMeetings.reduce((sum, m) => sum + (m.endMinutes - m.startMinutes), 0),
    });
  }

  return {
    mode: "teachers",
    dayOfWeek: day,
    axis,
    teachingSpan,
    presets,
    commonBreaks,
    rows,
    dayBlockerCount: issues.filter((i) => i.severity === "blocker" && i.dayOfWeek === day).length,
    dayMeetingCount: dayMeetings.length,
  };
}

/** Builds the complete cross-stream Room rows projection for one weekday. */
export function projectRoomRows(input: {
  day: number;
  rooms: readonly WorkbenchRoom[];
  meetings: readonly MeetingView[];
  externals: readonly ExternalCommitmentView[];
  maintenance?: MaintenanceContext;
  issues: readonly Issue[];
  grid: TimeGrid;
}): ResourceDayProjection<RoomRowProjection> {
  const { day, rooms, meetings, externals, maintenance, issues, grid } = input;
  const dayMeetings = meetings.filter((m) => m.dayOfWeek === day);
  const roomExternals = externals.filter(
    (e) => blocksRoom(e) && e.dayOfWeek === day && e.startMinutes != null && e.endMinutes != null,
  );

  // Match active-term weekday maintenance via ROM-01C's exact maintenanceOverlap rule.
  const maintenanceByRoom = new Map<number, Array<{ entry: MaintenanceEntry; firstDate: string; lastDate: string; occurrences: number }>>();
  if (maintenance) {
    for (const entry of maintenance.entries) {
      if (entry.cancelled) continue;
      const ov = maintenanceOverlap(entry, {
        termStart: maintenance.termStart,
        termEnd: maintenance.termEnd,
        dayOfWeek: day,
        startMinutes: entry.startMinutes,
        endMinutes: entry.endMinutes,
      });
      if (ov.kind !== "overlap") continue;
      const list = maintenanceByRoom.get(entry.roomId) ?? [];
      list.push({ entry, firstDate: ov.firstDate, lastDate: ov.lastDate, occurrences: ov.occurrences });
      maintenanceByRoom.set(entry.roomId, list);
    }
  }

  const presets = dayPeriodPresets(grid, day);
  const commonBreaks = commonBlockingBreaks(grid, day);
  const teachingSpan = dayTeachingSpan(grid, day);
  const axisIntervals: Interval[] = [
    ...dayMeetings.map((m) => ({ start: m.startMinutes, end: m.endMinutes })),
    ...roomExternals.map((e) => ({ start: e.startMinutes!, end: e.endMinutes! })),
    ...[...maintenanceByRoom.values()].flat().map((m) => ({ start: m.entry.startMinutes, end: m.entry.endMinutes })),
  ];
  const axis = computeDayAxis(grid, day, axisIntervals);
  const freeSpan = teachingSpan ?? (axis ? { start: axis.start, end: axis.end } : null);

  const sortedRooms = [...rooms].sort((a, b) => {
    const groupOf = (r: WorkbenchRoom) => {
      if (r.isActive === false) return 2;
      return r.owningDepartmentCode == null || r.owningDepartmentCode === "CSE" ? 0 : 1;
    };
    return (
      groupOf(a) - groupOf(b)
      || naturalCmp(a.building, b.building)
      || naturalCmp(a.code, b.code)
    );
  });

  const rows: RoomRowProjection[] = [];

  const unassignedMeetings = dayMeetings.filter((m) => m.rooms.length === 0);
  if (unassignedMeetings.length > 0) {
    const rawItems: ResourceItemInput[] = unassignedMeetings.map((m) => ({
      kind: "meeting",
      key: `m-${m.id}`,
      start: m.startMinutes,
      end: m.endMinutes,
      meeting: m,
      status: meetingStatus(m.id, issues),
      merged: isMergedMeeting(m),
    }));
    const { items, laneCount } = assignLanes(rawItems);
    const mIds = new Set(unassignedMeetings.map((m) => m.id));
    rows.push({
      id: -1,
      unassigned: true,
      assignable: false,
      defaultVisible: true,
      room: null,
      code: "No room assigned",
      building: null,
      roomType: null,
      capabilities: [],
      capacity: null,
      owningDepartmentCode: null,
      isActive: false,
      items,
      laneCount,
      freeGaps: [],
      classCount: unassignedMeetings.length,
      externalCount: 0,
      maintenanceCount: 0,
      clashCount: rowBlockerCount(issues, day, mIds, new Set()),
      totalMinutes: unassignedMeetings.reduce((sum, m) => sum + (m.endMinutes - m.startMinutes), 0),
    });
  }

  for (const room of sortedRooms) {
    const seen = new Set<number>();
    const rMeetings = dayMeetings.filter((m) => {
      if (seen.has(m.id) || !m.rooms.some((x) => x.id === room.id)) return false;
      seen.add(m.id);
      return true;
    });
    const rExternals = roomExternals.filter((e) => e.roomId === room.id);
    const rMaintenance = maintenanceByRoom.get(room.id) ?? [];

    const rawItems: ResourceItemInput[] = [
      ...rMeetings.map<ResourceItemInput>((m) => ({
        kind: "meeting",
        key: `m-${m.id}`,
        start: m.startMinutes,
        end: m.endMinutes,
        meeting: m,
        status: meetingStatus(m.id, issues),
        merged: isMergedMeeting(m),
      })),
      ...rExternals.map<ResourceItemInput>((e) => {
        const hasBlocker = issues.some(
          (i) => i.severity === "blocker" && (i.dayOfWeek == null || i.dayOfWeek === day)
            && (i.externalId === e.id || (i.type === "external_room_conflict" && rMeetings.some((m) => i.meetingIds.includes(m.id) && overlaps(m.startMinutes, m.endMinutes, e.startMinutes!, e.endMinutes!)))),
        );
        return {
          kind: "external",
          key: `e-${e.id}`,
          start: e.startMinutes!,
          end: e.endMinutes!,
          external: e,
          status: hasBlocker ? "blocker" : "clear",
        };
      }),
      ...rMaintenance.map<ResourceItemInput>((maint) => {
        const hasBlocker = issues.some(
          (i) => i.severity === "blocker" && i.type === "room_maintenance" && i.roomId === room.id && (i.dayOfWeek == null || i.dayOfWeek === day)
            && (rMeetings.some((m) => i.meetingIds.includes(m.id) && overlaps(m.startMinutes, m.endMinutes, maint.entry.startMinutes, maint.entry.endMinutes))
              || rExternals.some((e) => i.externalId === e.id && overlaps(e.startMinutes!, e.endMinutes!, maint.entry.startMinutes, maint.entry.endMinutes))),
        );
        return {
          kind: "maintenance",
          key: `maint-${maint.entry.id}`,
          start: maint.entry.startMinutes,
          end: maint.entry.endMinutes,
          entry: maint.entry,
          firstDate: maint.firstDate,
          lastDate: maint.lastDate,
          occurrences: maint.occurrences,
          status: hasBlocker ? "blocker" : "clear",
        };
      }),
    ];

    const { items, laneCount } = assignLanes(rawItems);
    const active = room.isActive !== false;
    const busy = rawItems.map((i) => ({ start: i.start, end: i.end }));
    const freeGaps = active ? computeFreeGaps(freeSpan, busy, commonBreaks, presets) : [];
    const mIds = new Set(rMeetings.map((m) => m.id));
    const eIds = new Set(rExternals.map((e) => e.id));

    rows.push({
      id: room.id,
      unassigned: false,
      assignable: active,
      defaultVisible: active || rMeetings.length > 0 || rExternals.length > 0 || rMaintenance.length > 0,
      room,
      code: room.code,
      building: room.building,
      roomType: room.roomType,
      capabilities: room.capabilities,
      capacity: room.capacity,
      owningDepartmentCode: room.owningDepartmentCode,
      isActive: active,
      items,
      laneCount,
      freeGaps,
      classCount: rMeetings.length,
      externalCount: rExternals.length,
      maintenanceCount: rMaintenance.length,
      clashCount: rowBlockerCount(issues, day, mIds, eIds, room.id),
      totalMinutes: rMeetings.reduce((sum, m) => sum + (m.endMinutes - m.startMinutes), 0),
    });
  }

  return {
    mode: "rooms",
    dayOfWeek: day,
    axis,
    teachingSpan,
    presets,
    commonBreaks,
    rows,
    dayBlockerCount: issues.filter((i) => i.severity === "blocker" && i.dayOfWeek === day).length,
    dayMeetingCount: dayMeetings.length,
  };
}

function itemMatchesQuery(item: ResourceItem, q: string): boolean {
  if (item.kind === "meeting") {
    const m = item.meeting;
    return (
      m.courseCode.toLowerCase().includes(q)
      || m.courseTitle.toLowerCase().includes(q)
      || m.teachers.some((t) => t.shortCode.toLowerCase().includes(q) || t.fullName.toLowerCase().includes(q))
      || m.rooms.some((r) => r.code.toLowerCase().includes(q))
      || m.audiences.some((a) => `${a.stream === "HSC" ? "hsc" : "dip"}-${a.batchLabel.toLowerCase()}`.includes(q) || a.batchLabel.toLowerCase().includes(q))
      || (m.externalAudienceLabel?.toLowerCase().includes(q) ?? false)
    );
  }
  if (item.kind === "external") {
    const e = item.external;
    return (
      e.counterpartDepartment.toLowerCase().includes(q)
      || (e.courseLabel?.toLowerCase().includes(q) ?? false)
      || (e.audienceLabel?.toLowerCase().includes(q) ?? false)
      || (e.teacherShortCode?.toLowerCase().includes(q) ?? false)
      || (e.roomCode?.toLowerCase().includes(q) ?? false)
    );
  }
  return item.entry.reason.toLowerCase().includes(q) || item.firstDate.includes(q) || item.lastDate.includes(q);
}

/** Filters Teacher rows with exact `teacherAvailability` parity for `Free during`. */
export function filterTeacherRows(
  projection: ResourceDayProjection<TeacherRowProjection>,
  filters: TeacherRowFilters,
  context: EngineContext,
): { rows: TeacherRowProjection[]; activePreset: PeriodPreset | null } {
  const activePreset = filters.freePresetKey
    ? projection.presets.find((p) => p.key === filters.freePresetKey) ?? null
    : null;
  const q = filters.query.trim().toLowerCase();

  const rows = projection.rows.filter((row) => {
    if (filters.scope === "active" && !row.defaultVisible) return false;
    if (filters.scope === "busy" && row.items.length === 0) return false;
    if (filters.scope === "clashes" && row.clashCount === 0) return false;

    if (!row.unassigned) {
      if (filters.department === "CSE" && row.departmentCode !== "CSE") return false;
      if (filters.department === "other" && row.departmentCode === "CSE") return false;
    } else if (filters.department !== "all") {
      return false;
    }

    if (activePreset) {
      if (row.unassigned || !row.assignable || isPlaceholder(row.status)) return false;
      const avail = teacherAvailability(row.id, projection.dayOfWeek, activePreset.start, activePreset.end, context, NEW_MEETING_ID);
      if (avail.state !== "free") return false;
    }

    if (q) {
      const headerMatch =
        row.code.toLowerCase().includes(q)
        || row.title.toLowerCase().includes(q)
        || (row.departmentCode?.toLowerCase().includes(q) ?? false);
      if (!headerMatch && !row.items.some((item) => itemMatchesQuery(item, q))) return false;
    }
    return true;
  });

  return { rows, activePreset };
}

/** Filters Room rows with exact `roomAvailability` parity for `Free during`. */
export function filterRoomRows(
  projection: ResourceDayProjection<RoomRowProjection>,
  filters: RoomRowFilters,
  context: EngineContext,
): { rows: RoomRowProjection[]; activePreset: PeriodPreset | null } {
  const activePreset = filters.freePresetKey
    ? projection.presets.find((p) => p.key === filters.freePresetKey) ?? null
    : null;
  const q = filters.query.trim().toLowerCase();

  const rows = projection.rows.filter((row) => {
    if (filters.scope === "active" && !row.defaultVisible) return false;
    if (filters.scope === "busy" && row.items.length === 0) return false;
    if (filters.scope === "issues" && row.clashCount === 0 && row.maintenanceCount === 0) return false;

    if (filters.typeFilter !== "all") {
      if (row.unassigned) return false;
      if (filters.typeFilter === "classroom" && row.roomType !== "classroom") return false;
      if (filters.typeFilter === "lab" && row.roomType !== "lab") return false;
      if (!["classroom", "lab"].includes(filters.typeFilter) && !row.capabilities.includes(filters.typeFilter)) return false;
    }

    if (activePreset) {
      if (row.unassigned || !row.assignable || !row.room) return false;
      const avail = roomAvailability(row.room, projection.dayOfWeek, activePreset.start, activePreset.end, context, NEW_MEETING_ID, null);
      if (avail.state !== "free") return false;
    }

    if (q) {
      const headerMatch =
        row.code.toLowerCase().includes(q)
        || (row.building?.toLowerCase().includes(q) ?? false)
        || (row.roomType?.toLowerCase().includes(q) ?? false)
        || row.capabilities.some((c) => c.toLowerCase().includes(q))
        || (row.owningDepartmentCode?.toLowerCase().includes(q) ?? false);
      if (!headerMatch && !row.items.some((item) => itemMatchesQuery(item, q))) return false;
    }
    return true;
  });

  return { rows, activePreset };
}

/**
 * Computes fitting time bands keyed by `teacherId` (in Teachers mode) or
 * `roomId` (in Rooms mode) for "Where does it fit?" on an unplaced group.
 */
export function resourceFitsForGroup(input: {
  template: GroupTemplate;
  teacherIds: number[];
  mode: "teachers" | "rooms";
  day: number;
  grid: TimeGrid;
  rooms: WorkbenchRoom[];
  teachers: WorkbenchTeacher[];
  context: EngineContext;
}): Map<number, ResourceFitBand[]> {
  const { template, teacherIds, mode, day, grid, rooms, teachers, context } = input;
  const result = new Map<number, ResourceFitBand[]>();
  if (teacherIds.length === 0) return result;
  const slots = periodsFor(grid, template.audiences, day);
  if (slots.length === 0) return result;

  const size = knownAudienceSize(template);
  const candidates = suitableRooms(rooms, template.requiredRoomCapability, template.courseType);

  for (const slot of slots) {
    if (teacherIds.some((id) => teacherAvailability(id, day, slot.start, slot.end, context, NEW_MEETING_ID).state !== "free")) {
      continue;
    }
    if (mode === "teachers") {
      const room = candidates.find((r) => {
        if (roomAvailability(r, day, slot.start, slot.end, context, NEW_MEETING_ID, size).state !== "free") return false;
        const cand = candidateMeeting(template, {
          dayOfWeek: day, startMinutes: slot.start, endMinutes: slot.end,
          teacherIds, roomIds: [r.id], isException: false, exceptionNote: null,
        }, teachers, rooms);
        return !precheck(cand, context).some((issue) => issue.severity === "blocker");
      });
      if (!room) continue;
      for (const tid of teacherIds) {
        const list = result.get(tid) ?? [];
        list.push({ start: slot.start, end: slot.end, teacherIds, roomId: room.id });
        result.set(tid, list);
      }
    } else {
      for (const room of candidates) {
        if (roomAvailability(room, day, slot.start, slot.end, context, NEW_MEETING_ID, size).state !== "free") continue;
        const cand = candidateMeeting(template, {
          dayOfWeek: day, startMinutes: slot.start, endMinutes: slot.end,
          teacherIds, roomIds: [room.id], isException: false, exceptionNote: null,
        }, teachers, rooms);
        if (precheck(cand, context).some((issue) => issue.severity === "blocker")) continue;
        const list = result.get(room.id) ?? [];
        list.push({ start: slot.start, end: slot.end, teacherIds, roomId: room.id });
        result.set(room.id, list);
      }
    }
  }
  return result;
}

/** Formats daily minute totals compactly, e.g. "1h 15m" or "2h". */
export function formatDurationMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** Formats free gaps for phone agenda and A4 print summaries. */
export function formatFreeGapSummary(gaps: readonly FreeGap[]): string {
  if (gaps.length === 0) return "None";
  return gaps.map((gap) => fmtRange(gap.start, gap.end)).join(" · ");
}

/** Concise date range label for dated room maintenance items, e.g. "2026-08-15–2026-08-29" or single date. */
export function maintenanceDateRangeLabel(firstDate: string, lastDate: string): string {
  return firstDate === lastDate ? firstDate : `${firstDate}–${lastDate}`;
}
