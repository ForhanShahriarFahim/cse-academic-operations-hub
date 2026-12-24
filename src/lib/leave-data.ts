/**
 * LEAVE-01A page data. Every leave screen reads requests through `visibleViews`,
 * so the privacy rules (D-6) are applied in one place.
 */
import { requireActor } from "./auth";
import type { Actor } from "./auth/policy";
import { dhakaToday } from "./calendar-records";
import { addDays, isCivilDate, audienceFor, balanceFor, canApproveFor, canManageFor, leaveDates, typeLabel, viewFor, type Balance, type LeaveActor, type LeaveRequest, type LeaveType, type LeaveView } from "./leave";
import { canArrangeClasses, leaveActorFor, leavePeople, loadLeaveCalendars, loadLeaveRequests, loadLeaveTypes, mayHaveLeave, userNames } from "./leave-store";
import { teacherWeek, weekStartOf, type VisibleLeave, type WeekDay } from "./leave-calendar";

export interface LeaveTeacher { id: number; shortCode: string; fullName: string; status: string; departmentId: number | null }
export interface LeavePageContext {
  actor: Actor; la: LeaveActor; today: string; canArrange: boolean;
  /** Teachers who may have leave now. */ teachers: LeaveTeacher[];
  /** Every teacher, only to name the person of an application. */ people: LeaveTeacher[];
  types: LeaveType[];
  /** Tabs this actor may open. */
  tabs: { mine: boolean; decide: boolean; all: boolean; balances: boolean; types: boolean };
}

const anyDept = (set: "all" | number[]) => set === "all" || set.length > 0;

export async function leavePageContext(): Promise<LeavePageContext> {
  const actor = await requireActor();
  const la = leaveActorFor(actor);
  const [people, types] = await Promise.all([leavePeople(), loadLeaveTypes()]);
  const approver = anyDept(la.approveDepartments), manager = anyDept(la.manageDepartments);
  return {
    actor, la, today: dhakaToday(), canArrange: canArrangeClasses(actor), teachers: people.filter(mayHaveLeave), people, types,
    tabs: { mine: la.teacherId != null && la.canApply, decide: approver, all: approver || manager, balances: approver || manager, types: manager },
  };
}

export interface RequestRow extends LeaveView {
  teacherCode: string; teacherName: string; recordedBy: string | null; decidedBy: string | null; cancelledBy: string | null;
  recordedFor: boolean; createdAt: string; decidedAt: string | null; cancelledAt: string | null; updatedAt: string;
  canDecide: boolean;
}

/** The requests this actor may see, reduced to what they may see of each (D-6). */
export async function visibleViews(ctx: LeavePageContext, requests: readonly LeaveRequest[]): Promise<RequestRow[]> {
  const names = await userNames(requests.flatMap(r => [r.recordedByUserId, r.decidedByUserId, r.cancelledByUserId]));
  const rows: RequestRow[] = [];
  for (const r of requests) {
    const audience = audienceFor(ctx.la, r, ctx.canArrange);
    const view = viewFor(r, audience, ctx.types.find(t => t.id === r.typeId)?.name ?? "Leave");
    if (!view) continue;
    const teacher = ctx.people.find(t => t.id === r.teacherId);
    const full = audience === "full";
    rows.push({
      ...view, teacherCode: teacher?.shortCode ?? `#${r.teacherId}`, teacherName: teacher?.fullName ?? "Teacher",
      recordedBy: full ? names.get(r.recordedByUserId) ?? null : null, decidedBy: full && r.decidedByUserId ? names.get(r.decidedByUserId) ?? null : null,
      cancelledBy: full && r.cancelledByUserId ? names.get(r.cancelledByUserId) ?? null : null,
      recordedFor: r.applicantUserId == null, createdAt: r.createdAt, decidedAt: full ? r.decidedAt : null, cancelledAt: full ? r.cancelledAt : null, updatedAt: r.updatedAt,
      canDecide: r.status === "pending" && canApproveFor(ctx.la, r.departmentId) && ctx.la.teacherId !== r.teacherId,
    });
  }
  return rows;
}

/** How many applications wait for this actor's decision, whatever a page is filtered by. */
export const pendingDecisions = async (ctx: LeavePageContext) => ctx.tabs.decide
  ? (await visibleViews(ctx, await loadLeaveRequests({ statuses: ["pending"] }))).filter(r => r.canDecide).length : 0;

export const canSeeBalancesFor = (ctx: LeavePageContext, departmentId: number | null) => canApproveFor(ctx.la, departmentId) || canManageFor(ctx.la, departmentId);
export { typeLabel };

