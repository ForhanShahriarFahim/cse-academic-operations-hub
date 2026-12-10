import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { Notice, PageHeader, TableRegion } from "@/components/ui";
import { DutyHistory, whenDone } from "@/components/duties/duty-ui";
import { AddAssignees, AssigneeActions, DutyStatusControls } from "@/components/duties/duty-controls";
import { requireActor } from "@/lib/auth";
import { canAssignIn, loadDuty, loadDutyHistory } from "@/lib/duty-store";
import { assignerContext } from "@/lib/duty-data";
import { pastGroupLabels } from "@/lib/task-store";
import { ASSIGNEE_STATE_LABELS, assigneeState, dueInline, dutyProgress, isOverdue } from "@/lib/tasks";

export const dynamic = "force-dynamic";

/** TASK-01B a duty's progress for its department's assigners (D-6, D-7). Anyone else gets "not found". */
export default async function DutyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ id }, query] = [await params, await searchParams];
  const actor = await requireActor();
  const dutyId = Number(id);
  const duty = Number.isSafeInteger(dutyId) && dutyId > 0 ? await loadDuty(dutyId) : null;
  if (!duty) notFound();
  const ac = await assignerContext(actor);
  if (!canAssignIn(ac.depts, duty.departmentId)) notFound();
  const history = await loadDutyHistory(duty.id);
  const { tc } = ac;
  const dlink = duty.link;
  const past = await pastGroupLabels(dlink?.kind === "course" && !tc.ctx.groups.some(g => g.id === dlink.groupId) ? [dlink.groupId] : []);
  const linkLabel = !duty.link ? null : duty.link.kind === "batch" ? `Batch ${tc.batchLabel(duty.link.batchId)}` : past.get(duty.link.groupId) ?? tc.groupLabel(duty.link.groupId);
  const p = dutyProgress(duty.assignees);
  const overdue = duty.status === "open" && isOverdue(duty, tc.today, tc.nowMinutes);
  const rows = [...duty.assignees].sort((a, b) => Number(a.doneAt != null) - Number(b.doneAt != null) || a.fullName.localeCompare(b.fullName));
  const open = duty.status === "open";
  return <div className="min-w-0 space-y-4">
    <Link href="/duties" className="text-sm font-semibold underline">← Duties</Link>
    <PageHeader context={`Duties · ${duty.departmentCode}`} title={duty.title}
      actions={open ? <Link href={`/duties/${duty.id}/edit`} className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-4 text-[13.5px] font-semibold text-[var(--color-pine)]"><Pencil size={14} aria-hidden="true" />Edit</Link> : undefined} />
    {query.saved === "1" && <Notice tone="success">Saved.</Notice>}
    {duty.status === "cancelled" && <Notice tone="error" title="Cancelled">{duty.cancelReason} It has left every assignee&apos;s lists.</Notice>}
    {duty.status === "closed" && <Notice tone="info" title="Closed">Completions can no longer change. {p.notDone ? `${p.notDone} read “Closed, not done”.` : "Everyone had done it."}</Notice>}
    {overdue && p.notDone > 0 && <Notice tone="warn" title={`Past due since ${dueInline(duty, tc.today)}`}>{p.notDone} {p.notDone === 1 ? "teacher has" : "teachers have"} not done it.</Notice>}
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-[15px] font-bold">{p.done} of {p.total} done</p>
      <span aria-hidden="true" className="h-2.5 w-full max-w-64 overflow-hidden rounded-full bg-[var(--color-line-soft)]"><span className="block h-full bg-[var(--color-pine)]" style={{ width: `${p.total ? Math.round(p.done / p.total * 100) : 0}%` }} /></span>
    </div>
    <p className="text-[13px] text-ink-2">Due {dueInline(duty, tc.today)}{linkLabel ? ` · ${linkLabel}` : ""} · assigned by {duty.createdByName} on {whenDone(duty.createdAt)}{duty.changedAt ? ` · changed ${whenDone(duty.changedAt)}` : ""}</p>
    {duty.description && <p className="max-w-[72ch] whitespace-pre-wrap rounded-md border border-[var(--color-line)] bg-white px-4 py-3 text-[13.5px]">{duty.description}</p>}
    <DutyStatusControls dutyId={duty.id} status={duty.status} updatedAt={duty.updatedAt} notDone={p.notDone} />
    <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] xl:items-start">
      <section aria-labelledby="assignees-h" className="min-w-0 overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
        <h2 id="assignees-h" className="border-b border-[var(--color-line)] bg-sheet px-4 py-2.5 font-display text-[17px] font-semibold">Assignees <span className="font-sans text-[12.5px] font-normal text-muted">not done first</span></h2>
        <TableRegion label="Assignees">
          <table className="w-full min-w-[34rem] text-[13px]">
            <thead><tr className="bg-wash text-left text-[11px] uppercase tracking-[0.06em] text-muted"><th scope="col" className="px-4 py-2">Teacher</th><th scope="col" className="px-2 py-2">State</th><th scope="col" className="px-2 py-2">Note</th><th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{rows.map(a => {
              const state = assigneeState(duty.status, a.doneAt);
              return <tr key={a.teacherId} className="border-t border-[var(--color-line-soft)] align-top">
                <th scope="row" className="px-4 py-2.5 text-left font-semibold">{a.fullName} <span className="font-normal text-muted">({a.shortCode})</span>
                  {!a.hasAccount && <span className="mt-0.5 block w-fit rounded border border-[var(--color-line)] px-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-muted">No portal account</span>}</th>
                <td className={`px-2 py-2.5 font-semibold ${state === "done" ? "text-[var(--color-pine)]" : state === "cancelled" ? "text-muted" : "text-[var(--color-clay)]"}`}>{ASSIGNEE_STATE_LABELS[state]}
                  {a.doneAt && <span className="block text-[12px] font-normal text-muted">{whenDone(a.doneAt)}{!a.doneBySelf && a.doneByName ? ` · recorded by ${a.doneByName}` : ""}</span>}</td>
                <td className="max-w-[16rem] px-2 py-2.5 [overflow-wrap:anywhere]">{a.note ?? ""}</td>
                <td className="px-4 py-2.5"><AssigneeActions dutyId={duty.id} teacherId={a.teacherId} name={a.fullName} done={!!a.doneAt} open={open} removable={duty.assignees.length > 1} /></td>
              </tr>;
            })}</tbody>
          </table>
        </TableRegion>
        {open && <div className="border-t border-[var(--color-line)] bg-sheet px-4 py-3">
          <AddAssignees dutyId={duty.id} departmentId={duty.departmentId} teachers={ac.teachers.filter(t => t.departmentId === duty.departmentId)} assigned={duty.assignees.map(a => a.teacherId)}
            dueDate={duty.dueDate} leave={ac.leave} courses={tc.courses} /></div>}
      </section>
      <section aria-labelledby="history-h" className="min-w-0 overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
        <h2 id="history-h" className="border-b border-[var(--color-line)] bg-sheet px-4 py-2.5 font-display text-[17px] font-semibold">History</h2>
        <DutyHistory entries={history} />
      </section>
    </div>
  </div>;
}
