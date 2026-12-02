import { redirect } from "next/navigation";
import { inArray, sql } from "drizzle-orm";
import { PageHeader } from "@/components/ui";
import { LeaveTabs } from "@/components/leave/leave-ui";
import { TypesManager } from "@/components/leave/types-manager";
import { db } from "@/db";
import { departments, leaveRequests } from "@/db/schema";
import { leavePageContext } from "@/lib/leave-data";
import { canManageFor, leaveYear } from "@/lib/leave";

export const dynamic = "force-dynamic";

/** LEAVE-01A Leave types (D-1): managers enter the department's own types and allowances. Nothing is preloaded. */
export default async function LeaveTypesPage() {
  const ctx = await leavePageContext();
  if (!ctx.tabs.types) redirect("/leave");
  const all = await db.select({ id: departments.id, code: departments.code }).from(departments);
  const managed = all.filter(d => canManageFor(ctx.la, d.id));
  const types = ctx.types.filter(t => canManageFor(ctx.la, t.departmentId));
  const usage = types.length ? await db.select({ typeId: leaveRequests.leaveTypeId, n: sql<number>`count(*)::int` }).from(leaveRequests)
    .where(inArray(leaveRequests.leaveTypeId, types.map(t => t.id))).groupBy(leaveRequests.leaveTypeId) : [];
  return <div className="min-w-0">
    <PageHeader context="People · Leave" title="Leave types"
      description="Each type has a yearly allowance (or no limit) that applies from a year onwards, and says whether half days are allowed. A type that has been used can be retired, not deleted." />
    <LeaveTabs ctx={ctx} current="types" />
    <TypesManager types={types} departments={managed} year={leaveYear(ctx.today)} usage={Object.fromEntries(usage.map(u => [u.typeId, Number(u.n)]))} />
  </div>;
}
