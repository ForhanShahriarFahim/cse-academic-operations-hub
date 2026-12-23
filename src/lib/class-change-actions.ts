"use server";

/**
 * RUT-05A — record and withdraw dated class changes (spec D-2–D-6). Every write
 * runs in the active term's write context, takes the per-term class-change lock,
 * rereads the routine, calendar, maintenance and changes, rechecks everything and
 * writes the row and one audit event atomically. The weekly routine and its
 * published versions are never touched (D-8).
 */
import { and, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { attendanceSessions, classChangeRooms, classChangeTeachers, classChanges, extraLoadClasses } from "@/db/schema";
import { withActiveTermContext } from "./active-term";
import { auditedChange } from "./auth/audit";
import { actionActor, guardAction } from "./auth/action-guard";
import { conflicted, invalid, stale, succeeded, type ActionResult } from "./action-result";
import type { TermWriteContext } from "./term-context-value";
import { getActiveTerm, getPortalData } from "./data";
import { loadClassChangeState, lockClassChanges, type ClassChangeState } from "./class-change-store";
import { linkRefusal } from "./leave";
import { loadLeaveRequests } from "./leave-store";
import {
  CONFIRMATION_LABELS, NOTE_MAX, NOTE_MIN, blockers, cancelRefusal, changeSummary, checkMakeup, checkSubstitute, makeupRefusal, missingConfirmations,
  parseChange, parseNote, routineTarget, scheduleOn, substituteRefusal, withdrawClash, withdrawRefusal,
  type ChangeInput, type CheckItem, type ClassChange, type Confirmation, type DaySchedule, type RoutineCopy, type ScheduleEntry,
} from "./class-changes";

const refresh = () => revalidatePath("/", "layout");
const fieldErrors = (errors: Record<string, string>) => Object.fromEntries(Object.entries(errors).map(([key, value]) => [key, [value]]));

function copyFromEntry(schedule: DaySchedule, entry: ScheduleEntry, version: number | null, replacedTeacherIds?: number[]): RoutineCopy {
  return { source: schedule.published ? "published" : "draft", version: schedule.published ? version : null, dayOfWeek: entry.dayOfWeek ?? schedule.weekday!,
    startMinutes: entry.startMinutes, endMinutes: entry.endMinutes, roomIds: entry.rooms.map(r => r.id).sort((a, b) => a - b),
    teacherIds: entry.routineTeachers.map(t => t.id).sort((a, b) => a - b), ...(replacedTeacherIds ? { replacedTeacherIds } : {}) };
}

/** Checks for an input against a loaded state. Cancels have no placement checks. */
function checksFor(state: ClassChangeState, schedule: DaySchedule, input: ChangeInput): { items: CheckItem[]; refusal: { field: string; message: string } | null } {
  if (input.kind === "cancel") return { items: [], refusal: cancelRefusal(schedule, input.meetingId) };
  if (input.kind === "substitute") {
    const refusal = substituteRefusal(state.ctx, schedule, input);
    if (refusal) return { items: [], refusal };
    return { items: checkSubstitute(state.ctx, schedule, state.env, routineTarget(schedule, input.meetingId).entry!, input.substituteTeacherId), refusal: null };
  }
  const refusal = makeupRefusal(state.ctx, input);
  if (refusal) return { items: [], refusal };
  return { items: checkMakeup(state.ctx, schedule, state.env, { classDate: input.classDate, teachingGroupId: input.teachingGroupId, startMinutes: input.startMinutes,
    endMinutes: input.endMinutes, roomIds: input.roomIds, teacherIds: input.teacherIds }), refusal: null };
}

// ---------------------------------------------------------------------------
// Check (read-only preview for the form)
// ---------------------------------------------------------------------------

export interface CheckResult { ok: boolean; message: string; items: CheckItem[]; errors?: Record<string, string> }

export async function checkClassChangeAction(raw: Record<string, unknown>): Promise<CheckResult> {
  const denied = await guardAction("manage_routine");
  if (denied) return { ok: false, message: denied.message, items: [] };
  const parsed = parseChange(raw ?? {});
  if (!parsed.ok) return { ok: false, message: "Complete the highlighted fields to check this change.", items: [], errors: parsed.errors };
  const data = await getPortalData();
  const state = await loadClassChangeState(data);
  const schedule = scheduleOn(state.ctx, parsed.value.classDate);
  const { items, refusal } = checksFor(state, schedule, parsed.value);
  if (refusal) return { ok: false, message: refusal.message, items: [], errors: { [refusal.field]: refusal.message } };
  const blocked = blockers(items).length;
  return { ok: blocked === 0, message: blocked ? `${blocked} clash(es) must be resolved before saving.` : "No clashes.", items };
}

// ---------------------------------------------------------------------------
// Record
// ---------------------------------------------------------------------------

export async function recordClassChangeAction(raw: Record<string, unknown>, context?: TermWriteContext): Promise<ActionResult> {
  return withActiveTermContext(() => recordInTerm(raw), context);
}
async function recordInTerm(raw: Record<string, unknown>): Promise<ActionResult> {
  const actor = await actionActor("manage_routine");
  if ("ok" in actor) return actor;
  const parsed = parseChange(raw ?? {});
  if (!parsed.ok) return invalid("Check the highlighted fields; nothing was saved.", fieldErrors(parsed.errors));
  const input = parsed.value;
  const term = await getActiveTerm();
  await lockClassChanges(term.id);
  if (input.classDate < term.startDate || input.classDate > term.endDate) {
    const message = `Choose a date within ${term.name}.`;
    return invalid(message, { classDate: [message] });
  }
  const data = await getPortalData();
  const state = await loadClassChangeState(data);
  const schedule = scheduleOn(state.ctx, input.classDate);
  const { items, refusal } = checksFor(state, schedule, input);
  if (refusal) return invalid(`${refusal.message}`, { [refusal.field]: [refusal.message] });
  const blocking = blockers(items);
  if (blocking.length) return conflicted(`${blocking.length} clash(es) on ${input.classDate}; nothing was saved.`,
    blocking.map(item => ({ severity: "blocker" as const, title: "Clash", detail: item.message })));
  const missing = missingConfirmations(items, parsed.confirmations);
  if (missing.length) {
    const message = `Confirm before saving: ${missing.map(c => `"${CONFIRMATION_LABELS[c]}"`).join(", ")}.`;
    return invalid(message, { confirmations: [message] });
  }
  if (input.kind === "cancel") {
    const [session] = await db.select({ id: attendanceSessions.id }).from(attendanceSessions).where(and(eq(attendanceSessions.termId, term.id),
      eq(attendanceSessions.meetingId, input.meetingId), eq(attendanceSessions.classDate, input.classDate), ne(attendanceSessions.status, "voided"))).limit(1);
    if (session) {
      const message = "An attendance session already exists for this class on this date. Void that session first; nothing was changed.";
      return conflicted(message, [{ severity: "blocker", title: "Attendance recorded", detail: message }]);
    }
  }
  const entry = input.kind === "makeup" ? null : routineTarget(schedule, input.meetingId).entry!;
  // LEAVE-01A D-7: a cancel or substitute may record the leave it was made for.
  const leaveRaw = raw?.leaveRequestId;
  const leaveRequestId = leaveRaw == null || leaveRaw === "" ? null : Number(leaveRaw);
  if (leaveRequestId != null) {
    const message = !Number.isSafeInteger(leaveRequestId) || leaveRequestId < 1 || input.kind === "makeup"
      ? "Only a cancellation or a substitute can be linked to leave."
      : linkRefusal((await loadLeaveRequests({ ids: [leaveRequestId] }))[0], entry, input.classDate);
    if (message) return invalid(`${message} Nothing was saved.`, { leaveRequestId: [message] });
  }
  const confirmed: Confirmation[] = parsed.confirmations.filter(c => items.some(i => i.confirmation === c));
  const id = await auditedChange("class_change.record", "class_change", async (tx) => {
    const base = { termId: term.id, kind: input.kind, classDate: input.classDate, recordedByUserId: actor.id, leaveRequestId };
    const values = input.kind === "makeup"
      ? { ...base, teachingGroupId: input.teachingGroupId, startMinutes: input.startMinutes, endMinutes: input.endMinutes, replacesChangeId: input.replacesChangeId, note: input.note }
      : input.kind === "cancel"
        ? { ...base, teachingGroupId: entry!.teachingGroupId, meetingId: input.meetingId, startMinutes: entry!.startMinutes, endMinutes: entry!.endMinutes,
          routineCopy: copyFromEntry(schedule, entry!, state.ctx.publishedVersion), reasonCategory: input.reasonCategory, note: input.note }
        : { ...base, teachingGroupId: entry!.teachingGroupId, meetingId: input.meetingId, startMinutes: entry!.startMinutes, endMinutes: entry!.endMinutes,
          routineCopy: copyFromEntry(schedule, entry!, state.ctx.publishedVersion, input.replacedTeacherIds), substituteTeacherId: input.substituteTeacherId, note: input.note };
    const [row] = await tx.insert(classChanges).values(values).returning();
    if (input.kind === "makeup") {
      await tx.insert(classChangeRooms).values(input.roomIds.map(roomId => ({ changeId: row.id, roomId })));
      await tx.insert(classChangeTeachers).values(input.teacherIds.map(teacherId => ({ changeId: row.id, teacherId })));
    }
    const roomIds = input.kind === "makeup" ? input.roomIds : [], teacherIds = input.kind === "makeup" ? input.teacherIds : [];
    const recorded: ClassChange = { id: row.id, kind: input.kind, status: "active", classDate: row.classDate, teachingGroupId: row.teachingGroupId, meetingId: row.meetingId,
      startMinutes: row.startMinutes, endMinutes: row.endMinutes, copy: row.routineCopy as RoutineCopy | null, substituteTeacherId: row.substituteTeacherId,
      replacesChangeId: row.replacesChangeId, reasonCategory: input.kind === "cancel" ? input.reasonCategory : null, note: row.note, roomIds, teacherIds,
      recordedBy: actor.displayName, recordedAt: row.recordedAt.toISOString(), withdrawnBy: null, withdrawnAt: null, withdrawReason: null, leaveRequestId };
    return { result: row.id, entityId: row.id, after: { ...row, roomIds, teacherIds },
      detail: { termId: term.id, kind: input.kind, classDate: input.classDate, summary: changeSummary(state.ctx, recorded),
        confirmations: confirmed, routineSource: schedule.published ? "published" : "draft" } };
  });
  refresh();
  const done = input.kind === "cancel" ? "Class cancelled for this date." : input.kind === "substitute" ? "Substitute recorded for this date." : "Make-up class added.";
  return succeeded(`${done} The weekly routine and published versions are unchanged.`, { entityId: id });
}

// ---------------------------------------------------------------------------
// Withdraw
// ---------------------------------------------------------------------------

export async function withdrawClassChangeAction(changeId: number, reason: string, context?: TermWriteContext): Promise<ActionResult> {
  return withActiveTermContext(() => withdrawInTerm(changeId, reason), context);
}
async function withdrawInTerm(changeId: unknown, reasonRaw: unknown): Promise<ActionResult> {
  const actor = await actionActor("manage_routine");
  if ("ok" in actor) return actor;
  if (typeof changeId !== "number" || !Number.isSafeInteger(changeId) || changeId < 1) return invalid("Class change is invalid.");
  const reason = parseNote(reasonRaw, true);
  if (!reason) {
    const message = `Give a reason of ${NOTE_MIN}–${NOTE_MAX} characters for withdrawing.`;
    return invalid(message, { reason: [message] });
  }
  const term = await getActiveTerm();
  await lockClassChanges(term.id);
  const data = await getPortalData();
  const state = await loadClassChangeState(data);
  const change = state.ctx.changes.find(c => c.id === changeId);
  const refusal = withdrawRefusal(change);
  if (refusal) return stale(`${refusal} Refresh to see the current changes.`, change ? "changed" : "missing");
  const [session] = await db.select({ id: attendanceSessions.id }).from(attendanceSessions).where(and(eq(attendanceSessions.classChangeId, change!.id), ne(attendanceSessions.status, "voided"))).limit(1);
  if (session) {
    const message = "An attendance session was held under this change. Void that session first; nothing was changed.";
    return conflicted(message, [{ severity: "blocker", title: "Attendance recorded", detail: message }]);
  }
  // RUT-05B D-6: a change recorded as extra load stays until that record is removed.
  const [claim] = await db.select({ id: extraLoadClasses.id }).from(extraLoadClasses).where(eq(extraLoadClasses.classChangeId, change!.id)).limit(1);
  if (claim) {
    const message = "This change is recorded as extra load. Remove the extra-load record first; nothing was changed.";
    return conflicted(message, [{ severity: "blocker", title: "Extra load recorded", detail: message }]);
  }
  const replacement = state.ctx.changes.find(c => c.kind === "makeup" && c.status === "active" && c.replacesChangeId === change!.id);
  if (replacement) {
    const message = `This cancellation has a make-up on ${replacement.classDate}. Withdraw the make-up first.`;
    return conflicted(message, [{ severity: "blocker", title: "Make-up linked", detail: message }]);
  }
  const clash = withdrawClash(state.ctx, change!);
  if (clash) return conflicted(clash, [{ severity: "blocker", title: "The class cannot return", detail: clash }]);
  await auditedChange("class_change.withdraw", "class_change", async (tx) => {
    const [after] = await tx.update(classChanges).set({ status: "withdrawn", withdrawnAt: new Date(), withdrawnByUserId: actor.id, withdrawReason: reason })
      .where(and(eq(classChanges.id, change!.id), eq(classChanges.status, "active"))).returning();
    if (!after) throw new Error("Class change changed under the class-change lock.");
    return { result: null, entityId: change!.id, before: { status: "active" }, after,
      detail: { termId: term.id, kind: change!.kind, classDate: change!.classDate, summary: changeSummary(state.ctx, change!), reason } };
  });
  refresh();
  return succeeded("Change withdrawn. The class follows the routine again on that date.", { entityId: change!.id });
}
