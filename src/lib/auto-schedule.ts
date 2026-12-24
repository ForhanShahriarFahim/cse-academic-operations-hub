import { analyzeSchedule, type BreakRule, type PermittedWindow, type EngineInput } from "./conflicts";
import { GRID_DAY_END, GRID_DAY_START, daysFor, periodsFor, type TimeGrid } from "./time-grid";
import { knownAudienceSubtotal, type MeetingView, type RoomRef, type TeacherRef } from "./serialize";
import { overlaps } from "./time";

export interface AutoScheduleGroup {
  audienceSelectable?:boolean;
  /** False when the person may not schedule this course (another department's). */
  permitted?: boolean;
  teachingGroupId: number;
  courseCode: string;
  courseTitle: string;
  courseType: string;
  courseCredits: number;
  owningDepartmentCode: string | null;
  requiredRoomCapability: string | null;
  deliveryMode: string;
  pendingReconciliation: boolean;
  externalAudienceLabel: string | null;
  externalStudentCount: number | null;
  audiences: MeetingView["audiences"];
  teachers: TeacherRef[];
  expectedWeeklyMinutes: number | null;
  requiredMeetings: number;
  scheduledMeetings: number;
  scheduledMinutes: number;
  status: string;
}

export interface AutoScheduleSuggestion {
  key: string;
  teachingGroupId: number;
  courseCode: string;
  courseTitle: string;
  audience: string;
  dayOfWeek: number;
  startMinutes: number;
  endMinutes: number;
  teacherIds: number[];
  teacherCodes: string[];
  roomId: number;
  roomCode: string;
  warnings: string[];
  /** No printed period was free, so this is another time within class hours. */
  offPeriod: boolean;
}

export const NOT_SUGGESTED = {
  teacher: "No teacher",
  minutes: "No weekly minutes",
  room: "No suitable room",
  time: "No free time",
  inactive: "The course or a batch is not active",
  permission: "Another department's course, outside your role",
} as const;
export type NotSuggested = keyof typeof NOT_SUGGESTED;

export interface AutoSchedulePlan {
  suggestions: AutoScheduleSuggestion[];
  /** `count` is how many weekly classes stay without a time for this reason. */
  skipped: Array<{ teachingGroupId: number; courseCode: string; audience: string; reason: NotSuggested; detail: string; count: number }>;
}

function audienceLabel(group: AutoScheduleGroup) {
  const local = group.audiences.map((a) => `${a.stream === "HSC" ? "HSC" : "Diploma"}-${a.batchLabel}`);
  if (group.externalAudienceLabel) local.push(group.externalAudienceLabel);
  return local.join(" + ") || "external / unassigned";
}

function allowedByAudience(windows: PermittedWindow[], group: AutoScheduleGroup, day: number, start: number, end: number) {
  return group.audiences.every((audience) => {
    const specific = windows.filter((window) => window.batchId === audience.batchId && window.dayOfWeek === day);
    const applicable = specific.length ? specific : windows.filter((window) => window.batchId == null && window.stream === audience.stream && window.dayOfWeek === day);
    return applicable.some((window) => start >= window.startMinutes && end <= window.endMinutes);
  });
}

function roomOrder(group: AutoScheduleGroup, rooms: RoomRef[]) {
  const size = knownAudienceSubtotal(group);
  return rooms
    .filter((room) => group.courseType !== "sessional" || room.roomType === "lab")
    .filter((room) => !group.requiredRoomCapability || room.capabilities.includes(group.requiredRoomCapability))
    .filter((room) => size == null || room.capacity == null || room.capacity >= size)
    .sort((a, b) => {
      const aTheoryPenalty = group.courseType === "theory" && a.roomType === "lab" ? 1 : 0;
      const bTheoryPenalty = group.courseType === "theory" && b.roomType === "lab" ? 1 : 0;
      const aSpecialistPenalty = a.capabilities.includes("microprocessor") || a.capabilities.includes("networking") ? 1 : 0;
      const bSpecialistPenalty = b.capabilities.includes("microprocessor") || b.capabilities.includes("networking") ? 1 : 0;
      return aTheoryPenalty - bTheoryPenalty || aSpecialistPenalty - bSpecialistPenalty || (a.capacity ?? 9999) - (b.capacity ?? 9999) || a.code.localeCompare(b.code);
    });
}

