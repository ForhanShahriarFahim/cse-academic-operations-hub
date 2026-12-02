import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { ApplyForm } from "@/components/leave/apply-form";
import { leavePageContext } from "@/lib/leave-data";
import { canManageFor } from "@/lib/leave";

export const dynamic = "force-dynamic";

/** LEAVE-01A Apply (D-5): a linked teacher applies for themselves; a leave manager can record for a teacher of their department. */
export default async function ApplyLeavePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const ctx = await leavePageContext();
  const recordable = ctx.teachers.filter(t => canManageFor(ctx.la, t.departmentId));
  const own = ctx.tabs.mine ? ctx.la.teacherId : null;
  const back = <Link href={ctx.tabs.mine ? "/leave" : "/leave/all"} className="text-sm font-semibold underline">← Leave</Link>;
  if (own == null && !recordable.length) {
    return <div className="space-y-4">{back}
      <PageHeader context="People · Leave" title="Apply for leave" />
      <p role="status" className="rounded-md border border-[var(--color-gold)]/40 bg-gold-tint px-3 py-2.5 text-[13px] text-gold-text">
        Your account is not linked to a teacher record, so you cannot apply for leave. Ask an administrator in People &amp; access to link it.</p></div>;
  }
  const asked = typeof query.for === "string" ? Number(query.for) : NaN;
  const initial = recordable.some(t => t.id === asked) ? asked : own;
  const choices = recordable.length ? [...(own != null && !recordable.some(t => t.id === own) ? ctx.teachers.filter(t => t.id === own) : []), ...recordable] : [];
  return <div className="min-w-0 space-y-4">
    {back}
    <PageHeader context="People · Leave" title={own == null ? "Record leave for a teacher" : "Apply for leave"}
      description="The days counted leave out public and university holidays in the term calendar. A half day counts 0.5. Going over the allowance is allowed; the approver sees it and decides." />
    <ApplyForm today={ctx.today} ownTeacherId={own} initialTeacherId={initial}
      teachers={choices.map(t => ({ id: t.id, shortCode: t.shortCode, fullName: t.fullName, departmentId: t.departmentId }))}
      types={ctx.types.filter(t => own != null && !choices.length ? t.departmentId === ctx.teachers.find(x => x.id === own)?.departmentId : true)
        .map(t => ({ id: t.id, name: t.name, halfDays: t.halfDays, status: t.status, departmentId: t.departmentId, allowances: t.allowances }))} />
  </div>;
}
