"use server";

/**
 * LEAVE-01A — leave types, applications and decisions. Every write runs in one
 * transaction: it takes the per-teacher (or per-department) leave lock, rereads
 * the records, rechecks the rules and writes the row and one audit event
 * atomically. Leave never changes the routine or class changes by itself (D-7).
 */
import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, inDatabaseTransaction } from "@/db";
import { leaveAllowances, leaveAttachments, leaveRequests, leaveTypes, teachers } from "@/db/schema";
import { auditedChange } from "./auth/audit";
import { actionActor } from "./auth/action-guard";
import type { Actor } from "./auth/policy";
import { conflicted, denied, invalid, stale, succeeded, type ActionResult } from "./action-result";
import { dhakaToday } from "./calendar-records";
import {
  COMMENT_HINT, affectedClasses, audienceFor, balanceFor, balanceWarning, canApproveFor, canHaveLeave, canManageFor, cancelNeedsReason, commandRefusal,
  countLeaveDays, countText, formatDays, isParty, leaveDates, leaveYear, overlapMessage, overlapping, parseApplication, parseComment, parseType, uncoveredText,
  type LeaveCommand, type LeaveRequest,
} from "./leave";
import { ATTACH_MAX_BYTES, ATTACH_MAX_FILES, attachRefusal, checkFile, detachRefusal, formatBytes, kept, seesAttachments, type CheckedFile } from "./leave-files";
import {
  leaveActorFor, loadAttachments, loadLeaveCalendars, loadLeaveRequests, loadLeaveTypes, lockLeaveTypes, lockTeacherLeave, requestOf, teacherDepartmentId,
} from "./leave-store";

const refresh = () => revalidatePath("/", "layout");
const fieldErrors = (errors: Record<string, string>) => Object.fromEntries(Object.entries(errors).map(([key, value]) => [key, [value]]));
const inTransaction = <T>(work: () => Promise<T>) => db.transaction(tx => inDatabaseTransaction(tx, work));
const validId = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

const signedIn = (): Promise<Actor | ActionResult> => actionActor("view_internal_portal");
const forbidden = (message = "You do not have permission to make this change."): ActionResult => denied(message, "forbidden");

// ---------------------------------------------------------------------------
// Leave types (manage_leave)
// ---------------------------------------------------------------------------

export async function saveLeaveTypeAction(raw: Record<string, unknown>): Promise<ActionResult> {
  const actor = await signedIn();
  if ("ok" in actor) return actor;
  const la = leaveActorFor(actor);
  const typeId = raw?.id == null || raw.id === "" ? null : Number(raw.id);
  const departmentId = Number(raw?.departmentId);
  if (!Number.isSafeInteger(departmentId) || !canManageFor(la, departmentId)) return forbidden("You cannot manage leave types for this department.");
  const year = leaveYear(dhakaToday());
  return inTransaction(async () => {
    await lockLeaveTypes(departmentId);
    const existing = (await loadLeaveTypes([departmentId]));
    const current = typeId == null ? null : existing.find(t => t.id === typeId);
    if (typeId != null && !current) return stale("That leave type no longer exists. Refresh and try again.", "missing");
    if (current && raw.expectedUpdatedAt !== current.updatedAt) return stale("This leave type changed since you opened it. Refresh to see the current version; nothing was saved.");
    const parsed = parseType(raw ?? {}, existing, typeId, year);
    if (!parsed.ok) return invalid("Check the highlighted fields; nothing was saved.", fieldErrors(parsed.errors));
    const v = parsed.value;
    const id = await auditedChange(current ? "leave_type.update" : "leave_type.create", "leave_type", async (tx) => {
      const [row] = current
        ? await tx.update(leaveTypes).set({ name: v.name, halfDays: v.halfDays, updatedAt: new Date() }).where(eq(leaveTypes.id, current.id)).returning()
        : await tx.insert(leaveTypes).values({ departmentId, name: v.name, halfDays: v.halfDays }).returning();
      const [allowance] = await tx.select().from(leaveAllowances).where(and(eq(leaveAllowances.leaveTypeId, row.id), eq(leaveAllowances.year, v.year)));
      const days = v.days == null ? null : v.days.toFixed(1);
      if (allowance) await tx.update(leaveAllowances).set({ days, setByUserId: actor.id, setAt: new Date() }).where(eq(leaveAllowances.id, allowance.id));
      else await tx.insert(leaveAllowances).values({ leaveTypeId: row.id, year: v.year, days, setByUserId: actor.id });
      return { result: row.id, entityId: row.id, before: current ?? null, after: { ...row, allowance: { year: v.year, days: v.days } },
        detail: { departmentId, name: v.name, year: v.year, days: v.days } };
    });
    refresh();
    return succeeded(current ? `${v.name} saved. The allowance applies from ${v.year}.` : `${v.name} added.`, { entityId: id });
  });
}