export interface BalanceRow { teacher: LeaveTeacher; balances: Balance[] }
/** Balances by teacher and type for the departments this actor approves or manages. Day counts only, never reasons (D-6). */
export async function balanceRows(ctx: LeavePageContext, year: number): Promise<BalanceRow[]> {
  const teachers = ctx.teachers.filter(t => canSeeBalancesFor(ctx, t.departmentId));
  const requests = await loadLeaveRequests({ teacherIds: teachers.map(t => t.id), from: `${year}-01-01`, to: `${year}-12-31` });
  return teachers.map(teacher => ({ teacher, balances: ctx.types.filter(t => t.departmentId === teacher.departmentId)
    .map(type => balanceFor(type, year, requests, teacher.id, ctx.today)) }));
}
export const BALANCE_CSV_HEADERS = ["Teacher code", "Teacher", "Leave type", "Year", "Allowance", "Taken", "Approved upcoming", "Pending", "Remaining"];
export function balanceCsvRows(rows: BalanceRow[]): (string | number)[][] {
  return rows.flatMap(r => r.balances.map(b => [r.teacher.shortCode, r.teacher.fullName, b.typeName, b.year,
    b.allowance === undefined ? "Not set" : b.allowance == null ? "No limit" : b.allowance, b.taken, b.upcoming, b.pending, b.remaining == null ? "" : b.remaining]));
}

export interface DashboardLeave { toDecide: number; next: { id: number; status: "pending" | "approved"; dates: string; typeName: string | null } | null }
/** Dashboard notices: applications this approver can decide, and the teacher's own next pending or approved leave. */
export async function dashboardLeave(): Promise<DashboardLeave> {
  const ctx = await leavePageContext();
  const open = await loadLeaveRequests({ statuses: ["pending", "approved"] });
  const toDecide = ctx.tabs.decide ? (await visibleViews(ctx, open.filter(r => r.status === "pending"))).filter(r => r.canDecide).length : 0;
  const own = ctx.la.teacherId == null ? [] : open.filter(r => r.teacherId === ctx.la.teacherId && r.lastDate >= ctx.today).sort((a, b) => a.firstDate.localeCompare(b.firstDate));
  const first = own[0];
  return { toDecide, next: first ? { id: first.id, status: first.status as "pending" | "approved", dates: leaveDates(first),
    typeName: ctx.types.find(t => t.id === first.typeId)?.name ?? null } : null };
}

/** Teacher page line: current and upcoming leave of one teacher, as this viewer may see it (D-6). */
export async function teacherLeaveLine(teacherId: number): Promise<{ id: number; text: string }[]> {
  const ctx = await leavePageContext();
  const open = (await loadLeaveRequests({ teacherIds: [teacherId], statuses: ["pending", "approved"] })).filter(r => r.lastDate >= ctx.today);
  const rows = await visibleViews(ctx, open.sort((a, b) => a.firstDate.localeCompare(b.firstDate)));
  return rows.slice(0, 3).map(r => ({ id: r.id,
    text: `${r.typeName ?? "On leave"} ${leaveDates(r)}${r.status === "pending" ? " (pending)" : ""}` }));
}

export interface TeacherWeekView { start: string; end: string; thisWeek: string; days: WeekDay[]; canOpen: Set<number> }
/**
 * LEAVE-01B teacher week (D-6): Saturday to Friday on the teacher page. Leave is reduced by `visibleViews`
 * (pending and the type only for those allowed); classes come from the schedule for each date.
 */
export async function teacherWeekView(teacherId: number, week: unknown): Promise<TeacherWeekView> {
  const ctx = await leavePageContext();
  const thisWeek = weekStartOf(ctx.today);
  const start = isCivilDate(week) ? weekStartOf(week) : thisWeek;
  const end = addDays(start, 6);
  const [{ getPortalData }, { loadClassChangeState }] = await Promise.all([import("./data"), import("./class-change-store")]);
  const [schedule, requests, calendars] = await Promise.all([
    getPortalData().then(data => loadClassChangeState(data)).then(s => s.ctx),
    loadLeaveRequests({ teacherIds: [teacherId], statuses: ["pending", "approved"], from: start, to: end }), loadLeaveCalendars(start, end),
  ]);
  const views = await visibleViews(ctx, requests);
  const leave: VisibleLeave[] = views.map(v => ({ id: v.id, teacherId: v.teacherId, firstDate: v.firstDate, lastDate: v.lastDate, half: v.half, status: v.status, typeName: v.typeName }));
  return { start, end, thisWeek, days: teacherWeek(schedule, teacherId, start, leave, calendars), canOpen: new Set(views.map(v => v.id)) };
}
