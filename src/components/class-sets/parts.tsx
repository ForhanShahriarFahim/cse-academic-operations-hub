"use client";

/** The pieces shared by the two pages that place several classes at once (RUT-06A, RUT-06B). */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition, type ReactNode } from "react";
import { buttonClass, inputClass } from "@/components/account/styles";
import { Notice } from "@/components/ui";
import type { ActionResult } from "@/lib/action-result";
import type { ClassSet } from "@/lib/class-set-store";
import { DAY_NAMES, fmtRange } from "@/lib/time";

export const classes = (count: number) => `${count} class${count === 1 ? "" : "es"}`;
export const sectionHeading = "font-display text-[20px] font-semibold tracking-tight";
const savedAt = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso));

export interface ClassRow { day: number; start: number; end: number; course: string; audience: string; teachers: string; rooms: string }

/** Saving replaces the list, so the focus moves here instead of staying on a removed button. */
export function SetResult({ result, reloadLabel, onClear }: { result: ActionResult | null; reloadLabel: string; onClear: () => void }) {
  const router = useRouter(), ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (result) ref.current?.focus(); }, [result]);
  return <div ref={ref} tabIndex={-1} className="outline-none">
    {result && <Notice className="mb-4" tone={result.ok ? "success" : "error"}>
      <p>{result.message}</p>
      {!result.ok && result.issues && <ul className="mt-1 list-disc pl-5">{result.issues.map((issue, index) => <li key={index}>{issue.detail}</li>)}</ul>}
      {result.outcome?.kind === "stale" && <button type="button" className={`${buttonClass.small} mt-2`} onClick={() => { onClear(); router.refresh(); }}>{reloadLabel}</button>}
    </Notice>}
  </div>;
}

/** The newest set and its Undo. */
export function LatestSet({ set, title, rest, undoLabel, name, onUndo }: { set: ClassSet; title: string; rest: string; undoLabel: string; name: string; onUndo: () => Promise<void> }) {
  const [undoing, startUndo] = useTransition();
  return <section aria-labelledby="latest-set" className="mb-6 border-l-[3px] border-[var(--color-pine)] bg-[var(--color-pine-tint)] px-4 py-3 text-sm">
    <h2 id="latest-set" className="font-semibold">{title}</h2>
    <p>By {set.actor}, {savedAt(set.at)}. {rest}</p>
    <div className="mt-2 flex flex-wrap items-center gap-3">
      <Link className="font-semibold underline" href="/routine">Open the Routine builder</Link>
      {set.undoNote === null && <button type="button" className={buttonClass.small} disabled={undoing} onClick={() => startUndo(onUndo)}>{undoing ? "Undoing…" : undoLabel}</button>}
    </div>
    <p className="mt-2 text-[12.5px] text-muted">{set.undoNote === null ? "You can undo it until one of these classes is changed or used for attendance." : `This ${name} can no longer be undone as a whole. ${set.undoNote}`}</p>
  </section>;
}

export function Tallies({ items }: { items: Array<[number, string]> }) {
  return <dl aria-label="Summary" className="mb-7 grid grid-cols-3 gap-x-4 gap-y-3 border-y border-line py-3 sm:grid-cols-4">
    {items.map(([value, label]) => <div key={label} className="flex flex-col-reverse justify-end"><dt className="text-[13px] text-muted">{label}</dt><dd className="font-display text-[26px] font-semibold leading-tight tabular-nums">{value}</dd></div>)}
  </dl>;
}

export const Mark = ({ children }: { children: ReactNode }) => <span className="ml-1.5 inline-block rounded-sm bg-[var(--color-gold-tint)] px-1.5 text-[12px] text-gold-text">{children}</span>;

export function ClassOption({ row, checked, disabled, onChange, timeMark, teacherMark }: { row: ClassRow; checked: boolean; disabled: boolean; onChange: (on: boolean) => void; timeMark?: string; teacherMark?: string }) {
  return <li className="border-t border-[var(--color-line-soft)] first:border-t-0">
    <label className="flex cursor-pointer gap-3 py-2 text-[13.5px]">
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-pine)]" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span className="flex min-w-0 flex-1 flex-wrap gap-x-3 sm:grid sm:grid-cols-[10.5rem_6rem_minmax(0,1.2fr)_minmax(0,1fr)_6.5rem]">
        <span className="tabular-nums">{fmtRange(row.start, row.end)}{timeMark && <Mark>{timeMark}</Mark>}</span>
        <strong>{row.course}</strong>
        <span aria-hidden="true" className="basis-full sm:hidden" />
        <span className="min-w-0 break-words">{row.audience}</span>
        <span className="min-w-0">{row.teachers}{teacherMark && <Mark>{teacherMark}</Mark>}</span>
        <span>{row.rooms}</span>
      </span>
    </label>
  </li>;
}

/** Rows by day, each day with one button for all of its ticks. */
export function ClassesByDay<T extends string | number>({ rows, selected, disabled, onPick, option }: { rows: Array<{ id: T; day: number }>; selected: ReadonlySet<T>; disabled: boolean; onPick: (ids: T[], on: boolean) => void; option: (id: T) => ReactNode }) {
  return [...new Set(rows.map((row) => row.day))].sort((a, b) => a - b).map((day) => {
    const ids = rows.filter((row) => row.day === day).map((row) => row.id), all = ids.every((id) => selected.has(id));
    return <section key={day} aria-labelledby={`day-${day}`} className="mt-5">
      <div className="flex items-center justify-between gap-3 border-b-2 border-[var(--color-pine)] pb-1.5">
        <h3 id={`day-${day}`} className="font-semibold">{DAY_NAMES[day]} <span className="font-normal text-muted">· {classes(ids.length)}</span></h3>
        <button type="button" className={buttonClass.small} disabled={disabled} onClick={() => onPick(ids, !all)}>{all ? "Untick" : "Tick"} all of {DAY_NAMES[day]}</button>
      </div>
      <ul>{ids.map(option)}</ul>
    </section>;
  });
}

export function LeftOut({ title, items, children }: { title: string; items: Array<{ key: string | number; course: string; text: string; detail: string }>; children?: ReactNode }) {
  return <details className="border-t border-line py-2.5 text-sm">
    <summary className="cursor-pointer font-semibold">{title}</summary>
    <ul className="mt-2 space-y-1.5">{items.map((item) => <li key={item.key}><strong>{item.course}</strong> · {item.text}<span className="block text-muted">{item.detail}</span></li>)}</ul>
    {children && <p className="mt-2">{children}</p>}
  </details>;
}

export function SaveSet({ title, note, button, busy, pending, disabled, reason, onReason }: { title: string; note: string; button: string; busy: string; pending: boolean; disabled: boolean; reason: string; onReason: (value: string) => void }) {
  return <section aria-labelledby="save-set" className="ruled rounded-lg p-4">
    <h2 id="save-set" aria-live="polite" className={sectionHeading}>{title}</h2>
    <p className="mt-1 text-sm text-muted">{note}</p>
    <label htmlFor="save-reason" className="mt-3 block text-sm font-semibold">Reason</label>
    <textarea id="save-reason" rows={2} required maxLength={300} value={reason} onChange={(event) => onReason(event.target.value)} className={`${inputClass} py-2`} />
    <button className={`${buttonClass.primary} mt-3`} disabled={pending || disabled}>{pending ? busy : button}</button>
  </section>;
}
