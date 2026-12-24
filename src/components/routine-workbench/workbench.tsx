"use client";

import { useTermActions } from "@/components/term-write-context";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, CheckSquare, ChevronDown, Copy, Keyboard, MoveRight, Undo2, XCircle } from "lucide-react";
import { routineDayTabs, type RoutineSelection } from "@/lib/routine-projection";
import { DAY_NAMES, DAY_SHORT, fmtRange } from "@/lib/time";
import { type Stream } from "@/lib/time-grid";
import Link from "next/link";
import type { MeetingView } from "@/lib/serialize";
import type { PermittedWindow } from "@/lib/conflicts";
import type { GroupCoverage } from "@/lib/data";
import type { ActionResult } from "@/lib/action-result";
import type { RoutineProjection, RoutineView } from "@/lib/routine-projection";
import {
  filterRoomRows,
  filterTeacherRows,
  projectRoomRows,
  projectTeacherRows,
  resourceBlockersByDay,
  resourceDays,
  resourceFitsForGroup,
  type BuilderRowMode,
  type RoomScopeFilter,
  type RoomTypeFilter,
  type TeacherDepartmentFilter,
  type TeacherScopeFilter,
} from "@/lib/routine-resource-projection";
import {
  candidateMeeting, fitsForGroup, precheck,
  type EngineContext, type GroupTemplate, type WorkbenchRoom, type WorkbenchTeacher,
} from "@/lib/routine-workbench";
import { Notice } from "@/components/ui";
import { RoutineGrid, type ClassStatus, type DropPreview } from "./grid";
import { RoutineAgenda } from "./agenda";
import { AttentionList } from "./attention";
import { ClassPanel, type ChangeReport, type PanelMode } from "./class-panel";
import { ResourceGrid } from "./resource-grid";
import { ResourceAgenda } from "./resource-agenda";
import { ResourcePrintDocument } from "./resource-print";
import type { InstitutionHeader } from "@/lib/institution-profile";
import { BulkRoutineDialog, type BulkCompletion, type BulkDialogMode } from "./bulk-dialog";
import { ShortcutsDialog } from "./shortcuts-dialog";
import type { CoverageSnapshot } from "@/lib/routine-bulk";
import {
  isEditableTarget,
  isOtherControl,
  isKeyboardMoveUnchanged,
  resolveWorkbenchShortcut,
  SINGLE_KEY_SHORTCUTS_STORAGE_KEY,
  startKeyboardMove,
  stepKeyboardMoveDay,
  stepKeyboardMoveSlot,
  type KeyboardMoveState,
} from "@/lib/routine-keyboard";

