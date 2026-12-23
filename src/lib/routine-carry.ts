/**
 * RUT-06A: rules for starting a term's class times from an earlier term.
 * Pure and database-free; the page and the server share them.
 *
 * Every class of the earlier term ends in exactly one place: ready to copy,
 * needing a person's choice, already in this routine, or not copied with a
 * reason. The portal never chooses between two classes that clash.
 */
import { analyzeSchedule } from "./conflicts";
import type { EngineContext } from "./routine-workbench";
import type { MeetingView } from "./serialize";
import { DAY_NAMES, fmtRange, overlaps } from "./time";

export const SKIP_REASONS = {
  group: "Class group not carried over",
  exception: "Recorded as an exception last term",
  complete: "The class group already has all its weekly classes",
  teacher: "No available teacher",
  room: "No available room",
  inactive: "The course or a batch is not active",
  permission: "Another department's course, outside your role",
} as const;
export type SkipReason = keyof typeof SKIP_REASONS;

export interface CarryClass {
  /** The class in the earlier term. The candidate's id in `view` is its negative. */
  sourceId: number;
  view: MeetingView;
  /** Last term's teacher codes, when the new group's teachers are not the same. */
  previousTeachers: string[] | null;
}
export interface Clash { a: number; b: number; text: string }
export interface GroupLimit { groupId: number; course: string; max: number; ids: number[] }
export interface CarryChoice { ids: number[]; clashes: Clash[]; limits: GroupLimit[] }
export interface CarryBlocked { id: number; reasons: string[] }
export interface CarrySort { ready: number[]; choices: CarryChoice[]; blocked: CarryBlocked[] }

const candidateId = (id: number) => -id;
export const sourceIdOf = (view: Pick<MeetingView, "id">) => -view.id;

/** The part of the week that two classes share, and why they cannot both be there. */
export function clashText(a: MeetingView, b: MeetingView): string {
  const when = `${DAY_NAMES[a.dayOfWeek]} ${fmtRange(Math.max(a.startMinutes, b.startMinutes), Math.min(a.endMinutes, b.endMinutes))}`;
  const rooms = a.rooms.filter((room) => b.rooms.some((other) => other.id === room.id)).map((room) => room.code);
  const teachers = a.teachers.filter((teacher) => b.teachers.some((other) => other.id === teacher.id)).map((teacher) => teacher.shortCode);
  const batches = a.audiences.filter((audience) => b.audiences.some((other) => other.batchId === audience.batchId))
    .map((audience) => `${audience.stream === "HSC" ? "HSC" : "Diploma"}-${audience.batchLabel}`);
  const causes = [
    ...(rooms.length ? [`both use ${rooms.join(", ")}`] : []),
    ...(teachers.length ? [`both are taught by ${teachers.join(", ")}`] : []),
    ...(batches.length ? [`both are for ${batches.join(", ")}`] : []),
  ];
  return `${when} · ${causes.join("; ") || "they cannot run together"}`;
}

/**
 * Sort candidates with the portal's own conflict checker. A class that cannot
 * be placed whatever else is copied is blocked, and does not count as a clash
 * for the others. `remaining` is how many weekly classes each group still needs
 * (null: the group has no recorded number).
 */