export async function setLeaveTypeStatusAction(typeId: number, status: "active" | "retired", expectedUpdatedAt: string): Promise<ActionResult> {
  const actor = await signedIn();
  if ("ok" in actor) return actor;
  if (!validId(typeId) || (status !== "active" && status !== "retired")) return invalid("That leave type is invalid.");
  const [row] = await db.select().from(leaveTypes).where(eq(leaveTypes.id, typeId));
  if (!row) return stale("That leave type no longer exists.", "missing");
  if (!canManageFor(leaveActorFor(actor), row.departmentId)) return forbidden("You cannot manage leave types for this department.");
  return inTransaction(async () => {
    await lockLeaveTypes(row.departmentId);
    const [fresh] = await db.select().from(leaveTypes).where(eq(leaveTypes.id, typeId));
    if (fresh.updatedAt.toISOString() !== expectedUpdatedAt) return stale("This leave type changed since you opened it. Refresh; nothing was saved.");
    if (fresh.status === status) return succeeded("No change.");
    await auditedChange(status === "retired" ? "leave_type.retire" : "leave_type.reactivate", "leave_type", async (tx) => {
      const [after] = await tx.update(leaveTypes).set({ status, updatedAt: new Date() }).where(eq(leaveTypes.id, typeId)).returning();
      return { result: null, entityId: typeId, before: { status: fresh.status }, after: { status: after.status }, detail: { name: fresh.name } };
    });
    refresh();
    return succeeded(status === "retired" ? `${fresh.name} retired. Existing applications keep it.` : `${fresh.name} can be chosen again.`, { entityId: typeId });
  });
}

// ---------------------------------------------------------------------------
// Preview (read-only, for the form)
// ---------------------------------------------------------------------------

export interface LeavePreview {
  ok: boolean; message: string; errors?: Record<string, string>;
  count?: string; uncovered?: string | null; days?: number;
  balance?: { label: string; warning: string | null };
  overlap?: string | null;
  affected?: { date: string; time: string; course: string; arrangement: string }[] | null;
  outsideTerm?: number;
}

async function scheduleContext() {
  try {
    const { getPortalData } = await import("./data");
    const { loadClassChangeState } = await import("./class-change-store");
    return (await loadClassChangeState(await getPortalData())).ctx;
  } catch { return null; }
}

