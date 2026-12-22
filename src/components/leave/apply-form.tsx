"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { applyLeaveAction, previewLeaveAction, type LeavePreview } from "@/lib/leave-actions";
import { ARRANGEMENTS_MAX, REASON_MAX, REASON_MIN, allowanceLabel, allowanceFor, leaveYear, shortDay } from "@/lib/leave";
import { ATTACH_ACCEPT, ATTACH_HINT, submissionRefusal } from "@/lib/leave-files";
import { invalid, type ActionResult } from "@/lib/action-result";

interface TypeChoice { id: number; name: string; halfDays: boolean; status: string; departmentId: number; allowances: { year: number; days: number | null }[] }
interface TeacherChoice { id: number; shortCode: string; fullName: string; departmentId: number | null }

const control = "mt-1 block w-full min-h-11 rounded-md border border-[#818f83] bg-white px-2.5 py-2 text-[13.5px] font-normal";
const label = "block text-[13px] font-semibold";

/** LEAVE-01A Apply: the preview (days, balance, affected classes) updates as the form changes. The balance warns but never blocks (D-3). */
export function ApplyForm({ types, ownTeacherId, teachers, initialTeacherId, today }: {
  types: TypeChoice[]; ownTeacherId: number | null; teachers: TeacherChoice[]; initialTeacherId: number | null; today: string;
}) {
  const id = useId();
  const router = useRouter();
  const [teacherId, setTeacherId] = useState(initialTeacherId ? String(initialTeacherId) : "");
  const teacher = teachers.find(t => String(t.id) === teacherId);
  const available = useMemo(() => types.filter(t => t.status === "active" && (!teacher || t.departmentId === teacher.departmentId)), [types, teacher]);
  const [typeId, setTypeId] = useState(available.length === 1 ? String(available[0].id) : "");
  const type = available.find(t => String(t.id) === typeId);
  const [length, setLength] = useState<"days" | "half">("days");
  const [half, setHalf] = useState<"first" | "second" | "">("");
  const [firstDate, setFirstDate] = useState(today);
  const [lastDate, setLastDate] = useState(today);
  const [reason, setReason] = useState("");
  const [arrangements, setArrangements] = useState("");
  const [preview, setPreview] = useState<{ key: string; value: LeavePreview } | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const status = useRef<HTMLDivElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const recordingFor = teacherId !== "" && Number(teacherId) !== ownTeacherId;

  const raw = useMemo(() => ({ teacherId: teacherId || undefined, typeId, length, half: length === "half" ? half : "", firstDate, lastDate: length === "half" ? firstDate : lastDate,
    reason: reason.trim().length >= REASON_MIN ? reason : "preview", arrangements }), [teacherId, typeId, length, half, firstDate, lastDate, reason, arrangements]);
  // The reason never changes the preview, so typing it does not trigger one.
  const key = JSON.stringify({ ...raw, reason: undefined, arrangements: undefined });
  const ready = !!typeId && !!firstDate && (length === "days" ? !!lastDate : !!half) && (ownTeacherId != null || !!teacherId);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    const timer = setTimeout(() => {
      previewLeaveAction({ ...JSON.parse(key), reason: "preview", arrangements: "" })
        .then(value => { if (live) setPreview({ key, value }); })
        .catch(() => { if (live) setPreview({ key, value: { ok: false, message: "The preview could not be loaded. Try again." } }); });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [key, ready]);
  const shown = ready && preview?.key === key ? preview.value : null;
  const fieldErrors = result?.outcome?.kind === "validation" ? result.outcome.fieldErrors : {};
  const error = (field: string) => fieldErrors[field]?.[0] ?? shown?.errors?.[field];
  const describe = (field: string) => ({ "aria-invalid": error(field) ? true : undefined, "aria-describedby": `${id}-${field}-${error(field) ? "error" : "hint"}` });
  const fieldError = (field: string) => error(field) ? <span id={`${id}-${field}-error`} role="alert" className="mt-1 block text-[12px] font-semibold text-[var(--color-clay)]">{error(field)}</span> : null;

  async function submit() {
    if (pending) return;
    setPending(true); setResult(null);
    let response: ActionResult;
    // LEAVE-01B: the fields and any files go in one form, so the application and its files are saved together.
    const form = new FormData();
    for (const [key, value] of Object.entries({ ...raw, reason, arrangements })) if (value !== undefined) form.append(key, String(value));
    const chosen = Array.from(files.current?.files ?? []);
    for (const file of chosen) form.append("files", file);
    // Checked here too: a host can cut off an oversized request before the server could explain it.
    const refusal = submissionRefusal(chosen);
    try { response = refusal ? invalid(refusal, { files: [refusal] }) : await applyLeaveAction(form); }
    catch { response = { ok: false, message: "The result could not be confirmed. Open My leave to check before trying again." }; }
    setPending(false);
    if (response.ok && response.outcome?.kind === "success" && response.outcome.entityId) { router.push(`/leave/${response.outcome.entityId}?sent=1`); return; }
    setResult(response);
    requestAnimationFrame(() => status.current?.focus());
  }

  if (!types.some(t => t.status === "active")) return <p role="status" className="rounded-md border border-dashed border-[var(--color-line)] bg-wash px-3 py-2.5 text-[13px]">
    Leave types are not set up yet. An academic administrator adds them under Leave › Leave types.</p>;

  return <form noValidate onSubmit={e => { e.preventDefault(); void submit(); }} className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
    <div className="ruled min-w-0 rounded-lg bg-white p-4">
      <div ref={status} tabIndex={-1} role={result && !result.ok ? "alert" : "status"} className={result && !result.ok ? "mb-3 rounded-md border border-[var(--color-clay)]/35 bg-clay-tint px-3 py-2 text-[13px] text-[var(--color-clay)]" : "sr-only"}>{result && !result.ok ? result.message : ""}</div>
      {teachers.length > 0 && <label className={`${label} mb-3`}>Teacher
        <select value={teacherId} onChange={e => { setTeacherId(e.target.value); setTypeId(""); }} className={control} {...describe("teacherId")}>
          {ownTeacherId == null && <option value="">Choose a teacher</option>}
          {teachers.map(t => <option key={t.id} value={t.id}>{t.shortCode} · {t.fullName}{t.id === ownTeacherId ? " (you)" : ""}</option>)}</select>
        <span id={`${id}-teacherId-hint`} className="mt-1 block text-[11.5px] font-normal text-muted">{recordingFor ? "You are recording this application for the teacher. An approver still decides it." : "Apply for yourself, or choose a teacher to record an application for them."}</span>
        {fieldError("teacherId")}</label>}
      <label className={label}>Leave type
        <select value={typeId} onChange={e => setTypeId(e.target.value)} className={control} {...describe("typeId")}>
          <option value="">Choose a leave type</option>
          {available.map(t => <option key={t.id} value={t.id}>{t.name} — {allowanceLabel(allowanceFor(t, leaveYear(firstDate || today)))} a year</option>)}</select>
        <span id={`${id}-typeId-hint`} className="sr-only">Required.</span>{fieldError("typeId")}</label>

      <fieldset className="mt-4"><legend className="text-[13px] font-semibold">Length</legend>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {(["days", "half"] as const).map(v => <label key={v} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3 text-[13px] ${length === v ? "border-[var(--color-pine)] bg-[var(--color-pine-tint)] font-semibold" : "border-[var(--color-line)] bg-white"} ${v === "half" && type && !type.halfDays ? "opacity-50" : ""}`}>
            <input type="radio" name="length" value={v} checked={length === v} disabled={v === "half" && !!type && !type.halfDays} onChange={() => setLength(v)} className="accent-[var(--color-pine)]" />{v === "days" ? "Whole days" : "Half day"}</label>)}
        </div>
        {type && !type.halfDays && <p className="mt-1 text-[11.5px] text-muted">{type.name} cannot be taken as a half day.</p>}
      </fieldset>

      {length === "days" ? <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className={label}>First date<input type="date" value={firstDate} onChange={e => setFirstDate(e.target.value)} className={control} {...describe("firstDate")} /><span id={`${id}-firstDate-hint`} className="sr-only">Required.</span>{fieldError("firstDate")}</label>
        <label className={label}>Last date<input type="date" value={lastDate} min={firstDate} onChange={e => setLastDate(e.target.value)} className={control} {...describe("lastDate")} /><span id={`${id}-lastDate-hint`} className="sr-only">Required.</span>{fieldError("lastDate")}</label>
      </div> : <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className={label}>Date<input type="date" value={firstDate} onChange={e => setFirstDate(e.target.value)} className={control} {...describe("firstDate")} /><span id={`${id}-firstDate-hint`} className="sr-only">Required.</span>{fieldError("firstDate")}</label>
        <fieldset><legend className="text-[13px] font-semibold">Which half</legend>
          <div className="mt-1 flex flex-wrap gap-1.5" aria-invalid={error("half") ? true : undefined}>
            {(["first", "second"] as const).map(v => <label key={v} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3 text-[13px] ${half === v ? "border-[var(--color-pine)] bg-[var(--color-pine-tint)] font-semibold" : "border-[var(--color-line)] bg-white"}`}>
              <input type="radio" name="half" value={v} checked={half === v} onChange={() => setHalf(v)} className="accent-[var(--color-pine)]" />{v === "first" ? "First half (before 13:00)" : "Second half (from 13:00)"}</label>)}
          </div>{fieldError("half")}</fieldset>
      </div>}

      <label className={`${label} mt-4`}>Reason <span className="ml-1 text-[11px] font-bold uppercase tracking-wide text-[var(--color-clay)]">Private</span>
        <textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} maxLength={REASON_MAX + 50} className={control} {...describe("reason")} />
        <span id={`${id}-reason-hint`} className="mt-1 block text-[11.5px] font-normal text-muted">{REASON_MIN}–{REASON_MAX} characters. Seen only by {recordingFor ? "the teacher, you" : "you"} and the approvers.</span>{fieldError("reason")}</label>
      <label className={`${label} mt-4`}>Note on arrangements (optional)
        <textarea rows={2} value={arrangements} onChange={e => setArrangements(e.target.value)} maxLength={ARRANGEMENTS_MAX + 50} className={control} {...describe("arrangements")}
          placeholder="For example: TCR has agreed to cover CSE 3101 on Tuesday." />
        <span id={`${id}-arrangements-hint`} className="mt-1 block text-[11.5px] font-normal text-muted">Up to {ARRANGEMENTS_MAX} characters. Routine coordinators see this note, not the reason.</span>{fieldError("arrangements")}</label>
      <label className={`${label} mt-4`}>Attachments (optional) <span className="ml-1 text-[11px] font-bold uppercase tracking-wide text-[var(--color-clay)]">Private</span>
        <input ref={files} type="file" name="files" multiple accept={ATTACH_ACCEPT} className={`${control} file:mr-3 file:rounded file:border-0 file:bg-[var(--color-pine-tint)] file:px-2 file:py-1 file:font-semibold`} {...describe("files")} />
        <span id={`${id}-files-hint`} className="mt-1 block text-[11.5px] font-normal text-muted">{ATTACH_HINT} Only {recordingFor ? "the teacher, you" : "you"}, the approvers and leave managers can open them. You can also add them later.</span>{fieldError("files")}</label>

      <div className="mt-5 flex flex-wrap gap-2 border-t border-[var(--color-line-soft)] pt-4">
        <button type="submit" disabled={pending} className="inline-flex min-h-11 items-center rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white disabled:opacity-60">{pending ? "Sending…" : recordingFor ? "Record application" : "Send application"}</button>
        <Link href="/leave" className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-line)] bg-white px-4 text-[13.5px] font-medium">Cancel</Link>
      </div>
    </div>

    <aside aria-label="Preview" aria-live="polite" className="min-w-0 space-y-3">
      {!ready ? <p className="rounded-md border border-dashed border-[var(--color-line)] bg-wash px-3 py-2.5 text-[13px]">Choose a type and dates to see the days counted, the balance and the classes affected.</p>
        : !shown ? <p className="rounded-md border border-[var(--color-line)] bg-white px-3 py-2.5 text-[13px] text-muted">Updating the preview…</p>
        : shown.count == null ? <p className="rounded-md border border-[var(--color-line)] bg-white px-3 py-2.5 text-[13px]">{shown.message}</p>
        : <>
          <section className="ruled rounded-lg bg-white"><h2 className="border-b border-[var(--color-line-soft)] bg-wash px-3 py-1.5 text-[11.5px] font-bold uppercase tracking-wide text-muted">Days</h2>
            <p className="px-3 py-2 text-[13px]"><b>{shown.count}</b></p>{shown.uncovered && <p className="px-3 pb-2 text-[12px] text-muted">{shown.uncovered}</p>}</section>
          <section className="ruled rounded-lg bg-white"><h2 className="border-b border-[var(--color-line-soft)] bg-wash px-3 py-1.5 text-[11.5px] font-bold uppercase tracking-wide text-muted">Balance</h2>
            <p className="px-3 py-2 text-[13px]">{shown.balance?.label}</p>
            {shown.balance?.warning && <p className="mx-3 mb-2 rounded-md bg-gold-tint px-2.5 py-1.5 text-[12.5px] text-gold-text"><b>Over the allowance.</b> {shown.balance.warning} You can still send it; the approver decides.</p>}</section>
          {shown.overlap && <p role="alert" className="rounded-md border border-[var(--color-clay)]/35 bg-clay-tint px-3 py-2 text-[13px] text-[var(--color-clay)]">{shown.overlap} Change the dates; overlapping leave is refused.</p>}
          <section className="ruled rounded-lg bg-white"><h2 className="border-b border-[var(--color-line-soft)] bg-wash px-3 py-1.5 text-[11.5px] font-bold uppercase tracking-wide text-muted">Affected classes{shown.affected ? ` · ${shown.affected.length}` : ""}</h2>
            {shown.affected == null ? <p className="px-3 py-2 text-[12.5px] text-muted">No active term schedule to check.</p>
              : !shown.affected.length ? <p className="px-3 py-2 text-[12.5px] text-muted">No classes on these dates.</p>
              : <ul className="px-3 py-1 text-[12.5px]">{shown.affected.map((a, i) => <li key={i} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2 border-t border-dotted border-[var(--color-line)] py-1.5 first:border-t-0">
                <span className="font-semibold">{shortDay(a.date)} · {a.time}</span><span>{a.course}<span className="block text-muted">{a.arrangement}</span></span></li>)}</ul>}
            {!!shown.outsideTerm && <p className="px-3 pb-2 text-[12px] text-muted">{shown.outsideTerm} date(s) are outside the active term and are not checked for classes.</p>}
          </section>
          <p className="text-[12px] text-muted">After you send it, the routine coordinator arranges each class. Nothing is cancelled automatically.</p>
        </>}
    </aside>
  </form>;
}
