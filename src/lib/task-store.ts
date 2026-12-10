/**
 * TASK-01B personal tasks: reads and the link context. Every read is filtered by the owner's account (D-2):
 * no reader here returns another person's task.
 */
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { academicTerms, courses, personalTaskItems, personalTasks, teachingGroups } from "@/db/schema";
import type { Actor } from "./auth/policy";
import { getPortalData, type PortalData } from "./data";
import { loadClassChangeState } from "./class-change-store";
import { audienceLabel, type ScheduleContext } from "./class-changes";
import { coveredGroupIds } from "./attendance-directory";
import { dhakaMinutes } from "./my-day";
import { classOptions, type ChecklistItem, type ClassOption, type LinkOptions, type Priority, type Repeat, type RepeatKind, type TaskLink } from "./tasks";

export interface TaskRow {
  id: number; title: string; notes: string | null; dueDate: string | null; dueMinutes: number | null; priority: Priority;
  link: TaskLink | null; repeat: Repeat | null; seriesId: number | null; doneAt: string | null; updatedAt: string; createdAt: string;
  checklist: (ChecklistItem & { position: number })[];
}

type Row = typeof personalTasks.$inferSelect;
const iso = (d: Date | null) => d == null ? null : d.toISOString();

export function linkOf(row: Pick<Row, "linkKind" | "teachingGroupId" | "batchId" | "classDate" | "slotKey">): TaskLink | null {
  if (row.linkKind === "course" && row.teachingGroupId != null) return { kind: "course", groupId: row.teachingGroupId };
  if (row.linkKind === "batch" && row.batchId != null) return { kind: "batch", batchId: row.batchId };
  if (row.linkKind === "class" && row.teachingGroupId != null && row.classDate && row.slotKey) return { kind: "class", groupId: row.teachingGroupId, date: row.classDate, slotKey: row.slotKey };
  return null;
}
export const repeatOf = (row: Pick<Row, "repeatKind" | "repeatWeekdays" | "repeatDay" | "repeatUntil">): Repeat | null =>
  row.repeatKind ? { kind: row.repeatKind as RepeatKind, weekdays: row.repeatWeekdays, day: row.repeatDay, until: row.repeatUntil } : null;

/** Columns for a link and a repeat, as stored. */
export function linkColumns(link: TaskLink | null) {
  return {
    linkKind: link?.kind ?? null,
    teachingGroupId: link && link.kind !== "batch" ? link.groupId : null,
    batchId: link?.kind === "batch" ? link.batchId : null,
    classDate: link?.kind === "class" ? link.date : null,
    slotKey: link?.kind === "class" ? link.slotKey : null,
  };
}
export function repeatColumns(repeat: Repeat | null) {
  return { repeatKind: repeat?.kind ?? null, repeatWeekdays: repeat?.weekdays ?? null, repeatDay: repeat?.day ?? null, repeatUntil: repeat?.until ?? null };
}

function toTask(row: Row, items: (typeof personalTaskItems.$inferSelect)[]): TaskRow {
  return {
    id: row.id, title: row.title, notes: row.notes, dueDate: row.dueDate, dueMinutes: row.dueMinutes, priority: row.priority as Priority,
    link: linkOf(row), repeat: repeatOf(row), seriesId: row.seriesId, doneAt: iso(row.doneAt), updatedAt: row.updatedAt.toISOString(), createdAt: row.createdAt.toISOString(),
    checklist: items.filter(i => i.taskId === row.id).sort((a, b) => a.position - b.position).map(i => ({ text: i.text, done: i.done, position: i.position })),
  };
}

async function withItems(rows: Row[]): Promise<TaskRow[]> {
  const ids = rows.map(r => r.id);
  const items = ids.length ? await db.select().from(personalTaskItems).where(inArray(personalTaskItems.taskId, ids)) : [];
  return rows.map(r => toTask(r, items));
}

/** The owner's open tasks (all of them: at most OPEN_LIMIT). */
export async function loadOpenTasks(userId: number): Promise<TaskRow[]> {
  return withItems(await db.select().from(personalTasks).where(and(eq(personalTasks.userId, userId), isNull(personalTasks.doneAt))));
}

/** The owner's done tasks, newest first; `from`/`to` bound the done month when given. */
export async function loadDoneTasks(userId: number): Promise<TaskRow[]> {
  return withItems(await db.select().from(personalTasks).where(and(eq(personalTasks.userId, userId), isNotNull(personalTasks.doneAt))).orderBy(desc(personalTasks.doneAt), desc(personalTasks.id)));
}

/** The owner's tasks done since an instant (Upcoming keeps today's done tasks in place, struck through). */
export async function loadTasksDoneSince(userId: number, since: Date): Promise<TaskRow[]> {
  return withItems(await db.select().from(personalTasks).where(and(eq(personalTasks.userId, userId), gte(personalTasks.doneAt, since))));
}