const singleKeyListeners = new Set<() => void>();
function subscribeSingleKey(listener: () => void) {
  singleKeyListeners.add(listener);
  if (typeof window !== "undefined") {
    const onStorage = (event: StorageEvent) => {
      if (event.key === SINGLE_KEY_SHORTCUTS_STORAGE_KEY) listener();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      singleKeyListeners.delete(listener);
      window.removeEventListener("storage", onStorage);
    };
  }
  return () => {
    singleKeyListeners.delete(listener);
  };
}
function readSingleKeySnapshot(): boolean {
  try {
    return window.localStorage.getItem(SINGLE_KEY_SHORTCUTS_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}
function writeSingleKeyPreference(enabled: boolean) {
  try {
    window.localStorage.setItem(SINGLE_KEY_SHORTCUTS_STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // Restricted storage mode: keep in-memory fallback silent.
  }
  for (const listener of singleKeyListeners) listener();
}

export interface WorkbenchGroup {
  template: GroupTemplate;
  coverage: GroupCoverage;
  /** Teachers allocated to the group, used as defaults and for "Where does it fit?". */
  teacherIds: number[];
}

interface NoticeState {
  tone: "success" | "error";
  text: string;
  viewDay?: { day: number; stream?: Stream; label: string };
  undo?: () => Promise<ActionResult>;
}

function useWide(query: string): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return wide;
}

export function RoutineWorkbench({
  projection,
  rowMode = "batches",
  resourceDay,
  canManageRoutine = true,
  meetingRevisions = {},
  groups,
  teachers,
  rooms,
  windows,
  maintenance,
  blockersByDay,
  weekTotals,
  institution,
  children,
}: {
  maintenance?: EngineContext["maintenance"];
  projection: RoutineProjection;
  rowMode?: BuilderRowMode;
  resourceDay?: number;
  canManageRoutine?: boolean;
  institution?: InstitutionHeader;
  meetingRevisions?: Record<number, number>;
  groups: WorkbenchGroup[];
  teachers: WorkbenchTeacher[];
  rooms: WorkbenchRoom[];
  windows: PermittedWindow[];
  blockersByDay: Record<number, number>;
  weekTotals: { blockers: number; warnings: number };
  children: ReactNode;
}) {
  const { moveMeetingAction } = useTermActions();
  const router = useRouter();
  const pathname = usePathname();
  const { selection, source } = projection;
  const stream = selection.stream;
  const isResourceMode = rowMode !== "batches" && selection.view === "day";
  const dayView = projection.days[0];
  const batchDay = dayView?.dayOfWeek ?? selection.day;
  const activeDay = isResourceMode ? (resourceDay ?? batchDay) : batchDay;
  const docked = useWide("(min-width: 1400px)");
  const headingId = useId();

  const [query, setQuery] = useState("");
  const [showWarnings, setShowWarnings] = useState(false);
  const [teacherScope, setTeacherScope] = useState<TeacherScopeFilter>("active");
  const [teacherDept, setTeacherDept] = useState<TeacherDepartmentFilter>("all");
  const [roomType, setRoomType] = useState<RoomTypeFilter>("all");
  const [roomScope, setRoomScope] = useState<RoomScopeFilter>("active");
  const [freePresetKey, setFreePresetKey] = useState("");
  const [panel, setPanel] = useState<PanelMode | null>(null);
  const [panelFocus, setPanelFocus] = useState<"heading" | "move">("heading");
  const [tab, setTab] = useState<"class" | "attention">("attention");
  const [fitGroupId, setFitGroupId] = useState<number | null>(null);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedBulkIds, setSelectedBulkIds] = useState<Set<number>>(() => new Set());
  const [bulkDialog, setBulkDialog] = useState<BulkDialogMode | null>(null);
  const bulkTrigger = useRef<HTMLElement | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const shortcutsTrigger = useRef<HTMLElement | null>(null);
  const singleKeyEnabled = useSyncExternalStore(subscribeSingleKey, readSingleKeySnapshot, () => true);
  const [keyboardMove, setKeyboardMove] = useState<KeyboardMoveState | null>(null);
  const moveOriginTrigger = useRef<HTMLElement | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const findInputRef = useRef<HTMLInputElement>(null);
  const attentionHeadingRef = useRef<HTMLHeadingElement>(null);
  const gridFocusCallbacks = useRef<Map<string, () => boolean>>(new Map());
  const [dragging, setDraggingState] = useState<MeetingView | null>(null);
  // Drag events can arrive before React re-renders, so the dragged class is also kept in a ref.
  const draggingRef = useRef<MeetingView | null>(null);
  const setDragging = (m: MeetingView | null) => { draggingRef.current = m; setDraggingState(m); };
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [dropPreview, setDropPreview] = useState<DropPreview | null>(null);
  const [pending, startTransition] = useTransition();
  const trigger = useRef<HTMLElement | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  const context: EngineContext = useMemo(
    () => ({ meetings: source.meetings, externals: source.externals, breaks: source.breaks, windows, grid: source.timeGrid, maintenance }),
    [source, windows, maintenance],
  );
  const days = useMemo(() => routineDayTabs(source), [source]);
  const allResourceDays = useMemo(() => resourceDays(source.timeGrid, source.meetings, source.externals), [source]);
  const crossStreamBlockers = useMemo(() => resourceBlockersByDay(source.issues, allResourceDays), [source.issues, allResourceDays]);

  const batchDayMeetings = useMemo(
    () => projection.exportMeetings.map((item) => item.meeting).filter((m) => m.dayOfWeek === batchDay),
    [projection, batchDay],
  );
  const crossStreamDayMeetings = useMemo(
    () => source.meetings.filter((m) => m.dayOfWeek === activeDay),
    [source.meetings, activeDay],
  );
  const crossStreamDayExternals = useMemo(
    () => source.externals.filter((e) => e.dayOfWeek === activeDay && e.startMinutes != null && e.endMinutes != null),
    [source.externals, activeDay],
  );
  const statusById = useMemo(
    () => new Map<number, ClassStatus>(projection.exportMeetings.map((item) => [item.meeting.id, item.validationStatus])),
    [projection],
  );
  const streamMeetingIds = useMemo(
    () => new Set(source.meetings.filter((m) => m.audiences.some((a) => a.stream === stream)).map((m) => m.id)),
    [source, stream],
  );

  const dayIssues = useMemo(
    () => isResourceMode
      ? source.issues.filter((i) => i.dayOfWeek === activeDay)
      : source.issues.filter((i) => i.dayOfWeek === batchDay && i.meetingIds.some((id) => streamMeetingIds.has(id))),
    [isResourceMode, source.issues, activeDay, batchDay, streamMeetingIds],
  );
  const unplaced = useMemo(
    () => groups.filter((g) => (isResourceMode || g.template.audiences.some((a) => a.stream === stream))
      && ["vacancy", "unscheduled", "partial", "teacher_managed"].includes(g.coverage.status)),
    [groups, isResourceMode, stream],
  );

  // Resource projections (Teachers & Rooms)
  const teacherProjection = useMemo(
    () => rowMode === "teachers"
      ? projectTeacherRows({ day: activeDay, teachers, meetings: source.meetings, externals: source.externals, issues: source.issues, grid: source.timeGrid })
      : null,
    [rowMode, activeDay, teachers, source],
  );
  const roomProjection = useMemo(
    () => rowMode === "rooms"
      ? projectRoomRows({ day: activeDay, rooms, meetings: source.meetings, externals: source.externals, maintenance, issues: source.issues, grid: source.timeGrid })
      : null,
    [rowMode, activeDay, rooms, source, maintenance],
  );

  const effectiveFreeKey = useMemo(() => {
    const presets = rowMode === "teachers" ? teacherProjection?.presets : rowMode === "rooms" ? roomProjection?.presets : [];
    return presets?.some((p) => p.key === freePresetKey) ? freePresetKey : "";
  }, [rowMode, teacherProjection, roomProjection, freePresetKey]);

  const filteredTeachers = useMemo(
    () => teacherProjection
      ? filterTeacherRows(teacherProjection, { scope: teacherScope, department: teacherDept, freePresetKey: effectiveFreeKey, query }, context)
      : null,
    [teacherProjection, teacherScope, teacherDept, effectiveFreeKey, query, context],
  );
  const filteredRooms = useMemo(
    () => roomProjection
      ? filterRoomRows(roomProjection, { typeFilter: roomType, scope: roomScope, freePresetKey: effectiveFreeKey, query }, context)
      : null,
    [roomProjection, roomType, roomScope, effectiveFreeKey, query, context],
  );

  const selectedId = panel?.kind === "edit" ? panel.meetingId : null;
  const selected = selectedId != null ? source.meetings.find((m) => m.id === selectedId) ?? null : null;
  const related = useMemo(() => {
    if (!selected) return { meetingIds: new Set<number>(), externalIds: new Set<number>() };
    const teacherIds = new Set(selected.teachers.map((t) => t.id));
    const roomIds = new Set(selected.rooms.map((r) => r.id));
    const batchIds = new Set(selected.audiences.map((a) => a.batchId));
    const scopeMeetings = isResourceMode ? crossStreamDayMeetings : batchDayMeetings;
    const scopeExternals = isResourceMode ? crossStreamDayExternals : (dayView?.externals ?? []);
    return {
      meetingIds: new Set(
        scopeMeetings
          .filter((m) =>
            m.id !== selected.id && (
              m.teachers.some((t) => teacherIds.has(t.id))
              || m.rooms.some((r) => roomIds.has(r.id))
              || (isResourceMode && m.audiences.some((a) => batchIds.has(a.batchId)))
            ),
          )
          .map((m) => m.id),
      ),
      externalIds: new Set(
        scopeExternals
          .filter((e) => (e.teacherId != null && teacherIds.has(e.teacherId)) || (e.roomId != null && roomIds.has(e.roomId)))
          .map((e) => e.id),
      ),
    };
  }, [selected, isResourceMode, crossStreamDayMeetings, batchDayMeetings, crossStreamDayExternals, dayView]);

  const fitGroup = groups.find((g) => g.template.teachingGroupId === fitGroupId) ?? null;
  const batchFits = useMemo(() => {
    const map = new Map<string, string>();
    if (!fitGroup || !dayView || isResourceMode) return map;
    for (const group of dayView.groups) {
      const inGroup = new Set(group.rows.filter((row) => !row.unplanned).map((row) => row.batch.id));
      for (const fit of fitsForGroup(fitGroup.template, fitGroup.teacherIds, batchDay, group.slots, rooms, teachers, context)) {
        if (inGroup.has(fit.batchId)) map.set(`${fit.batchId}:${group.slots[fit.slotIndex].start}`, `Fits ${fitGroup.template.courseCode}`);
      }
    }
    return map;
  }, [fitGroup, dayView, isResourceMode, batchDay, rooms, teachers, context]);

  const resourceFits = useMemo(() => {
    if (!fitGroup || !isResourceMode || (rowMode !== "teachers" && rowMode !== "rooms")) {
      return new Map<number, ReturnType<typeof resourceFitsForGroup> extends Map<number, infer V> ? V : never>();
    }
    return resourceFitsForGroup({
      template: fitGroup.template,
      teacherIds: fitGroup.teacherIds,
      mode: rowMode,
      day: activeDay,
      grid: source.timeGrid,
      rooms,
      teachers,
      context,
    });
  }, [fitGroup, isResourceMode, rowMode, activeDay, source.timeGrid, rooms, teachers, context]);

  const totalFitCount = isResourceMode
    ? [...resourceFits.values()].reduce((sum, list) => sum + list.length, 0)
    : batchFits.size;

  const q = query.trim().toLowerCase();
  const matches = (m: MeetingView) => !q || m.courseCode.toLowerCase().includes(q) || m.courseTitle.toLowerCase().includes(q)
    || m.teachers.some((t) => t.shortCode.toLowerCase().includes(q) || t.fullName.toLowerCase().includes(q))
    || m.rooms.some((r) => r.code.toLowerCase().includes(q));
  const batchMatchCount = !isResourceMode && q ? batchDayMeetings.filter(matches).length : null;

  // The panel is a modal <dialog> below 1400px (a side drawer, or a full-screen sheet on phones).
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (panel && !docked && !element.open) element.showModal();
    if ((!panel || docked) && element.open) element.close();
  }, [panel, docked]);

  const announce = useCallback((message: string) => {
    setLiveAnnouncement("");
    requestAnimationFrame(() => setLiveAnnouncement(message));
  }, []);

  const focusFirstGrid = useCallback(() => {
    for (const fn of gridFocusCallbacks.current.values()) {
      if (fn()) return true;
    }
    return false;
  }, []);

  const registerGridFocus = useCallback((key: string, fn: (() => boolean) | null) => {
    if (fn) gridFocusCallbacks.current.set(key, fn);
    else gridFocusCallbacks.current.delete(key);
  }, []);

  function closePanel() {
    setPanel(null);
    setPanelFocus("heading");
    setTab("attention");
    const target = trigger.current;
    trigger.current = null;
    if (target?.isConnected) requestAnimationFrame(() => target.focus());
    else requestAnimationFrame(() => { focusFirstGrid(); });
  }

  function closeShortcuts() {
    setShortcutsOpen(false);
    const target = shortcutsTrigger.current;
    shortcutsTrigger.current = null;
    if (target?.isConnected) requestAnimationFrame(() => target.focus());
    else requestAnimationFrame(() => { focusFirstGrid(); });
  }

  const coverageByGroup = useMemo(() => {
    const map = new Map<number, CoverageSnapshot>();
    for (const g of groups) {
      map.set(g.template.teachingGroupId, {
        teachingGroupId: g.template.teachingGroupId,
        requiredMeetings: g.coverage.requiredMeetings,
        scheduledMeetings: g.coverage.scheduledMeetings,
        expectedWeeklyMinutes: g.coverage.expectedWeeklyMinutes,
        scheduledMinutes: g.coverage.scheduledMinutes,
        status: g.coverage.status,
      });
    }
    return map;
  }, [groups]);

  function toggleBulkSelect(meeting: MeetingView) {
    setSelectedBulkIds((prev) => {
      const next = new Set(prev);
      if (next.has(meeting.id)) next.delete(meeting.id);
      else next.add(meeting.id);
      return next;
    });
  }

  function exitSelectionMode() {
    setSelectionMode(false);
    setSelectedBulkIds(new Set());
  }

  function closeBulkDialog() {
    setBulkDialog(null);
    const target = bulkTrigger.current;
    bulkTrigger.current = null;
    if (target?.isConnected) requestAnimationFrame(() => target.focus());
  }

  function handleBulkComplete(done: BulkCompletion) {
    setBulkDialog(null);
    exitSelectionMode();
    const viewDay =
      done.targetDay != null && (done.targetDay !== activeDay || (done.targetStream && done.targetStream !== stream))
        ? { day: done.targetDay, stream: done.targetStream, label: `View ${DAY_NAMES[done.targetDay]}` }
        : undefined;
    setNotice({ tone: "success", text: done.message, viewDay, undo: done.undo });
  }

  function navigate(changes: Record<string, string>) {
    const baseParams: Record<string, string> = {
      stream,
      view: selection.view,
      day: String(activeDay),
      batch: selection.batchId ? String(selection.batchId) : "all",
      ...(rowMode !== "batches" ? { rows: rowMode } : {}),
      ...changes,
    };
    if (baseParams.rows === "batches" || baseParams.view === "week") {
      delete baseParams.rows;
    }
    const params = new URLSearchParams(baseParams);
    setPanel(null);
    setPanelFocus("heading");
    setFitGroupId(null);
    setKeyboardMove(null);
    exitSelectionMode();
    router.replace(`${pathname}?${params.toString()}`);
  }

  function switchRowMode(nextMode: BuilderRowMode) {
    setFreePresetKey("");
    setQuery("");
    if (nextMode === "batches") {
      const validDay = days[stream].all.includes(activeDay) ? activeDay : (days[stream].all[0] ?? 0);
      navigate({ rows: "batches", view: "day", day: String(validDay) });
    } else {
      const validDay = allResourceDays.includes(activeDay) ? activeDay : (allResourceDays[0] ?? 0);
      navigate({ rows: nextMode, view: "day", day: String(validDay) });
    }
  }

  function report({ result, undo }: ChangeReport) {
    setNotice({ tone: "success", text: result.message, undo });
    closePanel();
  }

  function runUndo() {
    const undo = notice?.undo;
    if (!undo) return;
    startTransition(async () => {
      const result = await undo();
      if (result.ok) {
        setNotice({ tone: "success", text: `Undone. ${result.message}` });
      } else {
        setNotice({ tone: "error", text: `Could not undo: ${result.message}` });
        if (result.outcome?.kind === "stale") router.refresh();
      }
    });
  }

  // Drag and drop (pointer). The keyboard alternative is "Move to a free time" in the panel.
  function previewMove(meeting: MeetingView, targetDay: number, start: number): DropPreview {
    const end = start + (meeting.endMinutes - meeting.startMinutes);
    const moved = candidateMeeting(meeting, {
      dayOfWeek: targetDay, startMinutes: start, endMinutes: end,
      teacherIds: meeting.teachers.map((t) => t.id), roomIds: meeting.rooms.map((r) => r.id),
      isException: meeting.isException, exceptionNote: meeting.exceptionNote,
    }, teachers, rooms);
    const blocker = precheck(moved, context).find((i) => i.severity === "blocker");
    return blocker ? { ok: false, reason: `Can't move here: ${blocker.title}` } : { ok: true, reason: "Drop to move here" };
  }

  const movingMeeting = keyboardMove ? source.meetings.find((m) => m.id === keyboardMove.meetingId) ?? null : null;
  const keyboardMovePreview: DropPreview | null = (() => {
    if (!keyboardMove || !movingMeeting) return null;
    if (isKeyboardMoveUnchanged(keyboardMove)) {
      return { ok: false, reason: "Current slot — use Left/Right arrows or [/] for another day" };
    }
    const res = previewMove(movingMeeting, keyboardMove.targetDay, keyboardMove.targetStart);
    return res.ok ? { ok: true, reason: "Fits · Press Enter to move" } : res;
  })();

  function startBatchKeyboardMove(meeting: MeetingView, batchId: number, originEl: HTMLElement) {
    if (!canManageRoutine || selectionMode) return;
    const next = startKeyboardMove(meeting, batchId, source.timeGrid);
    if (!next) {
      announce(`No period slots configured to move ${meeting.courseCode} by keyboard.`);
      return;
    }
    moveOriginTrigger.current = originEl;
    setPanel(null);
    setKeyboardMove(next);
    announce(
      `Keyboard move for ${meeting.courseCode}: ${DAY_NAMES[next.targetDay]} ${fmtRange(next.targetStart, next.targetEnd)}. Use Left or Right arrow for slots, [ or ] for another day, Enter to move, Escape to cancel.`,
    );
  }

  function cancelKeyboardMove() {
    setKeyboardMove(null);
    announce("Move cancelled.");
    const origin = moveOriginTrigger.current;
    moveOriginTrigger.current = null;
    if (origin?.isConnected) requestAnimationFrame(() => origin.focus());
    else requestAnimationFrame(() => { focusFirstGrid(); });
  }

  function commitKeyboardMove() {
    if (!keyboardMove || !movingMeeting || !keyboardMovePreview) return;
    if (isKeyboardMoveUnchanged(keyboardMove)) {
      announce("Same slot as now. Use Left or Right arrow, or [ or ] for another day, or Escape to cancel.");
      return;
    }
    if (!keyboardMovePreview.ok) {
      announce(`${keyboardMovePreview.reason}. Pick another slot or press Escape to cancel.`);
      return;
    }
    const targetDay = keyboardMove.targetDay;
    const targetStart = keyboardMove.targetStart;
    setKeyboardMove(null);
    move(movingMeeting, targetDay, targetStart);
  }

  function move(meeting: MeetingView, targetDay: number, start: number) {
    if (!canManageRoutine) return;
    const preview = previewMove(meeting, targetDay, start);
    if (!preview.ok) { setNotice({ tone: "error", text: `${meeting.courseCode} was not moved. ${preview.reason.replace("Can't move here: ", "")}.` }); return; }
    const end = start + (meeting.endMinutes - meeting.startMinutes);
    const back = { day: meeting.dayOfWeek, start: meeting.startMinutes, end: meeting.endMinutes };
    const rev = meetingRevisions[meeting.id];
    startTransition(async () => {
      const result = await moveMeetingAction(meeting.id, targetDay, start, end, rev);
      if (result.ok) {
        setNotice({
          tone: "success",
          text: `${meeting.courseCode} moved to ${DAY_NAMES[targetDay]} ${fmtClock(start)}.`,
          undo: () => moveMeetingAction(meeting.id, back.day, back.start, back.end, rev + 1, "undo"),
        });
      } else if (result.outcome?.kind === "stale") {
        setNotice({
          tone: "error",
          text: `${meeting.courseCode} was not moved. ${result.message} The grid now shows the saved version.`,
        });
        router.refresh();
      } else {
        setNotice({ tone: "error", text: result.message });
      }
    });
  }

  const panelBody = panel ? (
    <ClassPanel
      key={`${JSON.stringify(panel)}:${panelFocus}`}
      mode={panel}
      stream={stream}
      grid={source.timeGrid}
      meetings={source.meetings}
      meetingRevisions={meetingRevisions}
      groups={groups}
      teachers={teachers}
      rooms={rooms}
      context={context}
      canManage={canManageRoutine}
      initialFocus={panelFocus}
      onChange={report}
      onClose={closePanel}
      headingId={headingId}
    />
  ) : (
    <AttentionList
      day={activeDay}
      issues={dayIssues}
      meetings={source.meetings}
      unplaced={unplaced}
      fitGroupId={fitGroupId}
      fitCount={totalFitCount}
      onFit={setFitGroupId}
      headingId={headingId}
      headingRef={attentionHeadingRef}
      scopeNote={isResourceMode ? `${DAY_NAMES[activeDay]} across HSC and Diploma, and classes not yet fully placed.` : undefined}
      onShow={(meetingId) => {
        const m = source.meetings.find((x) => x.id === meetingId);
        if (m) {
          setPanelFocus("heading");
          setPanel({ kind: "edit", meetingId });
          setTab("class");
          if (m.dayOfWeek !== activeDay) navigate({ day: String(m.dayOfWeek) });
        }
      }}
    />
  );

  const extraDayBatches = !isResourceMode && dayView?.exceptionOnly
    ? dayView.groups.flatMap((group) => group.rows.filter((row) => !row.unplanned).map((row) => `${row.batch.stream === "HSC" ? "HSC" : "DIP"}-${row.batch.label}`))
    : [];
  const dayNote = extraDayBatches.length
    ? `${DAY_NAMES[batchDay]} is an extra teaching day for ${extraDayBatches.join(", ")} only. Other ${stream === "HSC" ? "HSC" : "Diploma"} batches have no classes this day.`
    : null;

  const toolbarDays = isResourceMode ? allResourceDays : days[stream].all;
  const toolbarBlockers = isResourceMode ? crossStreamBlockers : blockersByDay;
  const resourcePresets = rowMode === "teachers" ? (teacherProjection?.presets ?? []) : rowMode === "rooms" ? (roomProjection?.presets ?? []) : [];

  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keyHandlerRef.current = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (selection.view !== "day") return;
      const target = event.target as HTMLElement | null;
      const hasOpenModal = Boolean(document.querySelector("dialog[open]"));
      const cmd = resolveWorkbenchShortcut(
        {
          key: event.key,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
        },
        {
          view: selection.view,
          canManageRoutine,
          singleKeyEnabled,
          isEditable: isEditableTarget(target),
          hasOpenModal,
          shortcutsOpen: false,
          hasKeyboardMove: Boolean(keyboardMove && movingMeeting),
          selectionMode,
          selectedBulkCount: selectedBulkIds.size,
          hasDockedPanel: Boolean(panel && docked),
          hasFitGroup: fitGroupId != null,
          hasUndo: Boolean(notice?.undo),
          isPending: pending,
          onOtherControl: isOtherControl(target),
        },
      );
      if (!cmd) return;

      event.preventDefault();
      switch (cmd.type) {
        case "move_step_slot": {
          if (!keyboardMove || !movingMeeting) return;
          const next = stepKeyboardMoveSlot(keyboardMove, cmd.delta);
          setKeyboardMove(next);
          const status = isKeyboardMoveUnchanged(next)
            ? "current slot"
            : previewMove(movingMeeting, next.targetDay, next.targetStart).reason.replace("Drop to move here", "fits, press Enter to move");
          announce(`${movingMeeting.courseCode} to ${DAY_NAMES[next.targetDay]} ${fmtRange(next.targetStart, next.targetEnd)}: ${status}.`);
          return;
        }
        case "move_step_day": {
          if (!keyboardMove || !movingMeeting) return;
          const next = stepKeyboardMoveDay(keyboardMove, movingMeeting, source.timeGrid, cmd.delta);
          setKeyboardMove(next);
          const status = isKeyboardMoveUnchanged(next)
            ? "current slot"
            : previewMove(movingMeeting, next.targetDay, next.targetStart).reason.replace("Drop to move here", "fits, press Enter to move");
          announce(`${movingMeeting.courseCode} to ${DAY_NAMES[next.targetDay]} ${fmtRange(next.targetStart, next.targetEnd)}: ${status}.`);
          return;
        }
        case "move_commit":
          commitKeyboardMove();
          return;
        case "move_cancel":
          cancelKeyboardMove();
          return;
        case "dismiss_panel":
          closePanel();
          return;
        case "dismiss_selection":
          exitSelectionMode();
          announce("Exited selection mode.");
          return;
        case "dismiss_fit":
          setFitGroupId(null);
          announce("Cleared fit highlights.");
          return;
        case "focus_find":
          findInputRef.current?.focus();
          findInputRef.current?.select();
          return;
        case "step_day": {
          const idx = toolbarDays.indexOf(activeDay);
          if (idx < 0) return;
          const nextIdx = Math.max(0, Math.min(toolbarDays.length - 1, idx + cmd.delta));
          const nextDay = toolbarDays[nextIdx];
          if (nextDay === activeDay) {
            announce(`Already on ${DAY_NAMES[activeDay]}.`);
            return;
          }
          announce(`Switched to ${DAY_NAMES[nextDay]}.`);
          navigate({ day: String(nextDay) });
          return;
        }
        case "switch_rows": {
          const currentMode = isResourceMode ? rowMode : "batches";
          if (cmd.mode === currentMode) return;
          announce(`Switched to ${cmd.mode === "batches" ? "Batches" : cmd.mode === "teachers" ? "Teachers" : "Rooms"} rows.`);
          switchRowMode(cmd.mode);
          return;
        }
        case "toggle_warnings":
          setShowWarnings((prev) => {
            const next = !prev;
            announce(next ? "Showing warnings on cards." : "Warnings hidden on cards.");
            return next;
          });
          return;
        case "focus_attention":
          if (docked) {
            setPanel(null);
            setPanelFocus("heading");
            setTab("attention");
            requestAnimationFrame(() => attentionHeadingRef.current?.focus());
          } else {
            trigger.current = (document.activeElement as HTMLElement | null) ?? null;
            setPanel(null);
            setTab("attention");
            dialog.current?.showModal();
          }
          announce("Focused Needs attention.");
          return;
        case "toggle_shortcuts":
          shortcutsTrigger.current = (document.activeElement as HTMLElement | null) ?? null;
          setShortcutsOpen(true);
          return;
        case "toggle_selection_mode":
          if (selectionMode) {
            exitSelectionMode();
            announce("Exited selection mode.");
          } else {
            setPanel(null);
            setKeyboardMove(null);
            setSelectionMode(true);
            setSelectedBulkIds(new Set());
            announce("Select to move mode enabled. Press Space or Enter on classes to select them, then press M to move.");
          }
          return;
        case "open_move_selected":
          if (selectedBulkIds.size === 0) {
            announce("Select at least one class first.");
            return;
          }
          bulkTrigger.current = (document.activeElement as HTMLElement | null) ?? null;
          setBulkDialog({
            kind: "move",
            meetingIds: [...selectedBulkIds],
            activeDay,
            stream,
          });
          return;
        case "open_copy":
          bulkTrigger.current = (document.activeElement as HTMLElement | null) ?? null;
          setPanel(null);
          setKeyboardMove(null);
          setBulkDialog({
            kind: "copy",
            stream,
            day: activeDay,
            ...(selection.batchId != null ? { batchId: selection.batchId } : {}),
          });
          return;
        case "undo":
          runUndo();
          return;
      }
    };
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => keyHandlerRef.current(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const teacherHasFilters = teacherScope !== "active" || teacherDept !== "all" || effectiveFreeKey !== "" || query.trim() !== "";
  const roomHasFilters = roomType !== "all" || roomScope !== "active" || effectiveFreeKey !== "" || query.trim() !== "";
  const resetResourceFilters = () => {
    setTeacherScope("active");
    setTeacherDept("all");
    setRoomType("all");
    setRoomScope("active");
    setFreePresetKey("");
    setQuery("");
  };

  const resourceFilterSummary = useMemo(() => {
    if (rowMode === "teachers") {
      const parts = [
        `Scope: ${teacherScope === "active" ? "Active" : teacherScope === "busy" ? "Teaching today" : teacherScope === "clashes" ? "Has clashes" : "All incl. inactive & placeholders"}`,
        teacherDept === "all" ? "All departments" : teacherDept === "CSE" ? "CSE only" : "Other departments",
      ];
      if (filteredTeachers?.activePreset) parts.push(`Free during ${filteredTeachers.activePreset.label}`);
      if (query.trim()) parts.push(`Find “${query.trim()}”`);
      return parts.join(" · ");
    }
    if (rowMode === "rooms") {
      const parts = [
        roomType === "all" ? "All rooms" : `Type/capability: ${roomType}`,
        `Scope: ${roomScope === "active" ? "Active" : roomScope === "busy" ? "Busy today" : roomScope === "issues" ? "Has clashes or maintenance" : "All incl. inactive"}`,
      ];
      if (filteredRooms?.activePreset) parts.push(`Free during ${filteredRooms.activePreset.label}`);
      if (query.trim()) parts.push(`Find “${query.trim()}”`);
      return parts.join(" · ");
    }
    return "";
  }, [rowMode, teacherScope, teacherDept, roomType, roomScope, filteredTeachers, filteredRooms, query]);

  return (
    <div>
      <div role="toolbar" aria-label="Routine view" className="no-print sticky top-0 z-20 -mx-1 mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--color-line)] bg-[var(--color-paper)] px-1 pb-3 pt-2 max-lg:static">
        <Segmented
          label="Rows"
          options={[["batches", "Batches"], ["teachers", "Teachers"], ["rooms", "Rooms"]]}
          value={isResourceMode ? rowMode : "batches"}
          onSelect={(value) => switchRowMode(value as BuilderRowMode)}
        />

        {!isResourceMode ? (
          <Segmented
            label="Stream"
            options={[["HSC", "HSC"], ["DIPLOMA", "Diploma"]]}
            value={stream}
            onSelect={(value) => navigate({ stream: value, day: String(days[value as Stream].all[0] ?? 0), batch: "all" })}
          />
        ) : null}

        {selection.view === "day" ? (
          <div role="group" aria-label="Day" className="flex max-w-full flex-wrap rounded-[7px] border border-[var(--color-line)] bg-sheet p-0.5">
            {toolbarDays.map((d) => {
              const count = toolbarBlockers[d] ?? 0;
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={d === activeDay}
                  onClick={() => navigate({ day: String(d) })}
                  onDragOver={canManageRoutine ? (event) => { if (draggingRef.current && d !== activeDay) event.preventDefault(); } : undefined}
                  onDrop={canManageRoutine ? (event) => { event.preventDefault(); const m = draggingRef.current; if (m && d !== activeDay) move(m, d, m.startMinutes); setDragging(null); } : undefined}
                  aria-label={`${DAY_NAMES[d]}${count ? `, ${count} clash${count === 1 ? "" : "es"}` : ""}`}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 py-1.5 text-[13px] font-medium ${d === activeDay ? "bg-[var(--color-ink)] text-white" : "text-ink-2 hover:bg-wash"}`}
                >
                  {DAY_SHORT[d]}
                  {!isResourceMode && days[stream].exceptionOnly.includes(d) ? <span aria-hidden="true" title="Only some batches teach this day">*</span> : null}
                  {count ? <span className={`min-w-[18px] rounded-full px-1.5 text-center text-[11.5px] font-semibold ${d === activeDay ? "bg-[#f3b9a8] text-[var(--color-ink)]" : "bg-clay-tint text-[var(--color-clay)]"}`}>{count}</span> : null}
                </button>
              );
            })}
          </div>
        ) : null}

        <Segmented
          label="View"
          options={[["day", "Day"], ["week", "Week"]]}
          value={selection.view}
          onSelect={(value) => navigate({ view: value as RoutineView, ...(value === "week" ? { rows: "batches" } : {}) })}
        />

        {!isResourceMode ? (
          <label className="flex items-center gap-2 text-[13px] text-ink-2">
            Batch
            <select value={selection.batchId ?? "all"} onChange={(event) => navigate({ batch: event.target.value })} className="min-h-[34px] rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px]">
              <option value="all">All batches</option>
              {projection.availableBatches.map((b) => <option key={b.id} value={b.id}>{b.stream === "HSC" ? "HSC" : "DIP"}-{b.label}</option>)}
            </select>
          </label>
        ) : rowMode === "teachers" ? (
          <>
            <label className="flex items-center gap-1.5 text-[13px] text-ink-2">
              Scope
              <select value={teacherScope} onChange={(event) => setTeacherScope(event.target.value as TeacherScopeFilter)} className="min-h-[34px] rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px]">
                <option value="active">Active</option>
                <option value="busy">Teaching today</option>
                <option value="clashes">Has clashes</option>
                <option value="all">Include inactive &amp; placeholders</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-[13px] text-ink-2">
              Department
              <select value={teacherDept} onChange={(event) => setTeacherDept(event.target.value as TeacherDepartmentFilter)} className="min-h-[34px] rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px]">
                <option value="all">All departments</option>
                <option value="CSE">CSE</option>
                <option value="other">Other departments</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-[13px] text-ink-2">
              Free during
              <select value={effectiveFreeKey} onChange={(event) => setFreePresetKey(event.target.value)} className="min-h-[34px] rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px]">
                <option value="">Any time</option>
                {resourcePresets.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
              </select>
            </label>
          </>
        ) : (
          <>
            <label className="flex items-center gap-1.5 text-[13px] text-ink-2">
              Type
              <select value={roomType} onChange={(event) => setRoomType(event.target.value as RoomTypeFilter)} className="min-h-[34px] rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px]">
                <option value="all">All rooms</option>
                <option value="classroom">Classrooms</option>
                <option value="lab">Labs</option>
                <option value="computer">Computer capability</option>
                <option value="microprocessor">Microprocessor capability</option>
                <option value="networking">Networking capability</option>
                <option value="theory">Theory capability</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-[13px] text-ink-2">
              Scope
              <select value={roomScope} onChange={(event) => setRoomScope(event.target.value as RoomScopeFilter)} className="min-h-[34px] rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px]">
                <option value="active">Active</option>
                <option value="busy">Busy today</option>
                <option value="issues">Has clashes or maintenance</option>
                <option value="all">Include inactive</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-[13px] text-ink-2">
              Free during
              <select value={effectiveFreeKey} onChange={(event) => setFreePresetKey(event.target.value)} className="min-h-[34px] rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px]">
                <option value="">Any time</option>
                {resourcePresets.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
              </select>
            </label>
          </>
        )}

        {selection.view === "day" ? (
          <input
            ref={findInputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              if (query.trim()) {
                setQuery("");
                announce("Search cleared.");
              } else {
                event.currentTarget.blur();
                focusFirstGrid();
              }
            }}
            aria-label={isResourceMode ? (rowMode === "teachers" ? "Find teacher, course, room or batch" : "Find room, building, course or teacher") : "Find course, teacher or room"}
            placeholder={isResourceMode ? (rowMode === "teachers" ? "Find teacher, course, room…" : "Find room, course, teacher…") : "Find course, teacher or room"}
            className="min-h-[34px] w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] sm:w-[210px]"
          />
        ) : null}

        {batchMatchCount != null ? <span role="status" className="text-[12.5px] text-muted">{batchMatchCount} match{batchMatchCount === 1 ? "" : "es"}</span> : null}
        {rowMode === "teachers" && filteredTeachers && teacherProjection ? (
          <span role="status" className="text-[12.5px] text-muted">
            Showing {filteredTeachers.rows.length} of {teacherProjection.rows.length} teacher{teacherProjection.rows.length === 1 ? "" : "s"}
          </span>
        ) : null}
        {rowMode === "rooms" && filteredRooms && roomProjection ? (
          <span role="status" className="text-[12.5px] text-muted">
            Showing {filteredRooms.rows.length} of {roomProjection.rows.length} room{roomProjection.rows.length === 1 ? "" : "s"}
          </span>
        ) : null}

        <span className="flex-1" />
        {canManageRoutine && selection.view === "day" ? (
          <span className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={(event) => {
                bulkTrigger.current = event.currentTarget;
                setPanel(null);
                setBulkDialog({
                  kind: "copy",
                  stream,
                  day: activeDay,
                  ...(selection.batchId != null ? { batchId: selection.batchId } : {}),
                });
              }}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-sheet px-2.5 text-[13px] font-medium text-ink-2 hover:bg-wash"
            >
              <Copy size={13} aria-hidden="true" />Copy classes
            </button>
            <button
              type="button"
              aria-pressed={selectionMode}
              onClick={() => {
                if (selectionMode) {
                  exitSelectionMode();
                } else {
                  setPanel(null);
                  setKeyboardMove(null);
                  setSelectionMode(true);
                  setSelectedBulkIds(new Set());
                }
              }}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md border px-2.5 text-[13px] font-medium ${
                selectionMode
                  ? "border-[var(--color-pine)] bg-[var(--color-pine)] text-white"
                  : "border-[var(--color-line)] bg-sheet text-ink-2 hover:bg-wash"
              }`}
            >
              <CheckSquare size={13} aria-hidden="true" />Select to move
            </button>
          </span>
        ) : null}
        {selection.view === "day" ? (
          <button
            type="button"
            onClick={(event) => {
              shortcutsTrigger.current = event.currentTarget;
              setShortcutsOpen(true);
            }}
            aria-label="Keyboard shortcuts"
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-sheet px-2.5 text-[13px] font-medium text-ink-2 hover:bg-wash"
          >
            <Keyboard size={13} aria-hidden="true" />
            <span>Shortcuts</span>
            <kbd aria-hidden="true" className="rounded border border-[var(--color-line)] bg-white px-1 font-mono text-[11px] font-semibold text-[var(--color-ink)]">?</kbd>
          </button>
        ) : null}
        <span className="flex flex-wrap items-center gap-3 text-[13px]">
          <span className={`inline-flex items-center gap-1 font-semibold ${weekTotals.blockers ? "text-[var(--color-clay)]" : "text-[var(--color-pine)]"}`}>
            <XCircle size={14} aria-hidden="true" />{weekTotals.blockers} clashes this week
          </span>
          <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-gold-text">
            <input type="checkbox" checked={showWarnings} onChange={(event) => setShowWarnings(event.target.checked)} className="accent-[var(--color-gold)]" />
            <AlertTriangle size={14} aria-hidden="true" />Show {weekTotals.warnings} warnings
          </label>
        </span>
      </div>

      {!canManageRoutine ? (
        <p className="no-print mb-3 rounded-md border border-[var(--color-line)] bg-wash px-3 py-2 text-[13px] text-ink-2">
          View only — routine coordinators edit the working draft. Select any class to inspect its details and clashes.
        </p>
      ) : null}

      {canManageRoutine && selection.view === "day" && selectionMode ? (
        <div
          role="region"
          aria-label="Bulk move selection"
          className="no-print mb-3 flex flex-wrap items-center gap-2 rounded-md border border-[var(--color-pine)]/45 border-l-4 border-l-[var(--color-pine)] bg-pine-tint px-3.5 py-2 text-[13px]"
        >
          <span role="status" className="font-semibold text-[var(--color-pine)]">
            {selectedBulkIds.size} class{selectedBulkIds.size === 1 ? "" : "es"} selected
          </span>
          <span className="text-ink-2">Click any class card on {DAY_NAMES[activeDay]} to select or deselect it.</span>
          <span className="flex-1" />
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={selectedBulkIds.size === 0}
              onClick={(event) => {
                bulkTrigger.current = event.currentTarget;
                setBulkDialog({
                  kind: "move",
                  meetingIds: [...selectedBulkIds],
                  activeDay,
                  stream,
                });
              }}
              className="min-h-[32px] rounded-md bg-[var(--color-pine)] px-3 text-[12.5px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Move selected…
            </button>
            <button
              type="button"
              onClick={() => {
                const visibleIds = isResourceMode
                  ? (rowMode === "teachers" ? (filteredTeachers?.rows ?? []) : (filteredRooms?.rows ?? []))
                      .flatMap((r) => r.items)
                      .filter((i): i is Extract<typeof i, { kind: "meeting" }> => i.kind === "meeting")
                      .map((i) => i.meeting.id)
                  : batchDayMeetings.filter(matches).map((m) => m.id);
                setSelectedBulkIds(new Set(visibleIds));
              }}
              className="min-h-[32px] rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[12.5px] font-medium text-ink-2 hover:bg-wash"
            >
              Select all on day
            </button>
            {selectedBulkIds.size > 0 ? (
              <button
                type="button"
                onClick={() => setSelectedBulkIds(new Set())}
                className="min-h-[32px] rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[12.5px] font-medium text-ink-2 hover:bg-wash"
              >
                Clear
              </button>
            ) : null}
            <button
              type="button"
              onClick={exitSelectionMode}
              className="min-h-[32px] rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[12.5px] font-medium text-ink-2 hover:bg-wash"
            >
              Done
            </button>
          </div>
        </div>
      ) : null}

      <p role="status" aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </p>

      {canManageRoutine && selection.view === "day" && keyboardMove && movingMeeting && keyboardMovePreview ? (
        <div
          role="region"
          aria-label="Keyboard move"
          className={`no-print mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-l-4 px-3.5 py-2 text-[13px] ${
            !isKeyboardMoveUnchanged(keyboardMove) && !keyboardMovePreview.ok
              ? "border-[var(--color-clay)]/50 border-l-[var(--color-clay)] bg-clay-tint text-[var(--color-ink)]"
              : "border-[var(--color-pine)]/45 border-l-[var(--color-pine)] bg-pine-tint text-[var(--color-ink)]"
          }`}
        >
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <MoveRight size={14} aria-hidden="true" className={!isKeyboardMoveUnchanged(keyboardMove) && !keyboardMovePreview.ok ? "text-[#8e2813]" : "text-[var(--color-pine)]"} />
            <strong className={!isKeyboardMoveUnchanged(keyboardMove) && !keyboardMovePreview.ok ? "text-[#8e2813]" : "text-[var(--color-pine)]"}>
              Moving {movingMeeting.courseCode}
            </strong>
            <span className="text-ink-2">
              ({DAY_NAMES[keyboardMove.originDay]} {fmtRange(keyboardMove.originStart, keyboardMove.originStart + keyboardMove.duration)})
            </span>
            <span aria-hidden="true">→</span>
            <strong>
              {DAY_NAMES[keyboardMove.targetDay]} {fmtRange(keyboardMove.targetStart, keyboardMove.targetEnd)}
            </strong>
            <span>· {keyboardMovePreview.reason}</span>
          </span>
          <span className="text-[12px] text-ink-2">
            ←/→ slot · [/] day · Enter move · Esc cancel
          </span>
          <span className="flex-1" />
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={pending || isKeyboardMoveUnchanged(keyboardMove) || !keyboardMovePreview.ok}
              onClick={commitKeyboardMove}
              className="min-h-[32px] rounded-md bg-[var(--color-pine)] px-3 text-[12.5px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Move here
            </button>
            <button
              type="button"
              onClick={cancelKeyboardMove}
              className="min-h-[32px] rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[12.5px] font-medium text-[var(--color-ink)] hover:bg-wash"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {notice ? (
        <Notice tone={notice.tone} className="mb-3">
          <span>{notice.text}</span>
          <span className="ml-2 inline-flex flex-wrap gap-2">
            {notice.viewDay ? (
              <button
                type="button"
                onClick={() =>
                  navigate({
                    day: String(notice.viewDay!.day),
                    ...(notice.viewDay!.stream ? { stream: notice.viewDay!.stream } : {}),
                    ...(isResourceMode ? {} : { batch: "all" }),
                  })
                }
                className="font-semibold underline underline-offset-2"
              >
                {notice.viewDay.label}
              </button>
            ) : null}
            {notice.undo ? <button type="button" disabled={pending} onClick={runUndo} className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"><Undo2 size={13} aria-hidden="true" />Undo</button> : null}
            <button type="button" onClick={() => setNotice(null)} className="underline underline-offset-2">Dismiss</button>
          </span>
        </Notice>
      ) : null}

      {selection.view === "week" ? children : (
        <>
          {!isResourceMode ? children : (
            <ResourcePrintDocument
              mode={rowMode as "teachers" | "rooms"}
              day={activeDay}
              termName={source.termName}
              generatedAt={source.generatedAt}
              filterSummary={resourceFilterSummary}
              dayBlockerCount={rowMode === "teachers" ? (teacherProjection?.dayBlockerCount ?? 0) : (roomProjection?.dayBlockerCount ?? 0)}
              rows={rowMode === "teachers" ? (filteredTeachers?.rows ?? []) : (filteredRooms?.rows ?? [])}
              institution={institution}
            />
          )}

          {dayNote ? <p className="no-print mb-3 text-[13px] text-ink-2">{dayNote}</p> : null}
          <div className={`no-print ${docked ? "grid grid-cols-[minmax(0,1fr)_350px] items-start gap-4" : ""}`}>
            <div className="min-w-0">
              {!isResourceMode ? (
                <>
                  <div className="hidden lg:block">
                    {dayView && dayView.groups.length ? dayView.groups.map((group, groupIndex) => (
                      <RoutineGrid
                        key={group.key}
                        group={group}
                        showLabel={dayView.groups.length > 1}
                        externals={groupIndex === 0 ? dayView.externals : null}
                        meetings={batchDayMeetings}
                        statusById={statusById}
                        showWarnings={showWarnings}
                        selectedId={selectedId}
                        related={related}
                        matches={matches}
                        fits={batchFits}
                        dragging={dragging}
                        dropTarget={dropTarget}
                        dropPreview={dropPreview}
                        canManage={canManageRoutine}
                        selectionMode={selectionMode}
                        selectedMeetingIds={selectedBulkIds}
                        onToggleSelect={toggleBulkSelect}
                        keyboardMoveMeetingId={keyboardMove?.meetingId ?? null}
                        keyboardMoveTargetKey={
                          keyboardMove && keyboardMove.targetDay === batchDay
                            ? `${keyboardMove.batchId}:${keyboardMove.targetStart}`
                            : null
                        }
                        keyboardMovePreview={keyboardMovePreview}
                        singleKeyEnabled={singleKeyEnabled}
                        onKeyboardMoveStart={startBatchKeyboardMove}
                        focusGridKey={`batch:${group.key}`}
                        registerFocusActive={registerGridFocus}
                        onSelect={(m, el) => { trigger.current = el; setKeyboardMove(null); setPanelFocus("heading"); setPanel({ kind: "edit", meetingId: m.id }); setTab("class"); }}
                        onAdd={(batchId, slot, el) => {
                          if (!canManageRoutine) return;
                          trigger.current = el;
                          setKeyboardMove(null);
                          setPanelFocus("heading");
                          const fitting = fitGroup && batchFits.has(`${batchId}:${slot.start}`) ? fitGroup.template.teachingGroupId : undefined;
                          setPanel({ kind: "new", day: batchDay, batchId, start: slot.start, end: slot.end, groupId: fitting });
                          setTab("class");
                        }}
                        onDragStart={(m) => setDragging(m)}
                        onDragEnd={() => { setDragging(null); setDropTarget(null); setDropPreview(null); }}
                        onDragOverCell={(batchId, slot) => {
                          const m = draggingRef.current;
                          if (!canManageRoutine || !m || !m.audiences.some((a) => a.batchId === batchId)) return false;
                          if (m.dayOfWeek === batchDay && m.startMinutes === slot.start) { setDropTarget(null); return false; }
                          const key = `${batchId}:${slot.start}`;
                          if (key !== dropTarget) { setDropTarget(key); setDropPreview(previewMove(m, batchDay, slot.start)); }
                          return true;
                        }}
                        onDrop={(batchId, slot) => {
                          const m = draggingRef.current;
                          if (canManageRoutine && m && m.audiences.some((a) => a.batchId === batchId)) move(m, batchDay, slot.start);
                          setDragging(null); setDropTarget(null); setDropPreview(null);
                        }}
                      />
                    )) : projection.availableBatches.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-[var(--color-line)] p-6 text-[13px] text-ink-2">
                        No {stream === "HSC" ? "HSC" : "Diploma"} batch is in this term yet.{" "}
                        <Link href="/batches" className="font-semibold text-[var(--color-pine)] underline underline-offset-2">Open batches</Link>
                      </p>
                    ) : (
                      <p className="rounded-lg border border-dashed border-[var(--color-line)] p-6 text-[13px] text-ink-2">
                        No periods are set for this term yet.{" "}
                        {canManageRoutine ? <Link href="/routine/periods" className="font-semibold text-[var(--color-pine)] underline underline-offset-2">Set up days and periods</Link> : null}
                      </p>
                    )}
                    <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-muted">
                      <span>Green edge: class</span>
                      <span>Gold edge: merged with other batches (stored once)</span>
                      <span>Clay edge and “Clash”: must be fixed</span>
                      {canManageRoutine ? <span>Drag a class to another time or day tab to move it</span> : null}
                      {canManageRoutine ? <Link href="/routine/periods" className="font-semibold text-[var(--color-pine)] underline underline-offset-2">Change days and periods</Link> : null}
                    </p>
                  </div>
                  <div className="lg:hidden">
                    {dayView ? (
                      <RoutineAgenda
                        day={dayView}
                        meetings={batchDayMeetings}
                        statusById={statusById}
                        showWarnings={showWarnings}
                        matches={matches}
                        canManage={canManageRoutine}
                        selectionMode={selectionMode}
                        selectedMeetingIds={selectedBulkIds}
                        onToggleSelect={toggleBulkSelect}
                        onSelect={(m, el) => { trigger.current = el; setPanel({ kind: "edit", meetingId: m.id }); setTab("class"); }}
                        onAdd={(batchId, el) => {
                          if (!canManageRoutine) return;
                          const slot = dayView.groups.find((group) => group.rows.some((row) => row.batch.id === batchId && !row.unplanned))?.slots[0];
                          if (!slot) return;
                          trigger.current = el;
                          setPanel({ kind: "new", day: batchDay, batchId, start: slot.start, end: slot.end });
                          setTab("class");
                        }}
                      />
                    ) : null}
                    {unplaced.length || dayIssues.some((i) => i.severity === "blocker") ? (
                      <button
                        type="button"
                        onClick={(event) => { trigger.current = event.currentTarget; setPanel(null); setTab("attention"); dialog.current?.showModal(); }}
                        className="mt-3 w-full rounded-md border border-[var(--color-line)] bg-sheet py-2.5 text-[13.5px] font-medium"
                      >
                        Needs attention
                      </button>
                    ) : null}
                  </div>
                </>
              ) : (
                <>
                  <div className="hidden lg:block">
                    <ResourceGrid
                      mode={rowMode as "teachers" | "rooms"}
                      day={activeDay}
                      axis={rowMode === "teachers" ? (teacherProjection?.axis ?? null) : (roomProjection?.axis ?? null)}
                      rows={rowMode === "teachers" ? (filteredTeachers?.rows ?? []) : (filteredRooms?.rows ?? [])}
                      commonBreaks={rowMode === "teachers" ? (teacherProjection?.commonBreaks ?? []) : (roomProjection?.commonBreaks ?? [])}
                      activePreset={rowMode === "teachers" ? (filteredTeachers?.activePreset ?? null) : (filteredRooms?.activePreset ?? null)}
                      showWarnings={showWarnings}
                      selectedId={selectedId}
                      related={related}
                      fits={resourceFits}
                      fitCourseCode={fitGroup?.template.courseCode ?? null}
                      fitGroupId={fitGroup?.template.teachingGroupId ?? null}
                      canManage={canManageRoutine}
                      selectionMode={selectionMode}
                      selectedMeetingIds={selectedBulkIds}
                      onToggleSelect={toggleBulkSelect}
                      singleKeyEnabled={singleKeyEnabled}
                      onKeyboardMoveResource={(m, el) => {
                        if (!canManageRoutine) return;
                        trigger.current = el;
                        setPanelFocus("move");
                        setPanel({ kind: "edit", meetingId: m.id });
                        setTab("class");
                      }}
                      focusGridKey={`resource:${rowMode}`}
                      registerFocusActive={registerGridFocus}
                      hasActiveFilters={rowMode === "teachers" ? teacherHasFilters : roomHasFilters}
                      onResetFilters={resetResourceFilters}
                      onSelect={(m, el) => { trigger.current = el; setPanelFocus("heading"); setPanel({ kind: "edit", meetingId: m.id }); setTab("class"); }}
                      onAddGap={(resourceId, start, end, el, presetGroupId) => {
                        if (!canManageRoutine) return;
                        trigger.current = el;
                        setPanelFocus("heading");
                        setPanel({
                          kind: "new",
                          day: activeDay,
                          start,
                          end,
                          ...(rowMode === "teachers" ? { presetTeacherId: resourceId } : { presetRoomId: resourceId }),
                          ...(presetGroupId != null ? { groupId: presetGroupId } : {}),
                        });
                        setTab("class");
                      }}
                      onDragStart={(m) => setDragging(m)}
                      onDragEnd={() => { setDragging(null); setDropTarget(null); setDropPreview(null); }}
                    />
                  </div>
                  <div className="lg:hidden">
                    <ResourceAgenda
                      mode={rowMode as "teachers" | "rooms"}
                      day={activeDay}
                      rows={rowMode === "teachers" ? (filteredTeachers?.rows ?? []) : (filteredRooms?.rows ?? [])}
                      presets={resourcePresets}
                      activePreset={rowMode === "teachers" ? (filteredTeachers?.activePreset ?? null) : (filteredRooms?.activePreset ?? null)}
                      showWarnings={showWarnings}
                      canManage={canManageRoutine}
                      selectionMode={selectionMode}
                      selectedMeetingIds={selectedBulkIds}
                      onToggleSelect={toggleBulkSelect}
                      hasActiveFilters={rowMode === "teachers" ? teacherHasFilters : roomHasFilters}
                      onResetFilters={resetResourceFilters}
                      onSelect={(m, el) => { trigger.current = el; setPanel({ kind: "edit", meetingId: m.id }); setTab("class"); }}
                      onAdd={(resourceId, start, end, el) => {
                        if (!canManageRoutine) return;
                        trigger.current = el;
                        setPanel({
                          kind: "new",
                          day: activeDay,
                          start,
                          end,
                          ...(rowMode === "teachers" ? { presetTeacherId: resourceId } : { presetRoomId: resourceId }),
                        });
                        setTab("class");
                      }}
                    />
                    {unplaced.length || dayIssues.some((i) => i.severity === "blocker") ? (
                      <button
                        type="button"
                        onClick={(event) => { trigger.current = event.currentTarget; setPanel(null); setTab("attention"); dialog.current?.showModal(); }}
                        className="mt-3 w-full rounded-md border border-[var(--color-line)] bg-sheet py-2.5 text-[13.5px] font-medium"
                      >
                        Needs attention
                      </button>
                    ) : null}
                  </div>
                </>
              )}
            </div>

            {docked ? (
              <aside
                aria-labelledby={headingId}
                className="sticky top-[72px] max-h-[calc(100vh-88px)] overflow-y-auto rounded-lg border border-[var(--color-line)] bg-sheet"
                onKeyDown={(event) => { if (event.key === "Escape" && panel) { event.preventDefault(); closePanel(); } }}
              >
                <div role="tablist" aria-label="Side panel" className="flex border-b border-[var(--color-line-soft)]">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "class" && !!panel}
                    disabled={!panel}
                    onClick={() => setTab("class")}
                    className={`flex-1 border-b-2 px-3 py-2.5 text-[13px] ${tab === "class" && panel ? "border-[var(--color-pine)] font-semibold" : "border-transparent text-ink-2"} disabled:text-muted`}
                  >
                    {panel?.kind === "new" ? "New class" : "Selected class"}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "attention" || !panel}
                    onClick={() => { setPanel(null); setTab("attention"); }}
                    className={`flex-1 border-b-2 px-3 py-2.5 text-[13px] ${tab === "attention" || !panel ? "border-[var(--color-pine)] font-semibold" : "border-transparent text-ink-2"}`}
                  >
                    Needs attention · {dayIssues.filter((i) => i.severity === "blocker").length + unplaced.length}
                  </button>
                </div>
                <div role="tabpanel">{panelBody}</div>
              </aside>
            ) : null}
          </div>
          {!docked ? (
            // React passes a nested confirmation dialog's cancel/close events up to here; only the drawer's own close the panel (BUG-27).
            <dialog
              ref={dialog}
              aria-labelledby={headingId}
              onCancel={(event) => { if (event.target !== dialog.current) return; event.preventDefault(); closePanel(); dialog.current?.close(); }}
              onClose={(event) => { if (event.target === dialog.current && panel) closePanel(); }}
              className="no-print m-0 ml-auto h-full max-h-none w-full max-w-[420px] border-0 border-l border-[var(--color-line)] bg-sheet p-0 text-[var(--color-ink)] shadow-2xl backdrop:bg-[rgba(16,29,22,0.35)] max-sm:max-w-none"
            >
              <div className="flex justify-end border-b border-[var(--color-line-soft)] px-2 py-1.5">
                <button type="button" onClick={() => { dialog.current?.close(); closePanel(); }} className="rounded px-2 py-1 text-[13px] font-medium">Close</button>
              </div>
              {panelBody}
            </dialog>
          ) : null}
          {bulkDialog ? (
            <BulkRoutineDialog
              key={JSON.stringify(bulkDialog)}
              mode={bulkDialog}
              meetings={source.meetings}
              meetingRevisions={meetingRevisions}
              batches={source.batches}
              teachers={teachers}
              rooms={rooms}
              coverageByGroup={coverageByGroup}
              context={context}
              onComplete={handleBulkComplete}
              onClose={closeBulkDialog}
            />
          ) : null}
          <ShortcutsDialog
            open={shortcutsOpen}
            canManageRoutine={canManageRoutine}
            singleKeyEnabled={singleKeyEnabled}
            onToggleSingleKey={(enabled) => {
              writeSingleKeyPreference(enabled);
              announce(enabled ? "Single-key shortcuts turned on." : "Single-key shortcuts turned off.");
            }}
            onClose={closeShortcuts}
          />
        </>
      )}
    </div>
  );
}

function fmtClock(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return `${((hours + 11) % 12) + 1}:${String(minutes % 60).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
}

function Segmented({ label, options, value, onSelect }: { label: string; options: Array<[string, string]>; value: string; onSelect: (value: string) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap rounded-[7px] border border-[var(--color-line)] bg-sheet p-0.5">
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onSelect(key)}
          className={`rounded-[5px] px-3 py-1.5 text-[13px] font-medium ${value === key ? "bg-[var(--color-ink)] text-white" : "text-ink-2 hover:bg-wash"}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** Print, CSV and the official package, for the page header. */
export function RoutineExportMenu({ selection, rowMode = "batches" }: { selection: RoutineSelection; rowMode?: BuilderRowMode }) {
  const query = new URLSearchParams({ stream: selection.stream, view: selection.view, day: String(selection.day), batch: selection.batchId ? String(selection.batchId) : "all" });
  return (
    <details className="relative">
      <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1 rounded-md border border-[var(--color-line)] bg-sheet px-3.5 text-[13.5px] font-medium">
        Print &amp; export <ChevronDown size={14} aria-hidden="true" />
      </summary>
      <div className="absolute right-0 z-30 mt-1 w-60 rounded-md border border-[var(--color-line)] bg-white p-1 text-[13px] shadow-[0_12px_28px_-18px_rgba(16,29,22,0.5)]">
        <button type="button" onClick={() => window.print()} className="block w-full rounded px-2.5 py-1.5 text-left hover:bg-wash">Print this view</button>
        <a href={`/routine/export?${query.toString()}`} className="block rounded px-2.5 py-1.5 hover:bg-wash">
          {rowMode === "batches" ? "Download CSV" : "Download routine CSV (batches)"}
        </a>
        <a href="/routine/official" className="block rounded px-2.5 py-1.5 hover:bg-wash">Official routine package</a>
      </div>
    </details>
  );
}
