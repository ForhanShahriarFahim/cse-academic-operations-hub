import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { TaskForm } from "@/components/tasks/task-form";
import { requireActor } from "@/lib/auth";
import { taskContext } from "@/lib/task-store";
import { shortDate } from "@/lib/class-changes";

export const dynamic = "force-dynamic";

/** TASK-01B Add task. `?class=` preselects one of the person's classes (from My day). */
export default async function NewTaskPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const actor = await requireActor();
  const tc = await taskContext(actor);
  const slot = typeof query.class === "string" && tc.options.classes.has(query.class) ? query.class : "";
  return <div className="min-w-0 space-y-4">
    <Link href="/tasks" className="text-sm font-semibold underline">← Tasks</Link>
    <PageHeader context="Tasks · private to you" title="Add task" />
    <TaskForm linkedTeacher={tc.teacherId != null} termEnd={shortDate(tc.ctx.term.endDate)} courses={tc.courses} batches={tc.batches}
      classes={tc.classes.map(({ slotKey, label, date, startMinutes }) => ({ slotKey, label, date, startMinutes }))}
      initial={{ id: null, updatedAt: null, title: "", dueDate: "", dueTime: "", priority: "normal", notes: "", linkKind: slot ? "class" : "none", courseId: "", batchId: "", classSlot: slot,
        repeatKind: "none", weekdays: [], repeatUntil: "", items: [] }} />
  </div>;
}
