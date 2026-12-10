import Link from "next/link";
import { ListChecks, Repeat } from "lucide-react";
import { DoneToggle } from "./done-toggle";
import type { ListItem } from "@/lib/tasks-data";
import { ASSIGNEE_STATE_LABELS, assigneeState, dueInline, dueWords, isOverdue } from "@/lib/tasks";

const tag = "mr-1.5 inline-block rounded border px-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] align-[0.1em]";

/** A priority as a word and a mark, never colour alone. Normal shows nothing. */
export function PriorityMark({ priority }: { priority: ListItem["priority"] }) {
  if (priority === "normal") return null;
  return priority === "high"
    ? <span className="mr-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-[var(--color-clay)] align-[0.1em]"><span aria-hidden="true">▲ </span>High</span>
    : <span className="mr-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-muted align-[0.1em]"><span aria-hidden="true">▽ </span>Low</span>;
}

/** One personal task or duty (D-3, D-7). Personal tasks get the Done square; duties open their page. */
export function ItemRow({ item, today, nowMinutes, mode = "open" }: { item: ListItem; today: string; nowMinutes: number; mode?: "open" | "done" }) {
  const done = item.doneAt != null;
  const overdue = !done && isOverdue(item, today, nowMinutes);
  const duty = item.duty;
  const dutyState = duty ? assigneeState(duty.status, item.doneAt) : null;
  const doneWhen = item.doneAt ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(item.doneAt)) : null;
  return <li className="grid min-w-0 grid-cols-[2.75rem_minmax(0,1fr)] items-start gap-x-2 border-t border-dotted border-[var(--color-line)] px-2 py-1.5 first:border-t-0 sm:grid-cols-[2.75rem_minmax(0,1fr)_auto] sm:pr-4">
    {item.kind === "task"
      ? <DoneToggle id={item.id} title={item.title} done={done} />
      : <span aria-hidden="true" className="grid h-11 w-11 place-items-center"><span className={`h-[22px] w-[22px] rounded-[5px] border-2 border-dashed ${done ? "border-[var(--color-pine)] bg-pine-tint" : "border-[var(--color-gold)]"}`} /></span>}
    <div className="min-w-0 py-1.5 text-[13.5px] [overflow-wrap:anywhere]">
      {duty && <span className={`${tag} border-[var(--color-gold)] text-gold-text`}>Duty</span>}
      <PriorityMark priority={item.priority} />
      <Link href={item.href} className={`font-semibold underline-offset-4 hover:underline ${done && mode === "open" ? "text-muted line-through" : ""}`}>{item.title}</Link>
      {item.classState && <span className={`${tag} ml-1.5 border-[var(--color-clay)] text-[var(--color-clay)]`}>{item.classState === "cancelled" ? "Class cancelled" : item.classState === "closed" ? "Class closed" : item.classState === "covered" ? "Class covered" : "Class not on schedule"}</span>}
      <span className="block text-[12.5px] text-muted">
        {[duty ? `from ${duty.from}${duty.fellows ? ` · with ${duty.fellows} other${duty.fellows === 1 ? "" : "s"}` : ""}` : null,
          item.linkLabel,
          item.checklist ? `checklist ${item.checklist.done} of ${item.checklist.total}` : null,
          duty?.changedAt && !done ? "changed since assigned" : null,
        ].filter(Boolean).join(" · ")}
        {item.repeat && <span className="ml-0.5 inline-flex items-center gap-1">{item.linkLabel || item.checklist || duty ? " · " : ""}<Repeat size={11} aria-hidden="true" />{item.repeat}</span>}
      </span>
      {mode === "done" && <span className="block text-[12px] text-ink-2">
        {duty ? (dutyState === "done" ? `${duty.doneBySelf ? "Done" : `Recorded by ${duty.doneByName}`} ${doneWhen}${duty.status !== "open" ? ` · duty ${duty.status}` : ""}` : ASSIGNEE_STATE_LABELS[dutyState!])
          : `Done ${doneWhen}`}
        {duty?.note ? ` · “${duty.note}”` : ""}</span>}
    </div>
    <p className={`col-start-2 pb-1.5 text-[12.5px] font-semibold tabular-nums sm:col-start-3 sm:py-2 sm:text-right ${overdue ? "text-[var(--color-clay)]" : "text-ink-2"}`}>
      {mode === "done" ? null : done ? <span className="text-[var(--color-pine)]">Done</span> : <>{overdue ? `Due ${dueInline(item, today)}` : dueWords(item, today)}</>}
      {mode === "open" && duty && !done && <Link href={`${item.href}#done`} className="ml-2 inline-flex min-h-9 items-center rounded-md border border-[var(--color-pine)] bg-white px-2.5 text-[12.5px] font-semibold text-[var(--color-pine)] sm:ml-0 sm:mt-1 sm:flex sm:w-fit sm:justify-self-end">Mark done</Link>}
    </p>
  </li>;
}

export function ItemList({ items, today, nowMinutes, mode = "open", label }: { items: ListItem[]; today: string; nowMinutes: number; mode?: "open" | "done"; label?: string }) {
  return <ul aria-label={label}>{items.map(item => <ItemRow key={item.key} item={item} today={today} nowMinutes={nowMinutes} mode={mode} />)}</ul>;
}

export function NoItems({ children }: { children: React.ReactNode }) {
  return <p className="flex items-center gap-2 px-4 py-4 text-[13.5px] text-ink-2"><ListChecks size={16} aria-hidden="true" className="text-[var(--color-pine)]" />{children}</p>;
}
