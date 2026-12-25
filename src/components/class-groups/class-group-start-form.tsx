"use client";

import Link from "next/link";
import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { buttonClass, inputClass } from "@/components/account/styles";
import { sectionHeading } from "@/components/class-sets/parts";
import { Notice, Panel } from "@/components/ui";
import { startClassGroupsAction } from "@/lib/class-group-actions";
import { formatUnits, methodLabel } from "@/lib/class-group-records";
import type { ActionResult } from "@/lib/action-result";
import type { getClassGroupStartReview } from "@/lib/class-group-start-store";

type Review = NonNullable<NonNullable<Awaited<ReturnType<typeof getClassGroupStartReview>>>["review"]>;
type Row = Review["rows"][number];

function teacherList(teachers: Row["previous"]) {
  if (!teachers.valid) return "Allocation needs review";
  if (!teachers.rows.length) return "No teacher";
  return teachers.rows.map(teacher => teacher.code + " · " + formatUnits(teacher.units) + " units" +
    (teacher.status === "active" ? "" : " (" + teacher.status + ")")).join(", ") +
    (teachers.method ? " · " + methodLabel(teachers.method) : "");
}

function teacherChanges(previous: Row["previous"], current: Row["previous"]) {
  const from = new Map(previous.rows.map(teacher => [teacher.teacherId, teacher]));
  const to = new Map(current.rows.map(teacher => [teacher.teacherId, teacher]));
  const changes: string[] = [];
  for (const teacher of previous.rows) {
    const next = to.get(teacher.teacherId);
    if (!next) changes.push(teacher.code + " removed");
    else if (next.units !== teacher.units) changes.push(teacher.code + " · " + formatUnits(teacher.units) + " → " + formatUnits(next.units) + " units");
  }
  for (const teacher of current.rows) {
    if (!from.has(teacher.teacherId)) changes.push(teacher.code + " added · " + formatUnits(teacher.units) + " units");
  }
  if (previous.method !== current.method) {
    changes.push("Crediting · " + (previous.method ? methodLabel(previous.method) : "Vacancy") + " → " + (current.method ? methodLabel(current.method) : "Vacancy"));
  }
  return changes;
}

/** Projected totals stay in view while there are few of them (CRS-01D D-3); a long list folds. */
const SHORT_LIST = 8;
const groups = (count: number) => count + (count === 1 ? " group" : " groups");
const weeklyNeed = (row: Row) => !row.requirement ? null
  : (row.delivery === "teacher_managed" ? "Teacher-managed" : row.requirement.meetings + (row.requirement.meetings === 1 ? " class, " : " classes, ") + row.requirement.minutes + " min a week")
    + (row.requirement.provisional ? " · Provisional" : "");

/** The facts a person confirms by ticking a group: batches now and before, teachers with units, weekly need. */
function Facts({ row }: { row: Row }) {
  return <span className="block text-[13px] text-muted">
    {[
      (row.destinationAudience.join(", ") || "No match") + (row.offeringIds.length > 1 ? " (merged class)" : "") + ", was " + (row.priorAudience.join(", ") || "no linked batch"),
      row.previous.valid && !row.previous.rows.length ? "No teacher yet" : teacherList(row.previous),
      weeklyNeed(row),
    ].filter(Boolean).join(" · ")}
  </span>;
}

/**
 * CRS-01E / FIX-04: what a tick means differs, so each kind of group has its own list.
 * Ready and Students from other departments each have a Tick all / Untick all control;
 * groups without a teacher stay individual.
 */
function sortRows(rows: Row[]) {
  const open = rows.filter(row => row.selectable);
  const staffed = open.filter(row => row.previous.rows.length > 0);
  return {
    ready: staffed.filter(row => row.outsideAudience === null),
    outside: staffed.filter(row => row.outsideAudience !== null),
    vacant: open.filter(row => row.previous.rows.length === 0),
    started: rows.filter(row => row.destinationGroupId),
    manual: rows.filter(row => !row.selectable && !row.destinationGroupId),
  };
}

