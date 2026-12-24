import Link from "next/link";
import { PageHeader, TableRegion } from "@/components/ui";
import { LeaveTabs } from "@/components/leave/leave-ui";
import { getPortalData } from "@/lib/data";
import { loadClassChangeState } from "@/lib/class-change-store";
import { leavePageContext } from "@/lib/leave-data";
import { AWAY_MAX_DAYS, affectedClasses, awayCell, awayOn, datesBetween, halfShort, parseAwayQuery, shortDay, type AwayDay, type AwayPerson } from "@/lib/leave";
import { loadLeaveRequests, loadLeaveSpans } from "@/lib/leave-store";
import { fmtRange } from "@/lib/time";

export const dynamic = "force-dynamic";
const control = "mt-1 block w-full min-h-11 rounded-md border border-[#818f83] bg-white px-2.5 py-2 text-[13px] font-normal";

/** LEAVE-01A Who is away: On leave, Teaching (with times) or Free on a date, or a grid for up to 14 days. Approved leave only, no type or reason (D-6). */
export default async function WhoIsAwayPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const ctx = await leavePageContext();
  const data = await getPortalData();
  const { ctx: schedule } = await loadClassChangeState(data);
  const parsed = parseAwayQuery(query, ctx.today);
  const dates = datesBetween(parsed.from, parsed.to);
  const spans = await loadLeaveSpans(parsed.from, parsed.to);
  const withLeave = { ...schedule, leave: spans };
  const days = dates.map(date => awayOn(withLeave, spans, date));
  const search = typeof query.q === "string" ? query.q.trim().toLowerCase() : "";
  const match = (p: AwayPerson) => !search || p.teacher.shortCode.toLowerCase().includes(search) || p.teacher.fullName.toLowerCase().includes(search);
  // Coordinators see how many classes of each leave are arranged (D-6, D-7).
  const arranged = new Map<number, string>();
  if (ctx.canArrange && dates.length === 1) {
    const requests = await loadLeaveRequests({ ids: [...new Set(spans.map(s => s.requestId))] });
    for (const r of requests) { const a = affectedClasses(schedule, r); if (a.toArrange) arranged.set(r.id, `${a.arranged} of ${a.toArrange} classes arranged`); }
  }
  const pending = 0;
  return <div className="min-w-0">
    <PageHeader context="People · Leave" title="Who is away"
      description="Approved leave only. Everyone sees “On leave” without the type or reason. Teaching uses the schedule for that date, with cancellations, make-ups and substitutes." />
    <LeaveTabs ctx={ctx} current="away" pending={pending} />
    <form action="/leave/away" className="ruled mb-4 grid min-w-0 gap-3 rounded-lg bg-white p-3 sm:grid-cols-2 lg:grid-cols-[auto_auto_minmax(0,1fr)_auto]" noValidate>
      <label className="text-[12px] font-semibold text-muted">Date<input name="date" type="date" defaultValue={parsed.from} className={control} /></label>
      <label className="text-[12px] font-semibold text-muted">To (optional, up to {AWAY_MAX_DAYS} days)<input name="to" type="date" defaultValue={parsed.to !== parsed.from ? parsed.to : ""} min={parsed.from} className={control}
        aria-invalid={!parsed.ok ? true : undefined} aria-describedby={!parsed.ok ? "away-to-error" : undefined} />
        {!parsed.ok && <span id="away-to-error" role="alert" className="mt-1 block text-[12px] font-semibold text-[var(--color-clay)]">{parsed.error} Showing one day.</span>}</label>
      <label className="text-[12px] font-semibold text-muted">Search<input name="q" defaultValue={typeof query.q === "string" ? query.q : ""} placeholder="Code or name" className={control} /></label>
      <div className="flex items-end"><button type="submit" className="inline-flex min-h-11 w-full items-center justify-center rounded-md bg-[var(--color-pine)] px-4 text-[13px] font-semibold text-white">Show</button></div>
    </form>
    <div role="status" aria-live="polite" className="min-w-0">
      {dates.length === 1 ? <OneDay day={days[0]} match={match} arranged={arranged} termName={data.term.name} />
        : <RangeGrid days={days} match={match} />}
    </div>
  </div>;
}

function Column({ title, people, children }: { title: string; people: AwayPerson[]; children: (p: AwayPerson) => React.ReactNode }) {
  return <section className="ruled min-w-0 overflow-hidden rounded-lg bg-white" aria-label={`${title}: ${people.length}`}>
    <h2 className="flex items-baseline justify-between border-b border-[var(--color-line-soft)] bg-wash px-3 py-2 font-display text-[15px] font-semibold">{title}<span className="font-sans text-[12.5px] font-normal text-muted">{people.length}</span></h2>
    {people.length ? <ul>{people.map(p => <li key={p.teacher.id} className="border-t border-[var(--color-line-soft)] px-3 py-2 text-[13px] first:border-t-0">{children(p)}</li>)}</ul>
      : <p className="px-3 py-2 text-[12.5px] text-muted">Nobody.</p>}
  </section>;
}
const who = (p: AwayPerson) => <><span className="font-mono font-bold">{p.teacher.shortCode}</span> {p.teacher.fullName}</>;
const classes = (p: AwayPerson) => p.classes.map(c => `${fmtRange(c.entry.startMinutes, c.entry.endMinutes)} ${c.entry.courseCode}${c.covering ? " (covering)" : ""}`).join(" · ");

