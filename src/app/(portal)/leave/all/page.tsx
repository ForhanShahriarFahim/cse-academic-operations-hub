import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { LeaveTabs, RequestList } from "@/components/leave/leave-ui";
import { leavePageContext, pendingDecisions, visibleViews } from "@/lib/leave-data";
import { LEAVE_STATUSES, LEAVE_STATUS_LABELS, canManageFor, leaveYear, type LeaveStatus } from "@/lib/leave";
import { loadLeaveRequests } from "@/lib/leave-store";

export const dynamic = "force-dynamic";
const control = "mt-1 block w-full min-h-11 rounded-md border border-[#818f83] bg-white px-2.5 py-2 text-[13px] font-normal";
const str = (v: string | string[] | undefined) => typeof v === "string" ? v.trim() : "";

/** LEAVE-01A All leave: every application in the departments this actor approves or manages, filtered by teacher, type, status and year. */
export default async function AllLeavePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const ctx = await leavePageContext();
  if (!ctx.tabs.all) redirect("/leave");
  const thisYear = leaveYear(ctx.today);
  const year = /^\d{4}$/.test(str(query.year)) ? Number(str(query.year)) : thisYear;
  const teacher = str(query.teacher), type = str(query.type), status = str(query.status);
  const requests = await loadLeaveRequests({ from: `${year}-01-01`, to: `${year}-12-31`,
    ...(teacher ? { teacherIds: [Number(teacher)] } : {}), ...((LEAVE_STATUSES as readonly string[]).includes(status) ? { statuses: [status as LeaveStatus] } : {}) });
  const rows = (await visibleViews(ctx, requests.filter(r => !type || String(r.typeId) === type))).filter(r => r.audience === "full");
  const pending = await pendingDecisions(ctx);
  const canRecord = ctx.teachers.some(t => canManageFor(ctx.la, t.departmentId));
  return <div className="min-w-0">
    <PageHeader context="People · Leave" title="All leave" description="Applications in your departments, with reasons. Others see only “On leave” for approved dates."
      actions={canRecord ? <Link href="/leave/apply" className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-pine)] bg-white px-4 text-[13.5px] font-semibold text-[var(--color-pine)]">Record leave for a teacher</Link> : null} />
    <LeaveTabs ctx={ctx} current="all" pending={pending} />
    <form action="/leave/all" className="ruled mb-4 grid min-w-0 gap-3 rounded-lg bg-white p-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
      <label className="text-[12px] font-semibold text-muted">Teacher<select name="teacher" defaultValue={teacher} className={control}><option value="">All teachers</option>
        {ctx.teachers.map(t => <option key={t.id} value={t.id}>{t.shortCode} · {t.fullName}</option>)}</select></label>
      <label className="text-[12px] font-semibold text-muted">Type<select name="type" defaultValue={type} className={control}><option value="">All types</option>
        {ctx.types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      <label className="text-[12px] font-semibold text-muted">Status<select name="status" defaultValue={status} className={control}><option value="">Any status</option>
        {LEAVE_STATUSES.map(s => <option key={s} value={s}>{LEAVE_STATUS_LABELS[s]}</option>)}</select></label>
      <label className="text-[12px] font-semibold text-muted">Year<input name="year" inputMode="numeric" defaultValue={year} className={control} /></label>
      <div className="flex items-end"><button type="submit" className="inline-flex min-h-11 w-full items-center justify-center rounded-md bg-[var(--color-pine)] px-4 text-[13px] font-semibold text-white">Show</button></div>
    </form>
    <p role="status" className="mb-2 text-[12.5px] text-muted">{rows.length} application(s) in {year}.</p>
    <RequestList rows={rows} today={ctx.today} empty="No applications match these filters." />
  </div>;
}
