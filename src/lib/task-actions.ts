"use server";

/**
 * TASK-01B personal tasks (D-2–D-5). Only the owner can read or change a task; every write runs in one
 * transaction under the owner's lock, rechecks the record's update time, and writes no audit event (D-2).
 * Ticking a repeating task done creates its next occurrence in the same transaction, so a series has at
 * most one open occurrence.
 */
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, inDatabaseTransaction } from "@/db";
import { personalTaskItems, personalTasks } from "@/db/schema";
import { actionActor } from "./auth/action-guard";
import type { Actor } from "./auth/policy";
import { invalid, stale, succeeded, type ActionResult } from "./action-result";
import { lockOwner, linkColumns, loadTask, nextOpenInSeries, openTaskCount, repeatColumns, taskContext, type TaskRow } from "./task-store";
import { OPEN_LIMIT, firstClassDue, monthlyDay, nextOccurrence, parseTask, dueWords, type Due, type TaskFields } from "./tasks";
import { shortDate } from "./class-changes";

const refresh = () => revalidatePath("/", "layout");
const fieldErrors = (errors: Record<string, string>) => Object.fromEntries(Object.entries(errors).map(([key, value]) => [key, [value]]));
const inTransaction = <T>(work: () => Promise<T>) => db.transaction(tx => inDatabaseTransaction(tx, work));
const signedIn = (): Promise<Actor | ActionResult> => actionActor("view_internal_portal");
const missing = () => stale("That task no longer exists. It may have been deleted in another tab.", "missing");
const changed = () => stale("This changed since you opened it. The current task is shown; nothing was saved.");
const taskId = (value: unknown) => { const n = Number(value); return Number.isSafeInteger(n) && n > 0 ? n : null; };

async function writeItems(id: number, checklist: TaskFields["checklist"]) {
  await db.delete(personalTaskItems).where(eq(personalTaskItems.taskId, id));
  if (checklist.length) await db.insert(personalTaskItems).values(checklist.map((item, position) => ({ taskId: id, position, text: item.text, done: item.done })));
}

/** Insert the next occurrence of a done task (D-5): same fields, checklist unticked, the next due. */
async function insertNext(userId: number, task: TaskRow, due: Due) {
  const [row] = await db.insert(personalTasks).values({
    userId, title: task.title, notes: task.notes, dueDate: due.dueDate, dueMinutes: due.dueMinutes, priority: task.priority,
    ...linkColumns(task.link), ...repeatColumns(task.repeat), seriesId: task.seriesId ?? task.id,
  }).returning({ id: personalTasks.id });
  await writeItems(row.id, task.checklist.map(i => ({ text: i.text, done: false })));
  return row.id;
}

