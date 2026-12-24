"use client";

import { useId, useMemo, useState } from "react";
import { courseTeachersAction } from "@/lib/duty-actions";

export interface PickTeacher { id: number; shortCode: string; fullName: string; hasAccount: boolean }
export interface LeaveMark { teacherId: number; firstDate: string; lastDate: string }

/**
 * TASK-01B assignee picker (D-6): search by name or short code, or start from "All teachers of the department"
 * or "Teachers of a course" and remove people. Teachers on approved leave on the due date are marked, not hidden.
 */
export function TeacherPicker({ teachers, selected, onChange, dueDate, leave, courses, departmentId, exclude = [], error }: {
  teachers: PickTeacher[]; selected: number[]; onChange: (ids: number[]) => void; dueDate: string; leave: LeaveMark[];
  courses: { id: number; label: string }[]; departmentId: number; exclude?: number[]; error?: string;
}) {
  const id = useId();
  const [q, setQ] = useState("");
  const [course, setCourse] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const pickable = useMemo(() => teachers.filter(t => !exclude.includes(t.id)), [teachers, exclude]);
  const shown = pickable.filter(t => !q.trim() || `${t.fullName} ${t.shortCode}`.toLowerCase().includes(q.trim().toLowerCase()));
  const away = (t: number) => !!dueDate && leave.some(l => l.teacherId === t && l.firstDate <= dueDate && dueDate <= l.lastDate);
  const toggle = (t: number, on: boolean) => onChange(on ? [...new Set([...selected, t])] : selected.filter(x => x !== t));

  async function fromCourse() {
    if (!course) return;
    setBusy(true);
    const ids = await courseTeachersAction(departmentId, Number(course)).catch(() => [] as number[]);
    setBusy(false);
    const added = ids.filter(t => pickable.some(p => p.id === t) && !selected.includes(t));
    onChange([...new Set([...selected, ...added])]);
    setNote(ids.length ? `Added ${added.length} ${added.length === 1 ? "teacher" : "teachers"} of that course.` : "No teachers of this department teach that course.");
  }

  return <fieldset aria-describedby={error ? `${id}-error` : `${id}-count`} className="min-w-0">
    <legend className="text-[13px] font-semibold">Assign to</legend>
    <p id={`${id}-count`} className="text-[12px] text-muted">{selected.length} chosen</p>
    <div className="mt-2 flex flex-wrap items-end gap-2">
      <button type="button" disabled={busy} onClick={() => { onChange([...new Set([...selected, ...pickable.map(t => t.id)])]); setNote(`Added all ${pickable.length} teachers of the department.`); }}
        className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-pine)] bg-white px-3 text-[13px] font-semibold text-[var(--color-pine)]">All teachers of the department</button>
      {courses.length > 0 && <div className="flex min-w-0 flex-wrap items-end gap-1.5">
        <label className="min-w-0 text-[12.5px] font-semibold">Teachers of a course
          <select value={course} onChange={e => setCourse(e.target.value)} className="mt-1 block min-h-11 w-full max-w-[22rem] rounded-md border border-[#818f83] bg-white px-2 text-[13px] font-normal">
            <option value="">Choose a course</option>{courses.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
        <button type="button" disabled={!course || busy} onClick={() => void fromCourse()} className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-semibold disabled:opacity-50">{busy ? "Adding…" : "Add"}</button>
      </div>}
      {selected.length > 0 && <button type="button" disabled={busy} onClick={() => { onChange([]); setNote("Cleared."); }} className="inline-flex min-h-11 items-center px-2 text-[13px] font-semibold text-[var(--color-clay)] underline underline-offset-4">Clear</button>}
    </div>
    <p role="status" className={note ? "mt-1.5 text-[12.5px] text-[var(--color-pine)]" : "sr-only"}>{note}</p>
    <label className="mt-3 block text-[12.5px] font-semibold">Find a teacher
      <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Name or short code" className="mt-1 block min-h-11 w-full rounded-md border border-[#818f83] bg-white px-2.5 text-[13.5px] font-normal" /></label>
    <ul className="mt-2 max-h-80 overflow-y-auto rounded-md border border-[var(--color-line)] bg-white">
      {shown.map(t => <li key={t.id} className="border-t border-dotted border-[var(--color-line)] first:border-t-0">
        <label className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2.5 px-3 py-1.5 text-[13.5px]">
          <input type="checkbox" disabled={busy} checked={selected.includes(t.id)} onChange={e => toggle(t.id, e.target.checked)} className="h-5 w-5 shrink-0 accent-[var(--color-pine)]" />
          <span className="min-w-0">{t.fullName} <span className="text-muted">({t.shortCode})</span></span>
          {!t.hasAccount && <span className="rounded border border-[var(--color-line)] px-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-muted">No portal account</span>}
          {away(t.id) && <span className="rounded border border-[var(--color-gold)] px-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-gold-text">On leave on the due date</span>}
        </label></li>)}
      {!shown.length && <li className="px-3 py-2.5 text-[13px] text-muted">{pickable.length ? "No teacher matches." : "Everyone in the department is already assigned."}</li>}
    </ul>
    {error && <p id={`${id}-error`} className="mt-1 text-[12px] font-semibold text-[var(--color-clay)]">{error}</p>}
  </fieldset>;
}
