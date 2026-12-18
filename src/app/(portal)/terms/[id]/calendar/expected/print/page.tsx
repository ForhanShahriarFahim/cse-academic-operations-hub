import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { PrintedAt } from "@/components/calendar/printed-at";
import { getExpectedClassCountsData } from "@/lib/calendar-data";
import { expectedFilterQuery, expectedFilterSummary, formatHours } from "@/lib/calendar-expected";
import { dateRange } from "@/lib/calendar-records";
import { loadInstitutionHeader } from "@/lib/institution-store";

export const dynamic = "force-dynamic";

const now = () =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());

/** Authenticated internal A4 landscape expected class counts sheet: matches screen & CSV row-for-row (D-6). */
export default async function ExpectedClassCountsPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const search = await searchParams;
  const data = await getExpectedClassCountsData(id, search);
  if (!data) notFound();
  const institution = await loadInstitutionHeader();

  const { report, filters, filteredRows: rows, filteredTotals: totals } = data;
  const backHref = `/terms/${report.term.id}/calendar/expected${expectedFilterQuery(filters)}`;

  return (
    <div className="min-w-0">
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link className="text-sm underline" href={backHref}>← Expected class counts</Link>
        {report.ready && <PrintButton />}
      </div>
      <article className="expected-classes-sheet" aria-label={`Expected class counts, ${report.term.name}`}>
        <header className="expected-classes-head">
          <div className="flex items-center gap-2.5">
            {institution.logoUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element -- institution emblem */
              <img src={institution.logoUrl} alt="" className="h-[10mm] w-[10mm] shrink-0 object-contain" />
            ) : null}
            <div>
              <p className="term-calendar-inst">{institution.universityName}</p>
              <p>{institution.departmentName}</p>
            </div>
          </div>
          <p className="text-right">
            <strong>{report.term.name} · {report.term.status}</strong><br />
            Expected class counts · Internal copy
          </p>
        </header>

        <h1 className="term-calendar-title">Expected class counts — {report.term.name}</h1>

        {!report.ready || !report.teaching || !report.daySummary ? (
          <p>
            Regular teaching dates have not been recorded for {report.term.name}. Expected class counts cannot be calculated from administrative term dates ({dateRange(report.term.startDate, report.term.endDate)}).
          </p>
        ) : (
          <>
            <p className="mb-2 text-[8.5pt]">
              <strong>Teaching dates:</strong> {dateRange(report.teaching.start, report.teaching.end)} ({report.daySummary.openDays} open, {report.daySummary.suspendedDays} suspended
              {report.daySummary.daySwapDays ? `, ${report.daySummary.daySwapDays} day ${report.daySummary.daySwapDays === 1 ? "swap" : "swaps"}` : ""}) ·{" "}
              <strong>Routine basis:</strong> {report.routineBasis} ·{" "}
              <strong>Filters:</strong> {expectedFilterSummary(filters)}
            </p>
            <table className="expected-classes-table">
              <thead>
                <tr>
                  <th scope="col">Course</th>
                  <th scope="col">Audience</th>
                  <th scope="col">Teachers</th>
                  <th scope="col" className="num">Slots/wk</th>
                  <th scope="col" className="num">Routine</th>
                  <th scope="col" className="num">Closed</th>
                  <th scope="col" className="num">Cal. exp.</th>
                  <th scope="col" className="num">Changes</th>
                  <th scope="col" className="num">Effective</th>
                  <th scope="col" className="num">Hours</th>
                  <th scope="col" className="num">Recorded</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.groupId}>
                    <td><strong>{row.courseCode}</strong> {row.courseTitle} ({row.courseType})</td>
                    <td>{row.audience}</td>
                    <td>{row.teacherCodes.join(", ") || "—"}</td>
                    <td className="num">{row.weeklySlots}</td>
                    <td className="num">{row.routineOccurrences}</td>
                    <td className="num">{row.closedByCalendar}</td>
                    <td className="num">{row.calendarExpected}</td>
                    <td className="num">{row.cancelledByChange || row.makeupCount ? `−${row.cancelledByChange}/+${row.makeupCount}` : "0"}</td>
                    <td className="num"><strong>{row.effectiveExpected}</strong></td>
                    <td className="num">{row.expectedHours}</td>
                    <td className="num">{row.recordedSessions}</td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={11}>No class groups match the active filters.</td></tr>
                )}
              </tbody>
              {rows.length > 0 && (
                <tfoot>
                  <tr>
                    <td colSpan={4}><strong>Total ({rows.length} {rows.length === 1 ? "group" : "groups"})</strong></td>
                    <td className="num"><strong>{totals.routineOccurrences}</strong></td>
                    <td className="num"><strong>{totals.closedByCalendar}</strong></td>
                    <td className="num"><strong>{totals.calendarExpected}</strong></td>
                    <td className="num"><strong>{totals.cancelledByChange || totals.makeupCount ? `−${totals.cancelledByChange}/+${totals.makeupCount}` : "0"}</strong></td>
                    <td className="num"><strong>{totals.effectiveExpected}</strong></td>
                    <td className="num"><strong>{formatHours(totals.effectiveMinutes)}</strong></td>
                    <td className="num"><strong>{totals.recordedSessions}</strong></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </>
        )}

        <footer className="expected-classes-foot">
          <span>Student attendance marks remain based on held roll-calls only (ATT-04 / ATT-05). Teacher leave and room maintenance are not auto-subtracted.</span>
          <span><PrintedAt initial={now()} /></span>
        </footer>
      </article>
    </div>
  );
}