/** Two classes that cannot run at the same time: the pair rules of the conflict checker. */
export function classesClash(a: MeetingView, b: MeetingView): boolean {
  return a.dayOfWeek === b.dayOfWeek && overlaps(a.startMinutes, a.endMinutes, b.startMinutes, b.endMinutes) && (
    a.teachingGroupId === b.teachingGroupId
    || a.rooms.some((room) => b.rooms.some((other) => other.id === room.id))
    || a.teachers.some((teacher) => b.teachers.some((other) => other.id === teacher.id))
    || a.audiences.some((audience) => b.audiences.some((other) => other.batchId === audience.batchId)));
}

/** A period, or periods in a row, may differ from the time a class needs by this much (D-2). */
export const PERIOD_TOLERANCE = 15;
const STEP = 15;

interface Slot { day: number; start: number; end: number; offPeriod: boolean }

/**
 * Where a class could go, best first. Whole printed periods come before other
 * times; a day without this course before a day that has it; then the closest
 * length, the batches' lightest day, and the order of the week (D-2, D-3).
 */
function slotsFor(group: AutoScheduleGroup, minutes: number, placed: MeetingView[], grid: TimeGrid | null | undefined, windows: PermittedWindow[]): Slot[] {
  const taught = grid ? daysFor(grid, group.audiences) : [];
  const days = [...taught, ...[0, 1, 2, 3, 4, 5, 6].filter((day) => !taught.includes(day))];
  const facts = new Map(days.map((day, order) => {
    const today = placed.filter((meeting) => meeting.dayOfWeek === day);
    const load = Math.max(0, ...group.audiences.map((audience) => today.filter((meeting) => meeting.audiences.some((other) => other.batchId === audience.batchId))
      .reduce((sum, meeting) => sum + meeting.endMinutes - meeting.startMinutes, 0)));
    return [day, { order, load, repeated: today.some((meeting) => meeting.teachingGroupId === group.teachingGroupId) ? 1 : 0 }];
  }));
  const byDay = (a: Slot, b: Slot) => {
    const [x, y] = [facts.get(a.day)!, facts.get(b.day)!];
    return x.load - y.load || x.order - y.order || a.start - b.start;
  };
  const repeated = (slot: Slot) => facts.get(slot.day)!.repeated;
  const miss = (slot: Slot) => Math.abs(slot.end - slot.start - minutes);

  const printed: Slot[] = [];
  for (const day of taught) {
    const periods = periodsFor(grid!, group.audiences, day);
    for (let first = 0; first < periods.length; first++) {
      for (let last = first; last < periods.length && (last === first || periods[last].start === periods[last - 1].end); last++) {
        const slot = { day, start: periods[first].start, end: periods[last].end, offPeriod: false };
        if (miss(slot) <= PERIOD_TOLERANCE) printed.push(slot);
      }
    }
  }
  printed.sort((a, b) => repeated(a) - repeated(b) || miss(a) - miss(b) || byDay(a, b));

  const length = Math.max(STEP, Math.ceil(minutes / STEP) * STEP), other: Slot[] = [];
  for (const day of days) for (let start = GRID_DAY_START; start + length <= GRID_DAY_END; start += STEP) other.push({ day, start, end: start + length, offPeriod: true });
  other.sort((a, b) => repeated(a) - repeated(b) || byDay(a, b));
  return [...printed, ...other].filter((slot) => allowedByAudience(windows, group, slot.day, slot.start, slot.end));
}

/**
 * Deterministic suggestions for classes without a time, one class after the
 * other, sessionals first. Placed classes never move, and nothing is written.
 */
