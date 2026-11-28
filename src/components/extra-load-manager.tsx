"use client";

import { useTermActions } from "@/components/term-write-context";

import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import { FileText, Plus, Printer, Trash2 } from "lucide-react";

import { fmtRange } from "@/lib/time";
import type { ActionResult } from "@/lib/actions";
import { useConfirm } from "@/components/confirm-dialog";
import { isExtraLoadEligible } from "@/lib/extra-load";
import { formatTaka, versionLabel } from "@/lib/policy-versions";
import { formatWorkloadUnits } from "@/lib/workload";

interface Teacher { id: number; fullName: string; shortCode: string; designation: string | null }
interface Group { id: number; courseCode: string; courseTitle: string; audience: string; teacherIds: number[] }
interface Entry {
  id: number; teacherId: number; teacherName: string; teacherShortCode: string;
  classDate: string; startMinutes: number; endMinutes: number;
  courseCodeSnapshot: string; batchLabelSnapshot: string; rate: number | null; policyVersion: number | null;
  changeKind?: "Make-up" | "Substitute" | null;
}
/** RUT-05B D-6: a make-up or covered class offered for extra load, or the reason it cannot be. */
export type ChangeClaim =
  | { ok: true; changeId: number; teacherId: number; teacherName: string; role: "Make-up" | "Substitute"; classDate: string; startMinutes: number; endMinutes: number; classLabel: string }
  | { ok: false; changeId: number; reason: string };
interface Summary { teacher: Teacher; assignedWorkloadUnits: number; hasUnverifiedExternal: boolean; classCount: number; amount: number | null; rates: number[] }
interface Manual { id: number; teacherName: string; classCount: number; amount: number | null; rate: number | null; policyVersion: number | null; notes: string | null }

const control = "w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 py-2 text-[12.5px]";

