"use client";

import { useTermActions } from "@/components/term-write-context";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, XCircle, AlertTriangle } from "lucide-react";
import { DAY_NAMES, DAY_SHORT, fmtRange } from "@/lib/time";
import { daysFor, periodsFor, type Stream, type TimeGrid } from "@/lib/time-grid";
import type { MeetingView } from "@/lib/serialize";
import type { ActionResult } from "@/lib/action-result";
import {
  formatPlacementSummary,
  placementChanges,
  placementsDiffer,
  type PlacementFieldDiff,
  type PlacementSnapshot,
} from "@/lib/meeting-revision";

import { roomFit } from "@/lib/room-records";
import {
  candidateMeeting, knownAudienceSize, precheck, roomAvailability, suitableRooms, teacherAvailability,
  type EngineContext, type Placement, type WorkbenchRoom, type WorkbenchTeacher,
} from "@/lib/routine-workbench";
import { useConfirm } from "@/components/confirm-dialog";
import { AvailabilityPicker } from "./availability-picker";
import type { WorkbenchGroup } from "./workbench";

export type PanelMode =
  | { kind: "edit"; meetingId: number }
  | {
      kind: "new";
      day: number;
      start: number;
      end: number;
      batchId?: number;
      presetTeacherId?: number;
      presetRoomId?: number;
      groupId?: number;
    };

export interface ChangeReport {
  result: ActionResult;
  /** Reverses the change through the same validated actions, when possible. */
  undo?: () => Promise<ActionResult>;
}

interface DraftFields {
  day: number;
  start: string;
  end: string;
  teacherIds: number[];
  roomIds: number[];
  isException: boolean;
  exceptionNote: string;
}

const toClock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const fromClock = (value: string) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
const batchName = (stream: string, label: string) => `${stream === "HSC" ? "HSC" : "DIP"}-${label}`;

function audienceLabelOf(m: Pick<MeetingView, "audiences" | "externalAudienceLabel">): string {
  return m.audiences.map((a) => batchName(a.stream, a.batchLabel)).join(" + ") + (m.externalAudienceLabel ? ` + ${m.externalAudienceLabel}` : "");
}

function placementForm(groupId: number, p: Placement): FormData {
  const form = new FormData();
  form.set("teachingGroupId", String(groupId));
  form.set("dayOfWeek", String(p.dayOfWeek));
  form.set("startTime", toClock(p.startMinutes));
  form.set("endTime", toClock(p.endMinutes));
  p.teacherIds.forEach((id) => form.append("teacherIds", String(id)));
  p.roomIds.forEach((id) => form.append("roomIds", String(id)));
  if (p.isException) form.set("isException", "on");
  if (p.exceptionNote) form.set("exceptionNote", p.exceptionNote);
  return form;
}

const placementOf = (m: MeetingView): Placement => ({
  dayOfWeek: m.dayOfWeek, startMinutes: m.startMinutes, endMinutes: m.endMinutes,
  teacherIds: m.teachers.map((t) => t.id), roomIds: m.rooms.map((r) => r.id),
  isException: m.isException, exceptionNote: m.exceptionNote,
});

const draftFromPlacement = (p: Placement): DraftFields => ({
  day: p.dayOfWeek,
  start: toClock(p.startMinutes),
  end: toClock(p.endMinutes),
  teacherIds: p.teacherIds,
  roomIds: p.roomIds,
  isException: p.isException,
  exceptionNote: p.exceptionNote ?? "",
});

/** Undo for a deleted class: add it again with the same group, time, staff and note. */
export function recreate(m: MeetingView, createMeetingAction: (form: FormData) => Promise<ActionResult>): () => Promise<ActionResult> {
  const form = placementForm(m.teachingGroupId, placementOf(m));
  if (m.customTimeLabel) form.set("customTimeLabel", m.customTimeLabel);
  return () => createMeetingAction(form);
}

