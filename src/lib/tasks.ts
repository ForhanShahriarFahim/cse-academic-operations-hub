/**
 * TASK-01B rules for personal tasks and assigned duties. Database-free: plain rows and the schedule
 * for a date (RUT-05A) come in; parsed fields, due states, views and the next occurrence come out. D-2–D-8.
 */
import { addDays, clock, scheduleOn, shortDate, teacherDay, type ScheduleContext, type ScheduleEntry } from "./class-changes";
import { slotDate } from "./my-day";

export const TITLE_MIN = 2, TITLE_MAX = 120, NOTES_MAX = 2000, CHECKLIST_MAX = 20, ITEM_MAX = 120, OPEN_LIMIT = 500;
export const DUTY_TITLE_MIN = 3, DESCRIPTION_MAX = 2000, DUTY_NOTE_MAX = 300, CANCEL_MIN = 3, CANCEL_MAX = 300, ASSIGNEES_MAX = 200;
export const DONE_PAGE = 25, UPCOMING_WINDOW = 7;
/** How far "Before each class" looks for the next class: past any term. */
const CLASS_SEARCH_DAYS = 200;

export const PRIORITIES = ["high", "normal", "low"] as const;
export type Priority = typeof PRIORITIES[number];
export const PRIORITY_LABELS: Record<Priority, string> = { high: "High", normal: "Normal", low: "Low" };
const PRIORITY_RANK: Record<Priority, number> = { high: 0, normal: 1, low: 2 };

export const REPEAT_KINDS = ["daily", "weekly", "monthly", "before_class"] as const;
export type RepeatKind = typeof REPEAT_KINDS[number];
export const REPEAT_LABELS: Record<RepeatKind, string> = { daily: "Every day", weekly: "Every week", monthly: "Every month", before_class: "Before each class" };
/** The department week: bit 0 is Saturday, bit 6 Friday. */
export const WEEKDAYS = ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] as const;
/** Saturday-first weekday index (0–6) of an ISO date. */
export const weekdayIndex = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 1) % 7;

export type LinkKind = "course" | "batch" | "class";
export type TaskLink =
  | { kind: "course"; groupId: number }
  | { kind: "batch"; batchId: number }
  | { kind: "class"; groupId: number; date: string; slotKey: string };

export interface Repeat { kind: RepeatKind; weekdays: number | null; day: number | null; until: string | null }

export interface ChecklistItem { text: string; done: boolean }

export interface TaskFields {
  title: string; notes: string | null; dueDate: string | null; dueMinutes: number | null; priority: Priority;
  link: TaskLink | null; repeat: Repeat | null; checklist: ChecklistItem[];
}

/** A class the person may link a task to (their own schedule, today to the term end). */
export interface ClassOption { slotKey: string; groupId: number; date: string; startMinutes: number; label: string }
export interface LinkOptions { groupIds: ReadonlySet<number>; batchIds: ReadonlySet<number>; classes: ReadonlyMap<string, ClassOption>; linkedTeacher: boolean }

export type Errors = Record<string, string>;
export type Parse<T> = { ok: true; value: T } | { ok: false; errors: Errors };

const text = (value: unknown) => typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "";
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const id = (value: unknown) => { const n = Number(text(value)); return Number.isInteger(n) && n > 0 ? n : null; };
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : value == null || value === "" ? [] : [value];

/** "HH:MM" (24-hour) as minutes after midnight, or null. */
export function parseTime(value: unknown): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text(value));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** A due date and optional time; errors keyed `dueDate` and `dueTime`. */
function parseDue(raw: Record<string, unknown>, errors: Errors, required: boolean): { dueDate: string | null; dueMinutes: number | null } {
  const dateText = text(raw.dueDate), timeText = text(raw.dueTime);
  const dueDate = dateText && isDate(dateText) ? dateText : null;
  if (dateText && !dueDate) errors.dueDate = "Enter a real date.";
  else if (!dateText && required) errors.dueDate = "Choose a due date.";
  const dueMinutes = timeText ? parseTime(timeText) : null;
  if (timeText && dueMinutes == null) errors.dueTime = "Enter a time as HH:MM, for example 15:00.";
  else if (dueMinutes != null && !dueDate && !errors.dueDate) errors.dueTime = "A time needs a due date.";
  return { dueDate, dueMinutes };
}