function OneDay({ day, match, arranged, termName }: { day: AwayDay; match: (p: AwayPerson) => boolean; arranged: Map<number, string>; termName: string }) {
  return <>
    <p className="mb-2 text-[13px]"><b>{shortDay(day.date)} {day.date.slice(0, 4)}</b>{day.closure ? <span className="text-muted"> · {day.closure}</span> : null}</p>
    {day.outsideTerm && <p className="mb-3 rounded-md border border-[var(--color-line)] bg-wash px-3 py-2 text-[13px]">No term schedule for this date ({termName} does not cover it). Leave is still shown.</p>}
    <div className="grid min-w-0 gap-4 lg:grid-cols-3">
      <Column title="On leave" people={day.onLeave.filter(match)}>{p => <>{who(p)}{p.leave?.half ? <span className="ml-1 rounded border border-current px-1 text-[11px] font-bold uppercase text-gold-text">{halfShort(p.leave.half)}</span> : null}
        <span className="block text-[12px] text-muted">{p.leave!.firstDate === p.leave!.lastDate ? "" : `${shortDay(p.leave!.firstDate)} – ${shortDay(p.leave!.lastDate)}`}
          {p.leave?.half && p.classes.length ? ` Teaching ${classes(p)}` : ""}{arranged.get(p.leave!.requestId) ? ` · ${arranged.get(p.leave!.requestId)}` : ""}</span>
        {arranged.has(p.leave!.requestId) && <Link href={`/leave/${p.leave!.requestId}`} className="text-[12px] font-semibold underline">Affected classes</Link>}</>}</Column>
      <Column title="Teaching" people={day.teaching.filter(match)}>{p => <>{who(p)}<span className="block text-[12px] text-muted">{classes(p)}</span></>}</Column>
      <Column title="Free" people={day.free.filter(match)}>{p => who(p)}</Column>
    </div>
  </>;
}

function RangeGrid({ days, match }: { days: AwayDay[]; match: (p: AwayPerson) => boolean }) {
  const seen = new Map<number, AwayPerson>();
  for (const day of days) {
    for (const person of [...day.onLeave, ...day.teaching, ...day.free]) {
      if (!seen.has(person.teacher.id)) seen.set(person.teacher.id, person);
    }
  }
  const people = [...seen.values()].filter(match).sort((a, b) => a.teacher.shortCode.localeCompare(b.teacher.shortCode));
  const tone = { leave: "bg-gold-tint font-bold text-gold-text", half: "bg-[linear-gradient(135deg,var(--color-gold-tint)_50%,white_50%)] font-bold text-gold-text", closed: "bg-wash text-muted", outside: "text-muted", classes: "", free: "" } as const;
  return <>
    <TableRegion label={`Who is away, ${shortDay(days[0].date)} to ${shortDay(days.at(-1)!.date)}`} className="ruled rounded-lg bg-white" maxHeight="70vh">
      <table className="border-separate border-spacing-0 text-[12.5px]">
        <thead><tr><th scope="col" className="sticky left-0 top-0 z-[3] border-b border-[var(--color-line)] bg-wash px-3 py-2 text-left">Teacher</th>
          {days.map(d => <th key={d.date} scope="col" className="sticky top-0 z-[1] whitespace-nowrap border-b border-[var(--color-line)] bg-wash px-2.5 py-2 text-center">{shortDay(d.date)}</th>)}</tr></thead>
        <tbody>{people.map(p => <tr key={p.teacher.id}>
          <th scope="row" className="sticky left-0 z-[2] whitespace-nowrap border-b border-[var(--color-line-soft)] bg-white px-3 py-1.5 text-left font-mono">{p.teacher.shortCode}</th>
          {days.map(d => { const c = awayCell(d, p.teacher.id); return <td key={d.date} className={`relative whitespace-nowrap border-b border-l border-[var(--color-line-soft)] px-2.5 py-1.5 text-center ${tone[c.kind]}`}>
            {c.label}{c.kind === "free" ? <span className="sr-only">Free</span> : c.kind === "classes" ? <span className="sr-only"> classes</span> : null}</td>; })}
        </tr>)}</tbody>
      </table>
    </TableRegion>
    <p className="mt-2 text-[12px] text-muted">Numbers are classes that day. Blank means free all day. “Leave”, “½ Leave” and “Closed” are words, not only colours.</p>
  </>;
}
