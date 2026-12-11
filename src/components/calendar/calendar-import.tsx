"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { FieldError, ResultNotice } from "@/components/account/form-bits";
import { buttonClass, inputClass } from "@/components/account/styles";
import { Badge, Notice } from "@/components/ui";
import {
  commitCalendarCsvAction,
  previewCalendarCsvAction,
  type CsvPreviewActionResult,
} from "@/lib/calendar-actions";
import {
  REASON_MAX,
  SOURCE_MAX,
  URL_MAX,
  dateRange,
  followsRoutineLabel,
  kindLabel,
  type CalendarTerm,
} from "@/lib/calendar-records";
import type { CalendarResult } from "@/lib/calendar-store";

export function CalendarImportForm({ term, returnHref }: { term: CalendarTerm; returnHref: string }) {
  const router = useRouter();
  const fileId = useId(), srcId = useId(), urlId = useId(), reasonId = useId();
  const feedbackRef = useRef<HTMLDivElement>(null);

  const [sharedSource, setSharedSource] = useState("");
  const [sharedSourceUrl, setSharedSourceUrl] = useState("");
  const [reason, setReason] = useState("");
  const [previewState, setPreviewState] = useState<CsvPreviewActionResult | null>(null);
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [commitResult, setCommitResult] = useState<CalendarResult | null>(null);
  const [pendingPreview, startPreview] = useTransition();
  const [pendingCommit, startCommit] = useTransition();

  useEffect(() => {
    if ((previewState && !previewState.ok) || (commitResult && !commitResult.ok)) {
      feedbackRef.current?.focus();
    }
  }, [previewState, commitResult]);

  function onPreviewSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setCommitResult(null);
    startPreview(async () => {
      const res = await previewCalendarCsvAction(formData);
      setPreviewState(res);
      if (res.ok && res.preview) {
        setSelectedRows(new Set(res.preview.rows.filter(r => r.status === "ready").map(r => r.rowNumber)));
      } else {
        setSelectedRows(new Set());
      }
    });
  }

  function toggleRow(rowNumber: number) {
    setSelectedRows(prev => {
      const next = new Set(prev);
      if (next.has(rowNumber)) next.delete(rowNumber);
      else next.add(rowNumber);
      return next;
    });
  }

  const readySelected = previewState?.preview
    ? previewState.preview.rows.filter(r => r.status === "ready" && r.entry && selectedRows.has(r.rowNumber))
    : [];
  const hasErrors = (previewState?.preview?.counts.errors ?? 0) > 0;
  const canCommit = !!previewState?.ok && !!previewState.preview && !hasErrors && readySelected.length > 0;

  function onCommit() {
    if (!canCommit || !previewState?.preview) return;
    startCommit(async () => {
      const res = await commitCalendarCsvAction({
        termId: term.id,
        revision: previewState.revision ?? 0,
        fileName: previewState.fileName ?? "uploaded.csv",
        reason,
        entries: readySelected.map(r => ({
          kind: r.entry!.kind,
          title: r.entry!.title,
          startDate: r.entry!.startDate,
          endDate: r.entry!.endDate,
          regularClasses: r.entry!.regularClasses ?? "",
          followsWeekday: r.entry!.followsWeekday != null ? String(r.entry!.followsWeekday) : "",
          source: r.entry!.source,
          sourceUrl: r.entry!.sourceUrl ?? "",
        })),
      });
      setCommitResult(res);
      if (res.ok) {
        router.push(`${returnHref}?done=${encodeURIComponent(res.message)}`);
        router.refresh();
      }
    });
  }

  const fieldErr = (name: string) => previewState?.fieldErrors?.[name] ?? [];

  return (
    <div className="grid min-w-0 gap-5">
      <div ref={feedbackRef} tabIndex={-1} className="outline-none" aria-live="polite">
        {previewState && !previewState.ok && <Notice tone="error" title="Could not preview CSV">{previewState.message}</Notice>}
        {commitResult && !commitResult.ok && <ResultNotice result={commitResult} />}
        {commitResult?.outcome?.kind === "stale" && (
          <p className="mt-2 text-[13px]">
            The calendar changed since you previewed this file. Nothing was imported.{" "}
            <button type="button" className="font-semibold underline" onClick={() => window.location.reload()}>Reload and re-preview</button>
          </p>
        )}
      </div>

      <form onSubmit={onPreviewSubmit} className="ruled grid min-w-0 gap-4 rounded-lg p-4 sm:p-5" noValidate>
        <input type="hidden" name="termId" value={term.id} />
        <div>
          <h2 className="font-display text-[18px] font-semibold tracking-tight">Step 1 — Upload CSV &amp; optional fallback source</h2>
          <p className="mt-1 text-[13px] text-muted">
            Term dates: <strong className="text-[var(--color-ink)]">{dateRange(term.startDate, term.endDate)}</strong>. Up to 128 KiB and 200 rows, UTF-8 CSV.
          </p>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="grid min-w-0 gap-1.5 text-[13.5px]">
            <label htmlFor={fileId} className="font-semibold">Calendar CSV file</label>
            <input id={fileId} name="file" type="file" accept=".csv,text/csv" className={`${inputClass} py-1.5`} aria-invalid={fieldErr("file").length > 0} aria-describedby={`${fileId}-err`} />
            <FieldError id={`${fileId}-err`} messages={fieldErr("file")} />
          </div>

          <div className="grid min-w-0 gap-1.5 text-[13.5px]">
            <label htmlFor={srcId} className="font-semibold">Shared source reference (optional fallback)</label>
            <input id={srcId} name="sharedSource" value={sharedSource} onChange={e => setSharedSource(e.target.value)} maxLength={SOURCE_MAX} className={inputClass}
              placeholder="Used when a CSV row's source cell is blank" aria-invalid={fieldErr("sharedSource").length > 0} aria-describedby={`${srcId}-err`} />
            <FieldError id={`${srcId}-err`} messages={fieldErr("sharedSource")} />
          </div>

          <div className="grid min-w-0 gap-1.5 text-[13.5px]">
            <label htmlFor={urlId} className="font-semibold">Shared public source link (optional)</label>
            <input id={urlId} name="sharedSourceUrl" type="url" inputMode="url" value={sharedSourceUrl} onChange={e => setSharedSourceUrl(e.target.value)} maxLength={URL_MAX} className={inputClass}
              placeholder="https://…" aria-invalid={fieldErr("sharedSourceUrl").length > 0} aria-describedby={`${urlId}-err`} />
            <FieldError id={`${urlId}-err`} messages={fieldErr("sharedSourceUrl")} />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="submit" className={buttonClass.primary} disabled={pendingPreview}>{pendingPreview ? "Previewing…" : "Preview CSV"}</button>
          <a className={buttonClass.secondary} href={`${returnHref}/import/sample`}>Download sample CSV</a>
          <Link className={buttonClass.secondary} href={returnHref}>Back to calendar</Link>
        </div>
      </form>

      {previewState?.ok && previewState.preview && (
        <section className="ruled grid min-w-0 gap-4 rounded-lg p-4 sm:p-5" aria-labelledby="csv-preview-heading">
          <div>
            <h2 id="csv-preview-heading" className="font-display text-[18px] font-semibold tracking-tight">
              Step 2 — Review preview ({previewState.fileName})
            </h2>
            <p className="mt-1 text-[13px] text-muted">{previewState.message}</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-md border border-[var(--color-line-soft)] bg-wash px-3 py-2.5">
              <p className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">Ready to add</p>
              <p className="font-display text-[22px] font-semibold text-[var(--color-pine)]">{previewState.preview.counts.ready}</p>
            </div>
            <div className="rounded-md border border-[var(--color-line-soft)] bg-wash px-3 py-2.5">
              <p className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">Duplicates skipped</p>
              <p className="font-display text-[22px] font-semibold">{previewState.preview.counts.duplicateExisting + previewState.preview.counts.duplicateFile}</p>
            </div>
            <div className="rounded-md border border-[var(--color-line-soft)] bg-wash px-3 py-2.5">
              <p className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">Teaching rows skipped</p>
              <p className="font-display text-[22px] font-semibold">{previewState.preview.counts.skippedTeaching}</p>
            </div>
            <div className="rounded-md border border-[var(--color-line-soft)] bg-wash px-3 py-2.5">
              <p className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">Errors (fix first)</p>
              <p className={`font-display text-[22px] font-semibold ${hasErrors ? "text-[var(--color-clay)]" : ""}`}>{previewState.preview.counts.errors}</p>
            </div>
          </div>

          {hasErrors && (
            <Notice tone="error" title="Commit blocked until errors are fixed">
              Fix the highlighted row(s) in your CSV file and click Preview CSV again so no official date is silently dropped.
            </Notice>
          )}

          <div className="overflow-x-auto rounded-md border border-[var(--color-line)] bg-white" tabIndex={0} role="region" aria-label="CSV preview rows">
            <table className="w-full min-w-[680px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[var(--color-line)] bg-wash text-[11.5px] uppercase tracking-wider text-ink-2">
                  <th scope="col" className="px-3 py-2">Import</th>
                  <th scope="col" className="px-3 py-2">Row</th>
                  <th scope="col" className="px-3 py-2">Status</th>
                  <th scope="col" className="px-3 py-2">Type &amp; title</th>
                  <th scope="col" className="px-3 py-2">Dates</th>
                  <th scope="col" className="px-3 py-2">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line-soft)]">
                {previewState.preview.rows.map(row => {
                  const isReady = row.status === "ready";
                  const isErr = row.status === "error";
                  return (
                    <tr key={row.rowNumber} className={isErr ? "bg-[#fff7f4]" : !isReady ? "bg-[#f8f7f2] text-muted" : ""}>
                      <td className="px-3 py-2 align-top">
                        <input type="checkbox" disabled={!isReady || hasErrors} checked={isReady && selectedRows.has(row.rowNumber)}
                          onChange={() => toggleRow(row.rowNumber)} aria-label={`Include CSV row ${row.rowNumber}: ${row.rawTitle || row.rawKind}`}
                          className="h-4 w-4 accent-[var(--color-pine)]" />
                      </td>
                      <td className="px-3 py-2 align-top font-mono text-[12px]">{row.rowNumber}</td>
                      <td className="px-3 py-2 align-top">
                        {row.status === "ready" && <Badge tone="pine">Ready</Badge>}
                        {row.status === "duplicate_existing" && <Badge>Already recorded</Badge>}
                        {row.status === "duplicate_file" && <Badge>Duplicate in CSV</Badge>}
                        {row.status === "skipped_teaching" && <Badge>Skipped</Badge>}
                        {row.status === "error" && <Badge tone="clay">Error</Badge>}
                      </td>
                      <td className="px-3 py-2 align-top break-words">
                        <p>
                          <strong>{row.rawTitle || "(missing title)"}</strong>
                          {row.entry && <span className="ml-1.5 text-[12px] text-ink-2">· {kindLabel(row.entry.kind)}</span>}
                        </p>
                        {row.entry?.kind === "day_swap" && <p className="text-[12px] text-gold-text">{followsRoutineLabel(row.entry.followsWeekday)}</p>}
                        {row.entry?.regularClasses && <p className="text-[12px] text-ink-2">Regular classes: {row.entry.regularClasses}</p>}
                        {row.note && <p className="mt-0.5 text-[12px] text-muted">{row.note}</p>}
                        {row.errors.length > 0 && (
                          <ul className="mt-1 list-disc pl-4 text-[12px] font-semibold text-[var(--color-clay)]">
                            {row.errors.map(err => <li key={err}>{err}</li>)}
                          </ul>
                        )}
                      </td>
                      <td className="px-3 py-2 align-top whitespace-nowrap">
                        {row.entry ? dateRange(row.entry.startDate, row.entry.endDate) : `${row.rawStartDate}${row.rawEndDate && row.rawEndDate !== row.rawStartDate ? ` – ${row.rawEndDate}` : ""}`}
                      </td>
                      <td className="px-3 py-2 align-top break-words text-[12.5px]">
                        {row.rawSource || "—"}
                        {row.usedFallbackSource && <span className="block text-[11.5px] text-muted">(shared fallback)</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="grid max-w-xl gap-1.5 text-[13.5px]">
            <label htmlFor={reasonId} className="font-semibold">Note for change history (optional)</label>
            <input id={reasonId} value={reason} onChange={e => setReason(e.target.value)} maxLength={REASON_MAX} className={inputClass}
              placeholder="e.g. Imported approved Spring 2027 holiday circular" />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={buttonClass.primary} disabled={!canCommit || pendingCommit} onClick={onCommit}>
              {pendingCommit ? "Importing…" : hasErrors ? `Fix ${previewState.preview.counts.errors} error(s) first` : `Import ${readySelected.length} selected ${readySelected.length === 1 ? "entry" : "entries"}`}
            </button>
            <Link className={buttonClass.secondary} href={returnHref}>Cancel</Link>
          </div>
        </section>
      )}
    </div>
  );
}