/** Add or edit a personal task. Edits of a repeating task apply to this occurrence and the ones created from it. */
export async function saveTaskAction(raw: Record<string, unknown>): Promise<ActionResult> {
  const actor = await signedIn();
  if ("ok" in actor) return actor;
  const id = raw?.id == null || raw.id === "" ? null : taskId(raw.id);
  if (raw?.id != null && raw.id !== "" && id == null) return missing();
  const tc = await taskContext(actor);
  // An existing class link stays valid on edit even when the class has passed.
  const current = id == null ? null : await loadTask(actor.id, id);
  if (id != null && !current) return missing();
  if (current?.link?.kind === "class" && raw.classSlot === current.link.slotKey && !tc.options.classes.has(current.link.slotKey)) {
    (tc.options.classes as Map<string, (typeof tc.classes)[number]>).set(current.link.slotKey, { slotKey: current.link.slotKey, groupId: current.link.groupId, date: current.link.date, startMinutes: current.dueMinutes ?? 0, label: "" });
  }
  if (current?.link?.kind === "course" && !tc.options.groupIds.has(current.link.groupId)) (tc.options.groupIds as Set<number>).add(current.link.groupId);
  if (current?.link?.kind === "batch" && !tc.options.batchIds.has(current.link.batchId)) (tc.options.batchIds as Set<number>).add(current.link.batchId);
  const parsed = parseTask(raw ?? {}, tc.options);
  if (!parsed.ok) return invalid("Check the highlighted fields; nothing was saved.", fieldErrors(parsed.errors));
  const v = parsed.value;
  if (v.repeat) v.repeat.day = monthlyDay(v, current);
  // "Before each class" takes the next class as its due date (D-5).
  if (v.repeat?.kind === "before_class" && v.link?.kind === "course") {
    const keep = current?.repeat?.kind === "before_class" && current.link?.kind === "course" && current.link.groupId === v.link.groupId && current.dueDate;
    const first = keep ? { dueDate: current!.dueDate, dueMinutes: current!.dueMinutes } : firstClassDue(tc.ctx, tc.teacherId!, v.link.groupId, tc.today, tc.nowMinutes);
    if (!first) return invalid("Check the highlighted fields; nothing was saved.", { repeatKind: ["This course has no more classes for you in the term."] });
    v.dueDate = first.dueDate; v.dueMinutes = first.dueMinutes;
    if (v.repeat.until && v.repeat.until < first.dueDate!) return invalid("Check the highlighted fields; nothing was saved.", { repeatUntil: ["Until is before the next class."] });
  }
  return inTransaction(async () => {
    await lockOwner(actor.id);
    if (current) {
      const now = await loadTask(actor.id, current.id);
      if (!now) return missing();
      if (raw.expectedUpdatedAt !== now.updatedAt) return changed();
      await db.update(personalTasks).set({ title: v.title, notes: v.notes, dueDate: v.dueDate, dueMinutes: v.dueMinutes, priority: v.priority,
        ...linkColumns(v.link), ...repeatColumns(v.repeat), seriesId: v.repeat ? now.seriesId ?? now.id : now.seriesId, updatedAt: new Date() })
        .where(and(eq(personalTasks.id, now.id), eq(personalTasks.userId, actor.id)));
      await writeItems(now.id, v.checklist);
      refresh();
      return succeeded(`Saved "${v.title}".`, { entityId: now.id });
    }
    if (await openTaskCount(actor.id) >= OPEN_LIMIT) return invalid(`You have ${OPEN_LIMIT} open tasks, the most allowed. Finish or delete some before adding more.`);
    const [row] = await db.insert(personalTasks).values({ userId: actor.id, title: v.title, notes: v.notes, dueDate: v.dueDate, dueMinutes: v.dueMinutes, priority: v.priority,
      ...linkColumns(v.link), ...repeatColumns(v.repeat) }).returning({ id: personalTasks.id });
    if (v.repeat) await db.update(personalTasks).set({ seriesId: row.id }).where(eq(personalTasks.id, row.id));
    await writeItems(row.id, v.checklist);
    refresh();
    return succeeded(`Added "${v.title}"${v.dueDate ? `, due ${dueWords(v, tc.today).replace(/^[A-Z]/, c => c.toLowerCase())}` : ""}.`, { entityId: row.id });
  });
}

/**
 * Done or reopen (D-3, D-5). Done on a repeating task creates the next occurrence. Reopening a done occurrence
 * removes the next one when it is still unchanged; when it has been changed, reopening is refused, so a series
 * never has two open occurrences.
 */
