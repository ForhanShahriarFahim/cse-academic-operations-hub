"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/confirm-dialog";
import { saveLeaveTypeAction, setLeaveTypeStatusAction } from "@/lib/leave-actions";
import { ALLOWANCE_MAX, ALLOWANCE_MIN, TYPE_NAME_MAX, TYPE_NAME_MIN, allowanceFor, allowanceLabel, type LeaveType } from "@/lib/leave";
import type { ActionResult } from "@/lib/action-result";

const control = "mt-1 block w-full min-h-11 rounded-md border border-[#818f83] bg-white px-2.5 py-2 text-[13.5px] font-normal";

/** LEAVE-01A D-1: department leave types with an allowance per effective year. Nothing is preloaded. */
export function TypesManager({ types, departments, year, usage }: {
  types: LeaveType[]; departments: { id: number; code: string }[]; year: number; usage: Record<number, number>;
}) {
  const [editing, setEditing] = useState<LeaveType | "new" | null>(types.length ? null : "new");
  const [notice, setNotice] = useState<ActionResult | null>(null);
  const [ask, dialog] = useConfirm();
  const router = useRouter();
  const status = useRef<HTMLDivElement>(null);
  const announce = (r: ActionResult) => { setNotice(r); requestAnimationFrame(() => status.current?.focus()); };

  return <div className="space-y-4">
    {dialog}
    <div ref={status} tabIndex={-1} role={notice && !notice.ok ? "alert" : "status"}
      className={notice ? `rounded-md border px-3 py-2 text-[13px] ${notice.ok ? "border-[#b9ccb9] bg-pine-tint text-[var(--color-pine)]" : "border-[var(--color-clay)]/35 bg-clay-tint text-[var(--color-clay)]"}` : "sr-only"}>{notice?.message ?? ""}</div>
    {!types.length && <p className="rounded-md border border-[var(--color-gold)]/40 bg-gold-tint px-3 py-2 text-[13px] text-gold-text">Leave types are not set up yet. Add the department&apos;s own types and yearly allowances; the portal does not assume university rules.</p>}
    {types.length > 0 && <div role="region" aria-label="Leave types" tabIndex={0} className="table-region ruled relative max-w-full overflow-auto rounded-lg bg-white">
      <table className="w-full min-w-[40rem] text-[13px]">
        <thead><tr className="text-left text-[11.5px] uppercase tracking-wide text-muted">
          <th scope="col" className="px-3 py-2">Type</th><th scope="col" className="px-3 py-2">{year} allowance</th><th scope="col" className="px-3 py-2">Half days</th>
          <th scope="col" className="px-3 py-2">Status</th><th scope="col" className="px-3 py-2">History</th><th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{types.map(t => <tr key={t.id} className="border-t border-[var(--color-line-soft)]">
          <th scope="row" className="px-3 py-2 text-left font-semibold">{t.name}{departments.length > 1 ? <span className="ml-1 text-[11.5px] font-normal text-muted">{departments.find(d => d.id === t.departmentId)?.code}</span> : null}</th>
          <td className="px-3 py-2">{allowanceLabel(allowanceFor(t, year))}</td>
          <td className="px-3 py-2">{t.halfDays ? "Allowed" : "Not allowed"}</td>
          <td className="px-3 py-2">{t.status === "active" ? "Active" : "Retired"}</td>
          <td className="px-3 py-2 text-[12px] text-muted">{t.allowances.filter(a => a.year !== year).map(a => `${allowanceLabel(a)} from ${a.year}`).join("; ") || "—"}{usage[t.id] ? ` · used by ${usage[t.id]} application(s)` : ""}</td>
          <td className="px-3 py-2"><div className="flex flex-wrap justify-end gap-1.5">
            <button type="button" onClick={() => setEditing(t)} className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-line)] bg-white px-3 text-[12.5px] font-semibold" aria-label={`Edit ${t.name}`}>Edit</button>
            <button type="button" onClick={() => void (async () => {
              const retire = t.status === "active";
              if (retire && !await ask({ title: `Retire ${t.name}?`, confirmLabel: "Retire", body: "It can no longer be chosen for new applications. Existing applications and balances keep it." })) return;
              const r = await setLeaveTypeStatusAction(t.id, retire ? "retired" : "active", t.updatedAt);
              announce(r); if (r.ok) router.refresh();
            })()} className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-line)] bg-white px-3 text-[12.5px] font-semibold">{t.status === "active" ? "Retire" : "Reactivate"}</button>
          </div></td>
        </tr>)}</tbody>
      </table></div>}
    {editing ? <TypeForm key={editing === "new" ? "new" : editing.id} type={editing === "new" ? null : editing} departments={departments} year={year}
      onCancel={types.length ? () => setEditing(null) : null} onDone={r => { announce(r); setEditing(null); router.refresh(); }} />
      : <button type="button" onClick={() => setEditing("new")} className="inline-flex min-h-11 items-center rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white">Add a leave type</button>}
  </div>;
}