export function suggestSchedule(input: {
  maintenance?: EngineInput["maintenance"];
  meetings: MeetingView[];
  groups: AutoScheduleGroup[];
  rooms: RoomRef[];
  externals: Parameters<typeof analyzeSchedule>[0]["externals"];
  breaks: BreakRule[];
  windows: PermittedWindow[];
  grid?: TimeGrid | null;
}): AutoSchedulePlan {
  const suggestions: AutoScheduleSuggestion[] = [];
  const skipped: AutoSchedulePlan["skipped"] = [];
  const working = [...input.meetings];
  let tempId = -10_000;
  const groups = [...input.groups].sort((a, b) => (a.courseType === "sessional" ? -1 : 0) - (b.courseType === "sessional" ? -1 : 0) || a.courseCode.localeCompare(b.courseCode));

  for (const group of groups) {
    const audience = audienceLabel(group);
    const needed = Math.max(0, group.requiredMeetings - group.scheduledMeetings);
    if (group.deliveryMode === "teacher_managed" || needed === 0) continue;
    const skip = (reason: NotSuggested, detail: string, count = needed) => { skipped.push({ teachingGroupId: group.teachingGroupId, courseCode: group.courseCode, audience, reason, detail, count }); };
    if (group.permitted === false) { skip("permission", `The course belongs to ${group.owningDepartmentCode}.`); continue; }
    if (group.audienceSelectable === false) { skip("inactive", "The course or a batch is inactive, graduated or has an unsupported status. Restore it before scheduling."); continue; }
    if (group.teachers.length === 0) { skip("teacher", "Assign a teacher to the class group first."); continue; }
    if (group.expectedWeeklyMinutes == null) { skip("minutes", "Set the weekly minutes of the class group first."); continue; }
    const rooms = roomOrder(group, input.rooms);
    if (rooms.length === 0) { skip("room", `No active room meets the ${group.requiredRoomCapability ?? group.courseType} requirement and known capacity.`); continue; }

    let remaining = Math.max(0, group.expectedWeeklyMinutes - group.scheduledMinutes);
    for (let occurrence = 0; occurrence < needed; occurrence++) {
      const minutes = Math.max(STEP, remaining / (needed - occurrence));
      let chosen: { meeting: MeetingView; slot: Slot; warnings: string[] } | null = null;
      search: for (const slot of slotsFor(group, minutes, working, input.grid, input.windows)) {
        const candidate: MeetingView = {
          id: tempId,
          teachingGroupId: group.teachingGroupId,
          dayOfWeek: slot.day,
          startMinutes: slot.start,
          endMinutes: slot.end,
          courseCode: group.courseCode,
          courseTitle: group.courseTitle,
          courseType: group.courseType,
          courseCredits: group.courseCredits,
          requiredRoomCapability: group.requiredRoomCapability,
          owningDepartmentCode: group.owningDepartmentCode,
          deliveryMode: group.deliveryMode,
          isException: false,
          exceptionNote: null,
          customTimeLabel: null,
          highlightColor: null,
          pendingReconciliation: group.pendingReconciliation,
          teachers: group.teachers,
          rooms: [],
          audiences: group.audiences,
          externalAudienceLabel: group.externalAudienceLabel,
          externalStudentCount: group.externalStudentCount,
        };
        // Compare with the classes at the same time, then let the conflict checker judge this class alone and
        // beside the ones it touches. Checking the whole routine for every option took over a minute (F-2).
        if (working.some((meeting) => classesClash(meeting, candidate))) continue;
        const touching = working.filter((meeting) => meeting.dayOfWeek === slot.day && (meeting.endMinutes === slot.start || meeting.startMinutes === slot.end));
        for (const room of rooms) {
          candidate.rooms = [room];
          if (working.some((meeting) => classesClash(meeting, candidate))) continue;
          const issues = analyzeSchedule({ meetings: [...touching, candidate], externals: input.externals, breaks: input.breaks, windows: input.windows, grid: input.grid, maintenance: input.maintenance }).filter((issue) => issue.meetingIds.includes(tempId));
          if (issues.some((issue) => issue.severity === "blocker")) continue;
          chosen = { meeting: candidate, slot, warnings: issues.filter((issue) => issue.severity === "warning").map((issue) => issue.title) };
          break search;
        }
      }
      if (!chosen) {
        skip("time", `No clash-free time of about ${Math.round(minutes)} minutes is left in its class days and hours.`, needed - occurrence);
        break;
      }
      const { meeting, slot, warnings } = chosen;
      working.push(meeting);
      remaining = Math.max(0, remaining - (slot.end - slot.start));
      suggestions.push({
        key: `${group.teachingGroupId}-${occurrence}`,
        teachingGroupId: group.teachingGroupId,
        courseCode: group.courseCode,
        courseTitle: group.courseTitle,
        audience,
        dayOfWeek: slot.day,
        startMinutes: slot.start,
        endMinutes: slot.end,
        teacherIds: meeting.teachers.map((teacher) => teacher.id),
        teacherCodes: meeting.teachers.map((teacher) => teacher.shortCode),
        roomId: meeting.rooms[0].id,
        roomCode: meeting.rooms[0].code,
        warnings,
        offPeriod: slot.offPeriod,
      });
      tempId--;
    }
  }
  return { suggestions, skipped };
}