function parseLink(raw: Record<string, unknown>, options: LinkOptions, errors: Errors, allowClass: boolean): TaskLink | null {
  const kind = text(raw.linkKind);
  if (!kind || kind === "none") return null;
  if (kind === "course") {
    const groupId = id(raw.courseId);
    if (groupId == null || !options.groupIds.has(groupId)) { errors.courseId = "Choose one of the listed courses."; return null; }
    return { kind, groupId };
  }
  if (kind === "batch") {
    const batchId = id(raw.batchId);
    if (batchId == null || !options.batchIds.has(batchId)) { errors.batchId = "Choose one of the listed batches."; return null; }
    return { kind, batchId };
  }
  if (kind === "class" && allowClass) {
    const option = options.classes.get(text(raw.classSlot));
    if (!options.linkedTeacher) { errors.linkKind = "Class links need an account linked to a teacher record."; return null; }
    if (!option) { errors.classSlot = "Choose one of your listed classes."; return null; }
    return { kind, groupId: option.groupId, date: option.date, slotKey: option.slotKey };
  }
  errors.linkKind = "Choose a listed link."; return null;
}

/** Parse the personal-task form (D-3–D-5). A class link fills in an empty due date and time with the class start. */
export function parseTask(raw: Record<string, unknown>, options: LinkOptions): Parse<TaskFields> {
  const errors: Errors = {};
  const title = text(raw.title).replace(/\s+/g, " ");
  if (title.length < TITLE_MIN || title.length > TITLE_MAX) errors.title = `Enter a title of ${TITLE_MIN}–${TITLE_MAX} characters.`;
  const notesText = text(raw.notes);
  if (notesText.length > NOTES_MAX) errors.notes = `Keep notes to ${NOTES_MAX} characters.`;
  const priority = (PRIORITIES as readonly string[]).includes(text(raw.priority)) ? text(raw.priority) as Priority : text(raw.priority) ? null : "normal";
  if (!priority) errors.priority = "Choose High, Normal or Low.";
  let { dueDate, dueMinutes } = parseDue(raw, errors, false);
  const link = parseLink(raw, options, errors, true);
  if (link?.kind === "class" && !dueDate && !errors.dueDate && !errors.dueTime) {
    dueDate = link.date; dueMinutes = options.classes.get(link.slotKey)!.startMinutes;
  }

  let repeat: Repeat | null = null;
  const kind = text(raw.repeatKind);
  if (kind && kind !== "none") {
    if (!(REPEAT_KINDS as readonly string[]).includes(kind)) errors.repeatKind = "Choose a listed repeat.";
    else {
      const untilText = text(raw.repeatUntil), until = untilText && isDate(untilText) ? untilText : null;
      if (untilText && !until) errors.repeatUntil = "Enter a real date.";
      const r: Repeat = { kind: kind as RepeatKind, weekdays: null, day: null, until };
      if (r.kind === "weekly") {
        const days = list(raw.weekdays).map(v => Number(text(v))).filter(n => Number.isInteger(n) && n >= 0 && n <= 6);
        r.weekdays = days.reduce((mask, d) => mask | (1 << d), 0);
        if (!r.weekdays) errors.weekdays = "Choose at least one day.";
      }
      if (r.kind === "before_class") {
        if (!options.linkedTeacher) errors.repeatKind = "\"Before each class\" needs an account linked to a teacher record.";
        else if (link?.kind !== "course") errors.repeatKind = "\"Before each class\" needs a course link.";
      } else if (!dueDate && !errors.dueDate) errors.dueDate = "A repeating task needs a due date.";
      if (r.kind === "monthly" && dueDate) r.day = Number(dueDate.slice(8, 10));
      if (until && dueDate && r.kind !== "before_class" && until < dueDate) errors.repeatUntil = "Until must be on or after the due date.";
      if (link?.kind === "class") errors.repeatKind = "A task on one class cannot repeat. Link the course and choose \"Before each class\".";
      repeat = r;
    }
  }

  const checklist: ChecklistItem[] = [];
  const texts = list(raw.items), done = new Set(list(raw.itemsDone).map(v => Number(text(v))));
  texts.forEach((value, index) => {
    const t = text(value).replace(/\s+/g, " ");
    if (!t) return;
    if (t.length > ITEM_MAX) errors[`items`] = `Keep each checklist item to ${ITEM_MAX} characters.`;
    checklist.push({ text: t, done: done.has(index) });
  });
  if (checklist.length > CHECKLIST_MAX) errors.items = `A checklist has at most ${CHECKLIST_MAX} items.`;

  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { title, notes: notesText || null, dueDate, dueMinutes, priority: priority!, link, repeat, checklist } };
}