export function ClassGroupStartForm({ termId, sourceId, sourceName, termStatus, review }: { termId: number; sourceId: number; sourceName: string; termStatus: string; review: Review }) {
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [reason, setReason] = useState("");
  const [selectedFingerprint, setSelectedFingerprint] = useState(review.fingerprint);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, start] = useTransition();
  const stale = result?.outcome?.kind === "stale";
  const base = "/terms/" + termId + "/groups";
  const lists = sortRows(review.rows);
  const chosen = review.rows.filter(row => row.selectable && selected.has(row.sourceGroupId));
  const merged = chosen.filter(row => row.offeringIds.length > 1).length;
  const workload = new Map<number, Row["previous"]["rows"][number] & { added: number }>();
  for (const row of chosen) {
    for (const teacher of row.previous.rows) {
      workload.set(teacher.teacherId, { ...teacher, added: (workload.get(teacher.teacherId)?.added ?? 0) + teacher.units });
    }
  }
  const loads = [...workload.values()].sort((a, b) => a.code.localeCompare(b.code));
  const above = loads.filter(teacher => teacher.total + teacher.added > teacher.limit), within = loads.filter(teacher => teacher.total + teacher.added <= teacher.limit);

  function pick(ids: number[], on: boolean) {
    if (!chosen.length) setSelectedFingerprint(review.fingerprint);
    setSelected(before => { const next = new Set(before); for (const id of ids) { if (on) next.add(id); else next.delete(id); } return next; });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    start(async () => {
      const next = await startClassGroupsAction(form);
      setResult(next);
      if (next.ok || next.outcome?.kind === "stale") setSelected(new Set());
      if (next.ok) setReason("");
    });
  }

  const option = (row: Row) => { const checked = selected.has(row.sourceGroupId); return <li key={row.sourceGroupId} className="border-t border-line-soft first:border-t-0">
    <label className="flex cursor-pointer gap-3 py-2 text-[13.5px]">
      <input type="checkbox" name="group" value={row.sourceGroupId} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-pine)]" checked={checked} disabled={pending || stale}
        onChange={event => pick([row.sourceGroupId], event.target.checked)} />
      <span className="min-w-0 break-words"><strong>{row.course.code}</strong> · {row.course.title}
        <Facts row={row} />
        {row.outsideAudience !== null && <span className="block text-[13px] font-semibold text-gold-text">{row.outsideAudience} students still attend</span>}
      </span>
    </label>
    {/* This tick is the confirmation that the server asks for (RUT-06A D-3). */}
    {checked && row.outsideAudience !== null && <input type="hidden" name="outside" value={row.sourceGroupId} />}
  </li>; };
  const list = (id: string, title: string, rows: Row[], note: string, together = false) => { if (!rows.length) return null; const all = rows.every(row => selected.has(row.sourceGroupId)); return <section aria-labelledby={id} className="mb-7">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b-2 border-[var(--color-pine)] pb-1.5">
      <h2 id={id} className={sectionHeading}>{title} <span className="font-sans text-[14px] font-normal tracking-normal text-muted">· {groups(rows.length)}</span></h2>
      {together && rows.length > 1 && <button type="button" className={buttonClass.small} aria-describedby={id} disabled={pending || stale} onClick={() => pick(rows.map(row => row.sourceGroupId), !all)}>{all ? "Untick" : "Tick"} all {rows.length}</button>}
    </div>
    <p className="py-1.5 text-[13px] text-muted">{note}</p>
    <ul>{rows.map(option)}</ul>
  </section>; };
  const loadLine = (teacher: typeof loads[number]) => <li key={teacher.teacherId}>{teacher.code} · {formatUnits(teacher.total)} → {formatUnits(teacher.total + teacher.added)}{teacher.total + teacher.added > teacher.limit ? " of " + formatUnits(teacher.limit) : ""} units</li>;

  return <form onSubmit={submit} className="mt-6 grid min-w-0 items-start gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1fr)_17.5rem]">
    <input type="hidden" name="termId" value={termId} />
    <input type="hidden" name="sourceId" value={sourceId} />
    <input type="hidden" name="fingerprint" value={selectedFingerprint} />
    <div className="min-w-0">
      {!review.rows.some(row => row.selectable) && <Notice className="mb-5">No source groups are eligible to carry forward. Review the details below or <Link className="underline" href={base}>create groups individually</Link>.</Notice>}
      {list("start-ready", "Ready", lists.ready, "They have a teacher and no students from other departments.", true)}
      {list("start-outside", "Students from other departments", lists.outside, "Tick a group (or use Tick all) only if these students still attend; untick any that no longer apply. Their number starts as unknown.", true)}
      {list("start-vacant", "No teacher yet", lists.vacant, "You can start these now and add the teacher later.")}
      {(lists.manual.length > 0 || lists.started.length > 0 || review.unmatched.length > 0) && <section aria-labelledby="start-other">
        <h2 id="start-other" className={sectionHeading}>Not available here</h2>
        {lists.manual.length > 0 && <Folded title={"Needs manual review · " + groups(lists.manual.length)}>
          <ul className="space-y-2">{lists.manual.map(row => <li key={row.sourceGroupId}><strong>{row.course.code}</strong> · {row.course.title}<Facts row={row} />
            {row.outsideAudience !== null && <span className="block text-[13px]">Students from other departments: {row.outsideAudience}</span>}
            <ul className="list-disc pl-5">{row.problems.map((problem, index) => <li key={index}>{problem}</li>)}</ul></li>)}</ul>
          <p className="mt-2"><Link className="underline" href={base}>Create groups individually</Link></p>
        </Folded>}
        {lists.started.length > 0 && <Folded title={"Already started · " + groups(lists.started.length)}>
          <ul className="space-y-2">{lists.started.map(row => <li key={row.sourceGroupId}><Link className="underline" href={base + "/" + row.destinationGroupId}><strong>{row.course.code}</strong> · {row.course.title}</Link> · {row.comparison === "carried" ? "Teachers carried" : row.comparison === "changed" ? "Teachers changed" : "Teacher comparison unavailable"}<Facts row={row} />
            {row.outsideAudience !== null && <span className="block text-[13px]">Students from other departments: {row.outsideAudience}</span>}
            {row.current && row.comparison !== "carried" && <span className="block text-[13px]">Teachers now: {teacherList(row.current)}</span>}
            {row.current && row.comparison === "changed" && <ul className="list-disc pl-5">{teacherChanges(row.previous, row.current).map(change => <li key={change}>{change}</li>)}</ul>}
            {row.current && row.comparison === null && <span className="block text-[13px] text-muted">A teacher comparison requires matching audiences and usable allocations.</span>}
            {row.problems.length > 0 && <ul className="list-disc pl-5 text-muted">{row.problems.map((problem, index) => <li key={index}>{problem}</li>)}</ul>}</li>)}</ul>
        </Folded>}
        {review.unmatched.length > 0 && <Folded title={"In this term without a comparable earlier group · " + groups(review.unmatched.length)}>
          <ul className="list-disc space-y-1 pl-5">{review.unmatched.map(row => <li key={row.id}><Link className="underline" href={base + "/" + row.id}>{row.code} · {row.audience.join(", ") || "No linked cohort"}</Link></li>)}</ul>
        </Folded>}
      </section>}
    </div>

    <Panel className="min-w-0 self-start lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
      <h2 className="font-bold">Selection</h2>
      <p aria-live="polite" className="mt-2 text-sm">{groups(chosen.length)} ticked{merged ? " · " + merged + " merged" : ""}</p>
      <p className="mt-2 text-sm text-muted">Groups start without class times.{termStatus === "active" ? " New allocations affect workload and extra-load eligibility immediately." : ""}</p>
      {above.length > 0 && <div className="mt-3 text-sm"><h3 className="font-semibold">Above the advisory limit</h3><ul aria-label="Teachers above the advisory limit" className="mt-1 space-y-1 tabular-nums">{above.map(loadLine)}</ul></div>}
      {within.length > 0 && <Folded title={(above.length ? "Other teachers · " : "Teachers · ") + within.length} open={within.length <= SHORT_LIST}><ul aria-label="Other projected workload totals" className="space-y-1 tabular-nums">{within.map(loadLine)}</ul></Folded>}
      <label htmlFor="start-reason" className="mt-3 block text-sm font-semibold">Reason</label>
      <textarea id="start-reason" name="reason" rows={3} required maxLength={300} value={reason}
        className={inputClass + " py-2"} onChange={event => setReason(event.target.value)} />
      <button className={buttonClass.primary + " mt-3"} disabled={pending || stale || chosen.length === 0}>{pending ? "Starting groups…" : "Start " + groups(chosen.length)}</button>
      <p role="status" className="mt-2 text-sm">{pending ? "Saving the ticked groups…" : result?.ok ? result.message : ""}</p>
      {result && !result.ok && <p role="alert" className="mt-1 text-sm">{result.message}</p>}
      {stale && <Link className="text-sm underline" href={base + "/start?source=" + sourceId} onClick={event => { event.preventDefault(); window.location.reload(); }}>Reload review</Link>}
      {result?.ok && <p className="text-sm"><Link className="underline" href={base}>Class groups</Link> · <Link className="underline" href={base + "/history"}>Change history</Link></p>}
    </Panel>
  </form>;
}

function Folded({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return <details open={open} className="border-t border-line py-2.5 text-sm">
    <summary className="cursor-pointer font-semibold">{title}</summary>
    <div className="mt-2">{children}</div>
  </details>;
}
