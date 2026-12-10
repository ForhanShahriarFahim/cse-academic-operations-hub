import Link from "next/link";
import { EmptyNote, PageHeader } from "@/components/ui";
import { DutyForm } from "@/components/duties/duty-form";
import { requireActor } from "@/lib/auth";
import { canAssignAny } from "@/lib/duty-store";
import { assignerContext } from "@/lib/duty-data";

export const dynamic = "force-dynamic";

/** TASK-01B Assign a duty (D-6). */
export default async function NewDutyPage() {
  const actor = await requireActor();
  const ac = await assignerContext(actor);
  const back = <Link href="/duties" className="text-sm font-semibold underline">← Duties</Link>;
  if (!canAssignAny(ac.depts) || !ac.departments.length) return <div className="space-y-4">{back}<PageHeader context="Duties" title="Assign a duty" />
    <EmptyNote>You cannot assign duties. It needs the department approver, routine coordinator or administrator role.</EmptyNote></div>;
  return <div className="min-w-0 space-y-4">
    {back}
    <PageHeader context="Duties" title="Assign a duty" description="Assignees see the duty on Tasks and My day and mark it done. You can record it for anyone, for example a teacher without a portal account." />
    <DutyForm departments={ac.departments} teachers={ac.teachers} leave={ac.leave} courses={ac.tc.courses} batches={ac.tc.batches}
      initial={{ id: null, updatedAt: null, departmentId: String(ac.departments[0].id), title: "", description: "", dueDate: "", dueTime: "", linkKind: "none", courseId: "", batchId: "" }} />
  </div>;
}