// ---------------------------------------------------------------------------
// Due states and views
// ---------------------------------------------------------------------------

export interface Due { dueDate: string | null; dueMinutes: number | null }

/** Overdue in Dhaka time: a timed item once its minute has passed, a date-only item from the next day. */
export function isOverdue(item: Due, today: string, nowMinutes: number): boolean {
  if (!item.dueDate) return false;
  return item.dueDate < today || (item.dueDate === today && item.dueMinutes != null && item.dueMinutes <= nowMinutes);
}

export type Section = "overdue" | "today" | "next" | "later" | "none";
export const SECTION_LABELS: Record<Section, string> = { overdue: "Overdue", today: "Today", next: "Next 7 days", later: "Later", none: "No due date" };
export const SECTIONS: readonly Section[] = ["overdue", "today", "next", "later", "none"];

export function sectionOf(item: Due, today: string, nowMinutes: number): Section {
  if (!item.dueDate) return "none";
  if (isOverdue(item, today, nowMinutes)) return "overdue";
  if (item.dueDate === today) return "today";
  return item.dueDate <= addDays(today, UPCOMING_WINDOW) ? "next" : "later";
}

export interface Sortable extends Due { priority: Priority; title: string; id: number }
/** By due date, then time (timed items before date-only ones that day), then priority, then title. */
export function compareItems(a: Sortable, b: Sortable): number {
  if (a.dueDate !== b.dueDate) return a.dueDate == null ? 1 : b.dueDate == null ? -1 : a.dueDate.localeCompare(b.dueDate);
  const am = a.dueMinutes ?? 1440, bm = b.dueMinutes ?? 1440;
  return am - bm || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.title.localeCompare(b.title) || a.id - b.id;
}

export function upcomingSections<T extends Sortable>(items: readonly T[], today: string, nowMinutes: number): { section: Section; items: T[] }[] {
  const sorted = [...items].sort(compareItems);
  return SECTIONS.map(section => ({ section, items: sorted.filter(i => sectionOf(i, today, nowMinutes) === section) })).filter(s => s.items.length > 0);
}

/** By course: linked course groups (in the order given), then batches, then "Not linked". */
export function byLink<T extends Sortable & { groupId: number | null; batchId: number | null }>(items: readonly T[], groupOrder: readonly number[], batchOrder: readonly number[]):
  { key: string; groupId: number | null; batchId: number | null; items: T[] }[] {
  const sorted = [...items].sort(compareItems);
  const groups = [...new Set([...groupOrder, ...sorted.flatMap(i => i.groupId == null ? [] : [i.groupId])])];
  const batches = [...new Set([...batchOrder, ...sorted.flatMap(i => i.groupId == null && i.batchId != null ? [i.batchId] : [])])];
  return [
    ...groups.map(g => ({ key: `g${g}`, groupId: g, batchId: null, items: sorted.filter(i => i.groupId === g) })),
    ...batches.map(b => ({ key: `b${b}`, groupId: null, batchId: b, items: sorted.filter(i => i.groupId == null && i.batchId === b) })),
    { key: "none", groupId: null, batchId: null, items: sorted.filter(i => i.groupId == null && i.batchId == null) },
  ].filter(g => g.items.length > 0);
}