export function ClassPanel({ mode, grid, meetings, meetingRevisions = {}, groups, teachers, rooms, context, onChange, onClose, headingId, canManage = true, initialFocus = "heading" }: {
  mode: PanelMode;
  stream: Stream;
  grid: TimeGrid;
  meetings: MeetingView[];
  meetingRevisions?: Record<number, number>;
  groups: WorkbenchGroup[];
  teachers: WorkbenchTeacher[];
  rooms: WorkbenchRoom[];
  context: EngineContext;
  onChange: (report: ChangeReport) => void;
  onClose: () => void;
  headingId: string;
  canManage?: boolean;
  initialFocus?: "heading" | "move";
}) {
  const { createMeetingAction, deleteMeetingAction, moveMeetingAction, updateMeetingAction } = useTermActions();
  const existing = mode.kind === "edit" ? meetings.find((m) => m.id === mode.meetingId) ?? null : null;
  const currentRevision = existing ? (meetingRevisions[existing.id] ?? 1) : null;
  const router = useRouter();
  const sortGroups = (list: WorkbenchGroup[]) =>
    [...list].sort((a, b) => Number(b.coverage.status !== "scheduled") - Number(a.coverage.status !== "scheduled") || a.template.courseCode.localeCompare(b.template.courseCode));
  const fixedGroups = groups.filter((g) => g.template.deliveryMode !== "teacher_managed");
  const presetTeacher = mode.kind === "new" && mode.presetTeacherId != null ? teachers.find((t) => t.id === mode.presetTeacherId) ?? null : null;
  const presetRoom = mode.kind === "new" && mode.presetRoomId != null ? rooms.find((r) => r.id === mode.presetRoomId) ?? null : null;

  const { primaryGroups, secondaryGroups, primaryLabel, secondaryLabel } = (() => {
    if (mode.kind !== "new") return { primaryGroups: [] as WorkbenchGroup[], secondaryGroups: [] as WorkbenchGroup[], primaryLabel: null as string | null, secondaryLabel: null as string | null };
    if (mode.batchId != null) {
      return {
        primaryGroups: sortGroups(fixedGroups.filter((g) => g.template.audiences.some((a) => a.batchId === mode.batchId))),
        secondaryGroups: [] as WorkbenchGroup[],
        primaryLabel: null,
        secondaryLabel: null,
      };
    }
    if (mode.presetTeacherId != null) {
      const assigned = sortGroups(fixedGroups.filter((g) => g.teacherIds.includes(mode.presetTeacherId!)));
      const assignedIds = new Set(assigned.map((g) => g.template.teachingGroupId));
      const others = sortGroups(fixedGroups.filter((g) => !assignedIds.has(g.template.teachingGroupId)));
      return {
        primaryGroups: assigned,
        secondaryGroups: others,
        primaryLabel: presetTeacher ? `Allocated to ${presetTeacher.shortCode}` : "Allocated groups",
        secondaryLabel: "Other teaching groups",
      };
    }
    if (mode.presetRoomId != null && presetRoom) {
      const compatible = sortGroups(fixedGroups.filter((g) => roomFit(presetRoom, {
        courseType: g.template.courseType,
        requiredRoomCapability: g.template.requiredRoomCapability,
        audienceSize: knownAudienceSize(g.template),
      }).length === 0));
      const compatIds = new Set(compatible.map((g) => g.template.teachingGroupId));
      const others = sortGroups(fixedGroups.filter((g) => !compatIds.has(g.template.teachingGroupId)));
      return {
        primaryGroups: compatible,
        secondaryGroups: others,
        primaryLabel: `Suitable for ${presetRoom.code}`,
        secondaryLabel: "Other teaching groups",
      };
    }
    return { primaryGroups: sortGroups(fixedGroups), secondaryGroups: [] as WorkbenchGroup[], primaryLabel: null, secondaryLabel: null };
  })();

  const [groupId, setGroupId] = useState<number | null>(mode.kind === "new" ? mode.groupId ?? null : existing?.teachingGroupId ?? null);
  const group = groups.find((g) => g.template.teachingGroupId === groupId) ?? null;
  const presetTeacherIds = mode.kind === "new" && mode.presetTeacherId != null ? [mode.presetTeacherId] : [];
  const presetRoomIds = mode.kind === "new" && mode.presetRoomId != null ? [mode.presetRoomId] : [];
  const initialNew: Placement = {
    dayOfWeek: mode.kind === "new" ? mode.day : 0,
    startMinutes: mode.kind === "new" ? mode.start : 0,
    endMinutes: mode.kind === "new" ? mode.end : 0,
    teacherIds: [...new Set([...(group?.teacherIds ?? []), ...presetTeacherIds])],
    roomIds: presetRoomIds,
    isException: false,
    exceptionNote: null,
  };

  // In edit mode, `draft` stays null while pristine so background refreshes update the displayed class cleanly
  // with zero effects; the first user edit snapshots `openedRevision` and `openedSnapshot`.
  const [draft, setDraft] = useState<DraftFields | null>(() => (mode.kind === "new" ? draftFromPlacement(initialNew) : null));
  const [openedRevision, setOpenedRevision] = useState<number | null>(null);
  const [openedSnapshot, setOpenedSnapshot] = useState<PlacementSnapshot | null>(null);
  const [openedMeta] = useState(() => existing ? {
    courseCode: existing.courseCode,
    courseTitle: existing.courseTitle,
    audience: audienceLabelOf(existing),
    dayOfWeek: existing.dayOfWeek,
    startMinutes: existing.startMinutes,
    endMinutes: existing.endMinutes,
  } : null);
  const [serverResult, setServerResult] = useState<ActionResult | null>(null);
  const [reviewingConflict, setReviewingConflict] = useState<string | null>(null);
  const [showAllDiffs, setShowAllDiffs] = useState(false);
  const [pending, startTransition] = useTransition();
  const [ask, confirmDialog] = useConfirm();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const moveHeadingRef = useRef<HTMLHeadingElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const lastFocusRefreshRef = useRef(0);

  const liveFields: DraftFields = draft ?? (existing ? draftFromPlacement(placementOf(existing)) : draftFromPlacement(initialNew));
  const { day, start, end, teacherIds, roomIds, isException, exceptionNote } = liveFields;

  function patchDraft(patch: Partial<DraftFields>) {
    if (mode.kind === "edit" && existing && openedRevision == null) {
      setOpenedRevision(currentRevision ?? 1);
      setOpenedSnapshot(placementOf(existing));
    }
    setDraft((prev) => ({ ...(prev ?? liveFields), ...patch }));
  }

  const startMinutes = fromClock(start);
  const endMinutes = fromClock(end);
  const timesValid = startMinutes != null && endMinutes != null && endMinutes > startMinutes;
  const placement: Placement = {
    dayOfWeek: day, startMinutes: startMinutes ?? 0, endMinutes: endMinutes ?? 0, teacherIds, roomIds,
    isException, exceptionNote: exceptionNote.trim() || null,
  };

  const activeRevision = openedRevision ?? currentRevision ?? 1;
  const dirtyFromOpened = mode.kind === "edit" && openedSnapshot != null && placementsDiffer(openedSnapshot, placement);
  const isStaleResult = serverResult?.outcome?.kind === "stale";
  const isMissingResult = isStaleResult && serverResult?.outcome?.kind === "stale" && serverResult.outcome.reason === "missing";
  const isRemoved = mode.kind === "edit" && (!existing || isMissingResult);
  const liveDrifted = mode.kind === "edit" && existing != null && currentRevision != null && openedRevision != null && currentRevision > openedRevision;
  const conflictPending = Boolean((isStaleResult && !isRemoved) || (liveDrifted && dirtyFromOpened));

  // Focus-triggered one-shot refresh (D-4): no background polling. Only when editing with unsaved changes.
  useEffect(() => {
    if (!canManage || mode.kind !== "edit" || !dirtyFromOpened || isRemoved) return;
    const triggerRefresh = () => {
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 1500) return;
      lastFocusRefreshRef.current = now;
      router.refresh();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") triggerRefresh();
    };
    window.addEventListener("focus", triggerRefresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", triggerRefresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [canManage, mode.kind, dirtyFromOpened, isRemoved, router]);

  // Move keyboard/screen-reader focus onto the conflict alert when a stale refusal arrives.
  const staleAlertKey = isRemoved ? "removed" : isStaleResult ? `stale:${serverResult?.message ?? ""}` : null;
  useEffect(() => {
    if (staleAlertKey) alertRef.current?.focus();
  }, [staleAlertKey]);

  // Move focus into ClassPanel on open (D-5) so Tab enters fields immediately and Esc closes on first press.
  useEffect(() => {
    if (staleAlertKey) return;
    const frame = requestAnimationFrame(() => {
      if (initialFocus === "move" && moveHeadingRef.current) {
        moveHeadingRef.current.focus();
        moveHeadingRef.current.scrollIntoView({ block: "nearest" });
      } else {
        headingRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
    // Intentionally runs on mount (ClassPanel is keyed by mode in RoutineWorkbench).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const base = existing ?? group?.template ?? null;
  const candidate = base && timesValid ? candidateMeeting(base, placement, teachers, rooms) : null;
  const issues = candidate && teacherIds.length && roomIds.length ? precheck(candidate, context) : [];
  const blockers = issues.filter((i) => i.severity === "blocker");
  const warnings = issues.filter((i) => i.severity === "warning");
  const exceptId = existing?.id ?? -1;
  const size = base ? knownAudienceSize(base) : null;
  const savedPlacement = existing ? placementOf(existing) : null;

  // TCH-01: inactive teachers are offered only where they are already assigned.
  const initialTeacherIds = savedPlacement?.teacherIds ?? initialNew.teacherIds;
  const teacherOptions = teachers.filter((t) => t.status !== "inactive" || initialTeacherIds.includes(t.id)).map((t) => ({
    id: t.id, code: t.shortCode, label: `${t.fullName}${t.homeDepartmentCode && t.homeDepartmentCode !== "CSE" ? ` (${t.homeDepartmentCode})` : ""}${t.status === "on_leave" ? " · on leave" : t.status === "inactive" ? " · inactive" : ""}`,
    availability: timesValid ? teacherAvailability(t.id, day, placement.startMinutes, placement.endMinutes, context, exceptId) : { state: "free" as const },
  }));
  const suitable = base ? suitableRooms(rooms, base.requiredRoomCapability, base.courseType) : rooms.filter((r) => r.isActive !== false);
  const roomChoices = [...new Map([...suitable, ...rooms.filter((r) => roomIds.includes(r.id))].map((r) => [r.id, r])).values()];
  const roomOptions = roomChoices.map((r) => ({
    id: r.id, code: r.code, label: `${r.isActive === false ? "Inactive · replace/remove · " : ""}${r.roomType}${r.capacity ? ` · ${r.capacity} seats` : ""}${r.owningDepartmentCode && r.owningDepartmentCode !== "CSE" ? ` · ${r.owningDepartmentCode}` : ""}`,
    availability: timesValid ? roomAvailability(r, day, placement.startMinutes, placement.endMinutes, context, exceptId, size) : { state: "free" as const },
  }));
  for (const id of roomIds.filter((id) => !rooms.some((r) => r.id === id))) roomOptions.push({ id, code: existing?.rooms.find((r) => r.id === id)?.code ?? `Room #${id}`, label: "Unavailable · remove or replace before saving", availability: { state: "busy", detail: "Room no longer available" } });

  const changed = existing ? placementsDiffer(placementOf(existing), placement) : true;
  const canSave = !!base && timesValid && teacherIds.length > 0 && roomIds.length > 0 && blockers.length === 0 && changed
    && roomIds.every((id) => rooms.some((r) => r.id === id && r.isActive !== false))
    && (!isException || !!exceptionNote.trim()) && !pending && !conflictPending;

  // Keyboard/screen-reader alternative to drag and drop: every free slot this class could move to.
  const moveTargets = (() => {
    if (!existing) return [];
    const duration = existing.endMinutes - existing.startMinutes;
    return daysFor(grid, existing.audiences).flatMap((d) => periodsFor(grid, existing.audiences, d).map((slot) => ({ day: d, start: slot.start, end: slot.start + duration })))
      .filter((t) => !(t.day === existing.dayOfWeek && t.start === existing.startMinutes))
      .filter((t) => !precheck(candidateMeeting(existing, { ...placementOf(existing), dayOfWeek: t.day, startMinutes: t.start, endMinutes: t.end }, teachers, rooms), context)
        .some((i) => i.severity === "blocker"));
  })();

  function run(action: () => Promise<ActionResult>, undo?: () => Promise<ActionResult>) {
    startTransition(async () => {
      const result = await action();
      setServerResult(result.ok ? null : result);
      if (result.ok) {
        onChange({ result, undo });
      } else if (result.outcome?.kind === "stale") {
        if (mode.kind === "edit" && existing) {
          const snap = placementOf(existing);
          if (openedRevision == null) {
            setOpenedRevision(currentRevision ?? 1);
            setOpenedSnapshot(snap);
          }
          if (draft == null) setDraft(draftFromPlacement(snap));
        }
        router.refresh();
      }
    });
  }

  function useSavedVersion() {
    setDraft(null);
    setOpenedRevision(null);
    setOpenedSnapshot(null);
    setServerResult(null);
    setReviewingConflict(null);
    setShowAllDiffs(false);
    requestAnimationFrame(() => headingRef.current?.focus());
  }

  function reviewMyEditAgain() {
    if (!existing || currentRevision == null) return;
    setOpenedRevision(currentRevision);
    setOpenedSnapshot(placementOf(existing));
    setServerResult(null);
    setReviewingConflict("Reviewing your edit against the latest saved version. Check for clashes below, then press Save my version.");
    requestAnimationFrame(() => headingRef.current?.focus());
  }

  function save() {
    if (!canSave || !base) return;
    if (existing) {
      const rev = activeRevision;
      const previous = placementOf(existing);
      run(
        () => updateMeetingAction(existing.id, placement, rev),
        () => updateMeetingAction(existing.id, previous, rev + 1, "undo"),
      );
    } else if (group) {
      run(() => createMeetingAction(placementForm(group.template.teachingGroupId, placement)));
    }
  }

  const audience = base ? audienceLabelOf(base) : "";
  const lookups = { teachers, rooms };
  const diffs: PlacementFieldDiff[] = existing && conflictPending ? placementChanges(placementOf(existing), placement, lookups) : [];
  const matchesSavedNow = conflictPending && existing != null && diffs.length > 0 && !diffs.some((d) => d.changed);
  const openedSummary = openedSnapshot ? formatPlacementSummary(openedSnapshot, lookups) : null;

  if (!canManage) {
    if (!existing) {
      return (
        <div className="p-4">
          <h2 ref={headingRef} tabIndex={-1} id={headingId} className="font-display text-[17px] font-semibold leading-snug outline-none">View only</h2>
          <p className="mt-2 rounded-md border border-[var(--color-line)] bg-wash px-3 py-2 text-[12.5px] text-ink-2">
            Routine coordinators edit the working draft.
          </p>
          <div className="mt-4">
            <button type="button" onClick={onClose} className="min-h-9 rounded-md border border-[var(--color-line)] bg-sheet px-4 text-[13.5px] font-medium">
              Close
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="p-4">
        <h2 ref={headingRef} tabIndex={-1} id={headingId} className="font-display text-[17px] font-semibold leading-snug outline-none">
          {existing.courseCode} · {existing.courseTitle}
        </h2>
        <p className="mt-0.5 text-[12.5px] text-muted">
          {audience} · {DAY_NAMES[existing.dayOfWeek]} · {fmtRange(existing.startMinutes, existing.endMinutes)}
        </p>
        {issues.length ? <IssueList issues={issues} /> : (
          <div role="status" className="mt-3 flex items-start gap-2 rounded-md bg-pine-tint px-3 py-2 text-[13px] text-[var(--color-pine)]">
            <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>No blocking clashes recorded for this class.</span>
          </div>
        )}
        <dl className="mt-4 space-y-2.5 text-[13px]">
          <div>
            <dt className="text-[12px] font-medium text-muted">Teachers</dt>
            <dd className="mt-0.5 text-[var(--color-ink)]">
              {existing.teachers.length
                ? existing.teachers.map((t) => `${t.shortCode} (${t.fullName})`).join(", ")
                : "No teacher assigned"}
            </dd>
          </div>
          <div>
            <dt className="text-[12px] font-medium text-muted">Rooms</dt>
            <dd className="mt-0.5 text-[var(--color-ink)]">
              {existing.rooms.length
                ? existing.rooms.map((r) => `${r.code} (${r.roomType}${r.capacity != null ? `, ${r.capacity} seats` : ", seats unrecorded"})`).join(", ")
                : "No room assigned"}
            </dd>
          </div>
          {existing.isException ? (
            <div>
              <dt className="text-[12px] font-medium text-muted">Approved exception</dt>
              <dd className="mt-0.5 text-gold-text">{existing.exceptionNote || "Recorded as an approved exception"}</dd>
            </div>
          ) : null}
        </dl>
        <p className="mt-4 rounded-md border border-[var(--color-line)] bg-wash px-3 py-2 text-[12.5px] text-ink-2">
          View only — routine coordinators edit the working draft.
        </p>
        <div className="mt-4">
          <button type="button" onClick={onClose} className="min-h-9 rounded-md border border-[var(--color-line)] bg-sheet px-4 text-[13.5px] font-medium">
            Close
          </button>
        </div>
      </div>
    );
  }

  if (isRemoved) {
    const removedSummary = formatPlacementSummary(placement, lookups);
    const removedMessage = isMissingResult && serverResult
      ? serverResult.message
      : "This class was removed from the working draft.";
    return (
      <div className="p-4">
        <h2 ref={headingRef} tabIndex={-1} id={headingId} className="font-display text-[17px] font-semibold leading-snug outline-none">
          {openedMeta ? `${openedMeta.courseCode} · ${openedMeta.courseTitle}` : "Class removed"}
        </h2>
        {openedMeta ? (
          <p className="mt-0.5 text-[12.5px] text-muted">
            {openedMeta.audience} · {DAY_NAMES[openedMeta.dayOfWeek]} · {fmtRange(openedMeta.startMinutes, openedMeta.endMinutes)}
          </p>
        ) : null}
        <div
          ref={alertRef}
          tabIndex={-1}
          role="alert"
          className="mt-3 rounded-md border border-[var(--color-clay)] border-l-4 bg-clay-tint p-3 text-[13px] outline-none"
        >
          <p className="font-semibold text-[var(--color-clay)]">
            {isMissingResult ? "Not saved: this class was removed." : "This class was removed."}
          </p>
          <p className="mt-1 text-[var(--color-ink)]">{removedMessage}</p>
          <p className="mt-2 text-[12.5px] text-ink-2">
            <span className="font-semibold">Your entries:</span> {removedSummary}
          </p>
          <p className="mt-2 text-[12.5px] text-[var(--color-ink)]">
            The teaching group now appears as unplaced in <strong>Needs attention</strong>, where you can add it again on purpose.
          </p>
          <div className="mt-3">
            <button type="button" onClick={onClose} className="min-h-9 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white">
              Close
            </button>
          </div>
        </div>
      </div>
    );
  }

  const renderGroupOption = (g: WorkbenchGroup) => (
    <option key={g.template.teachingGroupId} value={g.template.teachingGroupId}>
      {g.template.courseCode} · {g.template.courseTitle} — {g.coverage.audience}
      {g.coverage.status === "scheduled" ? "" : g.coverage.status === "vacancy" ? " (no teacher yet)" : ` (${g.coverage.scheduledMinutes} of ${g.coverage.expectedWeeklyMinutes ?? "?"} min placed)`}
    </option>
  );

  return (
    <div className="p-4">
      {confirmDialog}
      <h2 ref={headingRef} tabIndex={-1} id={headingId} className="font-display text-[17px] font-semibold leading-snug outline-none">
        {existing ? `${existing.courseCode} · ${existing.courseTitle}` : group ? `New class · ${group.template.courseCode}` : "New class"}
      </h2>
      <p className="mt-0.5 text-[12.5px] text-muted">
        {audience || (mode.kind === "new" ? "Choose the teaching group first" : "")}
        {existing ? ` · ${DAY_NAMES[existing.dayOfWeek]} · ${fmtRange(existing.startMinutes, existing.endMinutes)}` : ""}
      </p>

      {isStaleResult && serverResult ? (
        <RevisionConflict
          alertRef={alertRef}
          tone="alert"
          heading="Not saved: someone changed this class first."
          message={`${serverResult.message} Your entries are kept below.`}
          diffs={diffs}
          matchesSavedNow={matchesSavedNow}
          openedSummary={openedSummary}
          waitingForRefresh={Boolean(existing && currentRevision != null && openedRevision != null && currentRevision <= openedRevision)}
          showAllDiffs={showAllDiffs}
          onToggleAllDiffs={() => setShowAllDiffs((prev) => !prev)}
          onUseSaved={useSavedVersion}
          onReviewMine={reviewMyEditAgain}
          onClose={onClose}
        />
      ) : liveDrifted && dirtyFromOpened ? (
        <RevisionConflict
          tone="status"
          heading="This class changed since you opened it."
          message="Review the saved values below before saving."
          diffs={diffs}
          matchesSavedNow={matchesSavedNow}
          openedSummary={openedSummary}
          waitingForRefresh={false}
          showAllDiffs={showAllDiffs}
          onToggleAllDiffs={() => setShowAllDiffs((prev) => !prev)}
          onUseSaved={useSavedVersion}
          onReviewMine={reviewMyEditAgain}
          onClose={onClose}
        />
      ) : reviewingConflict ? (
        <div role="status" className="mt-3 rounded-md border border-[var(--color-gold)] border-l-4 bg-gold-tint px-3 py-2 text-[12.5px] text-gold-text">
          {reviewingConflict}
        </div>
      ) : null}

      {mode.kind === "new" ? (
        <div className="mt-3">
          <label htmlFor="panel-group" className="mb-1 block text-[12.5px] font-medium text-ink-2">Teaching group</label>
          <select id="panel-group" value={groupId ?? ""} onChange={(event) => {
            const next = groups.find((g) => g.template.teachingGroupId === Number(event.target.value));
            setGroupId(next?.template.teachingGroupId ?? null);
            patchDraft({
              teacherIds: [...new Set([...(next?.teacherIds ?? []), ...presetTeacherIds])],
              roomIds: presetRoomIds,
            });
          }} className="min-h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px]">
            <option value="" disabled>Select a course and batch…</option>
            {primaryLabel && secondaryLabel ? (
              <>
                {primaryGroups.length ? <optgroup label={primaryLabel}>{primaryGroups.map(renderGroupOption)}</optgroup> : null}
                {secondaryGroups.length ? <optgroup label={secondaryLabel}>{secondaryGroups.map(renderGroupOption)}</optgroup> : null}
              </>
            ) : primaryGroups.map(renderGroupOption)}
          </select>
        </div>
      ) : null}

      {existing && issues.length && !changed ? <IssueList issues={issues} /> : null}

      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="col-span-2">
          <label htmlFor="panel-day" className="mb-1 block text-[12.5px] font-medium text-ink-2">Day</label>
          <select id="panel-day" value={day} onChange={(event) => patchDraft({ day: Number(event.target.value) })} className="min-h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px]">
            {DAY_NAMES.map((name, index) => <option key={name} value={index}>{name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="panel-start" className="mb-1 block text-[12.5px] font-medium text-ink-2">Starts</label>
          <input id="panel-start" type="time" value={start} onChange={(event) => patchDraft({ start: event.target.value })} className="min-h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 font-mono text-[13px]" />
        </div>
        <div>
          <label htmlFor="panel-end" className="mb-1 block text-[12.5px] font-medium text-ink-2">Ends</label>
          <input id="panel-end" type="time" value={end} onChange={(event) => patchDraft({ end: event.target.value })} className="min-h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 font-mono text-[13px]" />
        </div>
      </div>
      {!timesValid ? <p className="mt-1 text-[12.5px] text-[var(--color-clay)]">The end time must be after the start time.</p> : null}

      <div className="mt-3 space-y-3">
        <AvailabilityPicker label="Teachers" options={teacherOptions} selected={teacherIds} onChange={(ids) => patchDraft({ teacherIds: ids })}
          placeholder="Search by code or name" emptyText="No matching teacher" />
        <AvailabilityPicker label={base && suitableRooms(rooms, base.requiredRoomCapability, base.courseType).length !== rooms.length ? "Room (suitable rooms only)" : "Room"}
          options={roomOptions} selected={roomIds} onChange={(ids) => patchDraft({ roomIds: ids })} placeholder="Search rooms" emptyText="No matching room" />
      </div>

      <div className="mt-3 rounded-md border border-[var(--color-line)] bg-wash p-2.5">
        <label className="flex items-start gap-2 text-[13px]">
          <input type="checkbox" checked={isException} onChange={(event) => patchDraft({ isException: event.target.checked })} className="mt-1 accent-[var(--color-pine)]" />
          <span>Approved exception to the class days or times (for example an HSC Friday class)</span>
        </label>
        {isException ? (
          <div className="mt-2">
            <label htmlFor="panel-note" className="mb-1 block text-[12.5px] font-medium text-ink-2">Approval note</label>
            <input id="panel-note" value={exceptionNote} onChange={(event) => patchDraft({ exceptionNote: event.target.value })} placeholder="Who approved it, and when"
              className="min-h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px]" />
          </div>
        ) : null}
      </div>

      {candidate && teacherIds.length && roomIds.length && changed && !conflictPending ? (
        blockers.length ? <IssueList issues={issues} prefix="This change would cause" /> : (
          <div role="status" className="mt-3 flex items-start gap-2 rounded-md bg-pine-tint px-3 py-2 text-[13px] text-[var(--color-pine)]">
            <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>No clashes{warnings.length ? `, ${warnings.length} warning${warnings.length === 1 ? "" : "s"} to note` : ""}. Saving checks again on the server.</span>
          </div>
        )
      ) : null}

      {roomIds.some((id) => !rooms.some((r) => r.id === id && r.isActive !== false)) && <p role="alert" className="mt-3 rounded border border-[var(--color-clay)] p-3 text-sm">A selected room is inactive or unavailable. Replace or remove it before saving. Every existing room role is kept until you explicitly change the selection.</p>}
      {serverResult && !isStaleResult ? <><IssueList issues={serverResult.issues ?? []} prefix={serverResult.message} /><button type="button" className="mt-1 text-sm font-semibold underline" onClick={() => router.refresh()}>Refresh room choices (keep entered values)</button></> : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" disabled={!canSave} onClick={save}
          className="min-h-9 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-45">
          {pending ? "Checking and saving…" : existing ? (reviewingConflict ? "Save my version" : "Save changes") : "Add class"}
        </button>
        <button type="button" onClick={onClose} className="min-h-9 rounded-md border border-[var(--color-line)] bg-sheet px-4 text-[13.5px] font-medium">
          {existing && !changed ? "Close" : "Cancel"}
        </button>
        {existing ? (
          <button type="button" disabled={pending || conflictPending} onClick={async () => {
            if (!await ask({ title: `Delete ${existing.courseCode} on ${DAY_NAMES[existing.dayOfWeek]}?`, body: "This class is removed from the working draft for every stream, teacher and room view. The published routine is not affected. You can undo this straight after.", confirmLabel: "Delete class" })) return;
            const rev = activeRevision;
            run(() => deleteMeetingAction(existing.id, rev), recreate(existing, createMeetingAction));
          }} className="ml-auto min-h-9 px-1 text-[13.5px] font-medium text-[var(--color-clay)] underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-45">
            Delete class
          </button>
        ) : null}
      </div>

      {existing ? (
        <section aria-labelledby="move-heading" className="mt-5 border-t border-[var(--color-line-soft)] pt-3">
          <h3 id="move-heading" ref={moveHeadingRef} tabIndex={-1} className="text-[13px] font-semibold outline-none focus-visible:rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-pine)]">Move to a free time</h3>
          <p className="mt-0.5 text-[12.5px] text-muted">Same teachers, rooms and length. You can also drag the class on the grid.</p>
          {moveTargets.length === 0 ? <p className="mt-2 text-[12.5px] text-ink-2">No free slot this week for the same teachers and rooms. Change the room or teacher above.</p> : (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {moveTargets.slice(0, 18).map((target) => (
                <li key={`${target.day}-${target.start}`}>
                  <button type="button" disabled={pending || conflictPending} onClick={() => {
                    const rev = activeRevision;
                    const back = { day: existing.dayOfWeek, start: existing.startMinutes, end: existing.endMinutes };
                    run(
                      () => moveMeetingAction(existing.id, target.day, target.start, target.end, rev),
                      () => moveMeetingAction(existing.id, back.day, back.start, back.end, rev + 1, "undo"),
                    );
                  }} className="rounded-md border border-[var(--color-line)] bg-white px-2 py-1 text-[12.5px] hover:border-[var(--color-pine)] hover:bg-pine-tint disabled:cursor-not-allowed disabled:opacity-45">
                    <span className="font-semibold">{DAY_SHORT[target.day]}</span> <span className="font-mono">{fmtRange(target.start, target.end)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}

function RevisionConflict({
  alertRef,
  tone,
  heading,
  message,
  diffs,
  matchesSavedNow,
  openedSummary,
  waitingForRefresh,
  showAllDiffs,
  onToggleAllDiffs,
  onUseSaved,
  onReviewMine,
  onClose,
}: {
  alertRef?: React.RefObject<HTMLDivElement | null>;
  tone: "alert" | "status";
  heading: string;
  message: string;
  diffs: PlacementFieldDiff[];
  matchesSavedNow: boolean;
  openedSummary: string | null;
  waitingForRefresh: boolean;
  showAllDiffs: boolean;
  onToggleAllDiffs: () => void;
  onUseSaved: () => void;
  onReviewMine: () => void;
  onClose: () => void;
}) {
  const isAlert = tone === "alert";
  const changedRows = diffs.filter((d) => d.changed);
  const visibleRows = showAllDiffs || changedRows.length === 0 ? diffs : diffs.filter((d) => d.changed);
  const hiddenUnchanged = diffs.length - visibleRows.length;

  return (
    <div
      ref={alertRef}
      tabIndex={isAlert ? -1 : undefined}
      role={isAlert ? "alert" : "status"}
      className={`mt-3 rounded-md border border-l-4 p-3 text-[13px] outline-none ${
        isAlert
          ? "border-[var(--color-clay)] bg-clay-tint"
          : "border-[var(--color-gold)] bg-gold-tint"
      }`}
    >
      <p className={`font-semibold ${isAlert ? "text-[var(--color-clay)]" : "text-gold-text"}`}>{heading}</p>
      <p className="mt-1 text-[var(--color-ink)]">{message}</p>

      {waitingForRefresh ? (
        <p className="mt-2 text-[12.5px] text-ink-2">Loading the saved version to compare…</p>
      ) : matchesSavedNow ? (
        <p className="mt-2 text-[12.5px] text-ink-2">Your entries already match the saved version.</p>
      ) : diffs.length > 0 ? (
        <div className="mt-2">
          <table className="w-full table-fixed border-collapse bg-white text-[12px]">
            <thead>
              <tr className="bg-wash text-[11.5px] text-ink-2">
                <th scope="col" className="w-[30%] border border-[var(--color-line-soft)] px-1.5 py-1 text-left font-semibold">Field</th>
                <th scope="col" className="w-[35%] border border-[var(--color-line-soft)] px-1.5 py-1 text-left font-semibold">Saved now</th>
                <th scope="col" className="w-[35%] border border-[var(--color-line-soft)] px-1.5 py-1 text-left font-semibold">Your edit</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.key}>
                  <td className="break-words border border-[var(--color-line-soft)] px-1.5 py-1 align-top text-[var(--color-ink)]">
                    <span>{row.label}</span>
                    {row.changed ? <span className="font-semibold text-[var(--color-clay)]"> · Changed</span> : null}
                  </td>
                  <td className="break-words border border-[var(--color-line-soft)] px-1.5 py-1 align-top text-[var(--color-ink)]">{row.saved}</td>
                  <td className="break-words border border-[var(--color-line-soft)] px-1.5 py-1 align-top text-[var(--color-ink)]">{row.mine}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {hiddenUnchanged > 0 ? (
            <button type="button" onClick={onToggleAllDiffs} className="mt-1 text-[12px] font-medium text-[var(--color-pine)] underline underline-offset-2">
              Show all {diffs.length} fields
            </button>
          ) : changedRows.length > 0 && changedRows.length < diffs.length ? (
            <button type="button" onClick={onToggleAllDiffs} className="mt-1 text-[12px] font-medium text-[var(--color-pine)] underline underline-offset-2">
              Show changed fields only
            </button>
          ) : null}
        </div>
      ) : null}

      {openedSummary ? <p className="mt-1.5 text-[12px] text-muted">Opened with: {openedSummary}</p> : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={waitingForRefresh}
          onClick={onUseSaved}
          className="min-h-9 rounded-md bg-[var(--color-pine)] px-3 text-[13px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-45"
        >
          Use the saved version
        </button>
        {matchesSavedNow ? (
          <button
            type="button"
            onClick={onClose}
            className="min-h-9 rounded-md border border-[var(--color-line)] bg-sheet px-3 text-[13px] font-medium text-[var(--color-ink)]"
          >
            Close
          </button>
        ) : (
          <button
            type="button"
            disabled={waitingForRefresh}
            onClick={onReviewMine}
            className="min-h-9 rounded-md border border-[var(--color-line)] bg-sheet px-3 text-[13px] font-medium text-[var(--color-ink)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            Review my edit again
          </button>
        )}
      </div>
    </div>
  );
}

function IssueList({ issues, prefix }: { issues: Array<{ severity: string; title: string; detail: string }>; prefix?: string }) {
  const list = issues;
  const blocking = list.some((i) => i.severity === "blocker");
  return (
    <div role={blocking ? "alert" : "status"} className={`mt-3 rounded-md border px-3 py-2 text-[13px] ${blocking ? "border-[var(--color-clay)]/35 bg-clay-tint text-[var(--color-clay)]" : "border-[var(--color-gold)]/40 bg-gold-tint text-gold-text"}`}>
      {prefix ? <p className="font-semibold">{prefix}{list.length && !prefix.endsWith(".") ? ":" : ""}</p> : null}
      <ul className="mt-0.5 space-y-1">
        {list.map((issue, index) => (
          <li key={index} className="flex items-start gap-1.5">
            {issue.severity === "blocker" ? <XCircle size={14} aria-hidden="true" className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 shrink-0" />}
            <span><span className="font-semibold">{issue.title}.</span> <span className={blocking ? "text-[#7c2a17]" : ""}>{issue.detail}</span></span>
          </li>
        ))}
      </ul>
    </div>
  );
}