/** One task, only if this account owns it. */
export async function loadTask(userId: number, id: number): Promise<TaskRow | null> {
  const rows = await db.select().from(personalTasks).where(and(eq(personalTasks.id, id), eq(personalTasks.userId, userId))).limit(1);
  return rows.length ? (await withItems(rows))[0] : null;
}

export async function openTaskCount(userId: number): Promise<number> {
  const [row] = await db.select({ n: count() }).from(personalTasks).where(and(eq(personalTasks.userId, userId), isNull(personalTasks.doneAt)));
  return Number(row?.n ?? 0);
}

const TASK_LOCK = 61061;
/** Serializes one account's task writes (done → next occurrence, the open-task limit). */
export const lockOwner = (userId: number) => db.execute(sql`select pg_advisory_xact_lock(${TASK_LOCK}::integer, ${userId}::integer)`);

/** The open occurrence created after `id` in its series, if any. */
export async function nextOpenInSeries(userId: number, seriesId: number, afterId: number): Promise<Row | null> {
  const rows = await db.select().from(personalTasks).where(and(eq(personalTasks.userId, userId), eq(personalTasks.seriesId, seriesId), isNull(personalTasks.doneAt)))
    .orderBy(asc(personalTasks.id));
  return rows.find(r => r.id > afterId) ?? null;
}

// ---------------------------------------------------------------------------
// The link context: which courses, batches and classes this person may link (D-4)
// ---------------------------------------------------------------------------

export interface Choice { id: number; label: string }
export interface TaskContext {
  data: PortalData; ctx: ScheduleContext; today: string; nowMinutes: number; teacherId: number | null;
  options: LinkOptions; courses: Choice[]; batches: Choice[]; classes: ClassOption[];
  groupLabel: (id: number) => string; batchLabel: (id: number) => string;
}

export function groupLabelIn(ctx: Pick<ScheduleContext, "groups">, id: number): string | null {
  const g = ctx.groups.find(x => x.id === id);
  return g ? `${g.courseCode} · ${g.courseTitle} · ${audienceLabel(g.audiences, g.externalAudienceLabel)}` : null;
}

export async function taskContext(actor: Actor, now = new Date()): Promise<TaskContext> {
  const data = await getPortalData();
  const { ctx, today } = await loadClassChangeState(data, now);
  return taskContextFrom(actor, data, ctx, today, now, true);
}

/** The same context from data a page has already loaded. `withClasses` false skips the class options (My day). */
export function taskContextFrom(actor: Actor, data: PortalData, ctx: ScheduleContext, today: string, now: Date, withClasses: boolean): TaskContext {
  const teacherId = actor.teacherId != null && data.teachers.some(t => t.id === actor.teacherId) ? actor.teacherId : null;
  const covering = coveredGroupIds(ctx, teacherId);
  const groups = teacherId == null ? ctx.groups : ctx.groups.filter(g => g.teacherIds.includes(teacherId) || covering.has(g.id));
  const courses = groups.map(g => ({ id: g.id, label: groupLabelIn(ctx, g.id)! })).sort((a, b) => a.label.localeCompare(b.label));
  const placed = data.batches.filter(b => b.semester != null).sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
  const batches = placed.map(b => ({ id: b.id, label: `${b.stream === "DIPLOMA" ? "DIP" : b.stream} ${b.label}` }));
  const classes = teacherId == null || !withClasses ? [] : classOptions(ctx, teacherId, today);
  const batchById = new Map(data.batches.map(b => [b.id, `${b.stream === "DIPLOMA" ? "DIP" : b.stream} ${b.label}`]));
  return {
    data, ctx, today, nowMinutes: dhakaMinutes(now), teacherId,
    options: { groupIds: new Set(courses.map(c => c.id)), batchIds: new Set(batches.map(b => b.id)), classes: new Map(classes.map(c => [c.slotKey, c])), linkedTeacher: teacherId != null },
    courses, batches, classes,
    groupLabel: id => groupLabelIn(ctx, id) ?? `Course group ${id}`,
    batchLabel: id => batchById.get(id) ?? `Batch ${id}`,
  };
}

/** Labels for course groups outside the active term (Done history), with their term's name. */
export async function pastGroupLabels(ids: readonly number[]): Promise<Map<number, string>> {
  if (!ids.length) return new Map();
  const rows = await db.select({ id: teachingGroups.id, code: courses.code, title: courses.title, term: academicTerms.name })
    .from(teachingGroups).innerJoin(courses, eq(courses.id, teachingGroups.courseId)).innerJoin(academicTerms, eq(academicTerms.id, teachingGroups.termId))
    .where(inArray(teachingGroups.id, [...ids]));
  return new Map(rows.map(r => [r.id, `${r.code} · ${r.title} · ${r.term}`]));
}
