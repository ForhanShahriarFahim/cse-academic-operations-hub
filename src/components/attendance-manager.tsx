"use client";

import { versionLabel } from "@/lib/policy-versions";
import { useTermActions } from "@/components/term-write-context";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { CheckCheck, Lock, Pencil, Save, Send, Trash2 } from "lucide-react";
import type { ActionResult } from "@/lib/actions";

import type { AttendanceStatus } from "@/lib/attendance";
import type { DatedChanges, RoutineChoice } from "@/lib/academic-operations";
import { matchesStudent, tally, type RoutineSource } from "@/lib/attendance-schedule";
import { fmtRange } from "@/lib/time";
import { useConfirm } from "@/components/confirm-dialog";
import { SessionHistory, StateBadge, dhakaStamp, statusWord, useReasonDialog } from "@/components/attendance-lifecycle-ui";
import { AttendanceCreateForm, useDetailsDialog, type CreatePrefill, type TermCalendarData } from "@/components/attendance-schedule-ui";
import { LiveTally, StatusButtons, useUnsavedGuard } from "@/components/attendance-marking";
import { availableCommands, isEditable } from "@/lib/attendance-lifecycle";

interface Group { id: number; courseCode: string; courseTitle: string; courseType: string; audience: string; teacherIds: number[] }
interface Teacher { id: number; shortCode: string; fullName: string }
interface StudentRow {
  id: number; studentCode: string; fullName: string;
  enrollment: { audienceType: string };
}
interface SessionRow {
  id: number; classDate: string; phase: string; startMinutes: number | null; endMinutes: number | null;
  status: string; revision: number; submittedAt: string | null; submittedBy: string | null; lockedAt: string | null; lockedBy: string | null;
  voidedAt: string | null; voidedBy: string | null; voidReason: string | null; reopenReason: string | null;
  meetingId?: number | null; scheduleBasis?: string; unscheduledKind?: string | null; unscheduledReason?: string | null; basisLabel?: string; classChangeId?: number | null;
  records: Array<{ studentId: number; status: string; studentCode: string; fullName: string }>;
}
interface SummaryRow {
  studentId: number;
  midterm: { attended: number; total: number };
  final: { attended: number; total: number };
  semester: { attended: number; total: number; percentage: number };
  mark: number; maximum: number;
}

type FeedbackArea = "create" | "marks" | "delete";
type FeedbackResult = ActionResult;
const labels: Record<FeedbackArea, string> = { create: "Creating session…", marks: "Updating this session…", delete: "Updating sessions…" };
const shortDay = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return y && m && d ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : iso; };
const sessionLabel = (session: Pick<SessionRow, "classDate" | "phase" | "startMinutes" | "endMinutes">) =>
  `${shortDay(session.classDate)} · ${session.phase}${session.startMinutes != null && session.endMinutes != null ? ` · ${fmtRange(session.startMinutes, session.endMinutes)}` : ""}`;
const basisTone = (basis?: string) => basis === "routine" || basis === "class_change" ? "text-[var(--color-pine)]" : basis === "unscheduled" ? "text-[var(--color-gold-text)]" : "text-muted";
const basisWord = (basis?: string) => basis === "routine" ? "Routine" : basis === "class_change" ? "Make-up" : basis === "unscheduled" ? "Unscheduled" : "Not recorded";

function AttendanceFeedback({ area, result, pending }: { area: FeedbackArea; result?: FeedbackResult; pending: boolean }) {
  return <div data-feedback={area} className="min-w-0 px-4 empty:p-0">
    <div id={`attendance-${area}-result`} role="status" aria-atomic="true" tabIndex={-1}
      className={pending || result ? `mb-3 rounded-md border px-3 py-2 text-sm outline-offset-2 ${result && !result.ok ? "border-[var(--color-gold)] bg-gold-tint" : "border-[var(--color-line)] bg-wash"}` : ""}>
      {pending ? labels[area] : result?.message}
    </div>
  </div>;
}