function TypeForm({ type, departments, year, onCancel, onDone }: {
  type: LeaveType | null; departments: { id: number; code: string }[]; year: number; onCancel: (() => void) | null; onDone: (r: ActionResult) => void;
}) {
  const id = useId();
  const current = type ? allowanceFor(type, year) : undefined;
  const [name, setName] = useState(type?.name ?? "");
  const [departmentId, setDepartmentId] = useState(String(type?.departmentId ?? departments[0]?.id ?? ""));
  const [halfDays, setHalfDays] = useState(type?.halfDays ?? false);
  const [unlimited, setUnlimited] = useState(current ? current.days == null : false);
  const [days, setDays] = useState(current?.days != null ? String(current.days) : "");
  const [from, setFrom] = useState(String(year));
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const errors = result?.outcome?.kind === "validation" ? result.outcome.fieldErrors : {};
  const err = (f: string) => errors[f]?.[0] ? <span id={`${id}-${f}-error`} role="alert" className="mt-1 block text-[12px] font-semibold text-[var(--color-clay)]">{errors[f][0]}</span> : null;
  const inv = (f: string) => errors[f]?.[0] ? { "aria-invalid": true, "aria-describedby": `${id}-${f}-error` } as const : {};

  async function submit() {
    if (pending) return;
    setPending(true); setResult(null);
    let r: ActionResult;
    try { r = await saveLeaveTypeAction({ id: type?.id ?? "", expectedUpdatedAt: type?.updatedAt, departmentId, name, halfDays, unlimited, days, year: from }); }
    catch { r = { ok: false, message: "The result could not be confirmed. Reload to check before trying again." }; }
    setPending(false);
    if (r.ok) onDone(r); else setResult(r);
  }

  return <form noValidate onSubmit={e => { e.preventDefault(); void submit(); }} className="ruled max-w-2xl rounded-lg bg-white p-4">
    <h2 className="font-display text-[17px] font-semibold">{type ? `Edit ${type.name}` : "Add a leave type"}</h2>
    {result && !result.ok && <p role="alert" className="mt-2 rounded-md bg-clay-tint px-3 py-2 text-[13px] text-[var(--color-clay)]">{result.message}</p>}
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      <label className="text-[13px] font-semibold">Name<input value={name} onChange={e => setName(e.target.value)} maxLength={TYPE_NAME_MAX + 10} className={control} {...inv("name")} />
        <span className="mt-1 block text-[11.5px] font-normal text-muted">{TYPE_NAME_MIN}–{TYPE_NAME_MAX} characters, unique in the department.</span>{err("name")}</label>
      {departments.length > 1 && !type ? <label className="text-[13px] font-semibold">Department<select value={departmentId} onChange={e => setDepartmentId(e.target.value)} className={control}>
        {departments.map(d => <option key={d.id} value={d.id}>{d.code}</option>)}</select></label> : <div />}
      <fieldset className="sm:col-span-2"><legend className="text-[13px] font-semibold">Yearly allowance</legend>
        <div className="mt-1 grid gap-3 sm:grid-cols-[auto_minmax(0,10rem)_minmax(0,10rem)] sm:items-end">
          <label className="inline-flex min-h-11 items-center gap-2 text-[13px]"><input type="checkbox" checked={unlimited} onChange={e => setUnlimited(e.target.checked)} className="h-5 w-5 accent-[var(--color-pine)]" />No limit</label>
          <label className="text-[12.5px] font-semibold text-muted">Days<input inputMode="decimal" value={unlimited ? "" : days} disabled={unlimited} onChange={e => setDays(e.target.value)} className={control} {...inv("days")} /></label>
          <label className="text-[12.5px] font-semibold text-muted">From year<input inputMode="numeric" value={from} onChange={e => setFrom(e.target.value)} className={control} {...inv("year")} /></label>
        </div>
        <span className="mt-1 block text-[11.5px] text-muted">{ALLOWANCE_MIN}–{ALLOWANCE_MAX} days in steps of 0.5. It applies from that year onwards; earlier years keep their allowance.</span>
        {err("days")}{err("year")}</fieldset>
      <label className="inline-flex min-h-11 items-center gap-2 text-[13px] sm:col-span-2"><input type="checkbox" checked={halfDays} onChange={e => setHalfDays(e.target.checked)} className="h-5 w-5 accent-[var(--color-pine)]" />Half days allowed</label>
    </div>
    <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--color-line-soft)] pt-3">
      <button type="submit" disabled={pending} className="inline-flex min-h-11 items-center rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white disabled:opacity-60">{pending ? "Saving…" : "Save leave type"}</button>
      {onCancel && <button type="button" onClick={onCancel} className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-line)] bg-white px-4 text-[13.5px]">Cancel</button>}
    </div>
  </form>;
}
