/**
 * Pure, database-free helpers for RB-02B meeting optimistic concurrency.
 *
 * Parses expected revisions, formats Asia/Dhaka conflict messages (never
 * mentioning "term" or "context" so TermWriteProvider never confuses a single-
 * class conflict with an active-term switch), and computes Saved-now vs
 * Your-edit field diffs for the Routine builder side panel.
 */
import { DAY_NAMES, DAY_SHORT, fmtRangeShort } from "./time";

export interface MeetingChangeActor {
  displayName: string;
  at: Date | string;
}

export type MeetingStaleIntent = "save" | "move" | "delete" | "undo";

export interface PlacementSnapshot {
  dayOfWeek: number;
  startMinutes: number;
  endMinutes: number;
  teacherIds: number[];
  roomIds: number[];
  isException: boolean;
  exceptionNote: string | null;
}

export interface PlacementLookups {
  teachers: ReadonlyArray<{ id: number; shortCode: string }>;
  rooms: ReadonlyArray<{ id: number; code: string }>;
}

export interface PlacementFieldDiff {
  key: "schedule" | "teachers" | "rooms" | "exception";
  label: string;
  saved: string;
  mine: string;
  changed: boolean;
}

/** Strict positive safe integer parser for optimistic revision checks. */
export function parseExpectedRevision(value: unknown): number | null {
  if (typeof value !== "number") return null;
  if (!Number.isSafeInteger(value) || value < 1) return null;
  return value;
}

/** Read a positive integer `revision` stored inside an `audit_events.after` JSON payload. */
export function extractAuditRevision(after: unknown): number | null {
  if (!after || typeof after !== "object" || Array.isArray(after)) return null;
  return parseExpectedRevision((after as Record<string, unknown>).revision);
}

/** Format an instant as "h:mm AM/PM" in Asia/Dhaka. */
export function formatDhakaTime(at: Date | string): string {
  const date = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Dhaka",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(date)
    .replace(/\u202f/g, " ");
}

function cleanActorName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/**
 * Plain-language stale message for a single class.
 * Invariant: never contains the words "term" or "context" (see TermWriteProvider).
 */
export function staleMeetingMessage(input: {
  kind: "invalid" | "changed" | "missing";
  actor?: MeetingChangeActor | null;
  intent?: MeetingStaleIntent;
}): string {
  if (input.kind === "invalid") {
    return "Reload the Routine builder before changing this class.";
  }

  const actorName = input.actor ? cleanActorName(input.actor.displayName) : "";
  const atTime = input.actor ? formatDhakaTime(input.actor.at) : "";
  const hasWhoWhen = Boolean(actorName && atTime);

  if (input.kind === "missing") {
    if (input.intent === "undo") {
      return hasWhoWhen
        ? `${actorName} removed this class at ${atTime} after your edit. It cannot be restored automatically.`
        : "This class was removed from the working draft after your edit.";
    }
    return hasWhoWhen
      ? `This class was removed from the working draft by ${actorName} at ${atTime}. Nothing was saved.`
      : "This class was removed from the working draft. Nothing was saved.";
  }

  if (input.intent === "undo") {
    return hasWhoWhen
      ? `${actorName} changed this class at ${atTime} after your edit. Their change is kept.`
      : "This class changed after your edit. The saved change is kept.";
  }

  return hasWhoWhen
    ? `${actorName} changed this class at ${atTime}. Nothing was saved.`
    : "This class changed after you opened it (for example through a change to the class periods). Nothing was saved.";
}

function canonicalIds(ids: readonly number[]): number[] {
  return [...new Set(ids)].sort((a, b) => a - b);
}

