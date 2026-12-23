"use client";

/** RUT-06A: choose which of an earlier term's classes to copy, save them together, undo them together. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { buttonClass, inputClass } from "@/components/account/styles";
import { useTermActions } from "@/components/term-write-context";
import { Notice } from "@/components/ui";
import type { ActionResult } from "@/lib/action-result";
import { selectionProblems, SKIP_REASONS, type SkipReason } from "@/lib/routine-carry";
import type { CarryCopy, CarryReview, CarryRow } from "@/lib/routine-carry-store";
import { DAY_NAMES, fmtRange } from "@/lib/time";

const classes = (count: number) => `${count} class${count === 1 ? "" : "es"}`;
const copiedAt = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso));
const heading = "font-display text-[20px] font-semibold tracking-tight";

interface Props {
  termId: number; termName: string; sourceId: number; sourceName: string;
  review: CarryReview; copy: (CarryCopy & { undoNote: string | null }) | null;
}

export function CarryWorkspace(props: Props) {
  const { review, copy, sourceName, termName } = props;
  const { undoCarryAction } = useTermActions();
  const router = useRouter();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [undoing, startUndo] = useTransition();
  const resultRef = useRef<HTMLDivElement>(null);
  // Saving replaces the list, so move to the outcome instead of leaving the focus on a removed button.
  useEffect(() => { if (result) resultRef.current?.focus(); }, [result]);

  return <>
    <div ref={resultRef} tabIndex={-1} className="outline-none">
      {result && <Notice className="mb-4" tone={result.ok ? "success" : "error"}>
        <p>{result.message}</p>
        {!result.ok && result.issues && <ul className="mt-1 list-disc pl-5">{result.issues.map((issue, index) => <li key={index}>{issue.detail}</li>)}</ul>}
        {result.outcome?.kind === "stale" && <button type="button" className={`${buttonClass.small} mt-2`} onClick={() => { setResult(null); router.refresh(); }}>Reload review</button>}
      </Notice>}
    </div>

    {copy && <section aria-labelledby="carry-last" className="mb-6 border-l-[3px] border-[var(--color-pine)] bg-[var(--color-pine-tint)] px-4 py-3 text-sm">
      <h2 id="carry-last" className="font-semibold">{classes(copy.count)} copied from {copy.source}</h2>
      <p>By {copy.actor}, {copiedAt(copy.at)}. {review.rows.length ? `${review.rows.length} of ${sourceName}'s classes ${review.rows.length === 1 ? "is" : "are"} not in this routine yet.` : `All of ${sourceName}'s classes are in this routine.`}</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Link className="font-semibold underline" href="/routine">Open the Routine builder</Link>
        {copy.undoable && <button type="button" className={buttonClass.small} disabled={undoing} onClick={() => startUndo(async () => setResult(await undoCarryAction(copy.id)))}>{undoing ? "Undoing…" : "Undo this copy"}</button>}
      </div>
      <p className="mt-2 text-[12.5px] text-muted">{copy.undoable ? "You can undo it until one of these classes is changed or used for attendance." : `This copy can no longer be undone as a whole. ${copy.undoNote}`}</p>
    </section>}

    <CarryForm key={review.fingerprint} {...props} termName={termName} onResult={setResult} />
  </>;
}

function CarryForm({ termId, termName, sourceId, sourceName, review, onResult }: Props & { onResult: (result: ActionResult | null) => void }) {
  const { carryClassTimesAction } = useTermActions();
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set(review.ready));
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const rows = new Map(review.rows.map((row) => [row.id, row]));
  const problems = selectionProblems(selected, review.choices, (id) => `${rows.get(id)!.course} (${rows.get(id)!.audience})`);
  const undecided = review.choices.reduce((sum, choice) => sum + choice.ids.length, 0) + review.blocked.length;
  const days = [...new Set(review.ready.map((id) => rows.get(id)!.day))].sort((a, b) => a - b);
  const reasons = [...new Set(review.skipped.map((item) => item.reason))];
  const pick = (ids: number[], on: boolean) => setSelected((before) => { const next = new Set(before); for (const id of ids) { if (on) next.add(id); else next.delete(id); } return next; });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (problems.length) { onResult({ ok: false, message: "Some of the ticked classes clash. Untick one of each pair before copying.", issues: problems.map((detail) => ({ severity: "blocker", title: "Clash", detail })) }); return; }
    start(async () => onResult(await carryClassTimesAction({ sourceTermId: sourceId, fingerprint: review.fingerprint, reason, classIds: [...selected] })));
  }

  const option = (id: number) => <ClassOption key={id} row={rows.get(id)!} checked={selected.has(id)} disabled={pending} onChange={(on) => pick([id], on)} />;

  return <form onSubmit={submit} className="min-w-0">
    <dl aria-label="Summary" className="mb-7 grid grid-cols-3 gap-x-4 gap-y-3 border-y border-line py-3 sm:grid-cols-4">
      <Tally value={review.ready.length} label="ready to copy" />
      <Tally value={undecided} label="need your choice" />
      <Tally value={review.skipped.length} label="not copied" />
      {review.present > 0 && <Tally value={review.present} label="already here" />}
    </dl>

    {undecided > 0 && <section aria-labelledby="carry-choice" className="mb-8">
      <h2 id="carry-choice" className={heading}>Needs your choice</h2>
      <p className="mb-3 max-w-[70ch] text-sm">These classes clash, or their room or time does not suit them now. Tick one of a pair, or leave them and place them in the <Link className="underline" href="/routine">Routine builder</Link>.</p>
      {review.choices.map((choice) => <fieldset key={choice.ids[0]} className="mb-3 min-w-0 rounded border border-line border-l-[3px] border-l-gold bg-sheet px-4 py-2.5">
        <legend className="float-left mb-1 w-full text-sm font-semibold">
          {[...choice.clashes.map((clash) => clash.text), ...choice.limits.map((limit) => `${limit.course} needs only ${limit.max} more ${limit.max === 1 ? "class" : "classes"} each week`)]
            .map((text, index) => <span key={index} className="block">{text}</span>)}
        </legend>
        <ul className="clear-both">{choice.ids.map(option)}</ul>
        <p aria-live="polite" className="text-sm font-semibold text-[var(--color-clay)]">{selectionProblems(selected, [choice], (id) => rows.get(id)!.course).length > 0 ? "These cannot all be copied. Untick one." : ""}</p>
      </fieldset>)}
      {review.blocked.length > 0 && <ul className="space-y-3">{review.blocked.map((item) => { const row = rows.get(item.id)!; return <li key={item.id} className="rounded border border-line border-l-[3px] border-l-gold bg-sheet px-4 py-2.5 text-sm">
        <p><strong>{row.course}</strong> · {row.audience} · {row.teachers} · {row.rooms}</p>
        <p>{DAY_NAMES[row.day]} {fmtRange(row.start, row.end)}. It cannot be copied:</p>
        <ul className="list-disc pl-5">{item.reasons.map((text) => <li key={text}>{text}</li>)}</ul>
      </li>; })}</ul>}
    </section>}

    <section aria-labelledby="carry-ready" className="mb-8">
      <h2 id="carry-ready" className={heading}>Ready to copy</h2>
      {review.ready.length === 0
        ? <p className="text-sm">{review.present > 0 && !undecided ? "Every class that can be copied is already in this routine." : "No class is ready to copy."}</p>
        : <p className="text-sm">No clash with each other or with classes already placed. Untick any class that will change.</p>}
      {days.map((day) => { const ids = review.ready.filter((id) => rows.get(id)!.day === day), all = ids.every((id) => selected.has(id)); return <section key={day} aria-labelledby={`carry-day-${day}`} className="mt-5">
        <div className="flex items-center justify-between gap-3 border-b-2 border-[var(--color-pine)] pb-1.5">
          <h3 id={`carry-day-${day}`} className="font-semibold">{DAY_NAMES[day]} <span className="font-normal text-muted">· {classes(ids.length)}</span></h3>
          <button type="button" className={buttonClass.small} disabled={pending} onClick={() => pick(ids, !all)}>{all ? "Untick" : "Tick"} all of {DAY_NAMES[day]}</button>
        </div>
        <ul>{ids.map(option)}</ul>
      </section>; })}
    </section>

    {reasons.length > 0 && <section aria-labelledby="carry-skipped" className="mb-8">
      <h2 id="carry-skipped" className={heading}>Not copied</h2>
      {reasons.map((reason) => <Skipped key={reason} reason={reason} items={review.skipped.filter((item) => item.reason === reason).map((item) => ({ row: rows.get(item.id)!, detail: item.detail }))}>
        {reason === "group" && <Link className="underline" href={`/terms/${termId}/groups/start?source=${sourceId}`}>Review class groups</Link>}
      </Skipped>)}
    </section>}

    {(review.ready.length > 0 || review.choices.length > 0) && <section aria-labelledby="carry-save" className="ruled rounded-lg p-4">
      <h2 id="carry-save" aria-live="polite" className={heading}>Copy {classes(selected.size)} into {termName}</h2>
      <p className="mt-1 text-sm text-muted">{sourceName} is not changed. The copied classes are a draft; nothing is published.</p>
      <label htmlFor="carry-reason" className="mt-3 block text-sm font-semibold">Reason</label>
      <textarea id="carry-reason" rows={2} required maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} className={`${inputClass} py-2`} />
      <button className={`${buttonClass.primary} mt-3`} disabled={pending || selected.size === 0}>{pending ? "Copying…" : `Copy ${classes(selected.size)}`}</button>
    </section>}
  </form>;
}

function Tally({ value, label }: { value: number; label: string }) {
  return <div className="flex flex-col-reverse justify-end"><dt className="text-[13px] text-muted">{label}</dt><dd className="font-display text-[26px] font-semibold leading-tight tabular-nums">{value}</dd></div>;
}

function ClassOption({ row, checked, disabled, onChange }: { row: CarryRow; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return <li className="border-t border-[var(--color-line-soft)] first:border-t-0">
    <label className="flex cursor-pointer gap-3 py-2 text-[13.5px]">
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-pine)]" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span className="flex min-w-0 flex-1 flex-wrap gap-x-3 sm:grid sm:grid-cols-[10.5rem_6rem_minmax(0,1.2fr)_minmax(0,1fr)_6.5rem]">
        <span className="tabular-nums">{fmtRange(row.start, row.end)}</span>
        <strong className="basis-[5.5rem] grow sm:grow-0">{row.course}</strong>
        <span className="min-w-0 break-words">{row.audience}</span>
        <span className="min-w-0">{row.teachers}{row.previousTeachers !== null && <span className="ml-1.5 inline-block rounded-sm bg-[var(--color-gold-tint)] px-1.5 text-[12px] text-gold-text">Teacher changed, was {row.previousTeachers}</span>}</span>
        <span>{row.rooms}</span>
      </span>
    </label>
  </li>;
}

function Skipped({ reason, items, children }: { reason: SkipReason; items: Array<{ row: CarryRow; detail: string }>; children: ReactNode }) {
  return <details className="border-t border-line py-2.5 text-sm">
    <summary className="cursor-pointer font-semibold">{SKIP_REASONS[reason]} · {classes(items.length)}</summary>
    <ul className="mt-2 space-y-1.5">{items.map(({ row, detail }) => <li key={row.id}><strong>{row.course}</strong> · {row.audience} · {DAY_NAMES[row.day]} {fmtRange(row.start, row.end)}<span className="block text-muted">{detail}</span></li>)}</ul>
    {children && <p className="mt-2">{children}</p>}
  </details>;
}
