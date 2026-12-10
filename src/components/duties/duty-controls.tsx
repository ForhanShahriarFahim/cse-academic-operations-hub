"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { useConfirm } from "@/components/confirm-dialog";
import { addAssigneesAction, removeAssigneeAction, setDutyDoneAction, setDutyStatusAction } from "@/lib/duty-actions";
import { CANCEL_MAX, CANCEL_MIN, DUTY_NOTE_MAX } from "@/lib/tasks";
import type { ActionResult } from "@/lib/action-result";
import { TeacherPicker, type LeaveMark, type PickTeacher } from "./teacher-picker";

const control = "mt-1 block w-full min-h-11 rounded-md border border-[#818f83] bg-white px-2.5 py-2 text-[13.5px] font-normal";
const outline = "inline-flex min-h-11 items-center rounded-md border px-3.5 text-[13px] font-semibold disabled:opacity-60";

function useRun() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const status = useRef<HTMLDivElement>(null);
  async function run(work: () => Promise<ActionResult>): Promise<boolean> {
    if (pending) return false;
    setPending(true); setResult(null);
    let response: ActionResult;
    try { response = await work(); } catch { response = { ok: false, message: "The result could not be confirmed. Reload to see the current state before trying again." }; }
    setPending(false); setResult(response);
    if (response.ok) router.refresh();
    requestAnimationFrame(() => status.current?.focus());
    return response.ok;
  }
  const fieldError = (field: string) => result?.outcome?.kind === "validation" ? result.outcome.fieldErrors[field]?.[0] : undefined;
  const message = <div ref={status} tabIndex={-1} role={result && !result.ok ? "alert" : "status"}
    className={result ? `rounded-md border px-3 py-2 text-[13px] ${result.ok ? "border-[#b9ccb9] bg-pine-tint text-[var(--color-pine)]" : "border-[var(--color-clay)]/35 bg-clay-tint text-[var(--color-clay)]"}` : "sr-only"}>{result?.message ?? ""}</div>;
  return { pending, run, message, fieldError };
}

/** An assignee's own completion (D-7): Mark done with an optional note, or Undo while the duty is open. */
export function OwnCompletion({ dutyId, done, open }: { dutyId: number; done: boolean; open: boolean }) {
  const id = useId();
  const { pending, run, message, fieldError } = useRun();
  const [note, setNote] = useState("");
  if (!open) return null;
  return <div id="done" className="scroll-mt-20 space-y-2">
    {message}
    {done ? <button type="button" disabled={pending} onClick={() => void run(() => setDutyDoneAction(dutyId, null, false))} className={`${outline} border-[var(--color-pine)] bg-white text-[var(--color-pine)]`}>Undo done</button>
      : <form onSubmit={e => { e.preventDefault(); void run(() => setDutyDoneAction(dutyId, null, true, note)).then(ok => { if (ok) setNote(""); }); }} className="space-y-2">
        <label className="block text-[13px] font-semibold">Note <span className="font-normal text-muted">(optional)</span>
          <input value={note} onChange={e => setNote(e.target.value)} maxLength={DUTY_NOTE_MAX + 20} aria-describedby={`${id}-hint`} aria-invalid={fieldError("note") ? true : undefined} className={control} />
          <span id={`${id}-hint`} className={`mt-1 block text-[11.5px] ${fieldError("note") ? "font-semibold text-[var(--color-clay)]" : "font-normal text-muted"}`}>{fieldError("note") ?? `Up to ${DUTY_NOTE_MAX} characters. Seen by you and those who assign duties, not by the other assignees.`}</span></label>
        <button disabled={pending} className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white disabled:opacity-60"><Check size={15} aria-hidden="true" />Mark done</button>
      </form>}
  </div>;
}

/** An assigner's actions on one assignee row: record as done (with a note), undo, or remove while not done. */
export function AssigneeActions({ dutyId, teacherId, name, done, open, removable }: { dutyId: number; teacherId: number; name: string; done: boolean; open: boolean; removable: boolean }) {
  const { pending, run, message, fieldError } = useRun();
  const [ask, dialog] = useConfirm();
  const [recording, setRecording] = useState(false);
  const [note, setNote] = useState("");
  if (!open) return null;
  return <div className="min-w-0 space-y-1.5">
    {dialog}{message}
    {done ? <button type="button" disabled={pending} onClick={() => void (async () => {
      if (await ask({ title: `Undo done for ${name}?`, confirmLabel: "Undo done", body: `${name} shows as not done again. The history keeps both steps.` })) await run(() => setDutyDoneAction(dutyId, teacherId, false));
    })()} className={`${outline} whitespace-nowrap border-[var(--color-line)] bg-white`}>Undo done</button>
      : recording ? <form onSubmit={e => { e.preventDefault(); void run(() => setDutyDoneAction(dutyId, teacherId, true, note)).then(ok => { if (ok) setRecording(false); }); }} className="flex flex-wrap items-end gap-1.5">
        <label className="min-w-0 flex-1 text-[12px] font-semibold">Note (optional)<input value={note} onChange={e => setNote(e.target.value)} maxLength={DUTY_NOTE_MAX + 20} autoFocus
          aria-invalid={fieldError("note") ? true : undefined} placeholder="For example: sent on paper" className="mt-0.5 block min-h-11 w-full min-w-[10rem] rounded-md border border-[#818f83] bg-white px-2 text-[13px] font-normal" />
          {fieldError("note") && <span className="block text-[11.5px] text-[var(--color-clay)]">{fieldError("note")}</span>}</label>
        <button disabled={pending} className="inline-flex min-h-11 items-center rounded-md bg-[var(--color-pine)] px-3 text-[13px] font-semibold text-white disabled:opacity-60">Record for {name.split(" ").at(-1)}</button>
        <button type="button" onClick={() => setRecording(false)} className={`${outline} border-[var(--color-line)] bg-white`}>Cancel</button>
      </form>
      : <div className="flex flex-wrap gap-1.5">
        <button type="button" disabled={pending} onClick={() => setRecording(true)} className={`${outline} border-[var(--color-pine)] bg-white text-[var(--color-pine)]`} aria-label={`Record as done for ${name}`}>Record as done</button>
        {removable && <button type="button" disabled={pending} onClick={() => void (async () => {
          if (await ask({ title: `Remove ${name} from this duty?`, tone: "danger", confirmLabel: "Remove", body: "They no longer see the duty. The history records the removal." })) await run(() => removeAssigneeAction(dutyId, teacherId));
        })()} className={`${outline} border-[var(--color-clay)] bg-white text-[var(--color-clay)]`} aria-label={`Remove ${name}`}>Remove</button>}
      </div>}
  </div>;
}