export function sortCarry(candidates: CarryClass[], engine: EngineContext, remaining: ReadonlyMap<number, number | null>): CarrySort {
  const byId = new Map(candidates.map((item) => [candidateId(item.sourceId), item]));
  const blockers = analyzeSchedule({ ...engine, meetings: [...engine.meetings, ...candidates.map((item) => item.view)] })
    .filter((issue) => issue.severity === "blocker" && issue.meetingIds.some((id) => byId.has(id)));

  const reasons = new Map<number, string[]>();
  for (const issue of blockers) {
    const own = issue.meetingIds.filter((id) => byId.has(id));
    if (own.length === 1) reasons.set(own[0], [...(reasons.get(own[0]) ?? []), issue.detail]);
  }
  const open = candidates.filter((item) => !reasons.has(item.view.id));
  const openIds = new Set(open.map((item) => item.view.id));

  const clashes = new Map<string, Clash>();
  for (const issue of blockers) {
    const own = issue.meetingIds.filter((id) => byId.has(id));
    if (own.length !== 2 || !own.every((id) => openIds.has(id))) continue;
    const [a, b] = own.map((id) => byId.get(id)!.sourceId).sort((x, y) => x - y);
    clashes.set(`${a}-${b}`, { a, b, text: clashText(byId.get(-a)!.view, byId.get(-b)!.view) });
  }

  const groups = new Map<number, CarryClass[]>();
  for (const item of open) groups.set(item.view.teachingGroupId, [...(groups.get(item.view.teachingGroupId) ?? []), item]);
  const limits: GroupLimit[] = [];
  for (const [groupId, items] of groups) {
    const max = remaining.get(groupId) ?? null;
    if (max !== null && items.length > max) limits.push({ groupId, course: items[0].view.courseCode, max, ids: items.map((item) => item.sourceId) });
  }

  // Classes linked by a clash or a group limit are decided together.
  const parent = new Map(open.map((item) => [item.sourceId, item.sourceId]));
  const root = (id: number): number => { let at = id; while (parent.get(at) !== at) at = parent.get(at)!; return at; };
  const join = (ids: number[]) => { for (const id of ids.slice(1)) parent.set(root(id), root(ids[0])); };
  for (const clash of clashes.values()) join([clash.a, clash.b]);
  for (const limit of limits) join(limit.ids);
  const undecided = new Set([...[...clashes.values()].flatMap((clash) => [clash.a, clash.b]), ...limits.flatMap((limit) => limit.ids)]);

  const choices = new Map<number, CarryChoice>();
  for (const item of open) if (undecided.has(item.sourceId)) {
    const key = root(item.sourceId);
    const choice = choices.get(key) ?? { ids: [], clashes: [], limits: [] };
    choice.ids.push(item.sourceId);
    choices.set(key, choice);
  }
  for (const clash of clashes.values()) choices.get(root(clash.a))!.clashes.push(clash);
  for (const limit of limits) choices.get(root(limit.ids[0]))!.limits.push(limit);

  return {
    ready: open.filter((item) => !undecided.has(item.sourceId)).map((item) => item.sourceId),
    choices: [...choices.values()],
    blocked: candidates.filter((item) => reasons.has(item.view.id)).map((item) => ({ id: item.sourceId, reasons: [...new Set(reasons.get(item.view.id)!)] })),
  };
}

/** What is wrong with a selection; empty when it can be saved. Used while ticking and again on the server. */
export function selectionProblems(selected: ReadonlySet<number>, choices: readonly CarryChoice[], label: (id: number) => string): string[] {
  return choices.flatMap((choice) => [
    ...choice.clashes.filter((clash) => selected.has(clash.a) && selected.has(clash.b))
      .map((clash) => `${label(clash.a)} and ${label(clash.b)} clash: ${clash.text}.`),
    ...choice.limits.filter((limit) => limit.ids.filter((id) => selected.has(id)).length > limit.max)
      .map((limit) => `${limit.course} needs only ${limit.max} more class${limit.max === 1 ? "" : "es"} each week. Tick at most ${limit.max}.`),
  ]);
}

/** The same group already meets at this time, so this class is in the routine. */
export const alreadyPlaced = (view: MeetingView, existing: readonly MeetingView[]) => existing.some((meeting) =>
  meeting.teachingGroupId === view.teachingGroupId && meeting.dayOfWeek === view.dayOfWeek
  && overlaps(meeting.startMinutes, meeting.endMinutes, view.startMinutes, view.endMinutes));

export interface TeacherRole { teacherId: number; role: string }
/**
 * D-4: the new group's teachers. When the group kept the same teachers, each
 * class keeps its own share of them, so two teachers who took one weekly class
 * each are not both put on both classes.
 */
export function carriedTeachers(own: TeacherRole[], previousGroup: number[], currentGroup: number[]): TeacherRole[] {
  const current = new Set(currentGroup);
  const sameGroup = new Set(previousGroup).size === current.size && previousGroup.every((id) => current.has(id));
  if (sameGroup && own.length && own.every((row) => current.has(row.teacherId))) return own;
  return [...current].map((teacherId) => ({ teacherId, role: "instructor" }));
}