export function AttendanceManager({ selectedGroup, teachers, roster, sessions, summaries, canManageRosters, canTakeAttendance, canReviewAttendance = false, unsubmitted = 0, rollCallHref, initialSessionId, maximum, maximumVersion = null, routine = null, calendar = null, prefill, dated = null, coverMode = false }: {
  selectedGroup: Group;
  teachers: Teacher[];
  roster: StudentRow[];
  sessions: SessionRow[];
  summaries: SummaryRow[];
  termStart?: string;
  termEnd?: string;
  canManageRosters: boolean;
  canTakeAttendance: boolean;
  canReviewAttendance?: boolean;
  unsubmitted?: number;
  rollCallHref?: string;
  initialSessionId?: number;
  maximum: number | null;
  maximumVersion?: number | null;
  routine?: RoutineSource<RoutineChoice> | null;
  calendar?: TermCalendarData | null;
  prefill?: CreatePrefill;
  dated?: DatedChanges | null;
  /** RUT-05A D-6: a covering teacher sees only the covered sessions; no roster summary. */
  coverMode?: boolean;
}) {
  const { createAttendanceSessionAction, deleteAttendanceSessionAction, saveAttendanceAction, changeAttendanceSessionAction, changeAttendanceDetailsAction, lockSubmittedAttendanceAction } = useTermActions();
  const [ask, confirmDialog] = useConfirm();
  const [askReason, reasonDialog] = useReasonDialog();
  const [askDetails, detailsDialog] = useDetailsDialog(routine, dated, calendar?.entries);
  const reasonDrafts = useRef<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  const [results, setResults] = useState<Partial<Record<FeedbackArea, FeedbackResult>>>({});
  const [pendingArea, setPendingArea] = useState<FeedbackArea | null>(null);
  const submitting = useRef(false);
  const manager = useRef<HTMLDivElement>(null);
  const focusRequest = useRef<{ area: FeedbackArea; trigger: HTMLElement | null; field?: HTMLElement | null; success: boolean; rollCall?: boolean } | null>(null);
  const [activeSessionId, setActiveSessionId] = useState(initialSessionId ?? sessions.at(-1)?.id);
  const effectiveSessionId = initialSessionId !== undefined || sessions.some(session => session.id === activeSessionId)
    ? activeSessionId
    : sessions.at(-1)?.id;
  const activeSession = sessions.find((session) => session.id === effectiveSessionId) ?? null;
  const [statusOverrides, setStatusOverrides] = useState<Record<string, AttendanceStatus>>({});
  const [search, setSearch] = useState("");
  const groupTeachers = teachers.filter((teacher) => selectedGroup.teacherIds.includes(teacher.id));
  const summaryByStudent = useMemo(() => new Map(summaries.map((row) => [row.studentId, row])), [summaries]);

  const sessionRoster = activeSession?.records.map(({ studentId, ...student }) => ({ ...student, id: studentId })) ?? [];
  const roles = { taker: canTakeAttendance, reviewer: canReviewAttendance };
  const commands = activeSession ? availableCommands(activeSession.status, roles) : [];
  const canSave = !!activeSession && isEditable(activeSession.status) && commands.includes("save");
  const submitted = sessions.filter((session) => session.status === "submitted");

  function statusFor(studentId: number): AttendanceStatus {
    const record = activeSession?.records.find((record) => record.studentId === studentId);
    if (!record) throw new Error("Student is not captured in this attendance session.");
    return statusOverrides[`${effectiveSessionId}:${studentId}`] ?? record.status as AttendanceStatus;
  }
  const unsavedCount = canSave ? sessionRoster.filter(student => statusFor(student.id) !== activeSession!.records.find(record => record.studentId === student.id)?.status).length : 0;
  const counts = tally(sessionRoster.map(student => statusFor(student.id)));
  const visible = sessionRoster.filter(student => matchesStudent(student, search));

  const askLeave = useCallback((describe: string) => ask({ title: "Leave without saving?", body: describe, confirmLabel: "Discard and continue" }), [ask]);
  const unsavedText = activeSession ? `${unsavedCount} mark(s) on the ${shortDay(activeSession.classDate)} session are not saved. They will be lost if you continue.` : "";
  useUnsavedGuard(unsavedCount > 0, askLeave, unsavedText);

  function clearOverrides(sessionId: number, studentIds: number[]) {
    setStatusOverrides(current => {
      const next = { ...current };
      for (const studentId of studentIds) delete next[`${sessionId}:${studentId}`];
      return next;
    });
  }

  function saveMarks(command: "save" | "submit") {
    if (!activeSession) return;
    const session = activeSession;
    const values = sessionRoster.map(student => ({ studentId: student.id, status: statusFor(student.id) }));
    run("marks", () => command === "save" ? saveAttendanceAction(session.id, values, session.revision)
      : changeAttendanceSessionAction(session.id, { command, revision: session.revision, values }), () => clearOverrides(session.id, values.map(value => value.studentId)));
  }

  const REASON_COPY: Record<"reopen" | "lock" | "void" | "restore", { title: string; body: string; label: string; confirmLabel: string; tone?: "danger" }> = {
    reopen: { title: "Reopen this session for correction?", body: "The submitted roll-call is kept in the session history. The session becomes editable and must be submitted again.", label: "Reason for correction", confirmLabel: "Reopen session" },
    lock: { title: "Lock this session?", body: "Only an attendance reviewer can reopen or void a locked session.", label: "Note", confirmLabel: "Lock session" },
    void: { title: "Void this session?", body: "The session and its marks are kept but no longer count. A new session can then be created for the same date and time.", label: "Reason for voiding", confirmLabel: "Void session", tone: "danger" },
    restore: { title: "Restore this voided session?", body: "It returns as reopened and must be submitted again. Restoring is refused if another active session uses the same date and time.", label: "Reason for restoring", confirmLabel: "Restore session" },
  };
  async function reasonCommand(command: "reopen" | "lock" | "void" | "restore") {
    if (!activeSession) return;
    const session = activeSession, key = `${session.id}:${command}`, copy = REASON_COPY[command];
    const reason = await askReason({ ...copy, title: copy.title.replace("this session", `the ${session.classDate} session`), requirement: command === "lock" ? "optional" : "required", initial: reasonDrafts.current[key] });
    if (reason === null) return;
    reasonDrafts.current[key] = reason;
    run("marks", () => changeAttendanceSessionAction(session.id, { command, revision: session.revision, reason }), () => { delete reasonDrafts.current[key]; });
  }

  async function editDetails() {
    if (!activeSession) return;
    const session = activeSession;
    const chosen = await askDetails({ id: session.id, classDate: session.classDate, revision: session.revision, scheduleBasis: session.scheduleBasis ?? "unrecorded",
      meetingId: session.meetingId ?? null, unscheduledKind: session.unscheduledKind ?? null, unscheduledReason: session.unscheduledReason ?? null,
      startMinutes: session.startMinutes, endMinutes: session.endMinutes, basisLabel: session.basisLabel ?? "Schedule not recorded" });
    if (!chosen) return;
    run("marks", () => changeAttendanceDetailsAction(session.id, { revision: session.revision, ...chosen }));
  }

  async function deleteDraft() {
    if (!activeSession) return;
    const session = activeSession;
    if (!await ask({ title: `Delete the ${session.classDate} draft?`, body: "This draft has never been submitted. The session and every mark in it will be removed; the deletion is recorded in the audit log.", confirmLabel: "Delete draft" })) return;
    run("delete", () => deleteAttendanceSessionAction(session.id, session.revision), () => {
      setActiveSessionId(initialSessionId === undefined ? undefined : 0);
      setResults(current => ({ ...current, marks: undefined }));
    });
  }

  async function lockAll() {
    const phases = (phase: string) => submitted.filter(session => session.phase === phase).length;
    const others = (["draft", "reopened", "locked", "voided"] as const).map(state => [state, sessions.filter(session => session.status === state).length] as const).filter(([, count]) => count > 0);
    const ids = submitted.map(session => session.id);
    const note = await askReason({
      title: `Lock ${ids.length} submitted session(s)?`, label: "Note", confirmLabel: `Lock ${ids.length} session(s)`, requirement: "optional",
      body: <ul className="list-disc pl-5"><li><strong>{ids.length} submitted</strong> will be locked: {phases("midterm")} midterm, {phases("final")} final.</li>
        <li>Not affected: {others.length ? others.map(([state, count]) => `${count} ${state}`).join(", ") : "no other sessions"}.</li></ul>,
    });
    if (note === null) return;
    run("delete", () => lockSubmittedAttendanceAction(selectedGroup.id, ids, note || null));
  }

  async function selectSession(id: number) {
    if (id === effectiveSessionId) return;
    if (unsavedCount > 0 && !await askLeave(unsavedText)) return;
    if (activeSession) clearOverrides(activeSession.id, activeSession.records.map(record => record.studentId));
    setResults(current => ({ ...current, marks: undefined, delete: undefined }));
    setSearch("");
    setActiveSessionId(id);
  }

  useEffect(() => {
    const request = focusRequest.current;
    if (!request || pending) return;
    focusRequest.current = null;
    if (request.rollCall) { manager.current?.querySelector<HTMLElement>("#roll-call")?.focus(); return; }
    const active = document.activeElement;
    if (active !== document.body && active !== request.trigger) return;
    const summary = manager.current?.querySelector<HTMLElement>(`[data-feedback="${request.area}"] [role="status"]`);
    const trigger = request.trigger?.isConnected && !request.trigger.matches(":disabled") ? request.trigger : null;
    (request.success ? trigger ?? summary : request.field ?? summary)?.focus();
  }, [pending, results]);

  function run(area: FeedbackArea, action: () => Promise<FeedbackResult>, onSuccess?: (response: FeedbackResult) => void) {
    if (submitting.current) return;
    submitting.current = true;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPendingArea(area);
    setResults(current => ({ ...current, [area]: undefined }));
    startTransition(async () => {
      let response: FeedbackResult;
      try {
        response = await action();
      } catch {
        response = { ok: false, message: "The result could not be confirmed. Check the latest attendance or roster before trying again." };
      }
      if (response.ok) onSuccess?.(response);
      const name = response.outcome?.kind === "validation" ? Object.keys(response.outcome.fieldErrors)[0] : undefined;
      const form = area === "create" ? manager.current?.querySelector<HTMLFormElement>("#attendance-sessions form") : null;
      const field = name ? form?.querySelector<HTMLElement>(`[name="${name}"]`) : null;
      // A created session opens in the roll-call, which shows the result; the create form does not repeat it.
      const opened = area === "create" && response.ok && response.outcome?.kind === "success" && typeof response.outcome.entityId === "number";
      focusRequest.current = { area, trigger, field: field ?? null, success: response.ok, rollCall: area === "create" && response.ok };
      setResults(current => ({ ...current, [area]: opened ? undefined : response }));
      setPendingArea(null);
      submitting.current = false;
    });
  }

  function feedback(area: FeedbackArea) {
    return <AttendanceFeedback area={area} result={results[area]} pending={pendingArea === area} />;
  }
  const createOutcome = results.create?.outcome;
  const createErrors = createOutcome?.kind === "validation" ? Object.fromEntries(Object.entries(createOutcome.fieldErrors).map(([key, value]) => [key, value?.[0]])) : {};

  return <div ref={manager} className="space-y-4">{confirmDialog}{reasonDialog}{detailsDialog}
    <section className="ruled rounded-lg p-4">
      <span className="text-sm"><strong>{selectedGroup.courseType === "sessional" ? "Lab / sessional" : "Theory"}</strong> · {maximum == null ? "attendance marks not recorded — approve the term policy on Settings" : <>{maximum} attendance marks <span className="text-muted">({maximumVersion == null ? "policy" : versionLabel(maximumVersion)}, in force today)</span></>}</span>
    </section>

    <div className="flex flex-wrap gap-2">
      {canManageRosters && <Link className="inline-block rounded-md border border-[var(--color-line)] px-3 py-2 text-sm font-semibold" href={`/attendance/roster?group=${selectedGroup.id}`}>Manage roster</Link>}
      {rollCallHref && <a className="inline-block rounded-md border border-[var(--color-line)] px-3 py-2 text-sm font-semibold" href={rollCallHref}>Printable roll-call</a>}
    </div>

    {canTakeAttendance && <section id="attendance-sessions" tabIndex={-1} className="ruled scroll-mt-20 rounded-lg" aria-labelledby="attendance-create-heading">
      <header className="border-b border-[var(--color-line-soft)] px-4 py-3"><h2 id="attendance-create-heading" className="font-display text-[15px] font-semibold">Create attendance session</h2>
        <p className="mt-0.5 text-[11.5px] text-muted">{coverMode ? "You are covering this group on a recorded class change. Choose that date and class." : "Choose the date, then the routine class or make-up it belongs to. Anything else is an unscheduled class with a reason."}</p></header>
      <AttendanceCreateForm groupId={selectedGroup.id} teachers={groupTeachers} routine={routine} dated={dated} calendar={calendar} rosterCount={roster.length} prefill={prefill}
        pending={pendingArea === "create"} disabled={pending} errors={createErrors} feedback={feedback("create")}
        onSubmit={(data, reset) => run("create", () => createAttendanceSessionAction(data), (response) => {
          reset();
          const id = response.outcome?.kind === "success" ? response.outcome.entityId : undefined;
          if (typeof id === "number") { setActiveSessionId(id); setSearch(""); setResults(current => ({ ...current, marks: response, delete: undefined })); }
        })} />
    </section>}

    <section id="roll-call" tabIndex={-1} className="ruled scroll-mt-20 rounded-lg" aria-labelledby="roll-call-heading">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--color-line-soft)] px-4 py-3">
        <div className="min-w-0"><h2 id="roll-call-heading" className="font-display text-[15px] font-semibold">Take attendance</h2><p className="mt-0.5 text-[11.5px] text-muted">Late counts as attended; excused is excluded from the denominator. Only students captured when this session was created can be marked. A submitted roll-call is read-only until it is reopened with a reason.</p></div>
        {canReviewAttendance && submitted.length > 0 && <button type="button" disabled={pending} onClick={lockAll} className="min-h-9 rounded-md border border-[var(--color-pine)] px-3 text-[12px] font-semibold text-[var(--color-pine)]">Lock all submitted ({submitted.length})</button>}
      </header>
      {sessions.length > 0 && <ul aria-label="Dated sessions" className="flex flex-wrap gap-1.5 border-b border-[var(--color-line-soft)] px-4 py-2.5">{sessions.map((session) => <li key={session.id} className="min-w-0 max-w-full"><button type="button" disabled={pending} aria-pressed={session.id === effectiveSessionId} onClick={() => selectSession(session.id)} className={`flex min-h-11 max-w-full flex-col items-start rounded-md border px-2.5 py-1 text-left text-[11px] ${session.id === effectiveSessionId ? "border-[var(--color-pine)] bg-wash shadow-[inset_0_-3px_0_var(--color-pine)]" : "border-[var(--color-line)] bg-white"}`}>
        <span className={`font-semibold ${session.status === "voided" ? "line-through" : ""}`}>{sessionLabel(session)}</span>
        <span className="flex flex-wrap items-center gap-x-2"><StateBadge state={session.status} /><span className={`text-[10.5px] font-semibold ${basisTone(session.scheduleBasis)}`}>{basisWord(session.scheduleBasis)}{session.scheduleBasis === "routine" && session.classChangeId != null ? " · substitute" : ""}</span></span>
      </button></li>)}</ul>}
      {feedback("delete")}
      {!activeSession ? <p className="p-8 text-center text-[12px] text-muted">{sessions.length ? "Choose a dated session to see its attendance." : "Create a session to take attendance."}</p> : <>
        <div className="flex flex-wrap items-start gap-x-4 gap-y-2 border-b border-[var(--color-line-soft)] px-4 py-3">
          <div className="min-w-0 flex-[1_1_18rem]">
            <StateBadge state={activeSession.status} />
            <p className="text-[13px]"><strong>{activeSession.classDate}</strong> · {activeSession.phase}{activeSession.startMinutes != null && activeSession.endMinutes != null ? ` · ${fmtRange(activeSession.startMinutes, activeSession.endMinutes)}` : ""}</p>
            <p className={`text-[12px] font-semibold [overflow-wrap:anywhere] ${basisTone(activeSession.scheduleBasis)}`}>{activeSession.basisLabel ?? "Schedule not recorded"}</p>
            <div className="mt-0.5 space-y-0.5 text-[11.5px] text-muted">
              {activeSession.status === "draft" && <p>Not submitted yet. Everyone starts as Present — mark the exceptions, then submit.</p>}
              {activeSession.submittedAt && activeSession.status !== "draft" && <p>Last submitted by {activeSession.submittedBy} · {dhakaStamp(activeSession.submittedAt)}</p>}
              {activeSession.lockedAt && <p>Locked by {activeSession.lockedBy} · {dhakaStamp(activeSession.lockedAt)}</p>}
              {activeSession.voidedAt && <p>Voided by {activeSession.voidedBy} · {dhakaStamp(activeSession.voidedAt)}</p>}
            </div>
          </div>
          {commands.length > 0 && <div className="flex flex-wrap items-center gap-2">
            {canSave && activeSession.classChangeId == null && <button type="button" disabled={pending} onClick={editDetails} className="inline-flex min-h-9 items-center gap-1 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[11.5px] font-semibold"><Pencil size={12} aria-hidden="true" />Edit details</button>}
            {canSave && <button type="button" disabled={pending || sessionRoster.length === 0} onClick={() => setStatusOverrides((current) => ({ ...current, ...Object.fromEntries(sessionRoster.map((student) => [`${effectiveSessionId}:${student.id}`, "present" as AttendanceStatus])) }))} className="inline-flex min-h-9 items-center gap-1 rounded-md border border-[var(--color-pine)] px-2.5 text-[11.5px] font-semibold text-[var(--color-pine)]"><CheckCheck size={12} aria-hidden="true" />Mark all present</button>}
            {canSave && <button type="button" disabled={pending || sessionRoster.length === 0} onClick={() => saveMarks("save")} className="hidden min-h-9 items-center gap-1 rounded-md border border-[var(--color-pine)] bg-white px-3 text-[11.5px] font-semibold text-[var(--color-pine)] sm:inline-flex"><Save size={12} aria-hidden="true" />{activeSession.status === "reopened" ? "Save correction" : "Save draft"}</button>}
            {commands.includes("submit") && <button type="button" disabled={pending || sessionRoster.length === 0} onClick={() => saveMarks("submit")} className="hidden min-h-9 items-center gap-1 rounded-md bg-[var(--color-pine)] px-3 text-[11.5px] font-semibold text-white sm:inline-flex"><Send size={12} aria-hidden="true" />{activeSession.status === "reopened" ? "Resubmit" : "Submit roll-call"}</button>}
            {commands.includes("reopen") && <button type="button" disabled={pending} onClick={() => reasonCommand("reopen")} className="min-h-9 rounded-md border border-[var(--color-pine)] bg-white px-3 text-[11.5px] font-semibold text-[var(--color-pine)]">Reopen for correction</button>}
            {commands.includes("lock") && <button type="button" disabled={pending} onClick={() => reasonCommand("lock")} className="inline-flex min-h-9 items-center gap-1 rounded-md bg-[var(--color-pine)] px-3 text-[11.5px] font-semibold text-white"><Lock size={12} aria-hidden="true" />Lock</button>}
            {commands.includes("restore") && <button type="button" disabled={pending} onClick={() => reasonCommand("restore")} className="min-h-9 rounded-md border border-[var(--color-pine)] bg-white px-3 text-[11.5px] font-semibold text-[var(--color-pine)]">Restore</button>}
            {commands.includes("void") && <button type="button" disabled={pending} onClick={() => reasonCommand("void")} className="min-h-9 rounded-md border border-[var(--color-clay)] bg-white px-3 text-[11.5px] font-semibold text-[var(--color-clay)]">Void session</button>}
            {commands.includes("delete") && <button type="button" disabled={pending} onClick={deleteDraft} className="inline-flex min-h-9 items-center gap-1 rounded-md border border-[var(--color-clay)] bg-white px-3 text-[11.5px] font-semibold text-[var(--color-clay)]"><Trash2 size={12} aria-hidden="true" />Delete draft</button>}
          </div>}
        </div>
        {activeSession.status === "reopened" && activeSession.reopenReason && <p className="mx-4 mt-3 border-l-[3px] border-[var(--color-gold)] bg-gold-tint px-3 py-2 text-[12px]"><strong>Reason for correction:</strong> {activeSession.reopenReason}</p>}
        {activeSession.status === "voided" && activeSession.voidReason && <p className="mx-4 mt-3 border-l-[3px] border-[var(--color-clay)] bg-wash px-3 py-2 text-[12px]"><strong>Reason voided:</strong> {activeSession.voidReason} <span className="text-muted">This session is kept but does not count.</span></p>}
        {activeSession.status === "locked" && !canReviewAttendance && <p className="mx-4 mt-3 border-l-[3px] border-[var(--color-pine)] bg-wash px-3 py-2 text-[12px]">Only an attendance reviewer can reopen or void a locked session.</p>}
        <div className="pt-3">{feedback("marks")}</div>
        {sessionRoster.length === 0 ? <p className="px-4 py-3 text-[12px] text-muted">No students were captured in this session.</p> : <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 px-4 pb-2">
          <label className="block w-full max-w-sm text-[12.5px] font-semibold">Find a student
            <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Student ID or name" aria-describedby="roll-call-shown"
              className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 py-2 text-[13px] font-normal" />
            <span id="roll-call-shown" className="mt-1 block text-[11.5px] font-normal text-muted">Showing {visible.length} of {sessionRoster.length}{search && <> · <button type="button" onClick={() => setSearch("")} className="min-h-6 font-semibold text-[var(--color-pine)] underline underline-offset-2">Clear</button></>}</span>
          </label>
          <div className="hidden sm:block"><LiveTally counts={counts} unsaved={unsavedCount} /></div>
        </div>}
        {sessionRoster.length > 0 && <ul aria-label="Attendance marks for this session" className="border-t border-[var(--color-line-soft)]">{visible.map((student) => {
          const index = sessionRoster.indexOf(student);
          const stored = activeSession.records.find((record) => record.studentId === student.id)?.status ?? "";
          const shown = statusFor(student.id);
          const changed = canSave && shown !== stored;
          return <li key={student.id} className={`grid grid-cols-[2rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 border-b border-[var(--color-line-soft)] px-4 py-2 sm:grid-cols-[2.2rem_7rem_minmax(0,1fr)_auto] ${changed ? "bg-gold-tint" : index % 2 ? "bg-wash" : "bg-white"}`}>
            <span className="text-center font-mono text-[12px] text-muted">{String(index + 1).padStart(2, "0")}</span>
            <span className="hidden font-mono text-[12.5px] sm:block">{student.studentCode}</span>
            <span className="min-w-0 text-[12.5px] font-medium [overflow-wrap:anywhere]">{student.fullName}
              <span className="block text-[11px] font-normal text-muted sm:hidden">{student.studentCode}{changed ? ` · unsaved, was ${statusWord(stored)}` : ""}</span>
              {changed && <span className="hidden text-[11px] font-normal text-muted sm:block">unsaved, was {statusWord(stored)}</span>}</span>
            <span className="col-span-2 sm:col-span-1">{canSave
              ? <StatusButtons label={`Attendance for ${student.fullName}${changed ? `, changed from ${statusWord(stored)}` : ""}`} value={shown} disabled={pending}
                onChange={(next) => setStatusOverrides((current) => ({ ...current, [`${effectiveSessionId}:${student.id}`]: next }))} />
              : <span className="px-1 text-[12.5px] font-semibold">{statusWord(stored)}</span>}</span>
          </li>;
        })}{visible.length === 0 && <li className="px-4 py-6 text-center text-[12px] text-muted">No student matches “{search}”.</li>}</ul>}
        {canSave && sessionRoster.length > 0 && <div className="sticky bottom-0 z-10 border-t-2 border-[var(--color-pine)] bg-sheet px-4 py-2.5 shadow-[0_-6px_14px_rgba(16,29,22,0.1)] sm:hidden">
          <LiveTally counts={counts} unsaved={unsavedCount} compact />
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={pending} onClick={() => saveMarks("save")} className="inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md border border-[var(--color-pine)] bg-white text-[13px] font-semibold text-[var(--color-pine)]"><Save size={14} aria-hidden="true" />{activeSession.status === "reopened" ? "Save correction" : "Save"}</button>
            {commands.includes("submit") && <button type="button" disabled={pending} onClick={() => saveMarks("submit")} className="inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md bg-[var(--color-pine)] text-[13px] font-semibold text-white"><Send size={14} aria-hidden="true" />{activeSession.status === "reopened" ? "Resubmit" : "Submit"}</button>}
          </div>
        </div>}
        {!canSave && sessionRoster.length > 0 && <div className="px-4 py-2 sm:hidden"><LiveTally counts={counts} unsaved={0} compact /></div>}
        <SessionHistory sessionId={activeSession.id} revision={activeSession.revision} />
      </>}
    </section>

    {!coverMode && <section className="ruled rounded-lg">
      <header className="border-b border-[var(--color-line-soft)] px-4 py-3"><h2 className="font-display text-[15px] font-semibold">Student roster & semester summary</h2><p className="mt-0.5 text-[11.5px] text-muted">Removing an enrollment does not delete historical attendance. Every session except voided ones counts here.{unsubmitted > 0 ? ` ${unsubmitted} session(s) not yet submitted.` : ""}</p></header>
      <div role="region" aria-label="Student roster and semester summary" tabIndex={0} className="table-region overflow-x-auto p-4"><table className="routine-table text-[12px]"><thead><tr>{["Student", "Audience", "Midterm", "Final", "Semester", "Attendance mark"].map((h) => <th key={h} className="px-2.5 py-2 text-left"><span className="micro-label">{h}</span></th>)}</tr></thead><tbody>{roster.length === 0 ? <tr><td colSpan={6} className="p-8 text-center text-muted">Import a CSV or add a student to start.</td></tr> : roster.map((student) => { const summary = summaryByStudent.get(student.id); return <tr key={student.id}><td className="px-2.5 py-2"><strong>{student.fullName}</strong><div className="font-mono text-[10.5px] text-muted">{student.studentCode}</div></td><td className="px-2.5 py-2 capitalize">{student.enrollment.audienceType}</td><td className="px-2.5 py-2 font-mono">{summary?.midterm.attended ?? 0}/{summary?.midterm.total ?? 0}</td><td className="px-2.5 py-2 font-mono">{summary?.final.attended ?? 0}/{summary?.final.total ?? 0}</td><td className="px-2.5 py-2 font-mono">{summary?.semester.percentage ?? 0}%</td><td className="px-2.5 py-2 font-mono font-bold text-[var(--color-pine)]">{maximum == null ? "—" : `${summary?.mark ?? 0}/${maximum}`}</td></tr>; })}</tbody></table></div>
    </section>}
  </div>;
}