/** "Today 15:00", "Yesterday", "Sun 14 Dec 09:30", or "No due date". */
export function dueWords(item: Due, today: string): string {
  if (!item.dueDate) return "No due date";
  const day = item.dueDate === today ? "Today" : item.dueDate === addDays(today, -1) ? "Yesterday" : item.dueDate === addDays(today, 1) ? "Tomorrow" : shortDate(item.dueDate);
  return item.dueMinutes == null ? day : `${day} ${clock(item.dueMinutes)}`;
}

/** dueWords inside a sentence: "due today 15:00", "overdue since yesterday". */
export const dueInline = (item: Due, today: string) => dueWords(item, today).replace(/^(Today|Yesterday|Tomorrow|No due date)/, w => w.toLowerCase());

export function matchesSearch(title: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || title.toLowerCase().includes(q);
}

// ---------------------------------------------------------------------------
// Classes: link options, link state and "Before each class"
// ---------------------------------------------------------------------------

/** The classes this teacher teaches or covers on the schedule for a date, scheduled (not cancelled or closed). */
function heldEntries(ctx: ScheduleContext, date: string, teacherId: number): ScheduleEntry[] {
  if (date < ctx.term.startDate || date > ctx.term.endDate) return [];
  return teacherDay(scheduleOn(ctx, date), teacherId).filter(x => x.role !== "covered" && x.entry.status === "scheduled").map(x => x.entry);
}

const slotKey = (date: string, e: Pick<ScheduleEntry, "key" | "startMinutes" | "endMinutes">) => `${date}.${e.key}.${e.startMinutes}.${e.endMinutes}`;

/** D-4: the person's classes from today to the term end (at most `limitDays`), as link options. */
export function classOptions(ctx: ScheduleContext, teacherId: number, today: string, limitDays = 120): ClassOption[] {
  const result: ClassOption[] = [];
  for (let i = 0, date = today; i < limitDays && date <= ctx.term.endDate; i++, date = addDays(today, i)) {
    for (const e of heldEntries(ctx, date, teacherId).sort((a, b) => a.startMinutes - b.startMinutes)) {
      result.push({ slotKey: slotKey(date, e), groupId: e.teachingGroupId, date, startMinutes: e.startMinutes,
        label: `${shortDate(date)} · ${clock(e.startMinutes)} · ${e.courseCode} · ${e.audience}${e.rooms.length ? ` · ${e.rooms.map(r => r.code).join(" / ")}` : ""}` });
    }
  }
  return result;
}

export type ClassLinkState = "scheduled" | "cancelled" | "closed" | "covered" | "missing";
export const CLASS_STATE_LABELS: Record<ClassLinkState, string> = {
  scheduled: "", cancelled: "Class cancelled", closed: "Class closed", covered: "Class covered by someone else", missing: "Class no longer on the schedule",
};

/** What became of a linked class (D-4). Nothing is moved: the task keeps its link and shows this state. */
export function classLinkState(ctx: ScheduleContext, slot: string, teacherId: number | null): ClassLinkState {
  const date = slotDate(slot);
  if (!date || date < ctx.term.startDate || date > ctx.term.endDate) return "missing";
  const entry = scheduleOn(ctx, date).entries.find(e => slotKey(date, e) === slot);
  if (!entry) return "missing";
  if (entry.status !== "scheduled") return entry.status;
  if (teacherId != null && !entry.teachers.some(t => t.id === teacherId) && entry.routineTeachers.some(t => t.id === teacherId)) return "covered";
  return "scheduled";
}

/** "Before each class": the start of the first class of the group this teacher holds strictly after `after` (date and minute), within the term. */
export function nextClassOf(ctx: ScheduleContext, teacherId: number, groupId: number, after: { date: string; minutes: number }): { date: string; minutes: number } | null {
  for (let i = 0; i < CLASS_SEARCH_DAYS; i++) {
    const date = addDays(after.date, i);
    if (date > ctx.term.endDate) return null;
    const next = heldEntries(ctx, date, teacherId).filter(e => e.teachingGroupId === groupId && (date > after.date || e.startMinutes > after.minutes))
      .sort((a, b) => a.startMinutes - b.startMinutes)[0];
    if (next) return { date, minutes: next.startMinutes };
  }
  return null;
}