export async function previewLeaveAction(raw: Record<string, unknown>): Promise<LeavePreview> {
  const actor = await signedIn();
  if ("ok" in actor) return { ok: false, message: actor.message };
  const la = leaveActorFor(actor);
  const teacherId = raw?.teacherId == null || raw.teacherId === "" ? actor.teacherId : Number(raw.teacherId);
  if (teacherId == null || !validId(teacherId)) return { ok: false, message: "Choose a teacher." };
  const departmentId = await teacherDepartmentId(teacherId);
  if (!(teacherId === actor.teacherId && la.canApply) && !canManageFor(la, departmentId)) return { ok: false, message: "You cannot apply for this teacher." };
  const types = await loadLeaveTypes(departmentId == null ? [] : [departmentId]);
  const parsed = parseApplication(raw ?? {}, types);
  if (!parsed.ok) return { ok: false, message: "Complete the highlighted fields to see the preview.", errors: parsed.errors };
  const v = parsed.value;
  const today = dhakaToday();
  const [calendars, requests] = await Promise.all([loadLeaveCalendars(v.firstDate, v.lastDate), loadLeaveRequests({ teacherIds: [teacherId] })]);
  const count = countLeaveDays(v.firstDate, v.lastDate, v.half, calendars);
  const type = types.find(t => t.id === v.typeId)!;
  const balance = balanceFor(type, leaveYear(v.firstDate), requests, teacherId, today);
  const clash = overlapping(requests, teacherId, v);
  const ctx = await scheduleContext();
  const affected = ctx ? affectedClasses(ctx, { id: 0, teacherId, ...v }) : null;
  return {
    ok: !clash, message: clash ? overlapMessage(clash) : "Preview ready.",
    count: countText(count, v.half), uncovered: uncoveredText(count), days: count.days, overlap: clash ? overlapMessage(clash) : null,
    balance: { label: balance.remaining == null ? `${type.name}: ${formatDays(balance.taken)} taken, no limit` : `${type.name} ${balance.year}: ${formatDays(balance.remaining)} left of ${formatDays(balance.allowance ?? 0)} (${formatDays(balance.pending)} pending)`,
      warning: balanceWarning(balance, count.days) },
    affected: affected?.rows.map(r => ({ date: r.date, time: `${String(Math.floor(r.entry.startMinutes / 60)).padStart(2, "0")}:${String(r.entry.startMinutes % 60).padStart(2, "0")}–${String(Math.floor(r.entry.endMinutes / 60)).padStart(2, "0")}:${String(r.entry.endMinutes % 60).padStart(2, "0")}`,
      course: `${r.entry.courseCode} · ${r.entry.audience}${r.entry.rooms.length ? ` · ${r.entry.rooms.map(x => x.code).join(", ")}` : ""}`, arrangement: r.label })) ?? null,
    outsideTerm: affected?.outsideTerm.length ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Apply or record
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// LEAVE-01B attachments (D-1–D-3)
// ---------------------------------------------------------------------------

/** Fields and files of a form; a plain object (older callers and tests) carries no files. */
function formParts(input: Record<string, unknown> | FormData): { raw: Record<string, unknown>; files: File[] } {
  if (!(input instanceof FormData)) return { raw: input ?? {}, files: [] };
  const raw: Record<string, unknown> = {}, files: File[] = [];
  for (const [key, value] of input.entries()) {
    if (typeof value === "string") raw[key] = value;
    else if (key === "files" && (value.size > 0 || value.name !== "")) files.push(value);
  }
  return { raw, files };
}

/** Read and check every file before any write (AC-01). One refusal refuses them all. */
async function checkedFiles(files: File[]): Promise<{ ok: true; files: CheckedFile[] } | { ok: false; result: ActionResult }> {
  if (files.length > ATTACH_MAX_FILES) {
    const message = `Choose at most ${ATTACH_MAX_FILES} files. Nothing was saved.`;
    return { ok: false, result: invalid(message, { files: [message] }) };
  }
  const out: CheckedFile[] = [];
  for (const file of files) {
    if (file.size > ATTACH_MAX_BYTES) {
      const message = `${file.name || "The file"} is ${formatBytes(file.size)}. Files can be up to 2 MB. Nothing was saved.`;
      return { ok: false, result: invalid(message, { files: [message] }) };
    }
    const checked = checkFile(file.name, new Uint8Array(await file.arrayBuffer()));
    if (!checked.ok) return { ok: false, result: invalid(`${checked.message} Nothing was saved.`, { files: [`${checked.message} Nothing was saved.`] }) };
    out.push(checked.file);
  }
  return { ok: true, files: out };
}

const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Store checked files for an application, one audit event each (name, size, type, checksum; never the content). Runs inside the leave lock. */
async function storeFiles(actor: Actor, requestId: number, files: CheckedFile[]) {
  for (const f of files) {
    const sha256 = digest(f.bytes);
    await auditedChange("leave.attach", "leave_request", async (tx) => {
      const [row] = await tx.insert(leaveAttachments).values({ requestId, fileName: f.name, contentType: f.type, byteSize: f.bytes.length, sha256, content: f.bytes, uploadedByUserId: actor.id })
        .returning({ id: leaveAttachments.id });
      const meta = { attachmentId: row.id, fileName: f.name, contentType: f.type, byteSize: f.bytes.length, sha256 };
      return { result: row.id, entityId: requestId, after: meta, detail: meta };
    });
  }
}
const keptCount = async (requestId: number) => (await loadAttachments([requestId])).filter(kept).length;

/** Add files to an application while it is pending or approved (D-2). The form carries `requestId`, `expectedUpdatedAt` and `files`. */
export async function addLeaveAttachmentsAction(form: FormData): Promise<ActionResult> {
  const actor = await signedIn();
  if ("ok" in actor) return actor;
  if (!(form instanceof FormData)) return invalid("Choose a file.");
  const { raw, files } = formParts(form);
  const id = Number(raw.requestId);
  if (!validId(id)) return invalid("That application is invalid.");
  if (!files.length) return invalid("Choose a file.", { files: ["Choose a file."] });
  const checked = await checkedFiles(files);
  if (!checked.ok) return checked.result;
  const [peek] = await db.select({ teacherId: leaveRequests.teacherId }).from(leaveRequests).where(eq(leaveRequests.id, id));
  if (!peek) return stale("That application no longer exists.", "missing");
  const la = leaveActorFor(actor);
  return inTransaction(async () => {
    await lockTeacherLeave(peek.teacherId);
    const r = requestOf((await db.select().from(leaveRequests).where(eq(leaveRequests.id, id)))[0]);
    if (!seesAttachments(audienceFor(la, r, false))) return forbidden("You cannot add files to this application.");
    if (raw.expectedUpdatedAt !== r.updatedAt) return stale("This application changed since you opened it. Reload to see the latest; nothing was saved.");
    const refusal = attachRefusal(la, r, await keptCount(r.id), checked.files.length);
    if (refusal) return forbidden(`${refusal} Nothing was saved.`);
    await storeFiles(actor, r.id, checked.files);
    await db.update(leaveRequests).set({ updatedAt: new Date() }).where(eq(leaveRequests.id, r.id));
    refresh();
    const names = checked.files.map(f => f.name).join(", ");
    return succeeded(`${checked.files.length === 1 ? "File" : "Files"} added: ${names}.`, { entityId: r.id });
  });
}

/** Remove a file while the application is pending, by its uploader or the applicant (D-2). The row, name and checksum stay for history. */
export async function removeLeaveAttachmentAction(attachmentId: number, expectedUpdatedAt: string): Promise<ActionResult> {
  const actor = await signedIn();
  if ("ok" in actor) return actor;
  if (!validId(attachmentId)) return invalid("That file is invalid.");
  const [peek] = await db.select({ requestId: leaveAttachments.requestId, teacherId: leaveRequests.teacherId }).from(leaveAttachments)
    .innerJoin(leaveRequests, eq(leaveRequests.id, leaveAttachments.requestId)).where(eq(leaveAttachments.id, attachmentId));
  if (!peek) return stale("That file no longer exists.", "missing");
  const la = leaveActorFor(actor);
  return inTransaction(async () => {
    await lockTeacherLeave(peek.teacherId);
    const r = requestOf((await db.select().from(leaveRequests).where(eq(leaveRequests.id, peek.requestId)))[0]);
    if (!seesAttachments(audienceFor(la, r, false))) return forbidden("You cannot change this application.");
    if (expectedUpdatedAt !== r.updatedAt) return stale("This application changed since you opened it. Reload to see the latest; nothing was saved.");
    const a = (await loadAttachments([r.id])).find(x => x.id === attachmentId)!;
    const refusal = detachRefusal(la, r, a);
    if (refusal) return forbidden(refusal);
    const now = new Date();
    await auditedChange("leave.detach", "leave_request", async (tx) => {
      const [after] = await tx.update(leaveAttachments).set({ content: new Uint8Array(), removedAt: now, removedByUserId: actor.id })
        .where(and(eq(leaveAttachments.id, a.id), isNull(leaveAttachments.removedAt))).returning({ id: leaveAttachments.id });
      if (!after) throw new Error("Leave attachment changed under the leave lock.");
      const meta = { attachmentId: a.id, fileName: a.fileName, contentType: a.contentType, byteSize: a.byteSize, sha256: a.sha256 };
      return { result: null, entityId: r.id, before: meta, after: { ...meta, removed: true }, detail: meta };
    });
    await db.update(leaveRequests).set({ updatedAt: now }).where(eq(leaveRequests.id, r.id));
    refresh();
    return succeeded(`${a.fileName} removed.`, { entityId: r.id });
  });
}

export async function applyLeaveAction(input: Record<string, unknown> | FormData): Promise<ActionResult> {
  const actor = await signedIn();
  if ("ok" in actor) return actor;
  const { raw, files } = formParts(input);
  const checked = await checkedFiles(files);
  if (!checked.ok) return checked.result;
  const la = leaveActorFor(actor);
  const teacherId = raw?.teacherId == null || raw.teacherId === "" ? actor.teacherId : Number(raw.teacherId);
  if (teacherId == null) return forbidden("Your account is not linked to a teacher record, so you cannot apply for leave. Ask an administrator to link it.");
  if (!validId(teacherId)) return invalid("Choose a teacher.", { teacherId: ["Choose a teacher."] });
  const departmentId = await teacherDepartmentId(teacherId);
  const own = teacherId === actor.teacherId;
  if (own ? !la.canApply : !canManageFor(la, departmentId)) return forbidden(own ? "You cannot apply for leave." : "You cannot record leave for this teacher.");
  return inTransaction(async () => {
    await lockTeacherLeave(teacherId);
    const [teacher] = await db.select({ status: teachers.status, shortCode: teachers.shortCode }).from(teachers).where(eq(teachers.id, teacherId));
    if (!teacher || !canHaveLeave(teacher.status)) return invalid("Leave can be recorded only for active teachers.", { teacherId: ["Leave can be recorded only for active teachers."] });
    const types = await loadLeaveTypes(departmentId == null ? [] : [departmentId]);
    if (!types.some(t => t.status === "active")) return invalid("Leave types are not set up yet. An academic administrator adds them under Leave › Leave types.");
    const parsed = parseApplication(raw ?? {}, types);
    if (!parsed.ok) return invalid("Check the highlighted fields; nothing was saved.", fieldErrors(parsed.errors));
    const v = parsed.value;
    const requests = await loadLeaveRequests({ teacherIds: [teacherId] });
    const clash = overlapping(requests, teacherId, v);
    if (clash) return conflicted(`${overlapMessage(clash)} Nothing was saved.`, [{ severity: "blocker", title: "Overlapping leave", detail: overlapMessage(clash) }]);
    const count = countLeaveDays(v.firstDate, v.lastDate, v.half, await loadLeaveCalendars(v.firstDate, v.lastDate));
    const type = types.find(t => t.id === v.typeId)!;
    const warning = balanceWarning(balanceFor(type, leaveYear(v.firstDate), requests, teacherId, dhakaToday()), count.days);
    const id = await auditedChange(own ? "leave.apply" : "leave.record", "leave_request", async (tx) => {
      const [row] = await tx.insert(leaveRequests).values({
        teacherId, departmentId, leaveTypeId: v.typeId, firstDate: v.firstDate, lastDate: v.lastDate, half: v.half, days: count.days.toFixed(1),
        reason: v.reason, arrangements: v.arrangements, applicantUserId: own ? actor.id : null, recordedByUserId: actor.id,
      }).returning();
      return { result: row.id, entityId: row.id, after: row, detail: { teacherId, departmentId, days: count.days, overBalance: warning != null, recordedFor: own ? null : teacher.shortCode, attachments: checked.files.length } };
    });
    await storeFiles(actor, id, checked.files);
    refresh();
    const after = v.firstDate < dhakaToday() ? " Marked as recorded after the leave." : "";
    const attached = checked.files.length ? ` ${checked.files.length} ${checked.files.length === 1 ? "file" : "files"} attached.` : "";
    return succeeded(`Application sent for ${leaveDates(v)} (${formatDays(count.days)}).${attached}${warning ? ` ${warning} The approver decides.` : ""}${after}`, { entityId: id });
  });
}

// ---------------------------------------------------------------------------
// Decide, withdraw, cancel
// ---------------------------------------------------------------------------

async function command(id: unknown, cmd: LeaveCommand, text: unknown, expectedUpdatedAt: unknown): Promise<ActionResult> {
  const actor = await signedIn();
  if ("ok" in actor) return actor;
  if (!validId(id)) return invalid("That application is invalid.");
  const [peek] = await db.select({ teacherId: leaveRequests.teacherId }).from(leaveRequests).where(eq(leaveRequests.id, id));
  if (!peek) return stale("That application no longer exists.", "missing");
  const la = leaveActorFor(actor);
  return inTransaction(async () => {
    await lockTeacherLeave(peek.teacherId);
    const [row] = await db.select().from(leaveRequests).where(eq(leaveRequests.id, id));
    const r: LeaveRequest = requestOf(row);
    const today = dhakaToday();
    const visible = isParty(la, r) || canApproveFor(la, r.departmentId) || canManageFor(la, r.departmentId);
    if (!visible) return forbidden("You cannot change this application.");
    if (expectedUpdatedAt !== r.updatedAt) return stale("This application changed since you opened it. Reload to see the latest; nothing was saved.");
    const refusal = commandRefusal(la, r, cmd, today);
    if (refusal) return forbidden(refusal);
    const required = cmd === "reject" || (cmd === "cancel" && cancelNeedsReason(r, today));
    const note = parseComment(text, required);
    if (note === undefined) {
      const message = required ? `Give a reason of ${COMMENT_HINT}` : `Keep the comment to ${COMMENT_HINT}`;
      return invalid(message, { comment: [message] });
    }
    const now = new Date();
    const values = cmd === "approve" || cmd === "reject"
      ? { status: cmd === "approve" ? "approved" : "rejected", decidedByUserId: actor.id, decidedAt: now, decisionComment: note, updatedAt: now }
      : { status: cmd === "withdraw" ? "withdrawn" : "cancelled", cancelledByUserId: actor.id, cancelledAt: now, cancelReason: note, updatedAt: now };
    if (cmd === "approve") {
      // Recheck the overlap with other approved leave (D-5): pending rows were already exclusive at apply time.
      const others = await loadLeaveRequests({ teacherIds: [r.teacherId], statuses: ["approved"] });
      const clash = overlapping(others, r.teacherId, r, r.id);
      if (clash) return conflicted(`This overlaps approved leave on ${leaveDates(clash)}. Nothing was saved.`, [{ severity: "blocker", title: "Overlapping leave", detail: leaveDates(clash) }]);
    }
    await auditedChange(`leave.${cmd}`, "leave_request", async (tx) => {
      const [after] = await tx.update(leaveRequests).set(values).where(and(eq(leaveRequests.id, r.id), eq(leaveRequests.status, r.status))).returning();
      if (!after) throw new Error("Leave request changed under the leave lock.");
      return { result: null, entityId: r.id, before: { status: r.status }, after: { status: after.status, comment: note }, detail: { teacherId: r.teacherId, firstDate: r.firstDate, lastDate: r.lastDate } };
    });
    refresh();
    const done = { approve: "Leave approved. The teacher now shows as on leave on those dates.", reject: "Application rejected.",
      withdraw: "Application withdrawn.", cancel: "Leave cancelled. Class changes made for it stay in place; review them on Class changes." }[cmd];
    return succeeded(done, { entityId: r.id });
  });
}

export async function decideLeaveAction(id: number, decision: "approve" | "reject", comment: string, expectedUpdatedAt: string): Promise<ActionResult> {
  if (decision !== "approve" && decision !== "reject") return invalid("Choose approve or reject.");
  return command(id, decision, comment, expectedUpdatedAt);
}
export async function withdrawLeaveAction(id: number, expectedUpdatedAt: string): Promise<ActionResult> {
  return command(id, "withdraw", "", expectedUpdatedAt);
}
export async function cancelLeaveAction(id: number, reason: string, expectedUpdatedAt: string): Promise<ActionResult> {
  return command(id, "cancel", reason, expectedUpdatedAt);
}
