import Link from "next/link";
import { Plus, Search } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { ItemList, NoItems } from "@/components/tasks/task-list";
import { requireActor } from "@/lib/auth";
import { loadMyItems, type ListItem } from "@/lib/tasks-data";
import { DONE_PAGE, SECTION_LABELS, byLink, matchesSearch, nextClassOf, upcomingSections } from "@/lib/tasks";
import { clock, shortDate } from "@/lib/class-changes";

export const dynamic = "force-dynamic";

const VIEWS = [["upcoming", "Upcoming"], ["course", "By course"], ["done", "Done"]] as const;
type View = typeof VIEWS[number][0];
const one = (v: string | string[] | undefined) => typeof v === "string" ? v : "";
const monthWords = (m: string) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
const dhakaMonth = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit" }).format(new Date(iso));

/** TASK-01B Tasks: personal tasks and assigned duties in Upcoming, By course and Done (D-3, D-4, D-7). */
export default async function TasksPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const view: View = VIEWS.some(([v]) => v === one(query.view)) ? one(query.view) as View : "upcoming";
  const q = one(query.q).slice(0, 80);
  const actor = await requireActor();
  const { tc, open, done, doneToday } = await loadMyItems(actor, view === "done");
  const { today, nowMinutes } = tc;
  const href = (params: Record<string, string>) => { const p = new URLSearchParams({ ...(view !== "upcoming" ? { view } : {}), ...(q ? { q } : {}), ...params }); for (const [k, v] of [...p]) if (!v) p.delete(k); const s = p.toString(); return `/tasks${s ? `?${s}` : ""}`; };
  const search = (items: ListItem[]) => items.filter(i => matchesSearch(i.title, q));
  const openCount = open.length;

  let body: React.ReactNode;
  if (view === "upcoming") {
    const sections = upcomingSections(search([...open, ...doneToday]), today, nowMinutes);
    body = sections.length === 0 ? <NoItems>{q ? `Nothing matches “${q}”.` : "Nothing to do. Add a task, or wait for a duty to be assigned."}</NoItems>
      : sections.map(s => <section key={s.section} aria-labelledby={`s-${s.section}`}>
        <h2 id={`s-${s.section}`} className={`border-t border-[var(--color-line-soft)] px-4 pb-0.5 pt-2.5 text-[11.5px] font-bold uppercase tracking-[0.06em] first:border-t-0 ${s.section === "overdue" ? "text-[var(--color-clay)]" : "text-muted"}`}>
          {SECTION_LABELS[s.section]} <span className="font-semibold">· {s.items.filter(i => !i.doneAt).length}</span></h2>
        <ItemList items={s.items} today={today} nowMinutes={nowMinutes} label={SECTION_LABELS[s.section]} />
      </section>);
  } else if (view === "course") {
    const groups = byLink(search(open), tc.courses.map(c => c.id), tc.batches.map(b => b.id));
    body = groups.length === 0 ? <NoItems>{q ? `Nothing matches “${q}”.` : "Nothing open."}</NoItems> : groups.map(g => {
      const next = g.groupId != null && tc.teacherId != null ? nextClassOf(tc.ctx, tc.teacherId, g.groupId, { date: today, minutes: nowMinutes }) : null;
      const courseLabel = g.items.find(i => i.linkLabel && !i.linkLabel.startsWith("Class"))?.linkLabel;
      const title = g.groupId != null ? courseLabel ?? tc.groupLabel(g.groupId) : g.batchId != null ? `Batch ${tc.batchLabel(g.batchId)}` : "Not linked";
      return <section key={g.key} aria-labelledby={`c-${g.key}`}>
        <h2 id={`c-${g.key}`} className="border-t border-[var(--color-line-soft)] bg-wash px-4 py-2 text-[13px] font-bold first:border-t-0">{title}
          {next && <span className="ml-1 font-normal text-muted"> · next class {next.date === today ? "today" : shortDate(next.date)} {clock(next.minutes)}</span>}</h2>
        <ItemList items={g.items} today={today} nowMinutes={nowMinutes} label={title} />
      </section>;
    });
  } else {
    const months = [...new Set(done.map(i => dhakaMonth(i.doneAt ?? i.updatedAt)))].sort().reverse();
    const month = months.includes(one(query.month)) ? one(query.month) : "";
    const courseKeys: [string, string][] = [...new Map<string, string>(done.flatMap((i): [string, string][] => i.groupId != null
      ? [[`g${i.groupId}`, i.linkLabel?.startsWith("Class") ? tc.groupLabel(i.groupId) : i.linkLabel ?? ""]] : i.batchId != null ? [[`b${i.batchId}`, i.linkLabel ?? ""]] : [])).entries()];
    const course = courseKeys.some(([k]) => k === one(query.course)) || one(query.course) === "none" ? one(query.course) : "";
    const filtered = search(done).filter(i => (!month || dhakaMonth(i.doneAt ?? i.updatedAt) === month)
      && (!course || (course === "none" ? i.groupId == null && i.batchId == null : course === (i.groupId != null ? `g${i.groupId}` : `b${i.batchId}`))));
    const pages = Math.max(1, Math.ceil(filtered.length / DONE_PAGE));
    const page = Math.min(pages, Math.max(1, Number(one(query.page)) || 1));
    const shown = filtered.slice((page - 1) * DONE_PAGE, page * DONE_PAGE);
    body = <>
      <form className="flex flex-wrap items-end gap-3 border-b border-[var(--color-line-soft)] bg-wash px-4 py-2.5" action="/tasks">
        <input type="hidden" name="view" value="done" />{q && <input type="hidden" name="q" value={q} />}
        <label className="text-[12.5px] font-semibold">Month<select name="month" defaultValue={month} className="mt-1 block min-h-11 rounded-md border border-[#818f83] bg-white px-2 text-[13px] font-normal">
          <option value="">All months</option>{months.map(m => <option key={m} value={m}>{monthWords(m)}</option>)}</select></label>
        <label className="min-w-0 text-[12.5px] font-semibold">Course<select name="course" defaultValue={course} className="mt-1 block min-h-11 max-w-full rounded-md border border-[#818f83] bg-white px-2 text-[13px] font-normal">
          <option value="">All courses</option>{courseKeys.map(([k, label]) => <option key={k} value={k}>{label}</option>)}<option value="none">Not linked</option></select></label>
        <button className="min-h-11 rounded-md border border-[var(--color-pine)] bg-white px-3 text-[13px] font-semibold text-[var(--color-pine)]">Show</button>
      </form>
      {shown.length === 0 ? <NoItems>{done.length ? "Nothing done matches these filters." : "Nothing done yet. Done tasks and duties are kept here."}</NoItems>
        : <ItemList items={shown} today={today} nowMinutes={nowMinutes} mode="done" label="Done" />}
      {pages > 1 && <nav aria-label="Done pages" className="flex flex-wrap items-center gap-3 border-t border-[var(--color-line)] bg-wash px-4 py-2 text-[13px]">
        <span>Page {page} of {pages}</span>
        {page > 1 && <Link href={href({ view: "done", month, course, page: String(page - 1) })} className="inline-flex min-h-11 items-center font-semibold text-[var(--color-pine)] underline underline-offset-4">Newer</Link>}
        {page < pages && <Link href={href({ view: "done", month, course, page: String(page + 1) })} className="inline-flex min-h-11 items-center font-semibold text-[var(--color-pine)] underline underline-offset-4">Older</Link>}
      </nav>}
    </>;
  }

  return <div className="min-w-0">
    <PageHeader context={`${tc.data.term.name} · ${actor.displayName}`} title="Tasks"
      description="Your own tasks are private to you. Duties are assigned by the head or a coordinator, who can see whether you have done them."
      actions={<Link href="/tasks/new" className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white"><Plus size={15} aria-hidden="true" />Add task</Link>} />
    <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--color-line)]">
      <nav aria-label="Views" className="flex gap-1">
        {VIEWS.map(([v, label]) => <Link key={v} href={v === "upcoming" ? `/tasks${q ? `?q=${encodeURIComponent(q)}` : ""}` : `/tasks?view=${v}${q ? `&q=${encodeURIComponent(q)}` : ""}`} aria-current={v === view ? "page" : undefined}
          className={`-mb-px inline-flex min-h-11 items-center rounded-t-md border px-3.5 text-[13.5px] font-semibold ${v === view ? "border-[var(--color-line)] border-b-white bg-white text-[var(--color-ink)] shadow-[inset_0_3px_0_var(--color-pine)]" : "border-transparent text-muted hover:text-[var(--color-ink)]"}`}>
          {label}{v === "upcoming" && openCount ? <span className="ml-1.5 text-[12px] font-bold text-muted">{openCount}</span> : null}</Link>)}
      </nav>
      <form role="search" action="/tasks" className="mb-1.5 flex min-w-0 items-center gap-1.5">
        {view !== "upcoming" && <input type="hidden" name="view" value={view} />}
        <label className="sr-only" htmlFor="task-search">Search titles</label>
        <input id="task-search" name="q" type="search" defaultValue={q} placeholder="Search titles" className="min-h-11 w-full min-w-0 rounded-md border border-[#818f83] bg-white px-2.5 text-[13.5px] sm:w-56" />
        <button aria-label="Search" className="grid h-11 w-11 shrink-0 place-items-center rounded-md border border-[var(--color-line)] bg-white"><Search size={15} aria-hidden="true" /></button>
      </form>
    </div>
    <div className="overflow-hidden rounded-b-lg border border-t-0 border-[var(--color-line)] bg-white">{body}</div>
    <p className="mt-2 text-[12px] text-muted">Times are Dhaka time. A task with only a date is due all that day.</p>
  </div>;
}
