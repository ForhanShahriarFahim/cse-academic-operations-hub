"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createDutyAction, editDutyAction } from "@/lib/duty-actions";
import { DESCRIPTION_MAX, TITLE_MAX } from "@/lib/tasks";
import type { ActionResult } from "@/lib/action-result";
import { TeacherPicker, type LeaveMark, type PickTeacher } from "./teacher-picker";

interface Choice { id: number; label: string }
export interface DutyFormValues {
  id: number | null; updatedAt: string | null; departmentId: string; title: string; description: string; dueDate: string; dueTime: string;
  linkKind: "none" | "course" | "batch"; courseId: string; batchId: string;
}

const control = "mt-1 block w-full min-h-11 rounded-md border border-[#818f83] bg-white px-2.5 py-2 text-[13.5px] font-normal";
const label = "block text-[13px] font-semibold";
const pill = (on: boolean) => `inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3 text-[13px] ${on ? "border-[var(--color-pine)] bg-[var(--color-pine-tint)] font-semibold" : "border-[var(--color-line)] bg-white"}`;

/** TASK-01B assign a duty (create, with the picker) or edit an open duty's fields (D-6, D-7). */
export function DutyForm({ initial, departments, teachers, leave, courses, batches }: {
  initial: DutyFormValues; departments: Choice[]; teachers: (PickTeacher & { departmentId: number })[]; leave: LeaveMark[]; courses: Choice[]; batches: Choice[];
}) {
  const id = useId();
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [assignees, setAssignees] = useState<number[]>([]);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const status = useRef<HTMLDivElement>(null);
  const set = <K extends keyof DutyFormValues>(key: K, value: DutyFormValues[K]) => setV(prev => ({ ...prev, [key]: value }));
  const errors = result?.outcome?.kind === "validation" ? result.outcome.fieldErrors : {};
  const error = (field: string) => errors[field]?.[0];
  const describe = (field: string) => ({ "aria-invalid": error(field) ? true : undefined, "aria-describedby": error(field) ? `${id}-${field}-error` : undefined });
  const fieldError = (field: string) => error(field) ? <span id={`${id}-${field}-error`} className="mt-1 block text-[12px] font-semibold text-[var(--color-clay)]">{error(field)}</span> : null;
  const editing = v.id != null;
  const departmentId = Number(v.departmentId);

  async function submit() {
    if (pending) return;
    setPending(true); setResult(null);
    const raw = { ...v, id: v.id ?? "", expectedUpdatedAt: v.updatedAt ?? "", assignees: assignees.map(String) };
    let response: ActionResult;
    try { response = editing ? await editDutyAction(raw) : await createDutyAction(raw); }
    catch { response = { ok: false, message: "The result could not be confirmed. Open Duties to check before trying again." }; }
    setPending(false);
    if (response.ok && response.outcome?.kind === "success" && response.outcome.entityId) { router.push(`/duties/${response.outcome.entityId}?saved=1`); router.refresh(); return; }
    setResult(response);
    requestAnimationFrame(() => status.current?.focus());
  }

  return <form noValidate onSubmit={e => { e.preventDefault(); void submit(); }} className={`grid min-w-0 gap-5 ${editing ? "max-w-3xl" : "lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"}`}>
    <div className="ruled min-w-0 rounded-lg bg-white p-4">
      <div ref={status} tabIndex={-1} role={result && !result.ok ? "alert" : "status"} className={result && !result.ok ? "mb-3 rounded-md border border-[var(--color-clay)]/35 bg-clay-tint px-3 py-2 text-[13px] text-[var(--color-clay)]" : "sr-only"}>{result && !result.ok ? result.message : ""}</div>
      {!editing && departments.length > 1 && <label className={`${label} mb-3`}>Department
        <select value={v.departmentId} onChange={e => { set("departmentId", e.target.value); setAssignees([]); }} className={control}>
          {departments.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}</select></label>}
      <label className={label}>Title
        <input value={v.title} onChange={e => set("title", e.target.value)} maxLength={TITLE_MAX + 20} placeholder="For example: Invigilation, Block B" className={control} {...describe("title")} />{fieldError("title")}</label>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className={label}>Due date<input type="date" value={v.dueDate} onChange={e => set("dueDate", e.target.value)} className={control} {...describe("dueDate")} />{fieldError("dueDate")}</label>
        <label className={label}>Time <span className="font-normal text-muted">(optional, Dhaka)</span><input type="time" value={v.dueTime} onChange={e => set("dueTime", e.target.value)} className={control} {...describe("dueTime")} />{fieldError("dueTime")}</label>
      </div>
      <label className={`${label} mt-3`}>Description <span className="font-normal text-muted">(optional)</span>
        <textarea rows={4} value={v.description} onChange={e => set("description", e.target.value)} maxLength={DESCRIPTION_MAX + 50} className={control} {...describe("description")} />
        <span className="mt-1 block text-[11.5px] font-normal text-muted">Every assignee sees this. Do not include student marks or contact details.</span>{fieldError("description")}</label>
      <fieldset className="mt-3"><legend className="text-[13px] font-semibold">Link <span className="font-normal text-muted">(optional)</span></legend>
        <div className="mt-1 flex flex-wrap gap-1.5">{([["none", "None"], ["course", "Course"], ["batch", "Batch"]] as const).map(([k, t]) =>
          <label key={k} className={pill(v.linkKind === k)}><input type="radio" checked={v.linkKind === k} onChange={() => set("linkKind", k)} className="accent-[var(--color-pine)]" />{t}</label>)}</div>
        {v.linkKind === "course" && <label className={`${label} mt-2`}>Course<select value={v.courseId} onChange={e => set("courseId", e.target.value)} className={control} {...describe("courseId")}>
          <option value="">Choose a course</option>{courses.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select>{fieldError("courseId")}</label>}
        {v.linkKind === "batch" && <label className={`${label} mt-2`}>Batch<select value={v.batchId} onChange={e => set("batchId", e.target.value)} className={control} {...describe("batchId")}>
          <option value="">Choose a batch</option>{batches.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}</select>{fieldError("batchId")}</label>}
        {fieldError("linkKind")}
      </fieldset>
      {editing && <p className="mt-3 rounded-md bg-wash px-3 py-2 text-[12.5px] text-ink-2">Assignees see that the duty changed. Add or remove teachers on the duty page.</p>}
      <div className="mt-5 flex flex-wrap gap-2 border-t border-[var(--color-line-soft)] pt-4">
        <button type="submit" disabled={pending} className="inline-flex min-h-11 items-center rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white disabled:opacity-60">
          {pending ? "Saving…" : editing ? "Save duty" : `Assign duty${assignees.length ? ` to ${assignees.length} ${assignees.length === 1 ? "teacher" : "teachers"}` : ""}`}</button>
        <Link href={editing ? `/duties/${v.id}` : "/duties"} className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-line)] bg-white px-4 text-[13.5px] font-medium">Cancel</Link>
      </div>
    </div>
    {!editing && <div className="ruled min-w-0 rounded-lg bg-white p-4">
      <TeacherPicker teachers={teachers.filter(t => t.departmentId === departmentId)} selected={assignees} onChange={setAssignees} dueDate={v.dueDate} leave={leave}
        courses={courses} departmentId={departmentId} error={error("assignees")} />
    </div>}
  </form>;
}
