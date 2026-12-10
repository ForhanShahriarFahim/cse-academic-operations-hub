/**
 * TASK-01B: one list of the signed-in person's personal tasks and the duties assigned to them (D-3, D-7, D-8),
 * for the Tasks views and My day. Personal tasks come only from the person's own account (D-2).
 */
import type { Actor } from "./auth/policy";
import { loadAssignedDuties, type DutyView } from "./duty-store";
import { loadDoneTasks, loadOpenTasks, loadTasksDoneSince, pastGroupLabels, taskContext, type TaskContext, type TaskRow } from "./task-store";
import { CLASS_STATE_LABELS, PRIORITY_LABELS, classLinkState, repeatWords, type ClassLinkState, type Priority } from "./tasks";

export interface ListItem {
  key: string; kind: "task" | "duty"; id: number; title: string; dueDate: string | null; dueMinutes: number | null; priority: Priority;
  groupId: number | null; batchId: number | null; slotKey: string | null; linkLabel: string | null; classState: ClassLinkState | null;
  repeat: string | null; checklist: { done: number; total: number } | null; doneAt: string | null; updatedAt: string; href: string;
  /** Duties only. */
  duty: { from: string; status: DutyView["status"]; fellows: number; changedAt: string | null; doneByName: string | null; doneBySelf: boolean; note: string | null } | null;
}

export function taskItem(t: TaskRow, tc: Pick<TaskContext, "ctx" | "teacherId" | "groupLabel" | "batchLabel">, past: ReadonlyMap<number, string>): ListItem {
  const groupId = t.link && t.link.kind !== "batch" ? t.link.groupId : null;
  const label = (id: number) => past.get(id) ?? tc.groupLabel(id);
  const linkLabel = !t.link ? null : t.link.kind === "batch" ? `Batch ${tc.batchLabel(t.link.batchId)}` : t.link.kind === "course" ? label(t.link.groupId)
    : `Class · ${label(t.link.groupId).split(" · ")[0]}`;
  const classState = t.link?.kind === "class" && !t.doneAt ? classLinkState(tc.ctx, t.link.slotKey, tc.teacherId) : null;
  return {
    key: `t${t.id}`, kind: "task", id: t.id, title: t.title, dueDate: t.dueDate, dueMinutes: t.dueMinutes, priority: t.priority,
    groupId, batchId: t.link?.kind === "batch" ? t.link.batchId : null, slotKey: t.link?.kind === "class" ? t.link.slotKey : null,
    linkLabel, classState: classState && classState !== "scheduled" ? classState : null,
    repeat: repeatWords(t.repeat, t.link?.kind === "course" ? label(t.link.groupId).split(" · ")[0] : undefined),
    checklist: t.checklist.length ? { done: t.checklist.filter(i => i.done).length, total: t.checklist.length } : null,
    doneAt: t.doneAt, updatedAt: t.updatedAt, href: `/tasks/${t.id}`, duty: null,
  };
}

export function dutyItem(d: DutyView, teacherId: number, tc: Pick<TaskContext, "groupLabel" | "batchLabel">, past: ReadonlyMap<number, string>): ListItem {
  const me = d.assignees.find(a => a.teacherId === teacherId);
  const linkLabel = !d.link ? null : d.link.kind === "batch" ? `Batch ${tc.batchLabel(d.link.batchId)}` : past.get(d.link.groupId) ?? tc.groupLabel(d.link.groupId);
  return {
    key: `d${d.id}`, kind: "duty", id: d.id, title: d.title, dueDate: d.dueDate, dueMinutes: d.dueMinutes, priority: "normal",
    groupId: d.link?.kind === "course" ? d.link.groupId : null, batchId: d.link?.kind === "batch" ? d.link.batchId : null, slotKey: null,
    linkLabel, classState: null, repeat: null, checklist: null, doneAt: me?.doneAt ?? null, updatedAt: d.updatedAt, href: `/tasks/duties/${d.id}`,
    duty: { from: d.createdByName, status: d.status, fellows: d.assignees.length - 1, changedAt: d.changedAt, doneByName: me?.doneByName ?? null, doneBySelf: me?.doneBySelf ?? true, note: me?.note ?? null },
  };
}

export interface MyItems { tc: TaskContext; open: ListItem[]; done: ListItem[]; doneToday: ListItem[] }

/** The person's items: open (personal tasks not done; open duties not done) and done (personal done; duties done, closed or cancelled). */
export async function loadMyItems(actor: Actor, withDone: boolean, now = new Date()): Promise<MyItems> {
  return itemsFor(actor, await taskContext(actor, now), withDone);
}

export async function itemsFor(actor: Actor, tc: TaskContext, withDone: boolean): Promise<MyItems> {
  const [openTasks, doneTasks, assigned] = [await loadOpenTasks(actor.id), withDone ? await loadDoneTasks(actor.id) : [], tc.teacherId == null ? [] : await loadAssignedDuties(tc.teacherId)];
  const todayTasks = withDone ? doneTasks.filter(t => t.doneAt! >= startOfDhakaDay(tc.today).toISOString()) : await loadTasksDoneSince(actor.id, startOfDhakaDay(tc.today));
  const groupIds = [...new Set([...openTasks, ...doneTasks, ...todayTasks].flatMap(t => t.link && t.link.kind !== "batch" ? [t.link.groupId] : [])
    .concat(assigned.flatMap(d => d.link?.kind === "course" ? [d.link.groupId] : [])))].filter(id => !tc.ctx.groups.some(g => g.id === id));
  const past = await pastGroupLabels(groupIds);
  const duties = tc.teacherId == null ? [] : assigned.map(d => dutyItem(d, tc.teacherId!, tc, past));
  const open = [...openTasks.map(t => taskItem(t, tc, past)), ...duties.filter(d => d.duty!.status === "open" && !d.doneAt)];
  const done = !withDone ? [] : [...doneTasks.map(t => taskItem(t, tc, past)), ...duties.filter(d => d.doneAt || d.duty!.status !== "open")]
    .sort((a, b) => (b.doneAt ?? b.updatedAt).localeCompare(a.doneAt ?? a.updatedAt) || b.id - a.id);
  const doneToday = [...todayTasks.map(t => taskItem(t, tc, past)), ...duties.filter(d => d.doneAt && d.doneAt >= startOfDhakaDay(tc.today).toISOString() && d.duty!.status === "open")];
  return { tc, open, done, doneToday };
}

/** Midnight in Asia/Dhaka (UTC+06, no daylight saving) of a civil date. */
export const startOfDhakaDay = (date: string) => new Date(`${date}T00:00:00+06:00`);

export const priorityWord = (p: Priority) => PRIORITY_LABELS[p];
export const classStateWord = (s: ClassLinkState | null) => s ? CLASS_STATE_LABELS[s] : null;
