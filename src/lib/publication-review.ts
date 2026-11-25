/**
 * GOV-01A — reviewed routine publication rules (spec D-1–D-5). Database-free
 * and client-safe: the class-level comparison, note bounds and transition rules
 * shared by the actions, the Publications page and the domain tests. The content
 * fingerprint is in publication-fingerprint.ts (server only).
 */
import type { MeetingView } from "./serialize";
import { DAY_SHORT, fmtRange24 } from "./time";

export const REQUEST_STATUSES = ["submitted", "approved", "published", "rejected", "withdrawn", "closed"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const OPEN_STATUSES: readonly RequestStatus[] = ["submitted", "approved"];
export const isOpen = (status: string) => (OPEN_STATUSES as readonly string[]).includes(status);

export const SUMMARY_MIN = 3;
export const NOTE_LIMIT = 500;

/** Trimmed text of `min`–500 characters, null when empty and optional, undefined when invalid. */
function boundedText(value: unknown, min: number, required: boolean): string | null | undefined {
  if (value != null && typeof value !== "string") return undefined;
  const text = (value ?? "").trim();
  if (!text) return required ? undefined : null;
  const length = [...text].length;
  return length < min || length > NOTE_LIMIT ? undefined : text;
}
export const parseSummary = (value: unknown) => boundedText(value, SUMMARY_MIN, true) ?? undefined;
export const parseNote = (value: unknown, required: boolean) => boundedText(value, 1, required);

// ---------------------------------------------------------------------------
// Class-level comparison (D-4)
// ---------------------------------------------------------------------------

export type ChangeField = "day" | "time" | "course" | "room" | "teacher" | "audience";
export interface ClassLine { id: number; dayOfWeek: number; label: string }
export interface FieldChange { field: ChangeField; before: string; after: string }
export interface ClassChange extends ClassLine { changes: FieldChange[] }
export interface RoutineComparison {
  baseline: number | null; // published version number compared with, null for a first publication
  added: ClassLine[];
  removed: ClassLine[];
  changed: ClassChange[];
}

type Comparable = Pick<MeetingView, "id" | "dayOfWeek" | "startMinutes" | "endMinutes" | "courseCode" | "teachers" | "rooms" | "audiences">;

const list = (values: string[]) => [...values].sort((a, b) => a.localeCompare(b)).join(", ") || "None";
const describe = (m: Comparable) => ({
  day: DAY_SHORT[m.dayOfWeek] ?? `Day ${m.dayOfWeek}`,
  time: fmtRange24(m.startMinutes, m.endMinutes),
  course: m.courseCode,
  room: list(m.rooms.map((r) => r.code)),
  teacher: list(m.teachers.map((t) => t.shortCode)),
  audience: list(m.audiences.map((a) => a.batchLabel)),
});
const line = (m: Comparable): ClassLine => {
  const d = describe(m);
  return { id: m.id, dayOfWeek: m.dayOfWeek, label: `${d.course} · ${d.audience} · ${d.day} ${d.time} · ${d.room} · ${d.teacher}` };
};
const FIELDS: ChangeField[] = ["day", "time", "course", "room", "teacher", "audience"];
const order = (a: ClassLine, b: ClassLine) => a.dayOfWeek - b.dayOfWeek || a.label.localeCompare(b.label) || a.id - b.id;

/** Classes are matched by routine class id; a moved class is changed, not removed and added. */
export function compareRoutines(published: { versionNumber: number; meetings: readonly Comparable[] } | null, draft: readonly Comparable[]): RoutineComparison {
  const before = new Map((published?.meetings ?? []).map((m) => [m.id, m]));
  const after = new Map(draft.map((m) => [m.id, m]));
  const added: ClassLine[] = [], removed: ClassLine[] = [], changed: ClassChange[] = [];
  for (const m of draft) {
    const old = before.get(m.id);
    if (!old) { if (published) added.push(line(m)); continue; }
    const a = describe(old), b = describe(m);
    const changes = FIELDS.filter((field) => a[field] !== b[field]).map((field) => ({ field, before: a[field], after: b[field] }));
    if (changes.length) changed.push({ ...line(m), changes });
  }
  for (const m of published?.meetings ?? []) if (!after.has(m.id)) removed.push(line(m));
  return { baseline: published?.versionNumber ?? null, added: added.sort(order), removed: removed.sort(order), changed: changed.sort(order) };
}

export const changeCount = (c: RoutineComparison) => c.added.length + c.removed.length + c.changed.length;

/** Stored with a request: the counts the approver and history show. */
export interface RequestDigest { classes: number; warnings: number; added: number; removed: number; changed: number; baseline: number | null }
export function digestOf(classes: number, warnings: number, comparison: RoutineComparison): RequestDigest {
  return { classes, warnings, added: comparison.added.length, removed: comparison.removed.length, changed: comparison.changed.length, baseline: comparison.baseline };
}

// ---------------------------------------------------------------------------
// Who may do what (D-2)
// ---------------------------------------------------------------------------

export type RequestCommand = "approve" | "reject" | "withdraw" | "publish";
export interface RequestFacts { status: string; submittedById: number; changed: boolean }
export interface ActorFacts { id: number; canManage: boolean; canApprove: boolean }

/** Null when allowed, otherwise the reason shown to the person. */
export function refusal(command: RequestCommand, request: RequestFacts, actor: ActorFacts): string | null {
  if (command === "withdraw") {
    if (!isOpen(request.status)) return `This request is already ${statusWord(request.status)}.`;
    return actor.id === request.submittedById ? null : "Only the person who submitted this request can withdraw it.";
  }
  if (command === "publish") {
    if (!actor.canManage && !actor.canApprove) return "You do not have permission to publish the routine.";
    if (request.status !== "approved") return request.status === "submitted" ? "This request has not been approved yet." : `This request is already ${statusWord(request.status)}.`;
    return request.changed ? CHANGED_SINCE_SUBMISSION : null;
  }
  if (!actor.canApprove) return "You do not have permission to approve routine publication.";
  if (request.status !== "submitted") return `This request is already ${statusWord(request.status)}.`;
  if (actor.id === request.submittedById) return "You submitted this request, so another person who can approve publication must decide it.";
  return command === "approve" && request.changed ? CHANGED_SINCE_SUBMISSION : null;
}

export const CHANGED_SINCE_SUBMISSION = "The routine changed after this request was submitted, so it is no longer what was submitted. It cannot be approved or published. Submit the current draft again.";

export function statusWord(status: string): string {
  switch (status) {
    case "submitted": return "awaiting approval";
    case "approved": return "approved";
    case "published": return "published";
    case "rejected": return "rejected";
    case "withdrawn": return "withdrawn";
    case "closed": return "closed";
    default: return status;
  }
}
