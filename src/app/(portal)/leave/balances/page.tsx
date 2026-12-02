import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader, TableRegion } from "@/components/ui";
import { LeaveTabs } from "@/components/leave/leave-ui";
import { balanceRows, leavePageContext } from "@/lib/leave-data";
import { formatDays, leaveYear, type Balance } from "@/lib/leave";

export const dynamic = "force-dynamic";

const allowance = (b: Balance) => b.allowance === undefined ? "Not set" : b.allowance == null ? "No limit" : formatDays(b.allowance);

/** LEAVE-01A Balances: day counts per teacher, type and leave year, with a CSV of the same rows. Never reasons (D-6). */
export default async function LeaveBalancesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const ctx = await leavePageContext();
  if (!ctx.tabs.balances) redirect("/leave");
  const thisYear = leaveYear(ctx.today);
  const year = typeof query.year === "string" && /^\d{4}$/.test(query.year) ? Number(query.year) : thisYear;
  const rows = (await balanceRows(ctx, year)).filter(r => r.balances.length);
  return <div className="min-w-0">
    <PageHeader context="People · Leave" title="Leave balances"
      description="Taken is approved leave that has started. Remaining = allowance − taken − approved upcoming; pending days are shown, not subtracted."
      actions={<a href={`/leave/balances/export?year=${year}`} className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-pine)] bg-white px-4 text-[13.5px] font-semibold text-[var(--color-pine)]">Download CSV</a>} />
    <LeaveTabs ctx={ctx} current="balances" />
    <nav aria-label="Leave year" className="mb-3 flex items-baseline gap-3 text-[13px]"><Link href={`/leave/balances?year=${year - 1}`} className="underline">← {year - 1}</Link>
      <b className="font-display text-[16px]">{year}</b><Link href={`/leave/balances?year=${year + 1}`} className="underline">{year + 1} →</Link></nav>
    {!rows.length ? <p className="rounded-md border border-dashed border-[var(--color-line)] bg-wash px-3 py-2.5 text-[13px]">No leave types are set up for your departments yet.</p>
      : <TableRegion label={`Leave balances ${year}`} className="ruled rounded-lg bg-white" maxHeight="70vh">
        <table className="w-full min-w-[46rem] border-separate border-spacing-0 text-[13px]">
          <thead><tr className="text-left text-[11.5px] uppercase tracking-wide text-muted">
            {["Teacher", "Leave type", "Allowance", "Taken", "Approved upcoming", "Pending", "Remaining"].map((h, i) =>
              <th key={h} scope="col" className={`sticky top-0 z-[1] border-b border-[var(--color-line)] bg-white px-3 py-2 ${i > 1 ? "text-right" : ""} ${i === 0 ? "left-0 z-[2]" : ""}`}>{h}</th>)}</tr></thead>
          <tbody>{rows.flatMap(r => r.balances.map((b, i) => <tr key={`${r.teacher.id}-${b.typeId}`}>
            {i === 0 ? <th scope="rowgroup" rowSpan={r.balances.length} className="sticky left-0 border-b border-[var(--color-line-soft)] bg-white px-3 py-2 text-left align-top font-semibold">
              <span className="font-mono">{r.teacher.shortCode}</span><span className="block text-[12px] font-normal text-muted">{r.teacher.fullName}</span></th> : null}
            <td className="border-b border-[var(--color-line-soft)] px-3 py-2">{b.typeName}</td>
            <td className="border-b border-[var(--color-line-soft)] px-3 py-2 text-right tabular-nums">{allowance(b)}</td>
            <td className="border-b border-[var(--color-line-soft)] px-3 py-2 text-right tabular-nums">{b.taken}</td>
            <td className="border-b border-[var(--color-line-soft)] px-3 py-2 text-right tabular-nums">{b.upcoming}</td>
            <td className="border-b border-[var(--color-line-soft)] px-3 py-2 text-right tabular-nums">{b.pending}</td>
            <td className={`border-b border-[var(--color-line-soft)] px-3 py-2 text-right tabular-nums ${b.remaining != null && b.remaining < 0 ? "font-semibold text-gold-text" : ""}`}>
              {b.remaining == null ? "—" : b.remaining}{b.remaining != null && b.remaining < 0 ? " (over)" : ""}</td>
          </tr>))}</tbody>
        </table></TableRegion>}
  </div>;
}
