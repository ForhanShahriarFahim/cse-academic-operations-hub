import { TermWriteProvider } from "@/components/term-write-context";
import { PageHeader } from "@/components/ui";
import { ClassChangesView, type ChangeRow, type GroupChoice, type LeavePrefill, type MakeupPrefill } from "@/components/class-changes/class-changes-view";
import { loadLeaveRequests } from "@/lib/leave-store";
import { can, requireActor } from "@/lib/auth";
import { getPortalData } from "@/lib/data";
import { loadClassChangeState } from "@/lib/class-change-store";
import { audienceLabel, changeSummary, entryWithoutLeaveLinks, parseClassDate, parseClock, scheduleOn, upcomingChanges, withoutLeaveLink, type ClassChange } from "@/lib/class-changes";
import { followsRoutineLabel } from "@/lib/calendar-records";
import { assertTermContext } from "@/lib/term-context";

export const dynamic = "force-dynamic";

/** RUT-05B: Find free links here with ?makeup=1 and the date, time, group and room to fill the make-up form. The form still runs every check. */
function makeupPrefill(query: Record<string, string | string[] | undefined>, date: string, groupIds: number[], roomIds: number[]): MakeupPrefill | null {
  if (query.makeup !== "1") return null;
  const num = (v: unknown) => typeof v === "string" && /^\d{1,9}$/.test(v) ? Number(v) : null;
  const start = parseClock(query.start), end = parseClock(query.end), group = num(query.group), room = num(query.room);
  return {
    classDate: date, ...(group != null && groupIds.includes(group) ? { groupId: group } : {}),
    ...(start != null && end != null && end > start ? { startMinutes: start, endMinutes: end } : {}),
    ...(room != null && roomIds.includes(room) ? { roomIds: [room] } : {}),
  };
}

/** LEAVE-01A D-7: ?leave=&act=cancel|substitute&meeting= opens that dialog linked to the leave. The server rechecks the link on save. */
async function leavePrefill(query: Record<string, string | string[] | undefined>): Promise<LeavePrefill | null> {
  const num = (v: unknown) => typeof v === "string" && /^\d{1,9}$/.test(v) ? Number(v) : null;
  const requestId = num(query.leave), meetingId = num(query.meeting);
  if (requestId == null || meetingId == null || (query.act !== "cancel" && query.act !== "substitute")) return null;
  const [request] = await loadLeaveRequests({ ids: [requestId], statuses: ["pending", "approved"] });
  return request ? { requestId, teacherId: request.teacherId, kind: query.act, meetingId, approved: request.status === "approved" } : null;
}

/** RUT-05A: the schedule for one date with its class changes, upcoming changes, Needs review and history. */
export default async function ClassChangesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const data = await getPortalData();
  const actor = await requireActor();
  const state = await loadClassChangeState(data);
  const { ctx, today } = state;
  const asked = typeof query.date === "string" ? parseClassDate(query.date) : null;
  // Outside the term, open on the nearest term date rather than an empty day.
  const date = asked ?? (today < data.term.startDate ? data.term.startDate : today > data.term.endDate ? data.term.endDate : today);
  const schedule = scheduleOn(ctx, date);
  const { upcoming, needsReview } = upcomingChanges(ctx, today);
  const canEdit = data.term.status === "active" && await can(actor, "manage_routine");
  await assertTermContext(data.writeContext);

  const row = (change: ClassChange): ChangeRow => ({ ...withoutLeaveLink(change), summary: changeSummary(ctx, change),
    substitute: ctx.teachers.find(t => t.id === change.substituteTeacherId)?.shortCode ?? null });
  const activeMakeupFor = new Set(ctx.changes.filter(c => c.status === "active" && c.kind === "makeup" && c.replacesChangeId != null).map(c => c.replacesChangeId!));
  const groups: GroupChoice[] = ctx.groups.map(group => ({
    id: group.id, label: `${group.courseCode} · ${audienceLabel(group.audiences, group.externalAudienceLabel)}`, title: group.courseTitle, teacherIds: group.teacherIds,
    cancellations: ctx.changes.filter(c => c.status === "active" && c.kind === "cancel" && c.teachingGroupId === group.id && !activeMakeupFor.has(c.id))
      .map(c => ({ id: c.id, classDate: c.classDate, startMinutes: c.startMinutes, endMinutes: c.endMinutes })),
  }));

  return <TermWriteProvider value={data.writeContext}>
    <PageHeader context={`Routine · ${data.term.name}`} title="Class changes"
      description="Cancel one class, add a make-up or give one class a substitute on a date. The weekly routine and published versions stay as they are." />
    <ClassChangesView key={`${data.writeContext.generation}:${date}`} date={date} today={today} badDate={typeof query.date === "string" && !asked}
      term={{ name: data.term.name, startDate: data.term.startDate, endDate: data.term.endDate }}
      day={{ weekday: schedule.weekday, label: schedule.lookup?.label ?? null, status: schedule.lookup?.status ?? null,
        swap: schedule.daySwap && schedule.lookup?.status === "teaching" ? `${followsRoutineLabel(schedule.daySwap.followsWeekday)} (${schedule.daySwap.title}).` : null,
        entries: (schedule.lookup?.closures.length ? schedule.lookup.closures : schedule.lookup?.entries ?? []).map(e => ({
          id: e.id,
          title: e.kind === "day_swap" ? `${e.title} · Day swap (${followsRoutineLabel(e.followsWeekday)})` : e.title,
          source: e.source ?? null,
        })) }}
      published={schedule.published} publishedVersion={ctx.publishedVersion}
      entries={schedule.entries.map(entryWithoutLeaveLinks)} dayReview={schedule.needsReview.map(row)}
      upcoming={upcoming.map(row)} needsReview={needsReview.map(row)}
      history={ctx.changes.filter(c => c.status === "withdrawn").sort((a, b) => (b.withdrawnAt ?? "").localeCompare(a.withdrawnAt ?? "")).map(row)}
      groups={groups} teachers={ctx.teachers.map(t => ({ ...t }))} rooms={ctx.rooms.map(r => ({ id: r.id, code: r.code, isActive: r.isActive }))}
      canEdit={canEdit} openMakeup={makeupPrefill(query, date, ctx.groups.map(g => g.id), ctx.rooms.map(r => r.id))}
      openLeave={canEdit ? await leavePrefill(query) : null} />
  </TermWriteProvider>;
}