const lastDayOfMonth = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/** The day a monthly series falls on: an edit that leaves the due date alone keeps it, so a short month does not move the series (AUDIT-02 D3). */
export function monthlyDay(next: { repeat: Repeat | null; dueDate: string | null }, current: { repeat: Repeat | null; dueDate: string | null } | null): number | null {
  if (next.repeat?.kind !== "monthly") return null;
  return current?.repeat?.kind === "monthly" && current.repeat.day && current.dueDate === next.dueDate ? current.repeat.day : next.repeat.day;
}

/** The first date strictly after `base` that the calendar repeat falls on. */
export function nextRepeatDate(repeat: Pick<Repeat, "kind" | "weekdays" | "day">, base: string): string | null {
  if (repeat.kind === "daily") return addDays(base, 1);
  if (repeat.kind === "weekly") {
    if (!repeat.weekdays) return null;
    for (let i = 1; i <= 7; i++) { const d = addDays(base, i); if (repeat.weekdays & (1 << weekdayIndex(d))) return d; }
    return null;
  }
  if (repeat.kind === "monthly" && repeat.day) {
    const b = new Date(`${base}T00:00:00Z`);
    for (let m = 0; m <= 2; m++) {
      const year = b.getUTCFullYear() + Math.floor((b.getUTCMonth() + m) / 12), month = (b.getUTCMonth() + m) % 12;
      const day = Math.min(repeat.day, lastDayOfMonth(year, month));
      const d = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (d > base) return d;
    }
  }
  return null;
}

export interface Occurrence extends Due { repeat: Repeat | null; groupId: number | null }

/**
 * D-5: the next occurrence when one is done, due after the later of the completed due and now.
 * Null when the task does not repeat, or the series ends (Until, or the term end for "Before each class").
 */
export function nextOccurrence(task: Occurrence, today: string, nowMinutes: number, schedule: { ctx: ScheduleContext; teacherId: number | null } | null): Due | null {
  const repeat = task.repeat;
  if (!repeat || !task.dueDate) return null;
  const dueMinutes = task.dueMinutes ?? 0;
  const later = task.dueDate > today || (task.dueDate === today && dueMinutes > nowMinutes) ? { date: task.dueDate, minutes: dueMinutes } : { date: today, minutes: nowMinutes };
  let next: Due | null;
  if (repeat.kind === "before_class") {
    if (!schedule || schedule.teacherId == null || task.groupId == null) return null;
    const found = nextClassOf(schedule.ctx, schedule.teacherId, task.groupId, later);
    next = found && { dueDate: found.date, dueMinutes: found.minutes };
  } else {
    const date = nextRepeatDate(repeat, task.dueDate > today ? task.dueDate : today);
    next = date ? { dueDate: date, dueMinutes: task.dueMinutes } : null;
  }
  if (!next || (repeat.until && next.dueDate! > repeat.until)) return null;
  return next;
}

/** The first due of a new "Before each class" task: the next class from now. */
export function firstClassDue(ctx: ScheduleContext, teacherId: number, groupId: number, today: string, nowMinutes: number): Due | null {
  const found = nextClassOf(ctx, teacherId, groupId, { date: today, minutes: nowMinutes });
  return found && { dueDate: found.date, dueMinutes: found.minutes };
}

export function repeatWords(repeat: Repeat | null, groupLabel?: string): string | null {
  if (!repeat) return null;
  const until = repeat.until ? ` until ${shortDate(repeat.until)}` : "";
  if (repeat.kind === "weekly") return `Every week on ${WEEKDAYS.filter((_, i) => (repeat.weekdays ?? 0) & (1 << i)).join(", ")}${until}`;
  if (repeat.kind === "monthly") return `Every month on day ${repeat.day}${until}`;
  if (repeat.kind === "before_class") return `Before each class${groupLabel ? ` of ${groupLabel}` : ""}${until}`;
  return `Every day${until}`;
}

