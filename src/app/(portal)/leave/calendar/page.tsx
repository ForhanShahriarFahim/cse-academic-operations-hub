import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { LeaveTabs } from "@/components/leave/leave-ui";
import { PrintedAt } from "@/components/calendar/printed-at";
import { PrintRoutineButton } from "@/components/teacher-routine/print-button";
import { loadInstitutionHeader } from "@/lib/institution-store";
import { shortDay } from "@/lib/leave";
import {
  WEEKDAY_SHORT, agendaDays, leaveCalendar, monthLabel, monthWeeks, parseMonth, shiftMonth, uncoveredRange, type CalendarCell, type VisibleLeave,
} from "@/lib/leave-calendar";
import { leavePageContext, visibleViews } from "@/lib/leave-data";
import { loadLeaveCalendars, loadLeaveRequests } from "@/lib/leave-store";
import styles from "../leave-print.module.css";

export const dynamic = "force-dynamic";
const control = "mt-1 block w-full min-h-11 rounded-md border border-[#818f83] bg-white px-2.5 py-2 text-[13px] font-normal";
const nav = "inline-flex min-h-11 items-center justify-center rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-medium";
const printedNow = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());

/** LEAVE-01B month calendar (D-5): approved leave for everyone; pending, labelled, only for those LEAVE-01A D-6 lets see it. The print has approved leave only. */
export default async function LeaveCalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const ctx = await leavePageContext();
  const institution = await loadInstitutionHeader();
  const month = parseMonth(query.month, ctx.today);
  const weeks = monthWeeks(month);
  const from = weeks[0][0], to = weeks.at(-1)!.at(-1)!;
  const [requests, calendars] = await Promise.all([loadLeaveRequests({ statuses: ["pending", "approved"], from, to }), loadLeaveCalendars(from, to)]);
  // One projection decides what each viewer may see (LEAVE-01A D-6).
  const leave: VisibleLeave[] = (await visibleViews(ctx, requests)).map(v => ({ id: v.id, teacherId: v.teacherId, firstDate: v.firstDate, lastDate: v.lastDate, half: v.half, status: v.status, typeName: v.typeName }));
  const search = typeof query.q === "string" ? query.q.trim().toLowerCase() : "";
  const match = search ? (t: { shortCode: string; fullName: string }) => t.shortCode.toLowerCase().includes(search) || t.fullName.toLowerCase().includes(search) : undefined;
  // Historical approved leave of departed teachers stays on the calendar (AUDIT-02 D8 / FIX-02 D-4); `leave` is already privacy-filtered by `visibleViews`.
  const grid = leaveCalendar(month, leave, ctx.people, calendars, { match });
  const printGrid = leaveCalendar(month, leave, ctx.people, calendars, { approvedOnly: true, limit: 99 });
  const seesPending = leave.some(l => l.status === "pending") || ctx.canArrange || ctx.tabs.decide || ctx.tabs.all;
  const agenda = agendaDays(grid);
  const uncovered = uncoveredRange(grid);
  const href = (m: string) => `/leave/calendar?${new URLSearchParams({ month: m, ...(search ? { q: String(query.q) } : {}) })}`;
  const label = monthLabel(month);

  return <div className="min-w-0">
    <div className="no-print">
      <PageHeader context="People · Leave" title="Leave calendar"
        description={seesPending ? "Approved leave, and pending applications marked “Pending”, with holidays and closures from the term calendar. No types or reasons." : "Approved leave, with holidays and closures from the term calendar. Everyone sees “On leave” without the type or reason."} />
      <LeaveTabs ctx={ctx} current="calendar" />
      <div className="ruled mb-4 flex min-w-0 flex-wrap items-end gap-3 rounded-lg bg-white p-3">
        <nav aria-label="Month" className="flex min-w-0 flex-wrap items-center gap-2">
          <Link href={href(shiftMonth(month, -1))} className={nav} aria-label={`Previous month, ${monthLabel(shiftMonth(month, -1))}`}>← <span className="max-sm:sr-only">&nbsp;{monthLabel(shiftMonth(month, -1)).split(" ")[0]}</span></Link>
          <h2 className="px-1 font-display text-[20px] font-semibold" aria-live="polite">{label}</h2>
          <Link href={href(shiftMonth(month, 1))} className={nav} aria-label={`Next month, ${monthLabel(shiftMonth(month, 1))}`}><span className="max-sm:sr-only">{monthLabel(shiftMonth(month, 1)).split(" ")[0]}&nbsp;</span> →</Link>
          {month !== ctx.today.slice(0, 7) && <Link href={href(ctx.today.slice(0, 7))} className={`${nav} border-[var(--color-pine)] font-semibold text-[var(--color-pine)]`}>This month</Link>}
        </nav>
        <form action="/leave/calendar" className="flex w-full min-w-0 flex-wrap items-end gap-2 sm:w-auto sm:flex-1" role="search">
          <input type="hidden" name="month" value={month} />
          <label className="min-w-0 flex-1 text-[12px] sm:min-w-[12rem] font-semibold text-muted">Search<input name="q" defaultValue={typeof query.q === "string" ? query.q : ""} placeholder="Code or name" className={control} /></label>
          <button type="submit" className="inline-flex min-h-11 items-center rounded-md bg-[var(--color-pine)] px-4 text-[13px] font-semibold text-white">Show</button>
        </form>
        <PrintRoutineButton label="Print month" />
      </div>
      {uncovered && <p className="mb-3 rounded-md border border-[var(--color-line)] bg-wash px-3 py-2 text-[13px]">No term calendar covers {uncovered}, so holidays are not shown there. Leave is still shown.</p>}

      {/* Desktop and tablet: the month grid. */}
      <div className="hidden min-w-0 overflow-x-auto sm:block">
        <table className="w-full min-w-[44rem] table-fixed border-separate border-spacing-0 overflow-hidden rounded-lg border border-[var(--color-line)] bg-white text-[12.5px]">
          <caption className="sr-only">Leave in {label}, Saturday to Friday</caption>
          <thead><tr>{WEEKDAY_SHORT.map(d => <th key={d} scope="col" className="border-b border-[var(--color-line)] bg-wash px-2 py-1.5 text-left text-[11.5px] font-bold uppercase tracking-wide text-muted">{d}</th>)}</tr></thead>
          <tbody>{grid.map(week => <tr key={week[0].date}>{week.map(c => <DayCell key={c.date} cell={c} today={ctx.today} />)}</tr>)}</tbody>
        </table>
      </div>
      {/* Phone: a list of days with leave or calendar entries (D-5). */}
      <div className="sm:hidden">
        {agenda.length ? <ul className="ruled overflow-hidden rounded-lg bg-white">{agenda.map(c => <li key={c.date} className="border-t border-[var(--color-line-soft)] px-3 py-2.5 first:border-t-0">
          <Link href={`/leave/away?date=${c.date}`} className="text-[13.5px] font-semibold underline-offset-2 hover:underline">{shortDay(c.date)}{c.date === ctx.today ? " · today" : ""}</Link>
          <Marks cell={c} />
        </li>)}</ul>
          : <p className="rounded-md border border-dashed border-[var(--color-line)] bg-wash px-3 py-2.5 text-[13px]">No leave or calendar entries in {label}{search ? " for this search" : ""}.</p>}
      </div>
      <p className="mt-2 text-[12px] text-muted">“½ AM” is before 13:00 and “½ PM” from 13:00. Each date opens Who is away for that day.{seesPending ? " Pending applications do not make anyone busy." : ""}</p>
    </div>

    {/* The A4 landscape print: approved leave only, whoever prints it (D-5). */}
    <article className={`print-only ${styles.sheet} ${styles.wide}`} aria-hidden="true">
      <header className={styles.head}>
        <div className="flex items-center gap-2.5">
          {institution.logoUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element -- institution emblem */
            <img src={institution.logoUrl} alt="" className="h-[10mm] w-[10mm] shrink-0 object-contain" />
          ) : null}
          <div><p className={styles.university}>{institution.universityName}</p><p>{institution.departmentName}</p></div>
        </div>
        <p className={styles.meta}><b>Leave calendar — {label}</b><br />Approved leave only · internal copy</p>
      </header>
      <table className={styles.month}>
        <thead><tr>{WEEKDAY_SHORT.map(d => <th key={d}>{d}</th>)}</tr></thead>
        <tbody>{printGrid.map(week => <tr key={week[0].date}>{week.map(c => <td key={c.date} className={c.inMonth ? undefined : styles.out}>
          <span className={styles.day}>{Number(c.date.slice(8))}</span>
          {c.inMonth && c.entries.map(e => <span key={e} className={styles.entry}>{e}</span>)}
          {c.inMonth && c.marks.map(m => <span key={m.requestId} className={styles.mark}>{m.label}</span>)}
        </td>)}</tr>)}</tbody>
      </table>
      <footer className={styles.foot}><span>“On leave” means approved leave. Pending applications are not shown. ½ AM = before 13:00, ½ PM = from 13:00.</span><span><PrintedAt initial={printedNow()} /></span></footer>
    </article>
  </div>;
}

