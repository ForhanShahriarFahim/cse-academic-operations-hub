import Link from "next/link";
import { Badge, type Tone } from "@/components/ui";
import { LEAVE_STATUS_LABELS, formatDays, leaveDates, type LeaveStatus } from "@/lib/leave";
import { HALF_SHORT } from "@/lib/leave-span";
import { dhakaToday } from "@/lib/calendar-records";
import type { LeavePageContext, RequestRow } from "@/lib/leave-data";

const STATUS_TONE: Record<LeaveStatus, Tone> = { pending: "gold", approved: "pine", rejected: "clay", withdrawn: "neutral", cancelled: "neutral" };
export function LeaveStatusBadge({ status }: { status: LeaveStatus }) { return <Badge tone={STATUS_TONE[status]}>{LEAVE_STATUS_LABELS[status]}</Badge>; }

export function LeaveTabs({ ctx, current, pending = 0 }: { ctx: LeavePageContext; current: "mine" | "decide" | "all" | "balances" | "away" | "calendar" | "types"; pending?: number }) {
  const tabs = [
    ctx.tabs.mine && { key: "mine", href: "/leave", label: "My leave" },
    ctx.tabs.decide && { key: "decide", href: "/leave/decide", label: pending ? `To decide (${pending})` : "To decide" },
    ctx.tabs.all && { key: "all", href: "/leave/all", label: "All leave" },
    ctx.tabs.balances && { key: "balances", href: "/leave/balances", label: "Balances" },
    { key: "away", href: "/leave/away", label: "Who is away" }, { key: "calendar", href: "/leave/calendar", label: "Calendar" },
    ctx.tabs.types && { key: "types", href: "/leave/types", label: "Leave types" },
  ].filter(Boolean) as { key: string; href: string; label: string }[];
  return <nav aria-label="Leave" className="no-print -mt-2 mb-4 flex min-w-0 flex-wrap gap-1 border-b border-[var(--color-line)]">
    {tabs.map(t => <Link key={t.key} href={t.href} aria-current={t.key === current ? "page" : undefined}
      className={`-mb-px inline-flex min-h-11 items-center rounded-t-md border px-3 text-[13px] ${t.key === current
        ? "border-[var(--color-line)] border-b-[var(--color-paper)] bg-[var(--color-paper)] font-semibold text-[var(--color-pine)]"
        : "border-transparent text-ink-2 hover:text-[var(--color-pine)]"}`}>{t.label}</Link>)}
  </nav>;
}

export const halfText = (half: RequestRow["half"]) => half ? ` · ${HALF_SHORT[half].toLowerCase()}` : "";

/** One application as a row; what it says depends on the viewer's audience (D-6). */
export function RequestRowView({ row, showTeacher = true, today }: { row: RequestRow; showTeacher?: boolean; today: string }) {
  const started = row.status === "approved" && row.firstDate <= today;
  return <li className="grid min-w-0 gap-x-4 gap-y-1 border-t border-[var(--color-line-soft)] bg-white px-3 py-2.5 first:border-t-0 sm:grid-cols-[7.5rem_minmax(0,1fr)_auto] sm:items-center">
    <div><LeaveStatusBadge status={row.status} />{started && row.lastDate >= today ? <span className="ml-1 text-[11.5px] font-semibold text-gold-text">On leave now</span> : null}</div>
    <div className="min-w-0">
      <p className="text-[13.5px] font-semibold">{showTeacher ? <><span className="font-mono">{row.teacherCode}</span> · </> : null}{row.typeName ?? "Leave"} · {leaveDates(row)}</p>
      <p className="text-[12.5px] text-muted">
        {row.days != null ? `${formatDays(row.days)} · ` : ""}
        {row.recordedFor && row.recordedBy ? `Recorded by ${row.recordedBy} · ` : ""}
        {row.status === "rejected" && row.decisionComment ? `“${row.decisionComment}” — ${row.decidedBy ?? "approver"}` : row.decidedBy ? `${LEAVE_STATUS_LABELS[row.status]} by ${row.decidedBy}` : ""}
        {row.firstDate < dhakaToday(new Date(row.createdAt)) && row.audience === "full" ? " · Recorded after the leave" : ""}
      </p>
    </div>
    <Link href={`/leave/${row.id}`} className="inline-flex min-h-11 items-center justify-center rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-semibold"
      aria-label={`Open ${row.teacherCode} ${leaveDates(row)}`}>{row.canDecide ? "Decide" : "Open"}</Link>
  </li>;
}

export function RequestList({ rows, today, showTeacher = true, empty }: { rows: RequestRow[]; today: string; showTeacher?: boolean; empty: string }) {
  if (!rows.length) return <p className="rounded-md border border-dashed border-[var(--color-line)] bg-wash px-3 py-2.5 text-[13px]">{empty}</p>;
  return <ul className="ruled overflow-hidden rounded-lg">{rows.map(r => <RequestRowView key={r.id} row={r} today={today} showTeacher={showTeacher} />)}</ul>;
}
