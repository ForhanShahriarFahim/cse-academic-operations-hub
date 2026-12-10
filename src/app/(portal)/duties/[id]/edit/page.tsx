import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { DutyForm } from "@/components/duties/duty-form";
import { requireActor } from "@/lib/auth";
import { canAssignIn, loadDuty } from "@/lib/duty-store";
import { assignerContext } from "@/lib/duty-data";
import { pastGroupLabels } from "@/lib/task-store";
import { clock } from "@/lib/class-changes";

export const dynamic = "force-dynamic";

/** TASK-01B edit an open duty's title, description, due and link (D-7). */
export default async function EditDutyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireActor();
  const duty = Number.isSafeInteger(Number(id)) && Number(id) > 0 ? await loadDuty(Number(id)) : null;
  if (!duty || duty.status !== "open") notFound();
  const ac = await assignerContext(actor);
  if (!canAssignIn(ac.depts, duty.departmentId)) notFound();
  const link = duty.link;
  const past = await pastGroupLabels(link?.kind === "course" && !ac.tc.courses.some(c => c.id === link.groupId) ? [link.groupId] : []);
  const courses = link?.kind === "course" && !ac.tc.courses.some(c => c.id === link.groupId) ? [...ac.tc.courses, { id: link.groupId, label: past.get(link.groupId) ?? ac.tc.groupLabel(link.groupId) }] : ac.tc.courses;
  const batches = link?.kind === "batch" && !ac.tc.batches.some(b => b.id === link.batchId) ? [...ac.tc.batches, { id: link.batchId, label: ac.tc.batchLabel(link.batchId) }] : ac.tc.batches;
  return <div className="min-w-0 space-y-4">
    <Link href={`/duties/${duty.id}`} className="text-sm font-semibold underline">← {duty.title}</Link>
    <PageHeader context="Duties" title="Edit duty" />
    <DutyForm departments={ac.departments} teachers={[]} leave={[]} courses={courses} batches={batches}
      initial={{ id: duty.id, updatedAt: duty.updatedAt, departmentId: String(duty.departmentId), title: duty.title, description: duty.description ?? "", dueDate: duty.dueDate,
        dueTime: duty.dueMinutes == null ? "" : clock(duty.dueMinutes), linkKind: link?.kind ?? "none", courseId: link?.kind === "course" ? String(link.groupId) : "", batchId: link?.kind === "batch" ? String(link.batchId) : "" }} />
  </div>;
}
