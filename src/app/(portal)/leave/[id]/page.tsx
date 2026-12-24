import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { LeaveStatusBadge } from "@/components/leave/leave-ui";
import { RequestActions } from "@/components/leave/request-actions";
import { LeaveAttachments } from "@/components/leave/attachments";
import { getPortalData } from "@/lib/data";
import { loadClassChangeState } from "@/lib/class-change-store";
import { leavePageContext, visibleViews } from "@/lib/leave-data";
import {
  affectedClasses, balanceFor, balanceWarning, cancelNeedsReason, commandRefusal, countLeaveDays, countText, formatDays, isOwn, leaveDates, leaveYear, shortDay,
  type AffectedClass,
  noRemainingLabel,
} from "@/lib/leave";
import { leaveHistory, loadAttachments, loadLeaveCalendars, loadLeaveRequests, userNames } from "@/lib/leave-store";
import { attachRefusal, detachRefusal, kept, mayAttach, seesAttachments } from "@/lib/leave-files";
import { dhakaToday } from "@/lib/calendar-records";
import { fmtRange } from "@/lib/time";

export const dynamic = "force-dynamic";

const EVENT_LABELS: Record<string, string> = { "leave.apply": "Sent", "leave.record": "Recorded for the teacher", "leave.approve": "Approved", "leave.reject": "Rejected",
  "leave.withdraw": "Withdrawn", "leave.cancel": "Cancelled", "leave.attach": "File added", "leave.detach": "File removed" };
