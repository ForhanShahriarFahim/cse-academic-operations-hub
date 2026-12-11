import Link from "next/link";
import { Badge } from "@/components/ui";
import { buttonClass, inputClass } from "@/components/account/styles";
import {
  expectedFilterQuery,
  formatHours,
  type ExpectedFilters,
  type ExpectedGroupRow,
  type ExpectedReport,
} from "@/lib/calendar-expected";
import { dateRange, followsRoutineLabel, longDate } from "@/lib/calendar-records";

function GroupDrilldown({ row }: { row: ExpectedGroupRow }) {
  const hasDetails = row.weeklySlots > 0 || row.closedDates.length > 0 || row.swappedDates.length > 0 || row.datedChanges.length > 0;
  if (!hasDetails) return null;
  return (
    <details className="mt-1.5 text-[12px]">
      <summary className="cursor-pointer font-semibold text-[var(--color-pine)] underline">Date breakdown</summary>
      <div className="mt-1.5 rounded border border-[var(--color-line-soft)] bg-wash px-2.5 py-2 text-ink-2">
        {row.slotSummary && <p><strong>Weekly slots:</strong> {row.slotSummary}</p>}
        {row.closedDates.length > 0 && (
          <p className="mt-1">
            <strong>Closed by calendar ({row.closedDates.length}):</strong>{" "}
            {row.closedDates.map(d => `${longDate(d.date)} (${d.titles.join(", ")})`).join(" · ")}
          </p>
        )}
        {row.swappedDates.length > 0 && (
          <p className="mt-1">
            <strong>Day swaps ({row.swappedDates.length}):</strong>{" "}
            {row.swappedDates.map(d => `${longDate(d.date)} — ${followsRoutineLabel(d.followsWeekday)} (${d.title})`).join(" · ")}
          </p>
        )}
        {row.datedChanges.length > 0 && (
          <p className="mt-1">
            <strong>Dated class changes ({row.datedChanges.length}):</strong>{" "}
            {row.datedChanges.map(c => `${c.kind === "cancel" ? "Cancelled" : "Make-up"} ${longDate(c.date)} (${c.timeLabel})`).join(" · ")}
          </p>
        )}
        <p className="mt-1 text-muted">
          Recorded roll-calls: {row.recordedSessions} ({row.submittedLockedSessions} submitted/locked · {row.draftReopenedSessions} draft/reopened)
        </p>
      </div>
    </details>
  );
}

