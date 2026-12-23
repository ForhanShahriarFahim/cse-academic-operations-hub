/**
 * TASK-01A My day data. Read only: every list is reduced by the same rules as its source page
 * (attendance directory, `visibleViews`, `claimableChange`, `overviewNotice`). D-3–D-6.
 */
import { and, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/db";
import { attendanceSessions, extraLoadClasses } from "@/db/schema";
import { getOptionalActor } from "./auth";
import { ROLE_CAPABILITIES, type Actor } from "./auth/policy";
import { getPortalData } from "./data";
import { attendanceDirectory, coveredGroupIds } from "./attendance-directory";
import { attendanceHref } from "./attendance-selection";
import { isUnsubmitted } from "./attendance-lifecycle";
import { loadClassChangeState } from "./class-change-store";
import { REASON_LABELS, addDays, claimableChange, pastTeacherChanges, scheduleOn, shortDate, teacherDay, type ScheduleEntry } from "./class-changes";
import { affectedClasses, leaveDates } from "./leave";
import { loadLeaveCalendars, loadLeaveRequests } from "./leave-store";
import { leavePageContext, visibleViews } from "./leave-data";
import { leaveWords, teacherWeek, type VisibleLeave, type WeekDay } from "./leave-calendar";
import { getPublicationReview, overviewNotice } from "./publication-review-data";
import { loadExtraLoadCues } from "./extra-load-claim-store";
import { formatTaka } from "./policy-versions";
import { LOOKBACK_DAYS, UPCOMING_COUNT, dhakaMinutes, leaveInWindow, nowAndNext, rollCallState, rollCallsNotTaken, slotKeyOf, ROLL_CALL_LABELS, type RollCallState, type SessionRef } from "./my-day";
import { fmtRange } from "./time";
import { taskContextFrom } from "./task-store";
import { itemsFor, type ListItem } from "./tasks-data";
import { assignDepartments, canAssignAny, loadAssignedDuties, loadDepartmentDuties } from "./duty-store";
import { dueInline, dueSoon, dutyProgress, isOverdue, pastDue, sectionOf } from "./tasks";

export type Tone = "pine" | "clay" | "gold" | "muted";
export interface ActionItem { key: string; title: string; detail: string; tag: { label: string; tone: Tone } | null; href: string; button: string }
export interface ActionGroup { id: string; label: string; items: ActionItem[] }
export interface TodayItem {
  key: string; time: string; startMinutes: number; endMinutes: number; course: string; detail: string;
  tag: { label: string; tone: Tone } | null; state: RollCallState; stateLabel: string; href: string | null; button: string | null;
  marker: "now" | "next" | null; tone: "normal" | "cancelled" | "covered";
  /** TASK-01B: personal tasks linked to this class (D-4, D-8). */
  tasks: { id: number; title: string; done: boolean }[];
}
export interface MyDay {
  termName: string; today: string; time: string; who: string;
  groups: ActionGroup[]; info: string[];
  /** TASK-01B Tasks card (D-8): overdue and due today, with today's done ones kept in place. */
  tasks: { items: ListItem[]; nowMinutes: number; open: number };
  /** Null for accounts not linked to a teacher record. */
  day: null | {
    published: boolean; outsideTerm: boolean; calendar: string[]; leave: string[]; items: TodayItem[];
    upcoming: WeekDay[]; teacherId: number;
    /** TASK-01B: what is due on each of the next 7 days. */
    due: Record<string, { key: string; title: string; href: string; duty: boolean }[]>;
  };
}

const holds = (actor: Actor, capability: string, now: Date) => actor.assignments.some(a => a.activeFrom <= now && (!a.activeTo || now < a.activeTo)
  && (ROLE_CAPABILITIES[a.role] as readonly string[]).includes(capability));
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const dayWord = (date: string, today: string) => date === today ? "Today" : shortDate(date);
const rooms = (entry: ScheduleEntry) => entry.rooms.map(r => r.code).join(" / ");
const codes = (list: readonly { shortCode: string }[]) => list.map(t => t.shortCode).join(", ");
const classDetail = (entry: ScheduleEntry) => [entry.courseTitle, entry.audience, rooms(entry)].filter(Boolean).join(" · ");

function classTag(entry: ScheduleEntry, role: "teaching" | "covering" | "covered"): { label: string; tone: Tone } | null {
  if (entry.status === "cancelled") return { label: "Cancelled", tone: "clay" };
  if (entry.status === "closed") return { label: "Closed", tone: "muted" };
  if (role === "covered") return { label: "Covered", tone: "muted" };
  if (role === "covering") return { label: "Covering", tone: "pine" };
  if (entry.basis === "makeup") return { label: "Make-up", tone: "pine" };
  return null;
}

/** Everything My day shows for the signed-in person. */
export async function loadMyDay(showAll: ReadonlySet<string>, now = new Date()): Promise<MyDay & { hidden: Record<string, number> }> {
  const data = await getPortalData();
  const actor = (await getOptionalActor())!;
  const [{ ctx, today }, review, leaveCtx] = await Promise.all([loadClassChangeState(data, now), getPublicationReview(), leavePageContext()]);
  const nowMinutes = dhakaMinutes(now);
  const teacher = actor.teacherId != null ? data.teachers.find(t => t.id === actor.teacherId) : undefined;
  const teacherId = teacher?.id ?? null;
  const groups: ActionGroup[] = [];
  const info: string[] = [];
  const windowStart = addDays(today, -(LOOKBACK_DAYS - 1));

  // Attendance (roll-calls not taken, not submitted) — a linked teacher with take_attendance.
  let sessions: SessionRef[] = [];
  let visible = new Set<number>();
  const takes = teacherId != null && holds(actor, "take_attendance", now);
  if (takes) {
    const covering = coveredGroupIds(ctx, teacherId);
    const { groups: directory } = await attendanceDirectory(data, actor, now, covering);
    visible = new Set(directory.filter(g => g.assigned || g.covering).map(g => g.id));
    const ids = [...visible];
    sessions = ids.length ? (await db.select({
      id: attendanceSessions.id, groupId: attendanceSessions.teachingGroupId, classDate: attendanceSessions.classDate, status: attendanceSessions.status,
      startMinutes: attendanceSessions.startMinutes, endMinutes: attendanceSessions.endMinutes, meetingId: attendanceSessions.meetingId,
      scheduleBasis: attendanceSessions.scheduleBasis, classChangeId: attendanceSessions.classChangeId,
    }).from(attendanceSessions).where(and(eq(attendanceSessions.termId, data.term.id), inArray(attendanceSessions.teachingGroupId, ids), ne(attendanceSessions.status, "voided")))) : [];
    const name = (id: number) => { const g = directory.find(x => x.id === id); return g ? `${g.courseCode}` : `Group ${id}`; };

    const missed = rollCallsNotTaken(ctx, sessions.filter(s => s.classDate >= windowStart && s.classDate <= today), teacherId, visible, today, nowMinutes);
    groups.push({ id: "missed", label: "Roll-call not taken", items: missed.map(c => ({
      key: c.slotKey, title: `${dayWord(c.date, today)} · ${fmtRange(c.entry.startMinutes, c.entry.endMinutes)} · ${c.entry.courseCode}`,
      detail: c.role === "covering" ? `${classDetail(c.entry)} · for ${codes(c.entry.routineTeachers.filter(t => !c.entry.teachers.some(x => x.id === t.id)))}` : classDetail(c.entry),
      tag: c.role === "covering" ? { label: "Covering", tone: "pine" } : c.entry.basis === "makeup" ? { label: "Make-up", tone: "pine" } : null,
      href: attendanceHref({ group: c.entry.teachingGroupId, slot: c.slotKey }, "attendance-sessions"), button: "Start roll-call",
    })) });

    // A covering teacher's drafts: only sessions held under a change they cover (Attendance cover mode).
    const myChanges = new Set(ctx.changes.filter(ch => ch.status === "active" && (ch.substituteTeacherId === teacherId || (ch.kind === "makeup" && ch.teacherIds.includes(teacherId)))).map(ch => ch.id));
    const assigned = new Set(directory.filter(g => g.assigned).map(g => g.id));
    const drafts = sessions.filter(s => isUnsubmitted(s.status) && (assigned.has(s.groupId) || (s.classChangeId != null && myChanges.has(s.classChangeId))))
      .sort((a, b) => b.classDate.localeCompare(a.classDate) || (b.startMinutes ?? 0) - (a.startMinutes ?? 0));
    groups.push({ id: "drafts", label: "Roll-call not submitted", items: drafts.map(s => ({
      key: `s${s.id}`, title: `${dayWord(s.classDate, today)}${s.startMinutes != null && s.endMinutes != null ? ` · ${fmtRange(s.startMinutes, s.endMinutes)}` : ""} · ${name(s.groupId)}`,
      detail: `${directory.find(g => g.id === s.groupId)?.courseTitle ?? ""} · ${s.status === "reopened" ? "Reopened" : "Draft"}`.replace(/^ · /, ""),
      tag: null, href: attendanceHref({ group: s.groupId, session: s.id }, "roll-call"), button: "Open roll-call",
    })) });
  }

  // Extra load to record — a linked teacher with submit_extra_load (RUT-05B rule).
  if (teacherId != null && holds(actor, "submit_extra_load", now)) {
    const recorded = await db.select({ classChangeId: extraLoadClasses.classChangeId, classDate: extraLoadClasses.classDate, startMinutes: extraLoadClasses.startMinutes, endMinutes: extraLoadClasses.endMinutes })
      .from(extraLoadClasses).where(eq(extraLoadClasses.teacherId, teacherId));
    const items = pastTeacherChanges(ctx, teacherId, today).flatMap(change => {
      const id = (change.kind === "makeup" ? change.entry.makeup?.id : change.entry.substitute?.id) ?? null;
      if (id == null || !claimableChange(ctx, id, teacherId, today, recorded).ok) return [];
      return [{ key: `x${id}`, title: `${dayWord(change.date, today)} · ${fmtRange(change.entry.startMinutes, change.entry.endMinutes)} · ${change.entry.courseCode}`,
        detail: `${change.entry.courseTitle} · ${change.entry.audience}${change.entry.replaces ? ` · replaces ${shortDate(change.entry.replaces.classDate)}` : ""}`,
        tag: change.kind === "makeup" ? { label: "Make-up", tone: "pine" as const } : { label: "Covered", tone: "pine" as const },
        href: `/extra-load?change=${id}`, button: "Record as extra load" }];
    });
    groups.push({ id: "extra", label: "Extra load to record", items });
  }

  // Leave: to decide (approvers), classes to arrange (coordinators), and the teacher's own lines.
  // A pending application waits for its decision even after its last date (LEAVE-01A allows past dates).
  const open = [...await loadLeaveRequests({ statuses: ["pending"] }), ...await loadLeaveRequests({ statuses: ["approved"], from: today })];
  const views = await visibleViews(leaveCtx, open);
  if (leaveCtx.tabs.decide) {
    groups.push({ id: "decide", label: "Leave to decide", items: views.filter(v => v.canDecide).sort((a, b) => a.firstDate.localeCompare(b.firstDate)).map(v => ({
      key: `d${v.id}`, title: `${v.teacherCode} · ${v.typeName ?? "Leave"}`, detail: `${leaveDates(v)}${v.days != null ? ` · ${v.days} ${v.days === 1 ? "day" : "days"}` : ""}`,
      tag: null, href: `/leave/${v.id}`, button: "Decide" })) });
  }
  if (leaveCtx.canArrange) {
    const items = views.filter(v => v.status === "approved" && v.teacherId !== teacherId && leaveInWindow(v, today)).flatMap(v => {
      const request = open.find(r => r.id === v.id)!;
      const a = affectedClasses(ctx, request);
      const missing = a.rows.filter(r => r.arrangement === "not_arranged").length;
      if (!missing) return [];
      return [{ key: `a${v.id}`, title: `${v.teacherCode} · ${v.typeName ?? "On leave"}`, detail: `${leaveDates(v)} · ${a.arranged} of ${a.toArrange} classes arranged`,
        tag: null, href: `/leave/${v.id}`, button: "Arrange" }];
    }).sort((a, b) => a.detail.localeCompare(b.detail));
    groups.push({ id: "arrange", label: "Leave classes to arrange", items });
  }
  // TASK-01B duties (D-8): due for an assignee, past due for those who assign them.
  if (teacherId != null) {
    const assigned = (await loadAssignedDuties(teacherId)).filter(d => dueSoon(d, d.assignees.find(a => a.teacherId === teacherId)?.doneAt ?? null, today))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || (a.dueMinutes ?? 1440) - (b.dueMinutes ?? 1440));
    groups.push({ id: "duties", label: "Duties due", items: assigned.map(d => ({
      key: `u${d.id}`, title: d.title, detail: `${isOverdue(d, today, nowMinutes) ? `Overdue since ${dueInline(d, today)}` : `Due ${dueInline(d, today)}`} · from ${d.createdByName}`,
      tag: isOverdue(d, today, nowMinutes) ? { label: "Overdue", tone: "clay" as const } : null, href: `/tasks/duties/${d.id}`, button: "Open" })) });
  }
  const assignIn = assignDepartments(actor, now);
  if (canAssignAny(assignIn)) {
    const late = (await loadDepartmentDuties(assignIn)).flatMap(d => { const p = dutyProgress(d.assignees); return pastDue(d, p.notDone, today, nowMinutes) ? [{ d, p }] : []; })
      .sort((a, b) => a.d.dueDate.localeCompare(b.d.dueDate));
    groups.push({ id: "pastdue", label: "Duties past due", items: late.map(({ d, p }) => ({
      key: `q${d.id}`, title: d.title, detail: `${p.notDone} of ${p.total} not done · due ${dueInline(d, today)}`, tag: null, href: `/duties/${d.id}`, button: "Open" })) });
  }

  const notice = overviewNotice(review);
  if (notice) groups.push({ id: "routine", label: notice.kind === "approve" ? "Routine to approve" : "Routine to publish", items: [{
    key: `p${notice.request.id}`, title: notice.kind === "approve" ? "Routine draft awaits your approval" : "Approved routine ready to publish",
    detail: notice.kind === "approve" ? `Submitted by ${notice.request.submittedBy}: ${notice.request.changeSummary}` : `Approved by ${notice.request.decidedBy}. Publishing makes it the public routine.`,
    tag: null, href: "/publications", button: notice.kind === "approve" ? "Review" : "Open" }] });

  // GOV-01B D-7: read-only extra-load review & payment cues.
  const extraCues = await loadExtraLoadCues(actor, data.term.id, now);
  if (extraCues.reviewClaims.length) {
    groups.push({
      id: "extra-claims",
      label: "Extra-load claims to review",
      items: extraCues.reviewClaims.map((c) => ({
        key: `ec${c.id}`,
        title: `Claim #${c.claimNumber} · ${c.teacherCode ? `${c.teacherCode} · ` : ""}${c.teacherName}`,
        detail: `${c.classCount} ${c.classCount === 1 ? "class" : "classes"} · ৳${formatTaka(c.totalAmount)} · submitted by ${c.submittedByName}`,
        tag: c.drifted ? { label: "Policy changed", tone: "clay" as const } : null,
        href: `/extra-load/claims/${c.id}`,
        button: "Review",
      })),
    });
  }
  if (extraCues.approvedUnbatchedCount > 0 || extraCues.preparedBatchCount > 0) {
    const payItems: ActionItem[] = [];
    if (extraCues.approvedUnbatchedCount > 0) {
      payItems.push({
        key: "ep-unbatched",
        title: `${extraCues.approvedUnbatchedCount} approved ${extraCues.approvedUnbatchedCount === 1 ? "claim" : "claims"} ready for payment batching`,
        detail: `Frozen total ৳${formatTaka(extraCues.approvedUnbatchedAmount)} in ${data.term.name}.`,
        tag: null,
        href: "/extra-load?tab=payments",
        button: "Open payments",
      });
    }
    if (extraCues.preparedBatchCount > 0) {
      payItems.push({
        key: "ep-prepared",
        title: `${extraCues.preparedBatchCount} prepared payment ${extraCues.preparedBatchCount === 1 ? "batch" : "batches"} awaiting disbursement`,
        detail: `Total ৳${formatTaka(extraCues.preparedBatchAmount)} in ${data.term.name}.`,
        tag: { label: "Prepared", tone: "gold" as const },
        href: "/extra-load?tab=payments",
        button: "Open batches",
      });
    }
    groups.push({ id: "extra-payments", label: "Approved claims ready for payment", items: payItems });
  }

  if (teacherId != null) {
    for (const v of views.filter(v => v.teacherId === teacherId).sort((a, b) => a.firstDate.localeCompare(b.firstDate))) {
      if (v.status === "pending") info.push(`Your leave application for ${leaveDates(v)} is waiting for a decision.`);
      else if (leaveInWindow(v, today)) {
        const missing = affectedClasses(ctx, open.find(r => r.id === v.id)!).rows.filter(r => r.arrangement === "not_arranged").length;
        if (missing) info.push(`Your approved leave on ${leaveDates(v)} has ${missing} ${missing === 1 ? "class" : "classes"} not arranged yet. The routine coordinator arranges them.`);
      }
    }
  }

  const hidden: Record<string, number> = {};
  const shown = groups.filter(g => g.items.length).map(g => {
    if (showAll.has(g.id) || g.items.length <= 5) return g;
    hidden[g.id] = g.items.length - 5;
    return { ...g, items: g.items.slice(0, 5) };
  });

  // TASK-01B Tasks card: personal tasks and duties overdue or due today (D-8).
  const mine = await itemsFor(actor, taskContextFrom(actor, data, ctx, today, now, false), false);
  const dueNow = (i: ListItem) => { const s = sectionOf(i, today, nowMinutes); return s === "overdue" || s === "today"; };
  const cardItems = [...mine.open.filter(dueNow), ...mine.doneToday.filter(i => !i.dueDate || i.dueDate <= today)];
  const tasks = { items: cardItems, nowMinutes, open: mine.open.length };
  const base = { termName: data.term.name, today, time: clock(nowMinutes), who: teacher ? `${teacher.fullName} (${teacher.shortCode})` : actor.displayName, groups: shown, info, tasks };
  if (teacherId == null) return { ...base, day: null, hidden };

  // Today (D-5) and Next 7 days (D-6).
  const schedule = scheduleOn(ctx, today);
  const outsideTerm = today < ctx.term.startDate || today > ctx.term.endDate;
  const todaySessions = takes ? sessions.filter(s => s.classDate === today) : [];
  const entries = outsideTerm ? [] : teacherDay(schedule, teacherId);
  const marks = nowAndNext(entries.map(({ entry, role }) => ({ key: entry.key, startMinutes: entry.startMinutes, endMinutes: entry.endMinutes,
    live: role !== "covered" && entry.status === "scheduled" })), nowMinutes);
  const items: TodayItem[] = entries.map(({ entry, role }) => {
    const { state, session } = takes && visible.has(entry.teachingGroupId) ? rollCallState(todaySessions, today, entry, role)
      : { state: "none" as const, session: null };
    const startable = takes && visible.has(entry.teachingGroupId) && role !== "covered" && entry.status === "scheduled";
    const note = entry.status === "cancelled" ? `${entry.cancellation?.reasonCategory ? REASON_LABELS[entry.cancellation.reasonCategory] : "Cancelled"}${entry.replacedBy ? ` · make-up ${shortDate(entry.replacedBy.classDate)}` : ""}`
      : entry.status === "closed" ? entry.closed ?? "Closed on the calendar"
      : role === "covered" ? `Covered by ${codes(entry.teachers.filter(t => !entry.routineTeachers.some(x => x.id === t.id))) || "a substitute"}`
      : role === "covering" ? `Substitute for ${codes(entry.routineTeachers.filter(t => !entry.teachers.some(x => x.id === t.id)))}`
      : entry.replaces ? `Make-up for ${shortDate(entry.replaces.classDate)}` : null;
    return {
      key: entry.key, time: fmtRange(entry.startMinutes, entry.endMinutes), startMinutes: entry.startMinutes, endMinutes: entry.endMinutes,
      course: `${entry.courseCode} · ${entry.courseTitle}`, detail: [entry.audience, rooms(entry), note].filter(Boolean).join(" · "),
      tag: classTag(entry, role), state, stateLabel: role === "covered" ? "No roll-call for you" : state === "none" && !startable && entry.status === "scheduled" ? "" : ROLL_CALL_LABELS[state],
      href: !startable ? null : session ? attendanceHref({ group: entry.teachingGroupId, session: session.id }, "roll-call")
        : attendanceHref({ group: entry.teachingGroupId, slot: slotKeyOf(today, entry) }, "attendance-sessions"),
      button: !startable ? null : session ? "Open roll-call" : "Start roll-call",
      marker: marks.now === entry.key ? "now" : marks.next === entry.key ? "next" : null,
      tone: entry.status !== "scheduled" ? "cancelled" : role === "covered" ? "covered" : "normal",
      tasks: [...mine.open, ...mine.doneToday].filter(i => i.kind === "task" && i.slotKey === slotKeyOf(today, entry)).map(i => ({ id: i.id, title: i.title, done: i.doneAt != null })),
    };
  });

  const until = addDays(today, UPCOMING_COUNT);
  const [mineLeave, calendars] = await Promise.all([
    loadLeaveRequests({ teacherIds: [teacherId], statuses: ["pending", "approved"], from: today, to: until }), loadLeaveCalendars(today, until)]);
  const mineViews = await visibleViews(leaveCtx, mineLeave);
  const leave: VisibleLeave[] = mineViews.map(v => ({ id: v.id, teacherId: v.teacherId, firstDate: v.firstDate, lastDate: v.lastDate, half: v.half, status: v.status, typeName: v.typeName }));
  const [todayRow, ...upcoming] = [...teacherWeek(ctx, teacherId, today, leave, calendars), ...teacherWeek(ctx, teacherId, addDays(today, 7), leave, calendars)].slice(0, UPCOMING_COUNT + 1);
  return {
    ...base, hidden,
    day: {
      published: schedule.published, outsideTerm, calendar: todayRow.entries,
      leave: todayRow.leave.map(l => `${l.status === "approved" ? "You are on approved leave today" : "Your leave application for today is pending"}: ${leaveWords(l)}.`),
      items, upcoming, teacherId,
      due: Object.fromEntries(upcoming.map(d => [d.date, mine.open.filter(i => i.dueDate === d.date).sort((a, b) => (a.dueMinutes ?? 1440) - (b.dueMinutes ?? 1440))
        .map(i => ({ key: i.key, title: `${i.dueMinutes != null ? `${clock(i.dueMinutes)} ` : ""}${i.title}`, href: i.href, duty: i.kind === "duty" }))])),
    },
  };
}
