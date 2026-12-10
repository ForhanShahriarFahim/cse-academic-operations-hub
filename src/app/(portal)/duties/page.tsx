import Link from "next/link";
import { Plus } from "lucide-react";
import { EmptyNote, PageHeader } from "@/components/ui";
import { requireActor } from "@/lib/auth";
import { assignDepartments, canAssignAny, loadDepartmentDuties, type DutyView } from "@/lib/duty-store";
import { dhakaToday } from "@/lib/room-lifecycle";
import { dhakaMinutes } from "@/lib/my-day";
import { dueWords, dutyProgress, pastDue } from "@/lib/tasks";

export const dynamic = "force-dynamic";

const GROUPS = [["past", "Past due"], ["open", "Open"], ["closed", "Closed"], ["cancelled", "Cancelled"]] as const;

/** TASK-01B Duties: every duty of the assigner's departments with progress (D-6). */
export default async function DutiesPage() {
  const actor = await requireActor();
  const depts = assignDepartments(actor);
  if (!canAssignAny(depts)) return <div className="space-y-4"><PageHeader context="Planning records" title="Duties" />
    <EmptyNote>Assigning duties needs the department approver, routine coordinator or administrator role. Duties assigned to you are on Tasks.</EmptyNote></div>;
  const now = new Date(), today = dhakaToday(now), minutes = dhakaMinutes(now);
  const all = await loadDepartmentDuties(depts);
  const group = (d: DutyView) => d.status !== "open" ? d.status : pastDue(d, dutyProgress(d.assignees).notDone, today, minutes) ? "past" : "open";
  const sections = GROUPS.map(([key, label]) => ({ key, label, duties: all.filter(d => group(d) === key).sort((a, b) => key === "open" ? a.dueDate.localeCompare(b.dueDate) : b.dueDate.localeCompare(a.dueDate)) }));
  return <div className="min-w-0 space-y-4">
    <PageHeader context="Planning records" title="Duties"
      description="Duties you and the other assigners of your department have given to teachers, and who has done them. Assignees see them on Tasks and My day."
      actions={<Link href="/duties/new" className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white"><Plus size={15} aria-hidden="true" />Assign a duty</Link>} />
    {all.length === 0 ? <EmptyNote>No duties yet. Assign one to a teacher, a course&apos;s teachers or the whole department.</EmptyNote>
      : sections.filter(s => s.duties.length).map(s => <section key={s.key} aria-labelledby={`d-${s.key}`} className="overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
        <h2 id={`d-${s.key}`} className={`border-b border-[var(--color-line)] bg-sheet px-4 py-2 text-[12px] font-bold uppercase tracking-[0.06em] ${s.key === "past" ? "text-[var(--color-clay)]" : "text-muted"}`}>{s.label} · {s.duties.length}</h2>
        <ul>{s.duties.map(d => {
          const p = dutyProgress(d.assignees);
          return <li key={d.id} className="grid min-w-0 gap-x-4 gap-y-1 border-t border-dotted border-[var(--color-line)] px-4 py-2.5 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:items-center">
            <div className="min-w-0 [overflow-wrap:anywhere]"><Link href={`/duties/${d.id}`} className="text-[14px] font-semibold underline-offset-4 hover:underline">{d.title}</Link>
              <span className="block text-[12.5px] text-muted">Due {dueWords(d, today)} · by {d.createdByName}{depts === "all" || depts.length > 1 ? ` · ${d.departmentCode}` : ""}</span></div>
            <div className="flex items-center gap-2 text-[12.5px] font-semibold" aria-label={`${p.done} of ${p.total} done`}>
              <span aria-hidden="true" className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--color-line-soft)]"><span className="block h-full bg-[var(--color-pine)]" style={{ width: `${p.total ? Math.round(p.done / p.total * 100) : 0}%` }} /></span>
              <span aria-hidden="true" className="whitespace-nowrap tabular-nums">{p.done} of {p.total}</span></div>
            <Link href={`/duties/${d.id}`} className="inline-flex min-h-11 items-center justify-center rounded-md border border-[var(--color-pine)] bg-white px-3 text-[13px] font-semibold text-[var(--color-pine)]" aria-label={`Open ${d.title}`}>Open</Link>
          </li>;
        })}</ul>
      </section>)}
  </div>;
}