export function ExpectedClassCountsView({
  report,
  filters,
  rows,
  totals,
  canEdit,
}: {
  report: ExpectedReport;
  filters: ExpectedFilters;
  rows: ExpectedGroupRow[];
  totals: ExpectedReport["totals"];
  canEdit: boolean;
}) {
  const base = `/terms/${report.term.id}/calendar`;
  const qs = expectedFilterQuery(filters);

  if (!report.ready || !report.teaching || !report.daySummary) {
    return (
      <div className="ruled rounded-lg border-l-4 border-l-[var(--color-gold)] bg-[var(--color-gold-tint)] p-5">
        <h2 className="font-display text-[18px] font-semibold">Teaching dates have not been recorded for {report.term.name}</h2>
        <p className="mt-2 max-w-[70ch] text-[13.5px]">
          Expected class counts require confirmed first and last regular class dates. Administrative term bounds ({dateRange(report.term.startDate, report.term.endDate)}) are never used as class dates.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {canEdit && <Link className={buttonClass.primary} href={`${base}/teaching`}>Record teaching dates</Link>}
          <Link className={buttonClass.secondary} href={base}>Back to calendar</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="grid min-w-0 gap-5">
      <div className="rounded-lg border border-[var(--color-line)] bg-wash p-4 text-[13px]">
        <p>
          <strong>Teaching dates:</strong> {dateRange(report.teaching.start, report.teaching.end)} ({report.daySummary.totalDays} days · {report.daySummary.openDays} open · {report.daySummary.suspendedDays} suspended
          {report.daySummary.daySwapDays ? ` · ${report.daySummary.daySwapDays} day ${report.daySummary.daySwapDays === 1 ? "swap" : "swaps"}` : ""}) ·{" "}
          <strong>Routine basis:</strong> {report.routineBasis}.
        </p>
        <p className="mt-1 text-muted">
          Teacher leave and room maintenance are not subtracted automatically — record cancellations or make-ups in Class changes. Student attendance marks and percentages continue to be calculated from held roll-calls only (ATT-04 / ATT-05).
        </p>
      </div>

      <form method="get" className="ruled flex flex-wrap items-end gap-3 rounded-lg p-4">
        <div className="grid min-w-0 gap-1 text-[13px]">
          <label htmlFor="exp-stream" className="font-semibold">Stream</label>
          <select id="exp-stream" name="stream" defaultValue={filters.stream} className={inputClass}>
            <option value="all">All streams</option>
            <option value="HSC">HSC</option>
            <option value="DIPLOMA">Diploma</option>
            <option value="other">External / other</option>
          </select>
        </div>
        <div className="grid min-w-0 gap-1 text-[13px]">
          <label htmlFor="exp-type" className="font-semibold">Type</label>
          <select id="exp-type" name="type" defaultValue={filters.type} className={inputClass}>
            <option value="all">All types</option>
            <option value="theory">Theory</option>
            <option value="sessional">Sessional</option>
          </select>
        </div>
        <div className="grid min-w-0 flex-1 basis-48 gap-1 text-[13px]">
          <label htmlFor="exp-q" className="font-semibold">Find course, batch or teacher</label>
          <input id="exp-q" name="q" defaultValue={filters.q} placeholder="e.g. CSE-2101, HSC-27B, ARH" className={inputClass} />
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={buttonClass.primary}>Filter</button>
          {(filters.stream !== "all" || filters.type !== "all" || filters.q) && (
            <Link className={buttonClass.secondary} href={`${base}/expected`}>Reset</Link>
          )}
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]" aria-live="polite">
        <p className="text-muted">
          Showing <strong className="text-[var(--color-ink)]">{rows.length}</strong> of {report.rows.length} canonical class {report.rows.length === 1 ? "group" : "groups"} · Effective expected total: <strong className="text-[var(--color-ink)]">{totals.effectiveExpected}</strong> ({formatHours(totals.effectiveMinutes)} h) · Recorded roll-calls: <strong className="text-[var(--color-ink)]">{totals.recordedSessions}</strong>
        </p>
        <div className="flex flex-wrap gap-2">
          <a className={buttonClass.secondary} href={`${base}/expected/export${qs}`}>Download CSV</a>
          <Link className={buttonClass.secondary} href={`${base}/expected/print${qs}`}>Print A4 report</Link>
        </div>
      </div>

      {report.rows.length === 0 ? (
        <div className="ruled rounded-lg p-5 text-sm">
          No class groups are set up for {report.term.name} yet. <Link className="font-semibold text-[var(--color-pine)] underline" href={`/terms/${report.term.id}/groups`}>Open Class groups</Link>.
        </div>
      ) : rows.length === 0 ? (
        <div className="ruled rounded-lg p-5 text-sm">
          No class groups match these filters. <Link className="font-semibold text-[var(--color-pine)] underline" href={`${base}/expected`}>Reset filters</Link>.
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-x-auto rounded-lg border border-[var(--color-line)] bg-white lg:block" tabIndex={0} role="region" aria-label="Expected class counts table">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[var(--color-line)] bg-wash text-[11.5px] uppercase tracking-wider text-ink-2">
                  <th scope="col" className="px-3 py-2.5">Course &amp; canonical audience</th>
                  <th scope="col" className="px-3 py-2.5">Teachers</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Slots/wk</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Routine</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Closed</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Calendar exp.</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Changes</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Effective exp.</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Recorded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line-soft)]">
                {rows.map(row => (
                  <tr key={row.groupId} className={row.weeklySlots === 0 ? "bg-[#f8f7f2]" : ""}>
                    <td className="px-3 py-2.5 align-top">
                      <p className="flex flex-wrap items-center gap-1.5">
                        <strong>{row.courseCode}</strong>
                        <span>{row.courseTitle}</span>
                        <Badge tone={row.courseType === "sessional" ? "pine" : "neutral"}>{row.courseType === "sessional" ? "Sessional" : "Theory"}</Badge>
                        {row.weeklySlots === 0 && <Badge>Not scheduled</Badge>}
                      </p>
                      <p className="text-[12px] text-muted">{row.audience}</p>
                      <GroupDrilldown row={row} />
                    </td>
                    <td className="px-3 py-2.5 align-top font-mono text-[12px]">{row.teacherCodes.join(", ") || "—"}</td>
                    <td className="px-3 py-2.5 align-top text-right tabular-nums">{row.weeklySlots}</td>
                    <td className="px-3 py-2.5 align-top text-right tabular-nums">{row.routineOccurrences}</td>
                    <td className="px-3 py-2.5 align-top text-right tabular-nums">{row.closedByCalendar ? `−${row.closedByCalendar}` : "0"}</td>
                    <td className="px-3 py-2.5 align-top text-right tabular-nums">{row.calendarExpected}</td>
                    <td className="px-3 py-2.5 align-top text-right tabular-nums whitespace-nowrap">
                      {row.cancelledByChange || row.makeupCount ? `−${row.cancelledByChange} / +${row.makeupCount}` : "0"}
                    </td>
                    <td className="px-3 py-2.5 align-top text-right tabular-nums">
                      <strong>{row.effectiveExpected}</strong>
                      <span className="block text-[11.5px] text-muted">{row.expectedHours} h</span>
                    </td>
                    <td className="px-3 py-2.5 align-top text-right tabular-nums">
                      <strong>{row.recordedSessions}</strong>
                      {row.recordedSessions > 0 && (
                        <span className="block text-[11.5px] text-muted">{row.submittedLockedSessions} sub · {row.draftReopenedSessions} drf</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-[var(--color-line)] bg-wash font-semibold">
                  <td className="px-3 py-2.5" colSpan={3}>Total ({rows.length} {rows.length === 1 ? "group" : "groups"})</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{totals.routineOccurrences}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{totals.closedByCalendar ? `−${totals.closedByCalendar}` : "0"}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{totals.calendarExpected}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                    {totals.cancelledByChange || totals.makeupCount ? `−${totals.cancelledByChange} / +${totals.makeupCount}` : "0"}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {totals.effectiveExpected}
                    <span className="block text-[11.5px] font-normal text-muted">{formatHours(totals.effectiveMinutes)} h</span>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{totals.recordedSessions}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Mobile stacked cards (0 px horizontal overflow at 390px and 320px) */}
          <ul className="grid gap-3 lg:hidden">
            {rows.map(row => (
              <li key={row.groupId} className="ruled min-w-0 rounded-lg bg-white p-3.5 text-[13px]">
                <p className="flex flex-wrap items-center gap-1.5 break-words">
                  <strong>{row.courseCode}</strong>
                  <span>{row.courseTitle}</span>
                  <Badge tone={row.courseType === "sessional" ? "pine" : "neutral"}>{row.courseType === "sessional" ? "Sessional" : "Theory"}</Badge>
                  {row.weeklySlots === 0 && <Badge>Not scheduled</Badge>}
                </p>
                <p className="mt-0.5 break-words text-[12px] text-muted">
                  {row.audience} · {row.teacherCodes.join(", ") || "No teacher"} · {row.weeklySlots} {row.weeklySlots === 1 ? "slot" : "slots"}/wk
                </p>
                <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-[var(--color-line-soft)] pt-2 text-[12.5px]">
                  <div className="flex justify-between gap-2"><dt className="text-muted">Routine</dt><dd className="font-semibold tabular-nums">{row.routineOccurrences}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-muted">Closed</dt><dd className="font-semibold tabular-nums">{row.closedByCalendar ? `−${row.closedByCalendar}` : "0"}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-muted">Calendar exp.</dt><dd className="font-semibold tabular-nums">{row.calendarExpected}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-muted">Changes</dt><dd className="font-semibold tabular-nums">{row.cancelledByChange || row.makeupCount ? `−${row.cancelledByChange}/+${row.makeupCount}` : "0"}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-muted">Effective</dt><dd className="font-bold tabular-nums">{row.effectiveExpected} ({row.expectedHours} h)</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-muted">Recorded</dt><dd className="font-bold tabular-nums">{row.recordedSessions}</dd></div>
                </dl>
                <GroupDrilldown row={row} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
