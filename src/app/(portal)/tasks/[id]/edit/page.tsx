import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { TaskForm } from "@/components/tasks/task-form";
import { requireActor } from "@/lib/auth";
import { loadTask, pastGroupLabels, taskContext } from "@/lib/task-store";
import { clock, shortDate } from "@/lib/class-changes";

export const dynamic = "force-dynamic";

/** TASK-01B Edit a personal task (owner only). A link that is no longer offered (a past class or term) stays selectable. */
export default async function EditTaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireActor();
  const taskId = Number(id);
  const task = Number.isSafeInteger(taskId) && taskId > 0 ? await loadTask(actor.id, taskId) : null;
  if (!task || task.doneAt) notFound();
  const tc = await taskContext(actor);
  const link = task.link;
  const past = await pastGroupLabels(link && link.kind !== "batch" && !tc.options.groupIds.has(link.groupId) ? [link.groupId] : []);
  const courses = link?.kind === "course" && !tc.courses.some(c => c.id === link.groupId) ? [...tc.courses, { id: link.groupId, label: past.get(link.groupId) ?? tc.groupLabel(link.groupId) }] : tc.courses;
  const batches = link?.kind === "batch" && !tc.batches.some(b => b.id === link.batchId) ? [...tc.batches, { id: link.batchId, label: tc.batchLabel(link.batchId) }] : tc.batches;
  const classes = tc.classes.map(({ slotKey, label, date, startMinutes }) => ({ slotKey, label, date, startMinutes }));
  if (link?.kind === "class" && !classes.some(c => c.slotKey === link.slotKey)) {
    classes.unshift({ slotKey: link.slotKey, date: link.date, startMinutes: task.dueMinutes ?? 0, label: `${shortDate(link.date)} · ${clock(Number(link.slotKey.split(".")[2]))} · ${(past.get(link.groupId) ?? tc.groupLabel(link.groupId)).split(" · ")[0]} (past)` });
  }
  return <div className="min-w-0 space-y-4">
    <Link href={`/tasks/${task.id}`} className="text-sm font-semibold underline">← {task.title}</Link>
    <PageHeader context="Tasks · private to you" title="Edit task"
      description={task.repeat ? "Changes apply to this one and to the ones created from it when you tick it done." : undefined} />
    <TaskForm linkedTeacher={tc.teacherId != null} termEnd={shortDate(tc.ctx.term.endDate)} courses={courses} batches={batches} classes={classes}
      initial={{ id: task.id, updatedAt: task.updatedAt, title: task.title, dueDate: task.dueDate ?? "", dueTime: task.dueMinutes == null ? "" : clock(task.dueMinutes), priority: task.priority,
        notes: task.notes ?? "", linkKind: link?.kind ?? "none", courseId: link && link.kind !== "batch" && link.kind === "course" ? String(link.groupId) : "",
        batchId: link?.kind === "batch" ? String(link.batchId) : "", classSlot: link?.kind === "class" ? link.slotKey : "",
        repeatKind: task.repeat?.kind ?? "none", weekdays: task.repeat?.weekdays ? [0, 1, 2, 3, 4, 5, 6].filter(d => task.repeat!.weekdays! & (1 << d)) : [],
        repeatUntil: task.repeat?.until ?? "", items: task.checklist.map(i => ({ text: i.text, done: i.done })) }} />
  </div>;
}
