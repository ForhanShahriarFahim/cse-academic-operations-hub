import Link from "next/link";
import { addDays, shortDay } from "@/lib/leave";
import { leaveWords, type WeekTone } from "@/lib/leave-calendar";
import type { TeacherWeekView } from "@/lib/leave-data";

const TONE: Record<WeekTone, string> = {
  normal: "", makeup: "bg-pine-tint", closed: "text-muted", cancelled: "text-muted", substitute: "text-muted", covering: "",
};
const TAG: Record<WeekTone, string> = {
  normal: "", makeup: "border-[var(--color-pine)] text-[var(--color-pine)]", closed: "border-[var(--color-line)] text-muted",
  cancelled: "border-[var(--color-clay)] text-[var(--color-clay)]", substitute: "border-[var(--color-pine)] text-[var(--color-pine)]", covering: "border-[var(--color-gold)] text-gold-text",
};
const nav = "inline-flex min-h-11 items-center justify-center rounded-md border border-[var(--color-line)] bg-white px-3 text-[12.5px] font-medium";

/** LEAVE-01B Week panel (D-6): Saturday to Friday with leave, calendar entries and the classes on the schedule for each date. */
export function TeacherWeek({ teacherId, view, today }: { teacherId: number; view: TeacherWeekView; today: string }) {
  const href = (start: string) => `/teachers/${teacherId}?week=${start}#week`;
  return <section id="week" aria-labelledby="week-h" className="ruled mt-4 min-w-0 rounded-lg bg-white p-4">
    <div className="flex min-w-0 flex-wrap items-end justify-between gap-2">
      <div><h2 id="week-h" className="font-display text-[17px] font-semibold">Week of {shortDay(view.start)} {view.start.slice(0, 4)}</h2>
        <p className="text-[12.5px] text-muted">Leave and the classes on the schedule for each date, with cancellations, make-ups and substitutes.</p></div>
      <nav aria-label="Week" className="flex flex-wrap gap-1.5">
        <Link href={href(addDays(view.start, -7))} className={nav}>← Previous week</Link>
        {view.start !== view.thisWeek && <Link href={href(view.thisWeek)} className={`${nav} border-[var(--color-pine)] font-semibold text-[var(--color-pine)]`}>This week</Link>}
        <Link href={href(addDays(view.start, 7))} className={nav}>Next week →</Link>
      </nav>
    </div>
    <ol className="mt-3 grid min-w-0 overflow-hidden rounded-lg border border-[var(--color-line)] lg:grid-cols-7">
      {view.days.map(d => {
        const onLeave = d.leave.some(l => l.status === "approved");
        return <li key={d.date} aria-label={`${d.weekday} ${shortDay(d.date)}`} className="min-w-0 border-b border-[var(--color-line)] last:border-b-0 lg:border-b-0 lg:border-r lg:last:border-r-0">
          <h3 className={`px-2 py-1.5 text-[12.5px] font-bold ${onLeave ? "bg-gold-tint" : "bg-wash"} ${d.date === today ? "shadow-[inset_0_3px_0_var(--color-pine)]" : ""}`}>
            {d.weekday} <span className="font-normal text-muted">{shortDay(d.date).slice(4)}{d.date === today ? " · today" : ""}</span></h3>
          {d.leave.map(l => <p key={l.id} className={`mx-2 mt-1.5 rounded border px-1.5 py-0.5 text-[12px] font-semibold text-gold-text ${l.status === "pending" ? "border-dashed border-[var(--color-gold)] bg-white" : "border-[#e2c99a] bg-gold-tint"}`}>
            {view.canOpen.has(l.id) ? <Link href={`/leave/${l.id}`} className="underline-offset-2 hover:underline">{leaveWords(l)}</Link> : leaveWords(l)}</p>)}
          {d.entries.map(e => <p key={e} className="mx-2 mt-1.5 rounded bg-[#eceae3] px-1.5 py-0.5 text-[11.5px] font-semibold text-muted">{e}</p>)}
          {d.outsideTerm ? <p className="px-2 py-1.5 text-[12px] text-muted">No term schedule for this date</p>
            : d.classes.length ? <ul className="mt-1">{d.classes.map(c => <li key={c.entry.key} className={`border-t border-dotted border-[var(--color-line)] px-2 py-1.5 text-[12px] first:border-t-0 ${TONE[c.tone]}`}>
              <b className="block tabular-nums">{c.time}</b>
              <span className={c.tone === "cancelled" || c.tone === "substitute" || c.tone === "closed" ? "line-through" : ""}>{c.entry.courseCode} · {c.entry.audience}{c.rooms ? ` · ${c.rooms}` : ""}</span>
              {c.label && <span className={`mt-0.5 block w-fit rounded border px-1 text-[10.5px] font-bold uppercase tracking-wide ${TAG[c.tone]}`}>{c.label}</span>}</li>)}</ul>
            : <p className="px-2 py-1.5 text-[12px] text-muted">No classes</p>}
        </li>;
      })}
    </ol>
  </section>;
}
