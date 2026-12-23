"use client";

/** RUT-06B: tick the suggested placements to use, save them together, undo them together. */
import Link from "next/link";
import { useState, useTransition, type FormEvent } from "react";
import { classes, ClassesByDay, ClassOption, LatestSet, LeftOut, SaveSet, sectionHeading, SetResult, Tallies } from "@/components/class-sets/parts";
import { useTermActions } from "@/components/term-write-context";
import type { ActionResult } from "@/lib/action-result";
import { NOT_SUGGESTED, type AutoSchedulePlan } from "@/lib/auto-schedule";
import type { ClassSet } from "@/lib/class-set-store";

interface Props { termId: number; termName: string; plan: AutoSchedulePlan; fingerprint: string; placed: number; last: ClassSet | null }

export function SuggestionWorkspace(props: Props) {
  const { plan, last } = props;
  const { undoSuggestionsAction } = useTermActions();
  const [result, setResult] = useState<ActionResult | null>(null);
  const without = plan.suggestions.length + plan.skipped.reduce((sum, item) => sum + item.count, 0);
  return <>
    <SetResult result={result} reloadLabel="Reload suggestions" onClear={() => setResult(null)} />
    {last && <LatestSet set={last} name="set of placements" undoLabel="Undo these placements" title={`${classes(last.count)} placed from suggestions`}
      rest={without ? `${classes(without)} still ${without === 1 ? "has" : "have"} no time.` : "Every class has a time."}
      onUndo={async () => setResult(await undoSuggestionsAction(last.id))} />}
    <SuggestionForm key={props.fingerprint} {...props} onResult={setResult} />
  </>;
}

function SuggestionForm({ termId, termName, plan, fingerprint, placed, onResult }: Props & { onResult: (result: ActionResult | null) => void }) {
  const { placeSuggestionsAction } = useTermActions();
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(plan.suggestions.map((item) => item.key)));
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const byKey = new Map(plan.suggestions.map((item) => [item.key, item]));
  const inOrder = [...plan.suggestions].sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinutes - b.startMinutes || a.courseCode.localeCompare(b.courseCode));
  const notSuggested = plan.skipped.reduce((sum, item) => sum + item.count, 0);
  const reasons = [...new Set(plan.skipped.map((item) => item.reason))];
  const pick = (keys: string[], on: boolean) => setSelected((before) => { const next = new Set(before); for (const key of keys) { if (on) next.add(key); else next.delete(key); } return next; });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    start(async () => onResult(await placeSuggestionsAction({ fingerprint, reason, keys: [...selected] })));
  };

  return <form onSubmit={submit} className="min-w-0">
    <Tallies items={[[plan.suggestions.length, "suggested"], [notSuggested, "not suggested"], [placed, "already placed"]]} />
    <section aria-labelledby="suggestions" className="mb-8">
      <h2 id="suggestions" className={sectionHeading}>Suggestions</h2>
      <p className="max-w-[70ch] text-sm">{plan.suggestions.length ? "They do not clash with each other or with placed classes. Untick any that you want to place yourself." : notSuggested ? "No class can be suggested a time now. See the reasons below." : "Every class already has its weekly times."}</p>
      <ClassesByDay rows={inOrder.map((item) => ({ id: item.key, day: item.dayOfWeek }))} selected={selected} disabled={pending} onPick={pick} option={(key) => {
        const item = byKey.get(key)!;
        return <ClassOption key={key} checked={selected.has(key)} disabled={pending} onChange={(on) => pick([key], on)} timeMark={item.offPeriod ? "Not a printed period" : undefined}
          row={{ day: item.dayOfWeek, start: item.startMinutes, end: item.endMinutes, course: item.courseCode, audience: item.audience, teachers: item.teacherCodes.join(" + "), rooms: item.roomCode }} />;
      }} />
    </section>
    {reasons.length > 0 && <section aria-labelledby="not-suggested" className="mb-8">
      <h2 id="not-suggested" className={sectionHeading}>Not suggested</h2>
      {reasons.map((reason) => { const items = plan.skipped.filter((item) => item.reason === reason); return <LeftOut key={reason} title={`${NOT_SUGGESTED[reason]} · ${classes(items.reduce((sum, item) => sum + item.count, 0))}`}
        items={items.map((item) => ({ key: item.teachingGroupId, course: item.courseCode, text: `${item.audience} · ${classes(item.count)} a week`, detail: item.detail }))}>
        {(reason === "teacher" || reason === "minutes") && <Link className="underline" href={`/terms/${termId}/groups`}>Open class groups</Link>}
      </LeftOut>; })}
    </section>}
    {plan.suggestions.length > 0 && <SaveSet title={`Place ${classes(selected.size)} in ${termName}`} note="The classes go into the working draft. Nothing is published." button={`Place ${classes(selected.size)}`} busy="Placing…"
      pending={pending} disabled={selected.size === 0} reason={reason} onReason={setReason} />}
  </form>;
}