// ---------------------------------------------------------------------------
// Duties
// ---------------------------------------------------------------------------

export interface DutyFields { title: string; description: string | null; dueDate: string; dueMinutes: number | null; link: Exclude<TaskLink, { kind: "class" }> | null }

export function parseDuty(raw: Record<string, unknown>, options: Pick<LinkOptions, "groupIds" | "batchIds">): Parse<DutyFields> {
  const errors: Errors = {};
  const title = text(raw.title).replace(/\s+/g, " ");
  if (title.length < DUTY_TITLE_MIN || title.length > TITLE_MAX) errors.title = `Enter a title of ${DUTY_TITLE_MIN}–${TITLE_MAX} characters.`;
  const description = text(raw.description);
  if (description.length > DESCRIPTION_MAX) errors.description = `Keep the description to ${DESCRIPTION_MAX} characters.`;
  const { dueDate, dueMinutes } = parseDue(raw, errors, true);
  const link = parseLink(raw, { ...options, classes: new Map(), linkedTeacher: false }, errors, false) as DutyFields["link"];
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { title, description: description || null, dueDate: dueDate!, dueMinutes, link } };
}

/** Assignee ids from the form: chosen teachers, deduplicated, each one the caller allows. */
export function parseAssignees(raw: unknown, allowed: ReadonlySet<number>): Parse<number[]> {
  const ids = [...new Set(list(raw).map(id).filter((n): n is number => n != null))];
  if (ids.length === 0) return { ok: false, errors: { assignees: "Choose at least one teacher." } };
  if (ids.length > ASSIGNEES_MAX) return { ok: false, errors: { assignees: `A duty has at most ${ASSIGNEES_MAX} teachers.` } };
  if (ids.some(t => !allowed.has(t))) return { ok: false, errors: { assignees: "Choose teachers from the department's list." } };
  return { ok: true, value: ids };
}

export function parseNote(value: unknown, max: number, min = 1): { ok: true; value: string | null } | { ok: false; error: string } {
  const t = text(value);
  if (!t) return min > 1 ? { ok: false, error: `Enter ${min}–${max} characters.` } : { ok: true, value: null };
  if (t.length < min || t.length > max) return { ok: false, error: min > 1 ? `Enter ${min}–${max} characters.` : `Keep it to ${max} characters.` };
  return { ok: true, value: t };
}

export type DutyStatus = "open" | "closed" | "cancelled";
export interface AssigneeRow { teacherId: number; doneAt: string | null }

export function dutyProgress(assignees: readonly AssigneeRow[]): { done: number; total: number; notDone: number } {
  const done = assignees.filter(a => a.doneAt != null).length;
  return { done, total: assignees.length, notDone: assignees.length - done };
}

export type AssigneeState = "done" | "not_done" | "closed_not_done" | "cancelled";
export const ASSIGNEE_STATE_LABELS: Record<AssigneeState, string> = { done: "Done", not_done: "Not done", closed_not_done: "Closed, not done", cancelled: "Cancelled" };
export function assigneeState(status: DutyStatus, doneAt: string | null): AssigneeState {
  if (status === "cancelled") return "cancelled";
  if (doneAt) return "done";
  return status === "closed" ? "closed_not_done" : "not_done";
}

/** Duties past due for those who assign them (D-8): open, past due, someone not done. */
export const pastDue = (duty: Due & { status: DutyStatus }, notDone: number, today: string, nowMinutes: number) =>
  duty.status === "open" && notDone > 0 && isOverdue(duty, today, nowMinutes);

/** Duties due for an assignee (D-8): open, not done, overdue or due within the next 7 days. */
export const dueSoon = (duty: Due & { status: DutyStatus }, doneAt: string | null, today: string) =>
  duty.status === "open" && doneAt == null && duty.dueDate != null && duty.dueDate <= addDays(today, UPCOMING_WINDOW);