export function ExtraLoadManager({
  groups, entries, summaries, manualRows, threshold, rate, multipleRates = false, termStart, termEnd, canReview, canSubmit, claim = null,
}: {
  groups: Group[];
  entries: Entry[];
  summaries: Summary[];
  manualRows: Manual[];
  threshold: number | null;
  rate: number | null;
  multipleRates?: boolean;
  termStart: string;
  termEnd: string;
  canReview: boolean;
  canSubmit: boolean;
  claim?: ChangeClaim | null;
}) {
  const { createExtraLoadClassAction, createManualTopSheetRowAction, deleteExtraLoadClassAction, deleteManualTopSheetRowAction } = useTermActions();
  const [ask, confirmDialog] = useConfirm();
  const eligibleNow = (units: number) => threshold != null && isExtraLoadEligible(units, threshold);
  const eligible = summaries.filter((row) => eligibleNow(row.assignedWorkloadUnits));
  const printable = summaries.filter((row) => eligibleNow(row.assignedWorkloadUnits) || row.classCount > 0);
  const [teacherId, setTeacherId] = useState(eligible[0]?.teacher.id ?? 0);
  const [from, setFrom] = useState(termStart);
  const [to, setTo] = useState(termEnd);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  const classForm = useRef<HTMLFormElement>(null);
  const manualForm = useRef<HTMLFormElement>(null);
  const claimForm = useRef<HTMLFormElement>(null);
  const assignedGroups = useMemo(() => groups.filter((group) => group.teacherIds.includes(teacherId)), [groups, teacherId]);

  const submit = (form: HTMLFormElement, action: (data: FormData) => Promise<ActionResult>) => {
    startTransition(async () => {
      const response = await action(new FormData(form));
      setResult(response);
      if (response.ok) form.reset();
    });
  };

  return (
    <div className="space-y-4">{confirmDialog}
      {result && <p role="status" aria-live="polite" className={`rounded-md border px-3 py-2 text-[12px] ${result.ok ? "border-[var(--color-pine)]/30 bg-[var(--color-pine)]/5 text-[var(--color-pine)]" : "border-[var(--color-clay)]/30 bg-[var(--color-clay)]/5 text-[var(--color-clay)]"}`}>{result.message}</p>}

      <p className="text-[12.5px] text-ink-2">Eligibility uses recorded workload allocations, including recorded external work. A sole one-credit sessional normally counts as 2; shared teaching follows its recorded allocation.</p>
      {summaries.some((row) => row.hasUnverifiedExternal) && <p className="text-[12px] text-muted">External teaching is pending verification for the teachers marked below. Their recorded total is a known minimum, not a confirmed university-wide figure.</p>}

      {claim && <section className="ruled rounded-lg border-l-4 border-l-[var(--color-pine)]" aria-labelledby="claim-heading">
        <header className="border-b border-[var(--color-line-soft)] px-4 py-3">
          <h2 id="claim-heading" className="font-display text-[15px] font-semibold">Record a class change as extra load</h2>
          <p className="mt-0.5 text-[11.5px] text-muted">The class, date and time come from the recorded change and cannot be edited here. The threshold in force on the class date is checked when saving.</p>
        </header>
        {claim.ok ? <form ref={claimForm} className="grid gap-3 p-4 sm:grid-cols-[1fr_auto] sm:items-end" onSubmit={(event) => { event.preventDefault(); submit(claimForm.current!, createExtraLoadClassAction); }}>
          <input type="hidden" name="classChangeId" value={claim.changeId} />
          <input type="hidden" name="teacherId" value={claim.teacherId} />
          <dl className="grid gap-x-4 gap-y-1 text-[12.5px] sm:grid-cols-[auto_1fr]">
            <dt className="micro-label">{claim.role}</dt><dd className="font-semibold">{claim.classLabel}</dd>
            <dt className="micro-label">Date and time</dt><dd className="font-mono">{claim.classDate} · {fmtRange(claim.startMinutes, claim.endMinutes)}</dd>
            <dt className="micro-label">Teacher</dt><dd>{claim.teacherName}</dd>
            <dt className="micro-label">Change</dt><dd className="font-mono">#{claim.changeId}</dd>
          </dl>
          <div className="grid gap-2">
            <label><span className="micro-label mb-1 block">Notes (optional)</span><input name="notes" className={control} /></label>
            <button disabled={pending || (result?.ok ?? false)} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[12.5px] font-semibold text-white disabled:opacity-50"><Plus size={14} />{pending ? "Saving…" : "Record as extra load"}</button>
          </div>
        </form> : <p role="status" className="px-4 py-3 text-[12.5px]"><strong>Change #{claim.changeId} cannot be recorded as extra load.</strong> {claim.reason}</p>}
      </section>}

      <div className={canSubmit ? "grid gap-4 xl:grid-cols-[1.05fr_1.35fr]" : "grid gap-4"}>
        {canSubmit && <section className="ruled rounded-lg">
          <header className="border-b border-[var(--color-line-soft)] px-4 py-3">
            <h2 className="font-display text-[15px] font-semibold">Record a daily extra class</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">{threshold == null ? "No approved threshold yet; extra classes cannot be recorded." : `Only teachers above ${formatWorkloadUnits(threshold)} workload credit-hours are eligible today. The threshold in force on the class date is checked when saving.`}</p>
          </header>
          <form ref={classForm} className="grid gap-3 p-4" onSubmit={(event) => { event.preventDefault(); submit(classForm.current!, createExtraLoadClassAction); }}>
            <label>
              <span className="micro-label mb-1 block">Teacher</span>
              <select name="teacherId" value={teacherId} onChange={(event) => setTeacherId(Number(event.target.value))} className={control} required>
                {eligible.length === 0 && <option value="">No teacher is currently above the threshold</option>}
                {eligible.map((row) => <option key={row.teacher.id} value={row.teacher.id}>{row.teacher.shortCode} · {row.teacher.fullName} ({formatWorkloadUnits(row.assignedWorkloadUnits)} workload credit-hours){row.hasUnverifiedExternal ? " · external pending" : ""}</option>)}
              </select>
            </label>
            <label>
              <span className="micro-label mb-1 block">Extra-load course</span>
              <select name="teachingGroupId" className={control} required>
                <option value="">Choose assigned course…</option>
                {assignedGroups.map((group) => <option key={group.id} value={group.id}>{group.courseCode} · {group.audience} · {group.courseTitle}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-3 gap-2">
              <label><span className="micro-label mb-1 block">Date</span><input name="classDate" type="date" min={termStart} max={termEnd} className={control} required /></label>
              <label><span className="micro-label mb-1 block">Start</span><input name="startTime" type="time" className={control} required /></label>
              <label><span className="micro-label mb-1 block">End</span><input name="endTime" type="time" className={control} required /></label>
            </div>
            <label><span className="micro-label mb-1 block">Notes (optional)</span><input name="notes" placeholder="e.g. replacement class" className={control} /></label>
            <button disabled={pending || eligible.length === 0} className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 py-2.5 text-[12.5px] font-semibold text-white disabled:opacity-50"><Plus size={14} />{pending ? "Saving…" : "Add extra class"}</button>
          </form>
        </section>}

        <section className="ruled rounded-lg">
          <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--color-line-soft)] px-4 py-3">
            <div><h2 className="font-display text-[15px] font-semibold">Print center</h2><p className="mt-0.5 text-[11.5px] text-muted">{canReview ? "Top sheet combines app records and manually entered teachers." : "Print your detailed extra-class sheet."}</p></div>
            {canReview && <Link href={`/extra-load/top-sheet/print?from=${from}&to=${to}`} target="_blank" className="inline-flex items-center gap-1.5 rounded-md bg-[var(--color-ink)] px-3 py-2 text-[12px] font-semibold text-white"><Printer size={13} />Top sheet</Link>}
          </header>
          <div className="p-4">
            <div className="mb-3 grid grid-cols-2 gap-2">
              <label><span className="micro-label mb-1 block">From</span><input type="date" value={from} min={termStart} max={termEnd} onChange={(e) => setFrom(e.target.value)} className={control} /></label>
              <label><span className="micro-label mb-1 block">To</span><input type="date" value={to} min={termStart} max={termEnd} onChange={(e) => setTo(e.target.value)} className={control} /></label>
            </div>
            <div role="region" aria-label="Eligible teachers and existing claims" tabIndex={0} className="table-region overflow-x-auto">
              <table className="w-full min-w-[560px] text-[12px] [&_th]:px-2 [&_td]:px-2">
                <thead><tr className="border-b border-[var(--color-line)] text-left"><th className="py-1.5">Teacher</th><th>Workload credit-hours</th><th>Classes</th><th>Amount</th><th className="text-right">Sheet</th></tr></thead>
                <tbody>{printable.length === 0 ? <tr><td colSpan={5} className="py-4 text-muted">No eligible teachers or recorded claims.</td></tr> : printable.map((row) => <tr key={row.teacher.id} className="border-b border-[var(--color-line-soft)]">
                  <td className="py-2 font-medium">{row.teacher.fullName}
                    {!eligibleNow(row.assignedWorkloadUnits) && <span className="block text-[11px] text-muted">Existing claims only</span>}
                    {row.hasUnverifiedExternal && <span className="block text-[11px] text-muted">External teaching pending verification</span>}
                  </td><td className="font-mono">{formatWorkloadUnits(row.assignedWorkloadUnits)}</td><td className="font-mono">{row.classCount}</td><td className="font-mono">{row.amount == null ? "Not priced" : `৳${formatTaka(row.amount)}`}{row.rates.length > 1 && <span className="block text-[10.5px] text-muted">{row.rates.map(formatTaka).join(" / ")} by date</span>}</td>
                  <td className="text-right"><Link href={`/extra-load/teacher/${row.teacher.id}/print?from=${from}&to=${to}`} target="_blank" className="inline-flex items-center gap-1 text-[var(--color-pine)] hover:underline"><FileText size={12} />Print</Link></td>
                </tr>)}</tbody>
              </table>
            </div>
            <p className="mt-2 text-[10.5px] text-muted">{rate == null ? "Payments are not priced until a baseline policy is approved." : `Payment today: ৳${formatTaka(rate)} per recorded class${multipleRates ? "; earlier classes keep the rate in force on their date" : ""}.`} Signatures remain blank on print.</p>
          </div>
        </section>
      </div>

      <section className="ruled rounded-lg">
        <header className="border-b border-[var(--color-line-soft)] px-4 py-3"><h2 className="font-display text-[15px] font-semibold">Recorded extra classes</h2></header>
        <div role="region" aria-label="Recorded extra classes" tabIndex={0} className="table-region overflow-x-auto p-4">
          <table className="routine-table text-[12px]"><thead><tr>{["Date", "Teacher", "Course", "Batch / audience", "Time", "Rate", ""].map((h) => <th key={h} className="px-2.5 py-2 text-left"><span className="micro-label">{h}</span></th>)}</tr></thead>
            <tbody>{entries.length === 0 ? <tr><td colSpan={7} className="px-3 py-6 text-center text-muted">No extra classes recorded yet.</td></tr> : entries.map((entry) => <tr key={entry.id}>
              <td className="px-2.5 py-2 font-mono">{entry.classDate}</td><td className="px-2.5 py-2">{entry.teacherShortCode} · {entry.teacherName}</td><td className="px-2.5 py-2 font-mono font-semibold">{entry.courseCodeSnapshot}{entry.changeKind && <span className="ml-1.5 rounded-sm bg-[var(--color-pine)]/10 px-1 py-0.5 font-sans text-[10.5px] font-semibold text-[var(--color-pine)]">{entry.changeKind}</span>}</td><td className="px-2.5 py-2">{entry.batchLabelSnapshot}</td><td className="px-2.5 py-2 font-mono">{fmtRange(entry.startMinutes, entry.endMinutes)}</td><td className="whitespace-nowrap px-2.5 py-2 font-mono">{entry.rate == null ? "—" : `৳${formatTaka(entry.rate)}`}{entry.policyVersion != null && <span className="ml-1 text-[10.5px] text-muted">{versionLabel(entry.policyVersion)}</span>}</td>
              <td className="px-2.5 py-2 text-right">{canSubmit && <button type="button" aria-label={`Remove extra class ${entry.courseCodeSnapshot} on ${entry.classDate}`} title="Remove" disabled={pending} onClick={async () => { if (await ask({ title: `Remove ${entry.courseCodeSnapshot} on ${entry.classDate}?`, body: `This extra class will no longer count toward ${entry.teacherName}'s claim or appear on printed sheets.`, confirmLabel: "Remove extra class" })) startTransition(async () => setResult(await deleteExtraLoadClassAction(entry.id))); }} className="rounded p-1 text-[var(--color-clay)] hover:bg-[var(--color-clay)]/10"><Trash2 size={13} aria-hidden="true" /></button>}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>

      {canReview && <section className="ruled rounded-lg">
        <header className="border-b border-[var(--color-line-soft)] px-4 py-3"><h2 className="font-display text-[15px] font-semibold">Manual top-sheet entries</h2><p className="mt-0.5 text-[11.5px] text-muted">For teachers who keep their detailed sheet outside this application.</p></header>
        <div className="grid gap-4 p-4 xl:grid-cols-[1fr_1.2fr]">
          <form ref={manualForm} className="grid grid-cols-2 gap-2" onSubmit={(event) => { event.preventDefault(); submit(manualForm.current!, createManualTopSheetRowAction); }}>
            <label className="col-span-2"><span className="micro-label mb-1 block">Teacher name</span><input name="teacherName" placeholder="e.g. Md. Forhan Shahriar Fahim" className={control} required /></label>
            <label><span className="micro-label mb-1 block">Number of classes</span><input name="classCount" type="number" min="0" step="1" className={control} required /></label>
            <label><span className="micro-label mb-1 block">Rate override (optional)</span><input name="rateOverride" type="number" min="0" step="0.01" placeholder={rate == null ? "not recorded" : String(rate)} className={control} /></label>
            <label><span className="micro-label mb-1 block">Amount override</span><input name="amountOverride" type="number" min="0" step="0.01" placeholder="auto" className={control} /></label>
            <label><span className="micro-label mb-1 block">Note</span><input name="notes" placeholder="optional" className={control} /></label>
            <button disabled={pending} className="col-span-2 rounded-md border border-[var(--color-pine)] px-3 py-2 text-[12px] font-semibold text-[var(--color-pine)]">Add manual row</button>
          </form>
          <div>{manualRows.length === 0 ? <p className="rounded-md border border-dashed border-[var(--color-line)] p-4 text-center text-[12px] text-muted">No manual teachers added.</p> : manualRows.map((row) => <div key={row.id} className="flex items-center gap-3 border-b border-[var(--color-line-soft)] py-2 text-[12px]"><span className="font-medium">{row.teacherName}</span><span className="ml-auto font-mono">{row.classCount} × class</span><span className="font-mono font-semibold">{row.amount == null ? "Not priced" : `৳${formatTaka(row.amount)}`}</span><button aria-label={`Remove manual row for ${row.teacherName}`} onClick={() => startTransition(async () => setResult(await deleteManualTopSheetRowAction(row.id)))} className="text-[var(--color-clay)]"><Trash2 size={13} /></button></div>)}</div>
        </div>
      </section>}
    </div>
  );
}
