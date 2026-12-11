"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { FieldError, ResultNotice, fieldErrors } from "@/components/account/form-bits";
import { buttonClass, inputClass } from "@/components/account/styles";
import { Badge, Notice } from "@/components/ui";
import { copyCalendarAction } from "@/lib/calendar-actions";
import type { CopyProposalItem, CopySourceTerm } from "@/lib/calendar-copy";
import {
  REASON_MAX,
  REGULAR_CLASS_LABELS,
  SOURCE_MAX,
  URL_MAX,
  dateRange,
  kindLabel,
  type CalendarTerm,
  type TeachingRange,
} from "@/lib/calendar-records";
import type { CalendarResult } from "@/lib/calendar-store";

interface EditableRow {
  sourceEntryId: number;
  selected: boolean;
  kind: string;
  title: string;
  regularClasses: string | null;
  startDate: string;
  endDate: string;
  source: string;
  previousDates: string;
  previousSource: string;
  dateStatus: CopyProposalItem["dateStatus"];
}

export function CalendarCopyForm({
  targetTerm,
  revision,
  sources,
  selectedSource,
  sourceTeaching,
  proposalItems,
  excludedDaySwapsCount,
  returnHref,
}: {
  targetTerm: CalendarTerm;
  revision: number;
  sources: CopySourceTerm[];
  selectedSource: CopySourceTerm;
  sourceTeaching: TeachingRange | null;
  proposalItems: CopyProposalItem[];
  excludedDaySwapsCount: number;
  returnHref: string;
}) {
  const router = useRouter();
  const srcSelectId = useId(), sharedSrcId = useId(), sharedUrlId = useId(), reasonId = useId();
  const feedbackRef = useRef<HTMLDivElement>(null);

  const [sharedSource, setSharedSource] = useState("");
  const [sharedSourceUrl, setSharedSourceUrl] = useState("");
  const [reason, setReason] = useState("");
  const [rows, setRows] = useState<EditableRow[]>(() =>
    proposalItems.map(item => ({
      sourceEntryId: item.sourceEntryId,
      selected: item.defaultSelected,
      kind: item.kind,
      title: item.title,
      regularClasses: item.regularClasses,
      startDate: item.suggestedStartDate,
      endDate: item.suggestedEndDate,
      source: "",
      previousDates: item.previousDates,
      previousSource: item.previousSource,
      dateStatus: item.dateStatus,
    })),
  );
  const [result, setResult] = useState<CalendarResult | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (result && !result.ok) feedbackRef.current?.focus();
  }, [result]);

  function updateRow(sourceEntryId: number, patch: Partial<EditableRow>) {
    setRows(prev => prev.map(row => row.sourceEntryId === sourceEntryId ? { ...row, ...patch } : row));
  }

  const selected = rows.filter(r => r.selected && r.dateStatus !== "already_exists");

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      const res = await copyCalendarAction({
        termId: targetTerm.id,
        sourceTermId: selectedSource.id,
        revision,
        sharedSource,
        sharedSourceUrl,
        reason,
        items: selected.map(r => ({
          key: String(r.sourceEntryId),
          kind: r.kind,
          title: r.title,
          startDate: r.startDate,
          endDate: r.endDate || r.startDate,
          regularClasses: r.regularClasses,
          source: r.source,
          sourceUrl: "",
        })),
      });
      setResult(res);
      if (res.ok) {
        router.push(`${returnHref}?done=${encodeURIComponent(res.message)}`);
        router.refresh();
      }
    });
  }

  return (
    <div className="grid min-w-0 gap-5">
      <form method="get" className="ruled flex flex-wrap items-end gap-3 rounded-lg p-4">
        <div className="grid min-w-0 flex-1 basis-64 gap-1.5 text-[13.5px]">
          <label htmlFor={srcSelectId} className="font-semibold">Source term with recorded calendar</label>
          <select id={srcSelectId} name="source" defaultValue={String(selectedSource.id)} className={inputClass}>
            {sources.map(src => (
              <option key={src.id} value={src.id}>
                {src.name} ({src.status} · {src.entryCount} {src.entryCount === 1 ? "entry" : "entries"})
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={buttonClass.secondary}>Load source term</button>
      </form>

      <div className="rounded-lg border border-[var(--color-line)] bg-wash p-4 text-[13px]">
        {sourceTeaching ? (
          <p>
            <strong>{selectedSource.name} teaching dates (reference only):</strong> {dateRange(sourceTeaching.start, sourceTeaching.end)}.{" "}
            Teaching dates are never copied automatically — <Link className="font-semibold text-[var(--color-pine)] underline" href={`${returnHref}/teaching`}>Edit {targetTerm.name} teaching dates</Link>.
          </p>
        ) : (
          <p><strong>{selectedSource.name}</strong> has no recorded teaching dates.</p>
        )}
        {excludedDaySwapsCount > 0 && (
          <p className="mt-1 text-muted">
            {excludedDaySwapsCount} day {excludedDaySwapsCount === 1 ? "swap" : "swaps"} in {selectedSource.name} {excludedDaySwapsCount === 1 ? "is" : "are"} excluded automatically (one-off dated decisions).
          </p>
        )}
      </div>

      <form onSubmit={onSubmit} className="ruled grid min-w-0 gap-4 rounded-lg p-4 sm:p-5" noValidate>
        <div ref={feedbackRef} tabIndex={-1} className="outline-none" aria-live="polite">
          {result && !result.ok && <ResultNotice result={result} />}
          {result?.outcome?.kind === "stale" && (
            <p className="mt-2 text-[13px]">
              Your edited dates are kept. Nothing was copied.{" "}
              <button type="button" className="font-semibold underline" onClick={() => window.location.reload()}>Reload the current calendar</button>
            </p>
          )}
        </div>

        <p className="text-[13px] text-muted">
          Target term dates: <strong className="text-[var(--color-ink)]">{dateRange(targetTerm.startDate, targetTerm.endDate)}</strong>. Previous circular text is shown for reference only — enter a fresh approved source for {targetTerm.name}.
        </p>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="grid min-w-0 gap-1.5 text-[13.5px]">
            <label htmlFor={sharedSrcId} className="font-semibold">New {targetTerm.name} source reference</label>
            <input id={sharedSrcId} value={sharedSource} onChange={e => setSharedSource(e.target.value)} maxLength={SOURCE_MAX} className={inputClass}
              placeholder="e.g. PUST Academic Calendar Circular 2027/01"
              aria-invalid={fieldErrors(result, "sharedSource").length > 0} aria-describedby={`${sharedSrcId}-err`} />
            <FieldError id={`${sharedSrcId}-err`} messages={fieldErrors(result, "sharedSource")} />
          </div>
          <div className="grid min-w-0 gap-1.5 text-[13.5px]">
            <label htmlFor={sharedUrlId} className="font-semibold">Public source link (optional)</label>
            <input id={sharedUrlId} type="url" inputMode="url" value={sharedSourceUrl} onChange={e => setSharedSourceUrl(e.target.value)} maxLength={URL_MAX} className={inputClass}
              placeholder="https://…"
              aria-invalid={fieldErrors(result, "sharedSourceUrl").length > 0} aria-describedby={`${sharedUrlId}-err`} />
            <FieldError id={`${sharedUrlId}-err`} messages={fieldErrors(result, "sharedSourceUrl")} />
          </div>
        </div>

        {rows.length === 0 ? (
          <Notice>
            {selectedSource.name} has no copyable holidays, suspensions or exam periods.
          </Notice>
        ) : (
          <div className="overflow-x-auto rounded-md border border-[var(--color-line)] bg-white" tabIndex={0} role="region" aria-label="Entries to copy from previous term">
            <table className="w-full min-w-[740px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[var(--color-line)] bg-wash text-[11.5px] uppercase tracking-wider text-ink-2">
                  <th scope="col" className="px-3 py-2">Copy</th>
                  <th scope="col" className="px-3 py-2">Entry &amp; previous reference</th>
                  <th scope="col" className="px-3 py-2">{targetTerm.name} start</th>
                  <th scope="col" className="px-3 py-2">{targetTerm.name} end</th>
                  <th scope="col" className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line-soft)]">
                {rows.map(row => {
                  const key = `item_${row.sourceEntryId}`;
                  const rowErrs = [
                    ...fieldErrors(result, key),
                    ...fieldErrors(result, `${key}_startDate`),
                    ...fieldErrors(result, `${key}_endDate`),
                    ...fieldErrors(result, `${key}_source`),
                    ...fieldErrors(result, `${key}_title`),
                    ...fieldErrors(result, `${key}_regularClasses`),
                  ];
                  const disabled = row.dateStatus === "already_exists";
                  return (
                    <tr key={row.sourceEntryId} className={rowErrs.length ? "bg-[#fff7f4]" : disabled ? "bg-[#f8f7f2] text-muted" : ""}>
                      <td className="px-3 py-2.5 align-top">
                        <input type="checkbox" disabled={disabled} checked={row.selected && !disabled}
                          onChange={e => updateRow(row.sourceEntryId, { selected: e.target.checked })}
                          aria-label={`Copy ${row.title}`} className="h-4 w-4 accent-[var(--color-pine)]" />
                      </td>
                      <td className="px-3 py-2.5 align-top break-words">
                        <p>
                          <strong>{row.title}</strong> · <span className="text-[12px] text-ink-2">{kindLabel(row.kind)}</span>
                          {row.regularClasses && <span className="ml-1 text-[12px] text-muted">({REGULAR_CLASS_LABELS[row.regularClasses as "continue" | "suspended"] ?? row.regularClasses})</span>}
                        </p>
                        <p className="mt-0.5 text-[12px] text-muted">Previous: {row.previousDates} · {row.previousSource}</p>
                        {!disabled && (
                          <div className="mt-1.5">
                            <input
                              type="text"
                              value={row.source}
                              onChange={e => updateRow(row.sourceEntryId, { source: e.target.value })}
                              maxLength={SOURCE_MAX}
                              aria-label={`Source override for ${row.title}`}
                              placeholder="Optional per-row source override"
                              className="w-full min-h-9 rounded border border-[var(--color-line)] bg-white px-2 text-[12px]"
                            />
                          </div>
                        )}
                        {rowErrs.length > 0 && (
                          <ul className="mt-1 list-disc pl-4 text-[12px] font-semibold text-[var(--color-clay)]">
                            {rowErrs.map(msg => <li key={msg}>{msg}</li>)}
                          </ul>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        {disabled ? row.startDate : (
                          <input type="date" min={targetTerm.startDate} max={targetTerm.endDate} value={row.startDate}
                            onChange={e => updateRow(row.sourceEntryId, { startDate: e.target.value, endDate: row.endDate || e.target.value, selected: true })}
                            aria-label={`Start date for ${row.title}`}
                            className="min-h-10 rounded border border-[var(--color-line)] bg-white px-2 text-[12.5px]" />
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        {disabled ? row.endDate : (
                          <input type="date" min={row.startDate || targetTerm.startDate} max={targetTerm.endDate} value={row.endDate}
                            onChange={e => updateRow(row.sourceEntryId, { endDate: e.target.value, selected: true })}
                            aria-label={`End date for ${row.title}`}
                            className="min-h-10 rounded border border-[var(--color-line)] bg-white px-2 text-[12.5px]" />
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        {row.dateStatus === "already_exists" && <Badge>Already in calendar</Badge>}
                        {row.dateStatus === "suggested" && <Badge tone="gold">Review suggested date</Badge>}
                        {row.dateStatus === "needs_dates" && <Badge>Enter dates to copy</Badge>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="grid max-w-xl gap-1.5 text-[13.5px]">
          <label htmlFor={reasonId} className="font-semibold">Note for change history (optional)</label>
          <input id={reasonId} value={reason} onChange={e => setReason(e.target.value)} maxLength={REASON_MAX} className={inputClass}
            placeholder={`e.g. Started from ${selectedSource.name} calendar`} />
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="submit" className={buttonClass.primary} disabled={pending || selected.length === 0}>
            {pending ? "Copying…" : `Copy ${selected.length} selected ${selected.length === 1 ? "entry" : "entries"} into ${targetTerm.name}`}
          </button>
          <Link className={buttonClass.secondary} href={returnHref}>Cancel</Link>
        </div>
      </form>
    </div>
  );
}
