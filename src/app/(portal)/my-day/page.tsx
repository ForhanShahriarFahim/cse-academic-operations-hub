import Link from "next/link";
import { ArrowRight, Plus } from "lucide-react";
import { ItemList } from "@/components/tasks/task-list";
import { PageHeader } from "@/components/ui";
import { loadMyDay, type ActionGroup, type MyDay, type TodayItem, type Tone } from "@/lib/my-day-data";
type MyDayTasks = MyDay["tasks"];
import { fullDay, shortDay } from "@/lib/leave";
import { leaveWords } from "@/lib/leave-calendar";

export const dynamic = "force-dynamic";

const TAG: Record<Tone, string> = {
  pine: "border-[var(--color-pine)] text-[var(--color-pine)]", clay: "border-[var(--color-clay)] text-[var(--color-clay)]",
  gold: "border-[var(--color-gold)] text-gold-text", muted: "border-[var(--color-line)] text-muted",
};
const STATE: Record<TodayItem["state"], string> = {
  not_started: "text-[var(--color-clay)]", draft: "text-gold-text", submitted: "text-[var(--color-pine)]", locked: "text-[var(--color-pine)]", none: "text-muted",
};
const button = "inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-md border border-[var(--color-pine)] bg-white px-3 text-[13px] font-semibold text-[var(--color-pine)]";
const link = "inline-flex min-h-11 items-center gap-1 text-[13px] font-semibold text-[var(--color-pine)] underline underline-offset-4";

function Tag({ tag }: { tag: { label: string; tone: Tone } | null }) {
  return tag ? <span className={`mr-1.5 inline-block rounded border px-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] align-[0.1em] ${TAG[tag.tone]}`}>{tag.label}</span> : null;
}

function Actions({ groups, info, hidden, all }: { groups: ActionGroup[]; info: string[]; hidden: Record<string, number>; all: Set<string> }) {
  const total = groups.reduce((n, g) => n + g.items.length + (hidden[g.id] ?? 0), 0);
  return <section id="actions" aria-labelledby="actions-h" className="min-w-0 scroll-mt-20 overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
    <h2 id="actions-h" className="flex items-center justify-between gap-2 border-b border-[var(--color-line)] bg-sheet px-4 py-2.5 font-display text-[18px] font-semibold">
      Needs your action
      <span className={`inline-grid h-7 min-w-7 place-items-center rounded-full px-2 font-sans text-[13px] font-bold ${total ? "bg-[var(--color-clay)] text-white" : "bg-pine-tint text-[var(--color-pine)]"}`}>
        {total}<span className="sr-only"> {total === 1 ? "action" : "actions"}</span></span>
    </h2>
    {groups.length === 0 ? <p className="px-4 py-3 text-[14px]">Nothing needs your action.</p> : groups.map(g => {
      const count = g.items.length + (hidden[g.id] ?? 0);
      return <section key={g.id} aria-labelledby={`g-${g.id}`} className="border-t border-[var(--color-line-soft)] pb-1 first-of-type:border-t-0">
        <h3 id={`g-${g.id}`} className="mx-4 mt-2.5 text-[12px] font-bold uppercase tracking-[0.06em] text-muted">{g.label} <span className="text-[var(--color-clay)]">{count}</span></h3>
        <ul>{g.items.map(item => <li key={item.key} className="grid min-w-0 gap-x-3 gap-y-1.5 border-t border-dotted border-[var(--color-line)] px-4 py-2 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <div className="min-w-0 text-[13.5px] [overflow-wrap:anywhere]"><strong>{item.title}</strong> <Tag tag={item.tag} />
            <span className="block text-[12.5px] text-muted">{item.detail}</span></div>
          <Link href={item.href} prefetch={false} className={`${button} sm:justify-self-end`} aria-label={`${item.button}: ${item.title}`}>{item.button}</Link>
        </li>)}</ul>
        {hidden[g.id] ? <Link href={`/my-day?all=${[...all, g.id].join(",")}#g-${g.id}`} className={`${link} mx-4`}>Show all {count}</Link> : null}
      </section>;
    })}
    {info.length > 0 && <div role="note" className="border-t border-[var(--color-line)] bg-sheet px-4 py-2.5 text-[13px] text-ink-2">{info.map(line => <p key={line}>{line}</p>)}</div>}
  </section>;
}

