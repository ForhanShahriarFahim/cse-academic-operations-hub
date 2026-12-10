"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { saveTaskAction } from "@/lib/task-actions";
import { CHECKLIST_MAX, ITEM_MAX, NOTES_MAX, PRIORITIES, PRIORITY_LABELS, TITLE_MAX, WEEKDAYS, type Priority, type RepeatKind } from "@/lib/tasks";
import type { ActionResult } from "@/lib/action-result";

interface Choice { id: number; label: string }
interface ClassChoice { slotKey: string; label: string; date: string; startMinutes: number }
export interface TaskFormValues {
  id: number | null; updatedAt: string | null; title: string; dueDate: string; dueTime: string; priority: Priority; notes: string;
  linkKind: "none" | "course" | "batch" | "class"; courseId: string; batchId: string; classSlot: string;
  repeatKind: "none" | RepeatKind; weekdays: number[]; repeatUntil: string; items: { text: string; done: boolean }[];
}

const control = "mt-1 block w-full min-h-11 rounded-md border border-[#818f83] bg-white px-2.5 py-2 text-[13.5px] font-normal";
const label = "block text-[13px] font-semibold";
const pill = (on: boolean) => `inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3 text-[13px] ${on ? "border-[var(--color-pine)] bg-[var(--color-pine-tint)] font-semibold" : "border-[var(--color-line)] bg-white"}`;

