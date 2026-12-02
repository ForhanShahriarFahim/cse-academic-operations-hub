import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { LeaveTabs, RequestList } from "@/components/leave/leave-ui";
import { leavePageContext, visibleViews } from "@/lib/leave-data";
import { loadLeaveRequests } from "@/lib/leave-store";

export const dynamic = "force-dynamic";

/** LEAVE-01A To decide (D-5): pending applications an approver may decide, oldest first. Their own are listed apart. */
export default async function DecideLeavePage() {
  const ctx = await leavePageContext();
  if (!ctx.tabs.decide) redirect("/leave");
  const rows = (await visibleViews(ctx, await loadLeaveRequests({ statuses: ["pending"] }))).filter(r => r.audience === "full")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const mine = rows.filter(r => !r.canDecide), toDecide = rows.filter(r => r.canDecide);
  return <div className="min-w-0">
    <PageHeader context="People · Leave" title="Leave to decide"
      description="Approve, or reject with a comment. Classes that are not arranged yet do not block approval; the routine coordinator arranges them." />
    <LeaveTabs ctx={ctx} current="decide" pending={toDecide.length} />
    <RequestList rows={toDecide} today={ctx.today} empty="Nothing to decide. New applications appear here, oldest first." />
    {mine.length > 0 && <section className="mt-6"><h2 className="mb-2 font-display text-[16px] font-semibold">Waiting for another approver</h2>
      <p className="mb-2 text-[12.5px] text-muted">You cannot decide your own leave.</p>
      <RequestList rows={mine} today={ctx.today} empty="" /></section>}
  </div>;
}