function TasksCard({ tasks, today }: { tasks: MyDayTasks; today: string }) {
  const open = tasks.items.filter(i => !i.doneAt).length;
  return <section id="tasks" aria-labelledby="tasks-h" className="min-w-0 scroll-mt-20 overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-[var(--color-line)] bg-sheet px-4 py-2.5">
      <h2 id="tasks-h" className="font-display text-[18px] font-semibold">Tasks</h2>
      <p className="text-[12.5px] text-muted">Overdue and due today{open ? ` · ${open}` : ""}</p>
    </div>
    {tasks.items.length === 0 ? <p className="px-4 py-3 text-[13.5px]">Nothing due today.</p>
      : <ItemList items={tasks.items} today={today} nowMinutes={tasks.nowMinutes} label="Tasks overdue and due today" />}
    <p className="flex flex-wrap gap-x-5 border-t border-[var(--color-line)] bg-sheet px-4">
      <Link href="/tasks" className={link}>All tasks{tasks.open ? ` (${tasks.open})` : ""} <ArrowRight size={13} aria-hidden="true" /></Link>
      <Link href="/tasks/new" className={link}><Plus size={13} aria-hidden="true" />Add task</Link>
    </p>
  </section>;
}

export default async function MyDayPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = (await searchParams).all;
  const all = new Set((typeof raw === "string" ? raw : "").split(",").filter(id => /^[a-z-]{1,20}$/.test(id)));
  const view = await loadMyDay(all);
  const day = view.day;
  return <div className="min-w-0">
    <PageHeader context={`${view.termName} · ${view.who}`} title="My day"
      actions={<p className="text-[13px] text-muted sm:text-right"><strong className="block font-display text-[17px] text-[var(--color-ink)]">{fullDay(view.today).replace(/ \d{4}$/, "")}</strong>Dhaka · as of {view.time}</p>} />
    {day && <nav aria-label="On this page" className="mb-3 flex gap-2 lg:hidden">
      {[["#actions", "Actions"], ["#tasks", "Tasks"], ["#today", "Today"], ["#next", "Next 7"]].map(([href, label]) =>
        <a key={href} href={href} className="inline-flex min-h-11 flex-1 items-center justify-center rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px] font-semibold">{label}</a>)}
    </nav>}
    <div className={day ? "grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] xl:items-start" : "max-w-3xl"}>
      <div className="min-w-0 space-y-4">
        <Actions groups={view.groups} info={view.info} hidden={view.hidden} all={all} />
        <TasksCard tasks={view.tasks} today={view.today} />
        {!day ? <p role="note" className="ruled rounded-lg bg-white p-4 text-[13.5px]">
          Your account is not linked to a teacher record, so no classes are shown. An administrator can link it in People &amp; access.
        </p> : <section id="today" aria-labelledby="today-h" className="min-w-0 scroll-mt-20 overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-[var(--color-line)] bg-sheet px-4 py-2.5">
            <h2 id="today-h" className="font-display text-[18px] font-semibold">Today</h2>
            <p className="text-[12.5px] text-muted">{day.published ? "From the published routine" : "From the working draft"}, with the calendar and class changes</p>
          </div>
          {day.calendar.map(e => <p key={e} role="status" className="mx-4 mt-3 border-l-4 border-[var(--color-pine)] bg-wash px-3 py-2 text-[13px] font-semibold">{e}</p>)}
          {day.leave.map(l => <p key={l} role="status" className="mx-4 mt-3 border-l-4 border-[var(--color-gold)] bg-gold-tint px-3 py-2 text-[13px] font-semibold">{l}</p>)}
          {day.outsideTerm ? <p className="px-4 py-3 text-[13.5px]">Today is outside the {view.termName} term.</p>
            : day.items.length === 0 ? <p className="px-4 py-3 text-[13.5px]">No classes for you today.</p>
            : <ol>{day.items.map(item => <li key={item.key} className={`grid min-w-0 grid-cols-[4.6rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-t border-[var(--color-line-soft)] px-4 py-2.5 first:border-t-0 sm:grid-cols-[5.6rem_minmax(0,1fr)_auto] sm:items-start
              ${item.marker === "now" ? "bg-pine-tint shadow-[inset_4px_0_0_var(--color-pine)]" : item.tone === "cancelled" ? "bg-clay-tint" : item.tone === "covered" ? "bg-wash" : ""}`}>
              <p className="text-[13.5px] font-bold tabular-nums leading-tight">{item.time.split("–")[0]}<span className="block text-[12px] font-normal text-muted">to {item.time.split("–")[1]}</span></p>
              <div className="min-w-0 text-[13.5px] [overflow-wrap:anywhere]">
                <Tag tag={item.tag} /><strong className={item.tone === "cancelled" ? "text-muted line-through" : ""}>{item.course}</strong>
                {item.marker && <span className={`ml-1.5 inline-block rounded px-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] ${item.marker === "now" ? "bg-[var(--color-pine)] text-white" : "border border-[var(--color-pine)] text-[var(--color-pine)]"}`}>{item.marker === "now" ? "Now" : "Next"}</span>}
                <span className="block text-[12.5px] text-muted">{item.detail}</span>
                {item.stateLabel && <span className={`block text-[12.5px] font-bold ${STATE[item.state]}`}>{item.stateLabel}</span>}
                {item.tasks.map(t => <Link key={t.id} href={`/tasks/${t.id}`} className={`mt-1 block w-fit border-l-[3px] border-[var(--color-gold)] bg-gold-tint px-2 py-0.5 text-[12.5px] ${t.done ? "text-muted line-through" : "text-gold-text"}`}>
                  <span className="font-semibold">Task:</span> {t.title}{t.done ? <span className="sr-only"> (done)</span> : null}</Link>)}
              </div>
              {item.href && <Link href={item.href} prefetch={false} aria-label={`${item.button} for ${item.course} at ${item.time}`}
                className={`${button} col-span-2 sm:col-span-1 ${item.marker === "now" ? "!bg-[var(--color-pine)] !text-white" : ""}`}>{item.button}</Link>}
            </li>)}</ol>}
        </section>}
      </div>
      {day && <section id="next" aria-labelledby="next-h" className="min-w-0 scroll-mt-20 overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-[var(--color-line)] bg-sheet px-4 py-2.5">
          <h2 id="next-h" className="font-display text-[18px] font-semibold">Next 7 days</h2>
          <p className="text-[12.5px] text-muted">{shortDay(day.upcoming[0].date)} – {shortDay(day.upcoming.at(-1)!.date)}</p>
        </div>
        <ol>{day.upcoming.map(d => {
          const holiday = d.entries.length > 0 && d.classes.every(c => c.tone === "closed");
          const away = d.leave.some(l => l.status === "approved");
          return <li key={d.date} className={`grid min-w-0 gap-x-3 gap-y-1 border-t border-[var(--color-line-soft)] px-4 py-2 text-[13px] first:border-t-0 sm:grid-cols-[6rem_minmax(0,1fr)] ${away ? "bg-gold-tint" : holiday ? "bg-wash" : ""}`}>
            <h3 className="font-bold leading-tight">{d.weekday} {shortDay(d.date).slice(4)}</h3>
            <ul className="min-w-0 space-y-0.5 [overflow-wrap:anywhere]">
              {d.leave.map(l => <li key={`l${l.id}`} className="font-semibold text-gold-text">{leaveWords(l)}</li>)}
              {d.entries.map(e => <li key={e}><span className={`mr-1.5 inline-block rounded border px-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] ${TAG.muted}`}>Calendar</span>{e}</li>)}
              {d.outsideTerm ? <li className="text-muted">No term schedule for this date</li>
                : d.classes.length ? d.classes.map(c => <li key={c.entry.key}>
                  {c.label && <Tag tag={{ label: c.tone === "cancelled" ? "Cancelled" : c.tone === "closed" ? "Closed" : c.tone === "substitute" ? "Covered" : c.tone === "covering" ? "Covering" : "Make-up",
                    tone: c.tone === "cancelled" ? "clay" : c.tone === "closed" || c.tone === "substitute" ? "muted" : "pine" }} />}
                  <span className="font-semibold tabular-nums">{c.time.split("–")[0].trim()}</span> {c.entry.courseCode}{c.rooms ? ` · ${c.rooms}` : ""}
                  {c.label && <span className="text-muted"> · {c.label}</span>}</li>)
                : <li className="text-muted">No classes</li>}
              {(day.due[d.date] ?? []).map(t => <li key={t.key}><span className={`mr-1.5 inline-block rounded border px-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] ${t.duty ? TAG.gold : TAG.muted}`}>{t.duty ? "Duty due" : "Due"}</span>
                <Link href={t.href} className="underline-offset-4 hover:underline">{t.title}</Link></li>)}
            </ul>
          </li>;
        })}</ol>
        <p className="flex flex-wrap gap-x-5 border-t border-[var(--color-line)] bg-sheet px-4">
          <Link href="/my-routine" className={link}>My routine <ArrowRight size={13} aria-hidden="true" /></Link>
          <Link href={`/teachers/${day.teacherId}#week`} className={link}>Week view <ArrowRight size={13} aria-hidden="true" /></Link>
        </p>
      </section>}
    </div>
  </div>;
}