function sameIdSet(a: readonly number[], b: readonly number[]): boolean {
  const left = canonicalIds(a);
  const right = canonicalIds(b);
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function formatSchedule(snapshot: PlacementSnapshot, shortDay = true): string {
  const day = shortDay ? DAY_SHORT[snapshot.dayOfWeek] ?? `Day ${snapshot.dayOfWeek}` : DAY_NAMES[snapshot.dayOfWeek] ?? `Day ${snapshot.dayOfWeek}`;
  if (snapshot.endMinutes <= snapshot.startMinutes) return `${day} (invalid times)`;
  return `${day} ${fmtRangeShort(snapshot.startMinutes, snapshot.endMinutes)}`;
}

function formatTeacherList(ids: readonly number[], lookups: PlacementLookups): string {
  const byId = new Map(lookups.teachers.map((t) => [t.id, t.shortCode]));
  const labels = canonicalIds(ids).map((id) => byId.get(id) ?? `Teacher #${id}`).sort((a, b) => a.localeCompare(b));
  return labels.length ? labels.join(", ") : "None";
}

function formatRoomList(ids: readonly number[], lookups: PlacementLookups): string {
  const byId = new Map(lookups.rooms.map((r) => [r.id, r.code]));
  const labels = canonicalIds(ids).map((id) => byId.get(id) ?? `Room #${id}`).sort((a, b) => a.localeCompare(b));
  return labels.length ? labels.join(", ") : "None";
}

function formatException(snapshot: PlacementSnapshot): string {
  if (!snapshot.isException) return "None";
  const note = snapshot.exceptionNote?.trim() ?? "";
  return note ? `Yes — ${note}` : "Yes";
}

/** Compare the saved class against the coordinator's current panel edits. */
export function placementChanges(
  saved: PlacementSnapshot,
  mine: PlacementSnapshot,
  lookups: PlacementLookups,
): PlacementFieldDiff[] {
  const savedNote = saved.isException ? (saved.exceptionNote?.trim() || null) : null;
  const mineNote = mine.isException ? (mine.exceptionNote?.trim() || null) : null;

  return [
    {
      key: "schedule",
      label: "Day and time",
      saved: formatSchedule(saved, true),
      mine: formatSchedule(mine, true),
      changed:
        saved.dayOfWeek !== mine.dayOfWeek ||
        saved.startMinutes !== mine.startMinutes ||
        saved.endMinutes !== mine.endMinutes,
    },
    {
      key: "teachers",
      label: "Teachers",
      saved: formatTeacherList(saved.teacherIds, lookups),
      mine: formatTeacherList(mine.teacherIds, lookups),
      changed: !sameIdSet(saved.teacherIds, mine.teacherIds),
    },
    {
      key: "rooms",
      label: "Rooms",
      saved: formatRoomList(saved.roomIds, lookups),
      mine: formatRoomList(mine.roomIds, lookups),
      changed: !sameIdSet(saved.roomIds, mine.roomIds),
    },
    {
      key: "exception",
      label: "Exception",
      saved: formatException(saved),
      mine: formatException(mine),
      changed: saved.isException !== mine.isException || savedNote !== mineNote,
    },
  ];
}

/** True when two placement snapshots differ in any editable field (order-insensitive on teacher/room sets). */
export function placementsDiffer(a: PlacementSnapshot, b: PlacementSnapshot): boolean {
  const aNote = a.isException ? (a.exceptionNote?.trim() || null) : null;
  const bNote = b.isException ? (b.exceptionNote?.trim() || null) : null;
  return (
    a.dayOfWeek !== b.dayOfWeek ||
    a.startMinutes !== b.startMinutes ||
    a.endMinutes !== b.endMinutes ||
    !sameIdSet(a.teacherIds, b.teacherIds) ||
    !sameIdSet(a.roomIds, b.roomIds) ||
    a.isException !== b.isException ||
    aNote !== bNote
  );
}

/** Concise one-line plain-text summary of a placement (for removed-class copy or opened-with note). */
export function formatPlacementSummary(snapshot: PlacementSnapshot, lookups: PlacementLookups): string {
  const parts = [
    formatSchedule(snapshot, false),
    formatTeacherList(snapshot.teacherIds, lookups),
    formatRoomList(snapshot.roomIds, lookups),
  ];
  if (snapshot.isException) parts.push(`Exception: ${snapshot.exceptionNote?.trim() || "Yes"}`);
  return parts.join(" · ");
}
