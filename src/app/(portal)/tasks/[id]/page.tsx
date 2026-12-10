import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { Notice, PageHeader } from "@/components/ui";
import { PriorityMark } from "@/components/tasks/task-list";
import { ChecklistTicker, TaskControls } from "@/components/tasks/task-controls";
import { requireActor } from "@/lib/auth";
import { loadTask, pastGroupLabels, taskContext } from "@/lib/task-store";
import { taskItem } from "@/lib/tasks-data";
import { CLASS_STATE_LABELS, dueWords, isOverdue } from "@/lib/tasks";

export const dynamic = "force-dynamic";

/** TASK-01B one personal task. Only its owner can open it (D-2); anyone else gets "not found". */
export default async function TaskPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ id }, query] = [await params, await searchParams];
  const actor = await requireActor();
  const taskId = Number(id);
  const task = Number.isSafeInteger(taskId) && taskId > 0 ? await loadTask(actor.id, taskId) : null;
  if (!task) notFound();
  const tc = await taskContext(actor);
  const link = task.link;
  const past = await pastGroupLabels(link && link.kind !== "batch" && !tc.ctx.groups.some(g => g.id === link.groupId) ? [link.groupId] : []);
  const item = taskItem(task, tc, past);
  const overdue = !task.doneAt && isOverdue(task, tc.today, tc.nowMinutes);
  const classLabel = link?.kind === "class" ? tc.classes.find(c => c.slotKey === link.slotKey)?.label ?? `${item.linkLabel} on ${link.date}` : null;
  const doneWhen = task.doneAt && new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" }).format(new Date(task.doneAt));
  const row = (term: string, value: React.ReactNode) => <div className="grid gap-x-4 border-t border-[var(--color-line-soft)] px-4 py-2.5 first:border-t-0 sm:grid-cols-[9rem_minmax(0,1fr)]"><dt className="text-[12.5px] font-semibold text-muted">{term}</dt><dd className="text-[13.5px] [overflow-wrap:anywhere]">{value}</dd></div>;
  return <div className="min-w-0 max-w-3xl space-y-4">
    <Link href="/tasks" className="text-sm font-semibold underline">← Tasks</Link>
    <PageHeader context={task.doneAt ? `Done ${doneWhen}` : "Personal task · private to you"} title={task.title}
      actions={!task.doneAt ? <Link href={`/tasks/${task.id}/edit`} className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-4 text-[13.5px] font-semibold text-[var(--color-pine)]"><Pencil size={14} aria-hidden="true" />Edit</Link> : undefined} />
    {query.saved === "1" && <Notice tone="success">Saved.</Notice>}
    <TaskControls id={task.id} title={task.title} done={!!task.doneAt} repeating={!!task.repeat} updatedAt={task.updatedAt} />
    <dl className="ruled rounded-lg bg-white">
      {row("Due", <span className={overdue ? "font-semibold text-[var(--color-clay)]" : ""}>{overdue ? "Overdue · " : ""}{dueWords(task, tc.today)}</span>)}
      {row("Priority", task.priority === "normal" ? "Normal" : <PriorityMark priority={task.priority} />)}
      {row("Link", !task.link ? "None" : <>{classLabel ?? item.linkLabel}{item.classState && <span className="ml-2 font-semibold text-[var(--color-clay)]">{CLASS_STATE_LABELS[item.classState]}</span>}</>)}
      {task.repeat && row("Repeats", <>{item.repeat}<span className="block text-[12px] text-muted">When you tick this one done, the next one appears.</span></>)}
      {task.notes && row("Notes", <p className="whitespace-pre-wrap">{task.notes}</p>)}
    </dl>
    {task.checklist.length > 0 && <section aria-labelledby="checklist-h" className="ruled rounded-lg bg-white px-4 py-3">
      <h2 id="checklist-h" className="text-[13px] font-bold uppercase tracking-[0.06em] text-muted">Checklist · {task.checklist.filter(i => i.done).length} of {task.checklist.length}</h2>
      <ChecklistTicker id={task.id} items={task.checklist} />
    </section>}
  </div>;
}
