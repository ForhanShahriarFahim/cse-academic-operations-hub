"use client";

/** RUT-06A: choose which of an earlier term's classes to copy, save them together, undo them together. */
import Link from "next/link";
import { useState, useTransition, type FormEvent } from "react";
import { classes, ClassesByDay, ClassOption, LatestSet, LeftOut, SaveSet, sectionHeading, SetResult, Tallies } from "@/components/class-sets/parts";
import { useTermActions } from "@/components/term-write-context";
import type { ActionResult } from "@/lib/action-result";
import type { ClassSet } from "@/lib/class-set-store";
import { selectionProblems, SKIP_REASONS } from "@/lib/routine-carry";
import type { CarryReview } from "@/lib/routine-carry-store";
import { DAY_NAMES, fmtRange } from "@/lib/time";

interface Props { termId: number; termName: string; sourceId: number; sourceName: string; review: CarryReview; copy: ClassSet | null }

export function CarryWorkspace(props: Props) {
  const { review, copy, sourceName } = props;
  const { undoCarryAction } = useTermActions();
  const [result, setResult] = useState<ActionResult | null>(null);
  return <>
    <SetResult result={result} reloadLabel="Reload review" onClear={() => setResult(null)} />
    {copy && <LatestSet set={copy} name="copy" undoLabel="Undo this copy" title={`${classes(copy.count)} copied from ${String(copy.detail.sourceTerm ?? "an earlier term")}`}
      rest={review.rows.length ? `${review.rows.length} of ${sourceName}'s classes ${review.rows.length === 1 ? "is" : "are"} not in this routine yet.` : `All of ${sourceName}'s classes are in this routine.`}
      onUndo={async () => setResult(await undoCarryAction(copy.id))} />}
    <CarryForm key={review.fingerprint} {...props} onResult={setResult} />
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
  const reasons = [...new Set(review.skipped.map((item) => item.reason))];
  const pick = (ids: number[], on: boolean) => setSelected((before) => { const next = new Set(before); for (const id of ids) { if (on) next.add(id); else next.delete(id); } return next; });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (problems.length) { onResult({ ok: false, message: "Some of the ticked classes clash. Untick one of each pair before copying.", issues: problems.map((detail) => ({ severity: "blocker", title: "Clash", detail })) }); return; }
    start(async () => onResult(await carryClassTimesAction({ sourceTermId: sourceId, fingerprint: review.fingerprint, reason, classIds: [...selected] })));
  }

  const option = (id: number) => { const row = rows.get(id)!; return <ClassOption key={id} row={row} checked={selected.has(id)} disabled={pending} onChange={(on) => pick([id], on)}
    teacherMark={row.previousTeachers === null ? undefined : `Teacher changed, was ${row.previousTeachers}`} />; };

  return <form onSubmit={submit} className="min-w-0">
    <Tallies items={[[review.ready.length, "ready to copy"], [undecided, "need your choice"], [review.skipped.length, "not copied"], ...(review.present > 0 ? [[review.present, "already here"] as [number, string]] : [])]} />

    {undecided > 0 && <section aria-labelledby="carry-choice" className="mb-8">
      <h2 id="carry-choice" className={sectionHeading}>Needs your choice</h2>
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
      <h2 id="carry-ready" className={sectionHeading}>Ready to copy</h2>
      {review.ready.length === 0
        ? <p className="text-sm">{review.present > 0 && !undecided ? "Every class that can be copied is already in this routine." : "No class is ready to copy."}</p>
        : <p className="text-sm">No clash with each other or with classes already placed. Untick any class that will change.</p>}
      <ClassesByDay rows={review.ready.map((id) => ({ id, day: rows.get(id)!.day }))} selected={selected} disabled={pending} onPick={pick} option={option} />
    </section>

    {reasons.length > 0 && <section aria-labelledby="carry-skipped" className="mb-8">
      <h2 id="carry-skipped" className={sectionHeading}>Not copied</h2>
      {reasons.map((reason) => { const items = review.skipped.filter((item) => item.reason === reason); return <LeftOut key={reason} title={`${SKIP_REASONS[reason]} · ${classes(items.length)}`}
        items={items.map(({ id, detail }) => { const row = rows.get(id)!; return { key: id, course: row.course, text: `${row.audience} · ${DAY_NAMES[row.day]} ${fmtRange(row.start, row.end)}`, detail }; })}>
        {reason === "group" && <Link className="underline" href={`/terms/${termId}/groups/start?source=${sourceId}`}>Review class groups</Link>}
      </LeftOut>; })}
    </section>}

    {(review.ready.length > 0 || review.choices.length > 0) && <SaveSet title={`Copy ${classes(selected.size)} into ${termName}`} note={`${sourceName} is not changed. The copied classes are a draft; nothing is published.`}
      button={`Copy ${classes(selected.size)}`} busy="Copying…" pending={pending} disabled={selected.size === 0} reason={reason} onReason={setReason} />}
  </form>;
}