function Marks({ cell }: { cell: CalendarCell }) {
  return <div className="mt-0.5">
    {cell.entries.map(e => <span key={e} className="mt-0.5 block rounded bg-[#eceae3] px-1.5 py-px text-[11.5px] font-semibold text-muted">{e}</span>)}
    {cell.marks.length > 0 && <ul className="mt-0.5 flex flex-wrap gap-1" aria-label="On leave">{cell.marks.map(m => <li key={m.requestId}
      className={`rounded border px-1 font-mono text-[11.5px] font-bold ${m.pending ? "border-dashed border-[var(--color-gold)] bg-white text-gold-text" : "border-[#e2c99a] bg-gold-tint text-gold-text"}`}
      title={`${m.name}${m.pending ? " (pending)" : ""}`}>{m.label}</li>)}</ul>}
    {cell.hidden > 0 && <Link href={`/leave/away?date=${cell.date}`} className="mt-0.5 inline-block text-[11.5px] font-semibold underline">+ {cell.hidden} more</Link>}
  </div>;
}

function DayCell({ cell, today }: { cell: CalendarCell; today: string }) {
  const isToday = cell.date === today;
  return <td className={`h-28 border-b border-r border-[var(--color-line-soft)] px-1.5 py-1 align-top last:border-r-0 ${cell.inMonth ? "" : "bg-[#f6f5f0] text-[#5f6a62]"}`}>
    {cell.inMonth
      ? <Link href={`/leave/away?date=${cell.date}`} aria-label={`${shortDay(cell.date)}${isToday ? ", today" : ""}: Who is away`} aria-current={isToday ? "date" : undefined}
        className={`inline-grid min-h-7 min-w-7 place-items-center rounded-full text-[12.5px] font-bold tabular-nums ${isToday ? "bg-[var(--color-pine)] text-white" : "hover:underline"}`}>{Number(cell.date.slice(8))}</Link>
      : <span className="inline-grid min-h-7 min-w-7 place-items-center text-[12.5px] font-bold tabular-nums">{Number(cell.date.slice(8))}</span>}
    {cell.inMonth && <Marks cell={cell} />}
  </td>;
}
