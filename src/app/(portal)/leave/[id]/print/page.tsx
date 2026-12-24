import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { departments, teachers } from "@/db/schema";
import { PrintedAt } from "@/components/calendar/printed-at";
import { PrintRoutineButton } from "@/components/teacher-routine/print-button";
import { loadClassChangeState } from "@/lib/class-change-store";
import { getPortalData } from "@/lib/data";
import { affectedClasses, balanceFor, countLeaveDays, countText, formatDays, leaveDates, leaveYear, noRemainingLabel, shortDay, type LeaveStatus } from "@/lib/leave";
import { leavePageContext, visibleViews } from "@/lib/leave-data";
import { kept } from "@/lib/leave-files";
import { loadAttachments, loadLeaveCalendars, loadLeaveRequests } from "@/lib/leave-store";
import { fmtRange } from "@/lib/time";
import styles from "../../leave-print.module.css";

export const dynamic = "force-dynamic";

const stamp = (iso: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" }).format(new Date(iso));
const printedNow = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
/** The status at the top: never a decision that has not been made (D-4). */
const STATUS_STAMP: Record<LeaveStatus, string> = { pending: "Pending — not decided", approved: "Approved", rejected: "Rejected", withdrawn: "Withdrawn", cancelled: "Cancelled" };

/** LEAVE-01B printed application: an internal A4 copy for the full audience only. Not the university's official form (D-4). */
export default async function LeavePrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: raw } = await params;
  const id = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(id)) notFound();
  const ctx = await leavePageContext();
  const [request] = await loadLeaveRequests({ ids: [id] });
  if (!request) notFound();
  const [view] = await visibleViews(ctx, [request]);
  // Coordinators and everyone else get "not found", as for a request they cannot open (D-4, AC-04).
  if (!view || view.audience !== "full") notFound();

  const [teacher] = await db.select({ shortCode: teachers.shortCode, fullName: teachers.fullName, designation: teachers.designation, department: departments.name })
    .from(teachers).leftJoin(departments, eq(departments.id, teachers.homeDepartmentId)).where(eq(teachers.id, request.teacherId));
  const type = ctx.types.find(t => t.id === request.typeId);
  const year = leaveYear(request.firstDate);
  const others = await loadLeaveRequests({ teacherIds: [request.teacherId], from: `${year}-01-01`, to: `${year}-12-31` });
  const balance = type ? balanceFor(type, year, others, request.teacherId, ctx.today) : null;
  const recount = countLeaveDays(request.firstDate, request.lastDate, request.half, await loadLeaveCalendars(request.firstDate, request.lastDate));
  const data = await getPortalData();
  const { ctx: schedule } = await loadClassChangeState(data);
  const affected = affectedClasses(schedule, request);
  const files = (await loadAttachments([request.id])).filter(kept);
  const department = teacher?.department ?? data.institution.departmentName;

  return <div className="min-w-0 space-y-4">
    <div className="no-print flex flex-wrap items-center justify-between gap-3">
      <Link href={`/leave/${request.id}`} className="text-sm font-semibold underline">← Application</Link>
      <PrintRoutineButton label="Print or save as PDF" />
    </div>
    <article className={styles.sheet} aria-label={`Leave application, ${teacher?.shortCode ?? "teacher"}, ${leaveDates(request)}`}>
      <header className={styles.head}>
        <div className="flex items-center gap-2.5">
          {data.institution.logoUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element -- institution emblem */
            <img src={data.institution.logoUrl} alt="" className="h-[10mm] w-[10mm] shrink-0 object-contain" />
          ) : null}
          <div><p className={styles.university}>{data.institution.universityName}</p><p>{data.institution.departmentName}</p></div>
        </div>
        <p className={styles.meta}>Leave application<br />Internal copy · No. {request.id}</p>
      </header>
      <h1 className={styles.title}>Leave application</h1>
      <p className={styles.stamp}>{STATUS_STAMP[request.status]}</p>
      <dl className={styles.facts}>
        <dt>Teacher</dt><dd>{teacher?.fullName} ({teacher?.shortCode}){teacher?.designation ? `, ${teacher.designation}` : ""}, {department}</dd>
        <dt>Leave type</dt><dd>{view.typeName ?? "Leave"}</dd>
        <dt>Dates</dt><dd>{leaveDates(request)} · {formatDays(request.days)}
          {recount.days === request.days ? ` (${countText(recount, request.half)})` : ` (counted when ${request.status === "pending" ? "sent" : "decided"}; the calendar now gives ${countText(recount, request.half)})`}</dd>
        <dt>Reason</dt><dd>{request.reason}</dd>
        <dt>Arrangements</dt><dd>{request.arrangements ?? "None noted"}</dd>
        {balance && <><dt>Balance, {year}</dt><dd>{balance.remaining == null ? `${formatDays(balance.taken)} taken; ${noRemainingLabel(balance)}`
          : `Allowance ${formatDays(balance.allowance ?? 0)} · taken ${formatDays(balance.taken)} · approved upcoming ${formatDays(balance.upcoming)} · pending ${formatDays(balance.pending)} · remaining ${formatDays(balance.remaining)}`} (on the printed date)</dd></>}
        <dt>Attachments</dt><dd>{files.length ? `${files.map(f => f.fileName).join("; ")} (held in the portal)` : "None"}</dd>
        {view.recordedFor && <><dt>Recorded by</dt><dd>{view.recordedBy ?? "An administrator"} for {teacher?.fullName}, {stamp(request.createdAt)}</dd></>}
        {!view.recordedFor && <><dt>Sent</dt><dd>{stamp(request.createdAt)}</dd></>}
        <dt>Decision</dt><dd>{request.status === "pending" ? "Not decided yet."
          : request.decidedAt ? `${request.status === "rejected" ? "Rejected" : "Approved"} by ${view.decidedBy ?? "an approver"}, ${stamp(request.decidedAt)}.${view.decisionComment ? ` “${view.decisionComment}”` : ""}`
          : "Not decided."}</dd>
        {(request.status === "withdrawn" || request.status === "cancelled") && request.cancelledAt && <><dt>{request.status === "withdrawn" ? "Withdrawn" : "Cancelled"}</dt>
          <dd>{view.cancelledBy ?? "Unknown user"}, {stamp(request.cancelledAt)}.{view.cancelReason ? ` “${view.cancelReason}”` : ""}</dd></>}
      </dl>
      <div className={styles.region} role="region" aria-label="Affected classes" tabIndex={0}>
        <table className={styles.table}>
          <caption>Affected classes on {shortDay(ctx.today)}</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">Time</th><th scope="col">Class</th><th scope="col">Arrangement</th></tr></thead>
          <tbody>
            {affected.rows.map(r => <tr key={`${r.date}-${r.entry.key}`}><td>{shortDay(r.date)}</td><td>{fmtRange(r.entry.startMinutes, r.entry.endMinutes)}</td>
              <td>{r.entry.courseCode} · {r.entry.audience}</td><td>{r.label}</td></tr>)}
            {!affected.rows.length && <tr><td colSpan={4}>No classes on these dates{affected.outsideTerm.length ? ` within ${data.term.name}` : ""}.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className={styles.signs}><span>Applicant</span><span>Head of Department</span></div>
      <footer className={styles.foot}><span>Printed from the department portal. Not the university&apos;s official form unless the office adopts it.</span><span><PrintedAt initial={printedNow()} /></span></footer>
    </article>
  </div>;
}
