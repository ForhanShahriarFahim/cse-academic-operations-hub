"use client";

/**
 * RUT-05B pickers for the class change dialogs: a ranked substitute list, room
 * and teacher verdicts for a make-up, and suggested make-up times. They only
 * read; Save change still runs every RUT-05A check on the server.
 */
import { useEffect, useId, useState } from "react";
import { availabilityAction, makeupSlotsAction, type AvailabilityResult, type SlotsResult } from "@/lib/class-change-search";
import { LEAVE_NOTE, LENGTH_MAX, LENGTH_MIN, TIER_LABELS, type MakeupSlot, type ScheduleEntry, type TeacherVerdict } from "@/lib/class-changes";
import { fmtRange, fmtTime } from "@/lib/time";

const control = "mt-1 block w-full min-h-11 rounded-md border border-[#818f83] bg-white px-2.5 py-2 text-[13px] font-normal";
const small = "inline-flex min-h-9 items-center justify-center rounded-md border px-2.5 text-[12px] font-semibold disabled:cursor-not-allowed disabled:opacity-50";

/** Debounced availability for a query; null while incomplete. A result belongs to the query it answered. */
export function useAvailability(query: { classDate: string; startTime: string; endTime: string; teachingGroupId?: string | number | null; ignoreKey?: string } | null) {
  const key = query ? JSON.stringify(query) : null;
  const [answer, setAnswer] = useState<{ key: string; result: AvailabilityResult } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    const timer = setTimeout(() => {
      availabilityAction(JSON.parse(key)).then(result => { if (live) setAnswer({ key, result }); })
        .catch(() => { if (live) setAnswer({ key, result: { ok: false, message: "Availability could not be loaded. Try again." } }); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [key]);
  return key && answer?.key === key ? answer.result : null;
}

const neighbours = (v: TeacherVerdict) => [
  `${v.classesThatDay} class${v.classesThatDay === 1 ? "" : "es"} that day`,
  v.before ? `before: ${v.before.courseCode} ends ${fmtTime(v.before.endMinutes)}` : null,
  v.after ? `next: ${v.after.courseCode} at ${fmtTime(v.after.startMinutes)}` : null,
].filter(Boolean).join(" · ");

/** D-1: free teachers first (assigned, then same course, then fewer classes); busy ones listed with the reason and not selectable. */
export function SubstitutePicker({ entry, date, value, onChange, error }: { entry: ScheduleEntry; date: string; value: string; onChange: (id: string) => void; error?: string }) {
  const id = useId();
  const [filter, setFilter] = useState("");
  const result = useAvailability({ classDate: date, startTime: clockOf(entry.startMinutes), endTime: clockOf(entry.endMinutes), teachingGroupId: entry.teachingGroupId, ignoreKey: entry.key });
  const verdicts = result?.ok ? result.found.teachers.filter(v => !entry.routineTeachers.some(t => t.id === v.teacher.id)) : [];
  const needle = filter.trim().toLowerCase();
  const shown = verdicts.filter(v => !needle || v.teacher.shortCode.toLowerCase().includes(needle) || v.teacher.fullName.toLowerCase().includes(needle));
  const free = shown.filter(v => v.status === "free"), busy = shown.filter(v => v.status === "busy");
  return <fieldset className="mt-3 min-w-0" aria-describedby={`${id}-hint`}>
    <legend className="text-[13px] font-semibold">Substitute teacher</legend>
    <p id={`${id}-hint`} className="text-[11.5px] text-muted">Free teachers first: assigned to this group, then teaching this course, then fewer classes that day. {LEAVE_NOTE}</p>
    <label className="mt-1 block text-[12.5px] font-semibold">Find a teacher
      <input type="search" value={filter} onChange={e => setFilter(e.target.value)} placeholder="Code or name" className={control} /></label>
    <div aria-live="polite" aria-busy={!result} className="mt-2">
      {!result ? <p className="text-[12.5px] text-muted">Finding free teachers…</p>
        : !result.ok ? <p className="text-[12.5px] text-[var(--color-clay)]">{result.message}</p>
        : <>
          <p className="sr-only">{free.length} free, {busy.length} busy.</p>
          <ul className={`max-h-64 overflow-y-auto rounded-md border bg-white ${error ? "border-[var(--color-clay)]" : "border-[var(--color-line)]"}`}>
            {free.map(v => <li key={v.teacher.id} className="border-t border-[#e3e7df] first:border-t-0">
              <label className={`flex min-h-11 cursor-pointer items-start gap-2 px-2.5 py-2 text-[13px] ${value === String(v.teacher.id) ? "bg-[var(--color-pine-tint)]" : ""}`}>
                <input type="radio" name="substituteTeacherId" value={v.teacher.id} checked={value === String(v.teacher.id)} onChange={() => onChange(String(v.teacher.id))} className="mt-1 h-4 w-4 accent-[var(--color-pine)]" />
                <span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-bold text-[var(--color-pine)]">Free</span> · <b>{v.teacher.shortCode}</b> {v.teacher.fullName}
                  {v.tier !== "other" && <span className="ml-1 text-[11.5px] font-bold text-[var(--color-pine)]">{TIER_LABELS[v.tier]}</span>}
                  <span className="block text-[11.5px] text-muted">{neighbours(v)}</span></span>
              </label></li>)}
            {busy.map(v => <li key={v.teacher.id} className="border-t border-[#e3e7df] bg-[#f3f2ee] px-2.5 py-2 text-[12.5px] text-muted first:border-t-0 [overflow-wrap:anywhere]">
              <span className="font-bold text-[var(--color-clay)]">Busy</span> · {v.reason} <span className="sr-only">Not available.</span></li>)}
            {!free.length && !busy.length && <li className="px-2.5 py-3 text-[12.5px] text-muted">{needle ? "No teacher matches." : "No other active teacher."}</li>}
          </ul>
          {!free.length && busy.length > 0 && <p className="mt-1 text-[12.5px] font-semibold text-[var(--color-clay)]">No teacher is free at this time{needle ? " among these matches" : ""}.</p>}
        </>}
    </div>
    {error && <p className="mt-1 text-[12px] font-semibold text-[var(--color-clay)]">{error}</p>}
  </fieldset>;
}

export const clockOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** D-3: suggested make-up times. Choosing one fills the form; it does not save. */
export function SlotSuggestions({ classDate, groupId, replaces, onUse }: { classDate: string; groupId: string; replaces: string; onUse: (slot: MakeupSlot) => void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [length, setLength] = useState("");
  const [answer, setAnswer] = useState<{ key: string; result: SlotsResult } | null>(null);
  const key = open && classDate && groupId ? JSON.stringify({ classDate, teachingGroupId: groupId, length, replacesChangeId: replaces || null }) : null;
  useEffect(() => {
    if (!key) return;
    let live = true;
    const timer = setTimeout(() => {
      makeupSlotsAction(JSON.parse(key)).then(result => {
        if (!live) return;
        setAnswer({ key, result });
      }).catch(() => { if (live) setAnswer({ key, result: { ok: false, message: "Suggestions could not be loaded. Try again." } }); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [key]);
  const result = key && answer?.key === key ? answer.result : null;
  const shownLength = length || (result?.ok ? String(result.length) : "");
  if (!groupId || !classDate) return null;
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={`${small} mt-3 border-[var(--color-pine)] bg-white text-[var(--color-pine)]`}>Suggest times</button>;
  return <section aria-labelledby={`${id}-h`} className="mt-3 rounded-md border border-[var(--color-line)] bg-white p-3 text-[12.5px]">
    <div className="flex flex-wrap items-end justify-between gap-2">
      <h3 id={`${id}-h`} className="font-semibold">Suggested times</h3>
      <label className="text-[12px] font-semibold text-muted">Length (minutes)
        <input type="number" min={LENGTH_MIN} max={LENGTH_MAX} step={5} value={shownLength} onChange={e => setLength(e.target.value)} className={`${control} w-28`} /></label>
    </div>
    <div aria-live="polite" aria-busy={!result}>
      {!result ? <p className="mt-1 text-muted">Finding times…</p>
        : !result.ok ? <p className="mt-1 text-[var(--color-clay)]">{result.message}</p>
        : <>
          {result.found.closure && <p className="mt-1 font-semibold text-[var(--color-gold-text)]">{result.found.closure}. Saving needs “Hold this class anyway”.</p>}
          {result.found.message && <p className="mt-1">{result.found.message}</p>}
          <ul className="mt-1 divide-y divide-[#e3e7df]">{result.found.slots.map(slot => <li key={slot.startMinutes} className={`flex flex-wrap items-center justify-between gap-2 py-1.5 ${slot.complete ? "" : "text-muted"}`}>
            <span className="min-w-0 [overflow-wrap:anywhere]"><b className="tabular-nums">{fmtRange(slot.startMinutes, slot.endMinutes)}</b> · {slot.freeTeachers.length
              ? `${slot.freeTeachers.length} of ${slot.assignedCount} teacher${slot.assignedCount === 1 ? "" : "s"} free (${slot.freeTeachers.map(t => t.shortCode).join(", ")})`
              : <span className="font-semibold text-[var(--color-clay)]">No teacher free</span>}
              {" · "}{slot.bestRoom ? <>{slot.freeRooms} room{slot.freeRooms === 1 ? "" : "s"} free · best {slot.bestRoom.code}{slot.bestNeedsConfirmation && <span className="font-semibold text-[var(--color-gold-text)]"> (needs confirmation)</span>}</>
                : <span className="font-semibold text-[var(--color-clay)]">No room free</span>}</span>
            <button type="button" disabled={!slot.complete} onClick={() => onUse(slot)} className={`${small} ${slot.complete ? "border-[var(--color-pine)] bg-[var(--color-pine)] text-white" : "border-[var(--color-line)]"}`}
              aria-label={`Use ${fmtRange(slot.startMinutes, slot.endMinutes)}`}>Use</button>
          </li>)}</ul>
          {result.found.skipped.length > 0 && <details className="mt-1"><summary className="min-h-9 cursor-pointer text-muted">Not offered ({result.found.skipped.length})</summary>
            <ul className="mt-1 list-disc pl-5 text-muted">{result.found.skipped.map(s => <li key={s.startMinutes}>{clockOf(s.startMinutes)}: {s.reason}</li>)}</ul></details>}
          <p className="mt-1 text-[11.5px] text-muted">Using a time fills the form. Save change still checks everything. {LEAVE_NOTE}</p>
        </>}
    </div>
  </section>;
}