const ARRANGEMENT_TONE: Record<AffectedClass["arrangement"], string> = { not_arranged: "text-gold-text font-semibold", cancelled: "text-[var(--color-clay)]", substitute: "text-[var(--color-pine)]", closed: "text-muted" };
const stamp = (iso: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" }).format(new Date(iso));

/** LEAVE-01A application page: summary, balance, affected classes, actions and history, as the privacy rules allow (D-6). */
export default async function LeaveRequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id: raw } = await params;
  const query = await searchParams;
  const id = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(id)) notFound();
  const ctx = await leavePageContext();
  const [request] = await loadLeaveRequests({ ids: [id] });
  if (!request) notFound();
  const [view] = await visibleViews(ctx, [request]);
  if (!view) notFound();
  const full = view.audience === "full";
  const teacher = ctx.people.find(t => t.id === request.teacherId);
  const data = await getPortalData();
  const { ctx: schedule } = await loadClassChangeState(data);
  const affected = affectedClasses(schedule, request);
  const showActions = ctx.canArrange && (request.status === "pending" || request.status === "approved") && data.term.status === "active";
  const type = ctx.types.find(t => t.id === request.typeId);
  const others = full ? await loadLeaveRequests({ teacherIds: [request.teacherId], from: `${leaveYear(request.firstDate)}-01-01`, to: `${leaveYear(request.firstDate)}-12-31` }) : [];
  const balance = full && type ? balanceFor(type, leaveYear(request.firstDate), others, request.teacherId, ctx.today) : null;
  const warning = balance && request.status === "pending" ? balanceWarning(balance, request.days) : null;
  const recount = full && (request.status === "approved" || request.status === "pending") ? countLeaveDays(request.firstDate, request.lastDate, request.half, await loadLeaveCalendars(request.firstDate, request.lastDate)) : null;
  const history = full ? await leaveHistory(request.id) : [];
  // LEAVE-01B: files and their names follow the reason (D-3).
  const files = seesAttachments(view.audience) ? (await loadAttachments([request.id])).filter(kept) : [];
  const uploaders = await userNames(files.map(f => f.uploadedByUserId));
  const attachItems = files.map(f => ({ id: f.id, fileName: f.fileName, contentType: f.contentType, byteSize: f.byteSize,
    uploadedBy: f.uploadedByUserId === ctx.actor.id ? "you" : uploaders.get(f.uploadedByUserId) ?? "Unknown user", uploadedAt: stamp(f.uploadedAt),
    canRemove: detachRefusal(ctx.la, request, f) == null }));
  const canAdd = seesAttachments(view.audience) && attachRefusal(ctx.la, request, 0, 1) == null;
  const addNote = !seesAttachments(view.audience) || request.status === "pending" ? null
    : canAdd ? "After a decision, files stay as evidence and cannot be removed. A certificate can still be added."
    : mayAttach(ctx.la, request) ? "Files cannot be added to an application that is not pending or approved." : null;
  const allowed = {
    decide: commandRefusal(ctx.la, request, "approve", ctx.today) == null,
    withdraw: commandRefusal(ctx.la, request, "withdraw", ctx.today) == null,
    cancel: commandRefusal(ctx.la, request, "cancel", ctx.today) == null,
    cancelNeedsReason: cancelNeedsReason(request, ctx.today),
    selfDecision: request.status === "pending" && isOwn(ctx.la, request) && view.canDecide === false && (ctx.la.approveDepartments === "all" || ctx.la.approveDepartments.length > 0),
  };
  const unarranged = affected.rows.filter(r => r.arrangement === "not_arranged").length;
  const back = ctx.tabs.mine && isOwn(ctx.la, request) ? "/leave" : view.canDecide ? "/leave/decide" : ctx.tabs.all ? "/leave/all" : "/leave/away";

  return <div className="min-w-0 space-y-5">
    <Link href={back} className="text-sm font-semibold underline">← Leave</Link>
    {query.sent === "1" && <p role="status" className="rounded-md border border-[#b9ccb9] bg-pine-tint px-3 py-2 text-[13px] text-[var(--color-pine)]">Application sent. An approver decides it; you can withdraw it while it is pending.</p>}
    <PageHeader context="People · Leave" title={`${teacher?.shortCode ?? "Teacher"} · ${view.typeName ?? "Leave"}`}
      description={<>{teacher?.fullName} · {leaveDates(request)} <LeaveStatusBadge status={request.status} /></>} />

    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-5">
        <section className="ruled rounded-lg bg-white p-4" aria-labelledby="summary-h">
          <h2 id="summary-h" className="sr-only">Summary</h2>
          <dl className="grid gap-x-4 gap-y-2 text-[13.5px] sm:grid-cols-[9rem_minmax(0,1fr)]">
            <dt className="font-semibold text-muted">Dates</dt><dd>{leaveDates(request)}{full ? <> · <b>{formatDays(request.days)}</b></> : null}
              {recount && recount.days !== request.days ? <span className="block text-[12px] text-gold-text">The calendar changed after this was {request.status === "pending" ? "sent" : "decided"}: {countText(recount, request.half)} now.</span> : null}</dd>
            {full && <><dt className="font-semibold text-muted">Reason <span className="text-[10.5px] font-bold uppercase text-[var(--color-clay)]">Private</span></dt><dd className="whitespace-pre-line">{request.reason}</dd></>}
            {view.arrangements && <><dt className="font-semibold text-muted">Arrangements</dt><dd className="whitespace-pre-line">{view.arrangements}</dd></>}
            {balance && <><dt className="font-semibold text-muted">Balance</dt><dd>{balance.remaining == null ? `${formatDays(balance.taken)} taken this year; ${noRemainingLabel(balance)}` :
              `${formatDays(balance.remaining)} left of ${formatDays(balance.allowance ?? 0)} (${formatDays(balance.taken)} taken, ${formatDays(balance.upcoming)} approved upcoming, ${formatDays(balance.pending)} pending)`}
              {warning && <span className="block font-semibold text-gold-text">{warning}</span>}</dd></>}
            {full && view.recordedFor && view.recordedBy && <><dt className="font-semibold text-muted">Recorded by</dt><dd>{view.recordedBy}, for the teacher</dd></>}
            {full && request.firstDate < dhakaToday(new Date(request.createdAt)) && <><dt className="font-semibold text-muted">Note</dt><dd>Recorded after the leave</dd></>}
            {full && view.decisionComment && <><dt className="font-semibold text-muted">Decision comment</dt><dd>“{view.decisionComment}” — {view.decidedBy}</dd></>}
            {full && view.cancelReason && <><dt className="font-semibold text-muted">{request.status === "withdrawn" ? "Withdrawn" : "Cancelled"}</dt><dd>“{view.cancelReason}”</dd></>}
            {full && others.filter(o => o.id !== request.id && (o.status === "approved" || o.status === "pending")).length > 0 && <><dt className="font-semibold text-muted">Other leave this year</dt>
              <dd>{others.filter(o => o.id !== request.id && (o.status === "approved" || o.status === "pending")).map(o => `${ctx.types.find(t => t.id === o.typeId)?.name ?? "Leave"} ${leaveDates(o)} (${o.status})`).join("; ")}</dd></>}
          </dl>
        </section>

        {seesAttachments(view.audience) && <section aria-labelledby="files-h" className="min-w-0">
          <h2 id="files-h" className="font-display text-[17px] font-semibold">Attachments <span className="font-sans text-[12.5px] font-normal text-muted">{files.length} of 3</span>
            <span className="ml-2 align-middle text-[10.5px] font-bold uppercase tracking-wide text-[var(--color-clay)]">Private</span></h2>
          <p className="mt-0.5 text-[12.5px] text-muted">Seen only by the teacher, whoever recorded it, the approvers and leave managers.</p>
          <LeaveAttachments requestId={request.id} updatedAt={request.updatedAt} items={attachItems} canAdd={canAdd} addNote={addNote} />
        </section>}

        <section aria-labelledby="classes-h" className="min-w-0">
          <h2 id="classes-h" className="font-display text-[17px] font-semibold">Affected classes</h2>
          <p className="mt-0.5 text-[12.5px] text-muted">{affected.toArrange ? `${affected.arranged} of ${affected.toArrange} arranged. ` : ""}Read live from the schedule for each date. {showActions ? "Each button opens the class change form, filled in and linked to this leave." : "The routine coordinator arranges them."}</p>
          {request.status === "cancelled" && <p className="mt-2 rounded-md bg-gold-tint px-3 py-2 text-[13px] text-gold-text">Class changes made for this leave stay in place. Review them on <Link href="/routine/changes" className="underline">Class changes</Link>.</p>}
          {!affected.rows.length ? <p className="mt-2 rounded-md border border-dashed border-[var(--color-line)] bg-wash px-3 py-2.5 text-[13px]">No classes on these dates{affected.outsideTerm.length ? " within the active term" : ""}.</p>
            : <ul className="ruled mt-2 overflow-hidden rounded-lg">{affected.rows.map(r => <li key={`${r.date}-${r.entry.key}`}
              className="grid min-w-0 gap-x-4 gap-y-1 border-t border-[var(--color-line-soft)] bg-white px-3 py-2.5 first:border-t-0 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-center">
              <div className="text-[13px] font-semibold tabular-nums">{shortDay(r.date)}<span className="block font-normal text-muted">{fmtRange(r.entry.startMinutes, r.entry.endMinutes)}</span></div>
              <div className="min-w-0 text-[13px]"><b>{r.entry.courseCode}</b> · {r.entry.audience}<span className="block text-[12.5px] text-muted">{r.entry.rooms.map(x => x.code).join(", ")} · <span className={ARRANGEMENT_TONE[r.arrangement]}>{r.label}</span>{r.linked ? " · linked to this leave" : ""}</span></div>
              <div className="flex flex-wrap gap-1.5 sm:justify-end">{showActions && r.arrangement === "not_arranged" && r.entry.basis === "routine" && r.entry.meetingId != null && <>
                <Link href={`/routine/changes?${new URLSearchParams({ date: r.date, leave: String(request.id), act: "substitute", meeting: String(r.entry.meetingId) })}`}
                  className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-pine)] bg-white px-3 text-[12.5px] font-semibold text-[var(--color-pine)]" aria-label={`Find a substitute for ${r.entry.courseCode} on ${shortDay(r.date)}`}>Find a substitute</Link>
                <Link href={`/routine/changes?${new URLSearchParams({ date: r.date, leave: String(request.id), act: "cancel", meeting: String(r.entry.meetingId) })}`}
                  className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-clay)] bg-white px-3 text-[12.5px] font-semibold text-[var(--color-clay)]" aria-label={`Cancel ${r.entry.courseCode} on ${shortDay(r.date)}`}>Cancel this class</Link></>}
                {showActions && r.arrangement === "not_arranged" && r.entry.basis === "makeup" && <Link href={`/routine/changes?date=${r.date}`} className="text-[12.5px] font-semibold underline">Make-up: open Class changes</Link>}
              </div></li>)}</ul>}
          {affected.outsideTerm.length > 0 && <p className="mt-2 text-[12px] text-muted">{affected.outsideTerm.length} date(s) are outside {data.term.name} and are not checked for classes.</p>}
        </section>
      </div>

      <aside className="min-w-0 space-y-4">
        {full && <section className="ruled rounded-lg bg-white p-4" aria-labelledby="print-h">
          <h2 id="print-h" className="font-display text-[16px] font-semibold">Paper copy</h2>
          <p className="mt-1 text-[12.5px] text-muted">An A4 copy with the decision and blank signature lines. It is not the university&apos;s official form unless the office adopts it.</p>
          <Link href={`/leave/${request.id}/print`} className="mt-2 inline-flex min-h-11 items-center rounded-md border border-[var(--color-pine)] bg-white px-4 text-[13px] font-semibold text-[var(--color-pine)]">Print application</Link>
        </section>}
        {(allowed.decide || allowed.withdraw || allowed.cancel || allowed.selfDecision) && <section className="ruled rounded-lg bg-white p-4" aria-labelledby="act-h">
          <h2 id="act-h" className="mb-2 font-display text-[16px] font-semibold">{allowed.decide ? "Decide" : "Actions"}</h2>
          <RequestActions id={request.id} updatedAt={request.updatedAt} allowed={allowed} warning={warning} unarranged={unarranged} /></section>}
        {full && <section className="ruled rounded-lg bg-white p-4" aria-labelledby="history-h">
          <h2 id="history-h" className="font-display text-[16px] font-semibold">History</h2>
          <ol className="mt-2 space-y-2 border-l-2 border-[var(--color-line)] pl-3 text-[13px]">{history.map((e, i) => <li key={i}>
            <b>{EVENT_LABELS[e.action] ?? e.action}</b>{typeof e.detail?.fileName === "string" ? <> ({e.detail.fileName})</> : null} by {e.actor}<span className="block text-[12px] text-muted">{stamp(e.at)}{typeof (e.detail as { overBalance?: boolean } | null)?.overBalance === "boolean" && (e.detail as { overBalance: boolean }).overBalance ? " · over the allowance when sent" : ""}</span></li>)}</ol>
        </section>}
        {!full && <p className="rounded-md border border-[var(--color-line)] bg-wash px-3 py-2 text-[12.5px] text-muted">The leave type and reason are seen only by the teacher and the approvers.</p>}
      </aside>
    </div>
  </div>;
}
