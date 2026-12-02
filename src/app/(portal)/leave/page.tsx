import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { LeaveTabs, RequestList } from "@/components/leave/leave-ui";
import { leavePageContext, visibleViews } from "@/lib/leave-data";
import { allowanceLabel, balanceFor, formatDays, leaveYear } from "@/lib/leave";
import { loadLeaveRequests } from "@/lib/leave-store";

export const dynamic = "force-dynamic";

/** LEAVE-01A My leave: the teacher's own balances for the leave year and their applications. */
export default async function MyLeavePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const ctx = await leavePageContext();
  if (!ctx.tabs.mine) redirect(ctx.tabs.decide ? "/leave/decide" : ctx.tabs.all ? "/leave/all" : "/leave/away");
  const teacherId = ctx.la.teacherId!;
  const me = ctx.teachers.find(t => t.id === teacherId);
  const thisYear = leaveYear(ctx.today);
  const asked = typeof query.year === "string" && /^\d{4}$/.test(query.year) ? Number(query.year) : thisYear;
  const year = asked >= 2000 && asked <= 2200 ? asked : thisYear;
  const requests = await loadLeaveRequests({ teacherIds: [teacherId] });
  const rows = await visibleViews(ctx, requests);
  const types = ctx.types.filter(t => t.departmentId === me?.departmentId && (t.status === "active" || requests.some(r => r.typeId === t.id && leaveYear(r.firstDate) === year)));
  const balances = types.map(type => balanceFor(type, year, requests, teacherId, ctx.today));
  const pending = ctx.tabs.decide ? (await visibleViews(ctx, await loadLeaveRequests({ statuses: ["pending"] }))).filter(r => r.canDecide).length : 0;

  return <div className="min-w-0">
    <PageHeader context="People · Leave" title="My leave"
      description="Your balances for the leave year and your applications. Your reasons are seen only by you and the approvers."
      actions={<div className="flex flex-wrap gap-2">{ctx.la.teacherId != null && <Link href={`/teachers/${ctx.la.teacherId}#week`} className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-pine)] bg-white px-4 text-[13.5px] font-semibold text-[var(--color-pine)]">My week</Link>}
        {types.some(t => t.status === "active") ? <Link href="/leave/apply" className="inline-flex min-h-11 items-center rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white">Apply for leave</Link> : null}</div>} />
    <LeaveTabs ctx={ctx} current="mine" pending={pending} />
    <section aria-labelledby="balances-h" className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="balances-h" className="font-display text-[17px] font-semibold">{year} leave year <span className="text-[13px] font-normal text-muted">(1 Jan – 31 Dec)</span></h2>
        <nav aria-label="Leave year" className="flex gap-2 text-[13px]">
          <Link href={`/leave?year=${year - 1}`} className="underline">← {year - 1}</Link>{year < thisYear + 1 && <Link href={`/leave?year=${year + 1}`} className="underline">{year + 1} →</Link>}</nav>
      </div>
      {!types.length ? <p className="mt-2 rounded-md border border-dashed border-[var(--color-line)] bg-wash px-3 py-2.5 text-[13px]">Leave types are not set up yet. An academic administrator adds them under Leave › Leave types.</p>
        : <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{balances.map(b => {
          const total = b.allowance ?? 0, pct = (n: number) => total ? `${Math.min(100, (n / total) * 100)}%` : "0%";
          return <li key={b.typeId} className="ruled rounded-lg bg-white p-3">
            <p className="text-[11.5px] font-bold uppercase tracking-wide text-muted">{b.typeName}</p>
            <p className="font-display text-[24px] font-semibold leading-tight">{b.remaining == null ? formatDays(b.taken) : formatDays(b.remaining)}
              <span className="ml-1 font-sans text-[13px] font-normal text-muted">{b.remaining == null ? (b.allowance === undefined ? "taken · allowance not set" : "taken · no limit") : `left of ${allowanceLabel({ year, days: b.allowance ?? null })}`}</span></p>
            {b.remaining != null && <div aria-hidden="true" className="mt-2 flex h-2 overflow-hidden rounded-full bg-[var(--color-line-soft)]">
              <i className="block bg-[var(--color-pine)]" style={{ width: pct(b.taken) }} /><i className="block bg-[#5d8a73]" style={{ width: pct(b.upcoming) }} />
              <i className="block bg-[repeating-linear-gradient(45deg,var(--color-gold)_0_4px,#e7cf9f_4px_8px)]" style={{ width: pct(b.pending) }} /></div>}
            <p className="mt-1.5 text-[12px] text-muted">{formatDays(b.taken)} taken · {formatDays(b.upcoming)} approved upcoming · {formatDays(b.pending)} pending</p>
            {b.remaining != null && b.remaining < 0 && <p className="mt-1 text-[12px] font-semibold text-gold-text">Over the allowance by {formatDays(-b.remaining)}.</p>}
          </li>;
        })}</ul>}
      <p className="mt-2 text-[12px] text-muted">Pending days are shown, not subtracted. Remaining = allowance − taken − approved upcoming.</p>
    </section>
    <section aria-labelledby="apps-h" className="mt-6 min-w-0">
      <h2 id="apps-h" className="mb-2 font-display text-[17px] font-semibold">Applications</h2>
      <RequestList rows={rows} today={ctx.today} showTeacher={false} empty="You have no leave applications yet." />
    </section>
  </div>;
}