/** Add teachers to an open duty. */
export function AddAssignees({ dutyId, departmentId, teachers, assigned, dueDate, leave, courses }: {
  dutyId: number; departmentId: number; teachers: PickTeacher[]; assigned: number[]; dueDate: string; leave: LeaveMark[]; courses: { id: number; label: string }[];
}) {
  const { pending, run, message, fieldError } = useRun();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={`${outline} border-[var(--color-pine)] bg-white text-[var(--color-pine)]`}>Add assignees</button>;
  return <form onSubmit={e => { e.preventDefault(); void run(() => addAssigneesAction(dutyId, selected.map(String))).then(ok => { if (ok) { setSelected([]); setOpen(false); } }); }} className="space-y-3">
    {message}
    <TeacherPicker teachers={teachers} selected={selected} onChange={setSelected} dueDate={dueDate} leave={leave} courses={courses} departmentId={departmentId} exclude={assigned} error={fieldError("assignees")} />
    <div className="flex flex-wrap gap-2">
      <button disabled={pending || !selected.length} className="inline-flex min-h-11 items-center rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white disabled:opacity-60">Add {selected.length || ""} {selected.length === 1 ? "teacher" : "teachers"}</button>
      <button type="button" onClick={() => setOpen(false)} className={`${outline} border-[var(--color-line)] bg-white`}>Cancel</button>
    </div>
  </form>;
}

/** Close, reopen, or cancel with a reason (D-7). */
export function DutyStatusControls({ dutyId, status, updatedAt, notDone }: { dutyId: number; status: "open" | "closed" | "cancelled"; updatedAt: string; notDone: number }) {
  const id = useId();
  const { pending, run, message, fieldError } = useRun();
  const [ask, dialog] = useConfirm();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  if (status === "cancelled") return null;
  return <div className="space-y-2">
    {dialog}{message}
    {cancelling ? <form onSubmit={e => { e.preventDefault(); void run(() => setDutyStatusAction(dutyId, "cancelled", reason, updatedAt)); }} className="space-y-2 rounded-md border border-[var(--color-clay)]/35 bg-clay-tint p-3">
      <label className="block text-[13px] font-semibold">Reason for cancelling
        <textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} maxLength={CANCEL_MAX + 20} autoFocus aria-describedby={`${id}-hint`} aria-invalid={fieldError("reason") ? true : undefined} className={control} />
        <span id={`${id}-hint`} className={`mt-1 block text-[11.5px] ${fieldError("reason") ? "font-semibold text-[var(--color-clay)]" : "font-normal text-ink-2"}`}>{fieldError("reason") ?? `${CANCEL_MIN}–${CANCEL_MAX} characters. The duty leaves every assignee's lists and stays here under Cancelled.`}</span></label>
      <div className="flex flex-wrap gap-2">
        <button disabled={pending} className={`${outline} border-[var(--color-clay)] bg-[var(--color-clay)] text-white`}>Cancel duty</button>
        <button type="button" onClick={() => setCancelling(false)} className={`${outline} border-[var(--color-line)] bg-white`}>Keep it</button>
      </div>
    </form> : <div className="flex flex-wrap gap-2">
      {status === "open" ? <button type="button" disabled={pending} onClick={() => void (async () => {
        if (await ask({ title: "Close this duty?", confirmLabel: "Close duty", body: notDone ? `${notDone} ${notDone === 1 ? "teacher has" : "teachers have"} not done it; they will read “Closed, not done”. You can reopen it later.` : "Everyone has done it. You can reopen it later." }))
          await run(() => setDutyStatusAction(dutyId, "closed", undefined, updatedAt));
      })()} className={`${outline} border-[var(--color-pine)] bg-white text-[var(--color-pine)]`}>Close</button>
        : <button type="button" disabled={pending} onClick={() => void run(() => setDutyStatusAction(dutyId, "open", undefined, updatedAt))} className={`${outline} border-[var(--color-pine)] bg-white text-[var(--color-pine)]`}>Reopen</button>}
      {status === "open" && <button type="button" disabled={pending} onClick={() => setCancelling(true)} className={`${outline} border-[var(--color-clay)] bg-white text-[var(--color-clay)]`}>Cancel duty</button>}
    </div>}
  </div>;
}
