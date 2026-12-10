import Link from "next/link";
import { notFound } from "next/navigation";
import { Notice, PageHeader } from "@/components/ui";
import { DutyHistory, whenDone } from "@/components/duties/duty-ui";
import { OwnCompletion } from "@/components/duties/duty-controls";
import { requireActor } from "@/lib/auth";
import { assignDepartments, canAssignIn, loadDuty, loadDutyHistory, withoutOthersNotes } from "@/lib/duty-store";
import { pastGroupLabels, taskContext } from "@/lib/task-store";
import { ASSIGNEE_STATE_LABELS, assigneeState, dueInline, isOverdue } from "@/lib/tasks";

export const dynamic = "force-dynamic";

/**
 * TASK-01B a duty as its assignee sees it (D-7): the duty, fellow assignees' names and states (not their notes),
 * their own completion, and the history entries that concern them. Others get "not found"; assigners use /duties.
 */
export default async function AssignedDutyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireActor();
  const dutyId = Number(id);
  const loaded = Number.isSafeInteger(dutyId) && dutyId > 0 ? await loadDuty(dutyId) : null;
  const me = actor.teacherId;
  if (!loaded || me == null || !loaded.assignees.some(a => a.teacherId === me)) notFound();
  const duty = withoutOthersNotes(loaded, me);
  const mine = duty.assignees.find(a => a.teacherId === me)!;
  const tc = await taskContext(actor);
  const dlink = duty.link;
  const past = await pastGroupLabels(dlink?.kind === "course" && !tc.ctx.groups.some(g => g.id === dlink.groupId) ? [dlink.groupId] : []);
  const linkLabel = !duty.link ? null : duty.link.kind === "batch" ? `Batch ${tc.batchLabel(duty.link.batchId)}` : past.get(duty.link.groupId) ?? tc.groupLabel(duty.link.groupId);
  const history = (await loadDutyHistory(duty.id)).filter(e => ["duty.create", "duty.edit", "duty.close", "duty.reopen", "duty.cancel"].includes(e.action) || (e.detail as { teacherId?: number } | null)?.teacherId === me)
    .map(e => e.detail && "note" in e.detail && (e.detail as { teacherId?: number }).teacherId !== me ? { ...e, detail: { ...e.detail, note: undefined } } : e);
  const state = assigneeState(duty.status, mine.doneAt);
  const overdue = duty.status === "open" && !mine.doneAt && isOverdue(duty, tc.today, tc.nowMinutes);
  const others = duty.assignees.filter(a => a.teacherId !== me);
  const canManage = canAssignIn(assignDepartments(actor), duty.departmentId);
  return <div className="min-w-0 max-w-3xl space-y-4">
    <Link href="/tasks" className="text-sm font-semibold underline">← Tasks</Link>
    <PageHeader context={`Duty from ${duty.createdByName}`} title={duty.title}
      actions={canManage ? <Link href={`/duties/${duty.id}`} className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-line)] bg-white px-4 text-[13.5px] font-semibold">Manage duty</Link> : undefined} />
    {duty.status === "cancelled" && <Notice tone="error" title="Cancelled">{duty.cancelReason} Nothing more is needed.</Notice>}
    {duty.status === "closed" && <Notice tone="info" title="Closed">{state === "done" ? "You had done it." : "Closed, not done. Completions can no longer change."}</Notice>}
    {duty.changedAt && duty.status === "open" && <Notice tone="warn">Changed {whenDone(duty.changedAt)}. Check the details below.</Notice>}
    <div className="ruled rounded-lg bg-white px-4 py-3">
      <p className={`text-[14px] font-semibold ${overdue ? "text-[var(--color-clay)]" : ""}`}>{overdue ? "Overdue · " : ""}Due {dueInline(duty, tc.today)}</p>
      {linkLabel && <p className="text-[13px] text-ink-2">{linkLabel}</p>}
      {duty.description && <p className="mt-2 whitespace-pre-wrap text-[13.5px]">{duty.description}</p>}
      <p className="mt-3 text-[13px]"><b className={state === "done" ? "text-[var(--color-pine)]" : ""}>{ASSIGNEE_STATE_LABELS[state]}</b>
        {mine.doneAt && <span className="text-muted"> · {whenDone(mine.doneAt)}{!mine.doneBySelf && mine.doneByName ? ` · recorded by ${mine.doneByName}` : ""}</span>}
        {mine.note && <span className="block text-ink-2">Your note: “{mine.note}”</span>}</p>
      <div className="mt-3"><OwnCompletion dutyId={duty.id} done={!!mine.doneAt} open={duty.status === "open"} /></div>
    </div>
    {others.length > 0 && <section aria-labelledby="with-h" className="ruled rounded-lg bg-white">
      <h2 id="with-h" className="border-b border-[var(--color-line-soft)] px-4 py-2 text-[12px] font-bold uppercase tracking-[0.06em] text-muted">Also assigned · {others.filter(a => a.doneAt).length} of {others.length} done</h2>
      <ul className="px-4 py-1 text-[13px]">{others.map(a => <li key={a.teacherId} className="flex justify-between gap-3 border-t border-dotted border-[var(--color-line)] py-1.5 first:border-t-0">
        <span>{a.fullName} <span className="text-muted">({a.shortCode})</span></span><span className={a.doneAt ? "font-semibold text-[var(--color-pine)]" : "text-muted"}>{a.doneAt ? "Done" : "Not done"}</span></li>)}</ul>
    </section>}
    <section aria-labelledby="h-h" className="ruled rounded-lg bg-white">
      <h2 id="h-h" className="border-b border-[var(--color-line-soft)] px-4 py-2 text-[12px] font-bold uppercase tracking-[0.06em] text-muted">History that concerns you</h2>
      <DutyHistory entries={history} />
    </section>
  </div>;
}