export async function setTaskDoneAction(id: number, done: boolean, expectedUpdatedAt?: string): Promise<ActionResult> {
  const actor = await signedIn();
  if ("ok" in actor) return actor;
  if (taskId(id) == null) return missing();
  const tc = await taskContext(actor);
  return inTransaction(async () => {
    await lockOwner(actor.id);
    const task = await loadTask(actor.id, id);
    if (!task) return missing();
    if (expectedUpdatedAt && expectedUpdatedAt !== task.updatedAt) return changed();
    if (done) {
      if (task.doneAt) return succeeded(`"${task.title}" is already done.`, { entityId: task.id });
      await db.update(personalTasks).set({ doneAt: new Date(), updatedAt: new Date() }).where(and(eq(personalTasks.id, id), eq(personalTasks.userId, actor.id), isNull(personalTasks.doneAt)));
      const next = task.repeat ? nextOccurrence({ dueDate: task.dueDate, dueMinutes: task.dueMinutes, repeat: task.repeat, groupId: task.link?.kind === "course" ? task.link.groupId : null },
        tc.today, tc.nowMinutes, { ctx: tc.ctx, teacherId: tc.teacherId }) : null;
      if (next) await insertNext(actor.id, task, next);
      refresh();
      const suffix = !task.repeat ? "" : next ? ` The next one is due ${shortDate(next.dueDate!)}.` : " That was the last in this series.";
      return succeeded(`Marked done: ${task.title}.${suffix}`, { entityId: task.id });
    }
    if (!task.doneAt) return succeeded(`"${task.title}" is already open.`, { entityId: task.id });
    if (task.repeat || task.seriesId != null) {
      const next = await nextOpenInSeries(actor.id, task.seriesId ?? task.id, task.id);
      if (next) {
        if (next.updatedAt.getTime() !== next.createdAt.getTime()) return stale("The next one in this series has been changed since, so this one stays done. Edit the next one instead.");
        await db.delete(personalTasks).where(eq(personalTasks.id, next.id));
      }
    }
    await db.update(personalTasks).set({ doneAt: null, updatedAt: new Date() }).where(and(eq(personalTasks.id, id), eq(personalTasks.userId, actor.id)));
    refresh();
    return succeeded(`Reopened: ${task.title}.`, { entityId: task.id });
  });
}

/** Tick or untick one checklist item; saved at once. */
export async function setChecklistItemAction(id: number, position: number, done: boolean): Promise<ActionResult> {
  const actor = await signedIn();
  if ("ok" in actor) return actor;
  if (taskId(id) == null || !Number.isInteger(position)) return missing();
  return inTransaction(async () => {
    await lockOwner(actor.id);
    const task = await loadTask(actor.id, id);
    if (!task || !task.checklist.some(i => i.position === position)) return missing();
    await db.update(personalTaskItems).set({ done }).where(and(eq(personalTaskItems.taskId, id), eq(personalTaskItems.position, position)));
    await db.update(personalTasks).set({ updatedAt: new Date() }).where(eq(personalTasks.id, id));
    refresh();
    const ticked = task.checklist.filter(i => i.position === position ? done : i.done).length;
    return succeeded(`${ticked} of ${task.checklist.length} checklist items done.`, { entityId: id });
  });
}

/**
 * Delete a task after confirming (D-3). For an open repeating task, "this one" deletes it and creates the next
 * occurrence (skipping it); `stopRepeating` deletes it and ends the series.
 */
export async function deleteTaskAction(id: number, stopRepeating: boolean, expectedUpdatedAt?: string): Promise<ActionResult> {
  const actor = await signedIn();
  if ("ok" in actor) return actor;
  if (taskId(id) == null) return missing();
  const tc = await taskContext(actor);
  return inTransaction(async () => {
    await lockOwner(actor.id);
    const task = await loadTask(actor.id, id);
    if (!task) return missing();
    if (expectedUpdatedAt && expectedUpdatedAt !== task.updatedAt) return changed();
    const next = !task.doneAt && task.repeat && !stopRepeating ? nextOccurrence({ dueDate: task.dueDate, dueMinutes: task.dueMinutes, repeat: task.repeat,
      groupId: task.link?.kind === "course" ? task.link.groupId : null }, tc.today, tc.nowMinutes, { ctx: tc.ctx, teacherId: tc.teacherId }) : null;
    if (next) await insertNext(actor.id, task, next);
    await db.delete(personalTasks).where(and(eq(personalTasks.id, id), eq(personalTasks.userId, actor.id)));
    refresh();
    return succeeded(next ? `Deleted this one. The next is due ${shortDate(next.dueDate!)}.` : `Deleted "${task.title}".`);
  });
}