/** TASK-01B add and edit (D-3–D-5). Essentials first; repeat, checklist and notes under "More" on a phone. */
export function TaskForm({ initial, courses, batches, classes, linkedTeacher, termEnd }: {
  initial: TaskFormValues; courses: Choice[]; batches: Choice[]; classes: ClassChoice[]; linkedTeacher: boolean; termEnd: string;
}) {
  const id = useId();
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const status = useRef<HTMLDivElement>(null);
  const set = <K extends keyof TaskFormValues>(key: K, value: TaskFormValues[K]) => setV(prev => ({ ...prev, [key]: value }));
  const errors = result?.outcome?.kind === "validation" ? result.outcome.fieldErrors : {};
  const error = (field: string) => errors[field]?.[0];
  const describe = (field: string, hint = false) => ({ "aria-invalid": error(field) ? true : undefined, "aria-describedby": error(field) ? `${id}-${field}-error` : hint ? `${id}-${field}-hint` : undefined });
  const fieldError = (field: string) => error(field) ? <span id={`${id}-${field}-error`} className="mt-1 block text-[12px] font-semibold text-[var(--color-clay)]">{error(field)}</span> : null;
  const beforeClass = v.repeatKind === "before_class";
  const moreOpen = initial.repeatKind !== "none" || initial.items.length > 0 || !!initial.notes || ["repeatKind", "weekdays", "repeatUntil", "items", "notes"].some(f => error(f));

  async function submit() {
    if (pending) return;
    setPending(true); setResult(null);
    const raw: Record<string, unknown> = {
      id: v.id ?? "", expectedUpdatedAt: v.updatedAt ?? "", title: v.title, dueDate: beforeClass ? "" : v.dueDate, dueTime: beforeClass ? "" : v.dueTime, priority: v.priority, notes: v.notes,
      linkKind: v.linkKind, courseId: v.courseId, batchId: v.batchId, classSlot: v.classSlot, repeatKind: v.repeatKind,
      weekdays: v.weekdays.map(String), repeatUntil: v.repeatUntil,
      items: v.items.map(i => i.text), itemsDone: v.items.flatMap((i, n) => i.done ? [String(n)] : []),
    };
    let response: ActionResult;
    try { response = await saveTaskAction(raw); } catch { response = { ok: false, message: "The result could not be confirmed. Open Tasks to check before trying again." }; }
    setPending(false);
    if (response.ok && response.outcome?.kind === "success" && response.outcome.entityId) { router.push(`/tasks/${response.outcome.entityId}?saved=1`); router.refresh(); return; }
    setResult(response);
    requestAnimationFrame(() => status.current?.focus());
  }

  return <form noValidate onSubmit={e => { e.preventDefault(); void submit(); }} className="ruled max-w-3xl rounded-lg bg-white p-4">
    <div ref={status} tabIndex={-1} role={result && !result.ok ? "alert" : "status"} className={result && !result.ok ? "mb-3 rounded-md border border-[var(--color-clay)]/35 bg-clay-tint px-3 py-2 text-[13px] text-[var(--color-clay)]" : "sr-only"}>{result && !result.ok ? result.message : ""}</div>
    <label className={label}>Title
      <input value={v.title} onChange={e => set("title", e.target.value)} maxLength={TITLE_MAX + 20} autoFocus={v.id == null} className={control} {...describe("title")} />{fieldError("title")}</label>

    {beforeClass ? <p className="mt-3 rounded-md bg-wash px-3 py-2 text-[12.5px] text-ink-2">Due at the start of the next class of the linked course. Each time you tick it done, the next one is due at the following class.</p>
      : <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className={label}>Due date <span className="font-normal text-muted">(optional)</span>
          <input type="date" value={v.dueDate} onChange={e => set("dueDate", e.target.value)} className={control} {...describe("dueDate")} />{fieldError("dueDate")}</label>
        <label className={label}>Time <span className="font-normal text-muted">(optional, Dhaka)</span>
          <input type="time" value={v.dueTime} onChange={e => set("dueTime", e.target.value)} className={control} {...describe("dueTime")} />{fieldError("dueTime")}</label>
      </div>}

    <fieldset className="mt-4"><legend className="text-[13px] font-semibold">Priority</legend>
      <div className="mt-1 flex flex-wrap gap-1.5">{PRIORITIES.map(p => <label key={p} className={pill(v.priority === p)}>
        <input type="radio" name="priority" checked={v.priority === p} onChange={() => set("priority", p)} className="accent-[var(--color-pine)]" />{PRIORITY_LABELS[p]}</label>)}</div>
      {fieldError("priority")}</fieldset>

    <fieldset className="mt-4"><legend className="text-[13px] font-semibold">Link</legend>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {([["none", "None"], ["course", "Course"], ["batch", "Batch"], ...(linkedTeacher ? [["class", "A class"]] : [])] as [TaskFormValues["linkKind"], string][]).map(([k, text]) =>
          <label key={k} className={pill(v.linkKind === k)}><input type="radio" name="linkKind" checked={v.linkKind === k}
            onChange={() => setV(prev => ({ ...prev, linkKind: k, repeatKind: k !== "course" && prev.repeatKind === "before_class" ? "none" : k === "class" ? "none" : prev.repeatKind }))} className="accent-[var(--color-pine)]" />{text}</label>)}
      </div>
      {v.linkKind === "course" && <label className={`${label} mt-2`}>Course<select value={v.courseId} onChange={e => set("courseId", e.target.value)} className={control} {...describe("courseId")}>
        <option value="">Choose a course</option>{courses.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select>{fieldError("courseId")}</label>}
      {v.linkKind === "batch" && <label className={`${label} mt-2`}>Batch<select value={v.batchId} onChange={e => set("batchId", e.target.value)} className={control} {...describe("batchId")}>
        <option value="">Choose a batch</option>{batches.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}</select>{fieldError("batchId")}</label>}
      {v.linkKind === "class" && <label className={`${label} mt-2`}>Class<select value={v.classSlot} onChange={e => set("classSlot", e.target.value)} className={control} {...describe("classSlot", true)}>
        <option value="">Choose one of your classes</option>{classes.map(c => <option key={c.slotKey} value={c.slotKey}>{c.label}</option>)}</select>
        <span id={`${id}-classSlot-hint`} className="mt-1 block text-[11.5px] font-normal text-muted">With no due date, it is due when the class starts. The task shows on that class in My day.</span>{fieldError("classSlot")}</label>}
      {!linkedTeacher && <p className="mt-1 text-[11.5px] text-muted">Class links and “Before each class” need an account linked to a teacher record.</p>}
      {fieldError("linkKind")}
    </fieldset>

    <details open={moreOpen} className="group mt-4 border-t border-[var(--color-line-soft)] pt-3">
      <summary className="flex min-h-11 cursor-pointer items-center text-[13px] font-semibold text-[var(--color-pine)]">More: repeat, checklist and notes</summary>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Repeats<select value={v.repeatKind} onChange={e => set("repeatKind", e.target.value as TaskFormValues["repeatKind"])} disabled={v.linkKind === "class"} className={control} {...describe("repeatKind")}>
          <option value="none">Never</option><option value="daily">Every day</option><option value="weekly">Every week on…</option><option value="monthly">Every month</option>
          {linkedTeacher && v.linkKind === "course" && <option value="before_class">Before each class of this course</option>}</select>{fieldError("repeatKind")}</label>
        {v.repeatKind !== "none" && <label className={label}>Until <span className="font-normal text-muted">(optional)</span>
          <input type="date" value={v.repeatUntil} onChange={e => set("repeatUntil", e.target.value)} className={control} {...describe("repeatUntil", true)} />
          <span id={`${id}-repeatUntil-hint`} className="mt-1 block text-[11.5px] font-normal text-muted">{beforeClass ? `Otherwise it ends with the term on ${termEnd}.` : "Leave empty to keep repeating."}</span>{fieldError("repeatUntil")}</label>}
      </div>
      {v.repeatKind === "weekly" && <fieldset className="mt-3"><legend className="text-[13px] font-semibold">On</legend>
        <div className="mt-1 flex flex-wrap gap-1.5">{WEEKDAYS.map((day, n) => <label key={day} className={pill(v.weekdays.includes(n))}>
          <input type="checkbox" checked={v.weekdays.includes(n)} onChange={e => set("weekdays", e.target.checked ? [...v.weekdays, n].sort() : v.weekdays.filter(d => d !== n))} className="accent-[var(--color-pine)]" />{day.slice(0, 3)}<span className="sr-only">{day.slice(3)}</span></label>)}</div>
        {fieldError("weekdays")}</fieldset>}
      {v.repeatKind !== "none" && <p className="mt-2 text-[11.5px] text-muted">One at a time: when you tick it done, the next one appears.</p>}

      <fieldset className="mt-4"><legend className="text-[13px] font-semibold">Checklist <span className="font-normal text-muted">({v.items.length} of {CHECKLIST_MAX})</span></legend>
        <ol className="mt-1 space-y-1.5">{v.items.map((item, n) => <li key={n} className="flex items-center gap-1.5">
          <input type="checkbox" checked={item.done} onChange={e => set("items", v.items.map((x, i) => i === n ? { ...x, done: e.target.checked } : x))} aria-label={`Item ${n + 1} done`} className="h-5 w-5 shrink-0 accent-[var(--color-pine)]" />
          <input value={item.text} onChange={e => set("items", v.items.map((x, i) => i === n ? { ...x, text: e.target.value } : x))} maxLength={ITEM_MAX} aria-label={`Item ${n + 1}`} className="min-h-11 min-w-0 flex-1 rounded-md border border-[#818f83] bg-white px-2.5 text-[13.5px]" />
          <button type="button" onClick={() => set("items", v.items.filter((_, i) => i !== n))} aria-label={`Remove item ${n + 1}`} className="grid h-11 w-11 shrink-0 place-items-center rounded-md border border-[var(--color-line)] bg-white"><X size={15} aria-hidden="true" /></button>
        </li>)}</ol>
        {v.items.length < CHECKLIST_MAX && <button type="button" onClick={() => set("items", [...v.items, { text: "", done: false }])} className="mt-1.5 inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-semibold"><Plus size={14} aria-hidden="true" />Add item</button>}
        {fieldError("items")}</fieldset>

      <label className={`${label} mt-4`}>Notes <span className="font-normal text-muted">(optional, only you see them)</span>
        <textarea rows={4} value={v.notes} onChange={e => set("notes", e.target.value)} maxLength={NOTES_MAX + 50} className={control} {...describe("notes")} />{fieldError("notes")}</label>
    </details>

    <div className="mt-5 flex flex-wrap gap-2 border-t border-[var(--color-line-soft)] pt-4">
      <button type="submit" disabled={pending} className="inline-flex min-h-11 items-center rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white disabled:opacity-60">{pending ? "Saving…" : v.id ? "Save task" : "Add task"}</button>
      <Link href={v.id ? `/tasks/${v.id}` : "/tasks"} className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-line)] bg-white px-4 text-[13.5px] font-medium">Cancel</Link>
    </div>
  </form>;
}
