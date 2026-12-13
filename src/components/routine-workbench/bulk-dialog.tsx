"use client";

import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Copy, MoveRight, X, XCircle } from "lucide-react";
import { useTermActions } from "@/components/term-write-context";
import type { ActionResult } from "@/lib/action-result";
import {
  formatAudienceShort,
  previewBulkMove,
  previewCopyPattern,
  selectCopyCandidates,
  type BulkMoveTarget,
  type BulkRowStatus,
  type CoverageSnapshot,
  type TimeMappingMode,
} from "@/lib/routine-bulk";
import type { RoutineBatch } from "@/lib/routine-projection";
import type { EngineContext, WorkbenchRoom, WorkbenchTeacher } from "@/lib/routine-workbench";
import type { MeetingView } from "@/lib/serialize";
import { DAY_NAMES, DAY_SHORT, fmtRange, fmtRangeShort } from "@/lib/time";
import { streamDays, type Stream } from "@/lib/time-grid";

export type BulkDialogMode =
  | { kind: "copy"; stream: Stream; day: number; batchId?: number }
  | { kind: "move"; meetingIds: number[]; activeDay: number; stream: Stream };

export interface BulkCompletion {
  message: string;
  targetDay?: number;
  targetStream?: Stream;
  undo?: () => Promise<ActionResult>;
}

const batchTag = (stream: string, label: string) => `${stream === "HSC" ? "HSC" : "DIP"}-${label}`;

function StatusBadge({ status }: { status: BulkRowStatus }) {
  if (status === "ready") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-pine-tint px-2 py-0.5 text-[11.5px] font-semibold text-[var(--color-pine)]">
        <CheckCircle2 size={12} aria-hidden="true" />Ready
      </span>
    );
  }
  if (status === "warning") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-gold-tint px-2 py-0.5 text-[11.5px] font-semibold text-gold-text">
        <AlertTriangle size={12} aria-hidden="true" />Check
      </span>
    );
  }
  if (status === "blocked") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--color-clay)]/35 bg-clay-tint px-2 py-0.5 text-[11.5px] font-semibold text-[#8e2813]">
        <XCircle size={12} aria-hidden="true" />Blocked
      </span>
    );
  }
  if (status === "unchanged") {
    return (
      <span className="inline-flex items-center rounded-full border border-[var(--color-line)] bg-wash px-2 py-0.5 text-[11.5px] font-semibold text-muted">
        Unchanged
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-[var(--color-line)] bg-wash px-2 py-0.5 text-[11.5px] font-semibold text-muted">
      Skipped
    </span>
  );
}

export function BulkRoutineDialog({
  mode,
  meetings,
  meetingRevisions,
  batches,
  teachers,
  rooms,
  coverageByGroup,
  context,
  onComplete,
  onClose,
}: {
  mode: BulkDialogMode;
  meetings: MeetingView[];
  meetingRevisions: Record<number, number>;
  batches: RoutineBatch[];
  teachers: WorkbenchTeacher[];
  rooms: WorkbenchRoom[];
  coverageByGroup: ReadonlyMap<number, CoverageSnapshot>;
  context: EngineContext;
  onComplete: (result: BulkCompletion) => void;
  onClose: () => void;
}) {
  const { copyRoutinePatternAction, bulkMoveMeetingsAction, undoCopiedMeetingsAction } = useTermActions();
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  const [pending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<{ message: string; stale: boolean } | null>(null);

  // --- Copy state ---
  const [copyStream, setCopyStream] = useState<Stream>(mode.stream);
  const streamDaysList = useMemo(() => streamDays(context.grid, copyStream), [context.grid, copyStream]);
  const [copySourceDay, setCopySourceDay] = useState<number>(() => {
    const valid = streamDays(context.grid, mode.stream);
    return valid.includes(mode.kind === "copy" ? mode.day : mode.activeDay)
      ? (mode.kind === "copy" ? mode.day : mode.activeDay)
      : (valid[0] ?? 0);
  });
  const [copyTargetDay, setCopyTargetDay] = useState<number>(() => {
    const valid = streamDays(context.grid, mode.stream);
    const src = valid.includes(mode.kind === "copy" ? mode.day : mode.activeDay)
      ? (mode.kind === "copy" ? mode.day : mode.activeDay)
      : (valid[0] ?? 0);
    const idx = valid.indexOf(src);
    return valid.length > 1 ? valid[(idx + 1) % valid.length] : src;
  });
  const [copyBatchId, setCopyBatchId] = useState<number | "all">(
    mode.kind === "copy" && mode.batchId != null ? mode.batchId : "all",
  );
  const [copyMapping, setCopyMapping] = useState<TimeMappingMode>("period_position");

  const streamBatches = useMemo(
    () =>
      batches
        .filter((b) => b.stream === copyStream)
        .sort((a, b) => b.sortOrder - a.sortOrder || a.label.localeCompare(b.label)),
    [batches, copyStream],
  );

  const copyCandidates = useMemo(
    () =>
      mode.kind === "copy"
        ? selectCopyCandidates({
            meetings,
            stream: copyStream,
            sourceDay: copySourceDay,
            batchId: copyBatchId === "all" ? null : copyBatchId,
            coverageByGroup,
          })
        : [],
    [mode.kind, meetings, copyStream, copySourceDay, copyBatchId, coverageByGroup],
  );

  // Track explicit user checkbox overrides keyed by scope so changing source day / scope resets cleanly to D-3 defaults.
  const copyScopeKey = `${copyStream}:${copySourceDay}:${copyBatchId}`;
  const [copyOverrides, setCopyOverrides] = useState<{ scopeKey: string; selected: Set<number> } | null>(null);
  const copySelectedIds = useMemo(() => {
    if (copyOverrides && copyOverrides.scopeKey === copyScopeKey) return copyOverrides.selected;
    return new Set(copyCandidates.filter((c) => c.defaultSelected).map((c) => c.meeting.id));
  }, [copyOverrides, copyScopeKey, copyCandidates]);

  const copyPreview = useMemo(() => {
    if (mode.kind !== "copy") return null;
    return previewCopyPattern({
      sourceDay: copySourceDay,
      targetDay: copyTargetDay,
      stream: copyStream,
      candidates: copyCandidates,
      selectedIds: copySelectedIds,
      mappingMode: copyMapping,
      teachers,
      rooms,
      coverageByGroup,
      context,
    });
  }, [mode.kind, copySourceDay, copyTargetDay, copyStream, copyCandidates, copySelectedIds, copyMapping, teachers, rooms, coverageByGroup, context]);

  // --- Move state ---
  const moveDaysAvailable = useMemo(() => {
    const set = new Set<number>([
      ...streamDays(context.grid, "HSC"),
      ...streamDays(context.grid, "DIPLOMA"),
    ]);
    return [0, 1, 2, 3, 4, 5, 6].filter((d) => set.has(d));
  }, [context.grid]);

  const [moveKind, setMoveKind] = useState<"day" | "period_step" | "minutes">("day");
  const [moveTargetDay, setMoveTargetDay] = useState<number>(() => {
    const src = mode.kind === "move" ? mode.activeDay : 0;
    const streamValid = streamDays(context.grid, mode.stream);
    const other = streamValid.find((d) => d !== src) ?? moveDaysAvailable.find((d) => d !== src);
    return other ?? src;
  });
  const [moveMapping, setMoveMapping] = useState<TimeMappingMode>("period_position");
  const [periodDelta, setPeriodDelta] = useState<number>(1);
  const [minuteDelta, setMinuteDelta] = useState<string>("60");
  const [moveIncludedIds, setMoveIncludedIds] = useState<Set<number>>(
    () => new Set(mode.kind === "move" ? mode.meetingIds : []),
  );

  const moveTarget: BulkMoveTarget = useMemo(() => {
    if (moveKind === "day") return { kind: "day", targetDay: moveTargetDay, mappingMode: moveMapping };
    if (moveKind === "period_step") return { kind: "period_step", delta: periodDelta };
    const parsed = Number(minuteDelta.trim());
    return { kind: "minutes", delta: Number.isInteger(parsed) ? parsed : 0 };
  }, [moveKind, moveTargetDay, moveMapping, periodDelta, minuteDelta]);

  const movePreview = useMemo(() => {
    if (mode.kind !== "move") return null;
    return previewBulkMove({
      meetings,
      selectedIds: mode.meetingIds,
      includedIds: moveIncludedIds,
      target: moveTarget,
      rooms,
      context,
    });
  }, [mode, meetings, moveIncludedIds, moveTarget, rooms, context]);

  // Open native modal <dialog> on mount so Esc and focus trapping behave consistently.
  useEffect(() => {
    const el = dialogRef.current;
    if (el && !el.open) el.showModal();
    return () => {
      if (el?.open) el.close();
    };
  }, []);

  // Move focus onto the server error alert when a refusal arrives (AC-08).
  useEffect(() => {
    if (serverError) {
      requestAnimationFrame(() => alertRef.current?.focus());
    }
  }, [serverError]);

  function handleStreamChange(next: Stream) {
    setServerError(null);
    setCopyStream(next);
    setCopyBatchId("all");
    const valid = streamDays(context.grid, next);
    const nextSrc = valid[0] ?? 0;
    const nextTgt = valid.length > 1 ? valid[1] : nextSrc;
    setCopySourceDay(nextSrc);
    setCopyTargetDay(nextTgt);
    setCopyOverrides(null);
  }

  function handleSourceDayChange(nextSrc: number) {
    setServerError(null);
    setCopySourceDay(nextSrc);
    if (copyTargetDay === nextSrc) {
      const other = streamDaysList.find((d) => d !== nextSrc);
      if (other != null) setCopyTargetDay(other);
    }
    setCopyOverrides(null);
  }

  function toggleCopyRow(meetingId: number) {
    setServerError(null);
    const next = new Set(copySelectedIds);
    if (next.has(meetingId)) next.delete(meetingId);
    else next.add(meetingId);
    setCopyOverrides({ scopeKey: copyScopeKey, selected: next });
  }

  function excludeBlockedCopy() {
    if (!copyPreview) return;
    setServerError(null);
    const blocked = new Set(copyPreview.rows.filter((r) => r.status === "blocked").map((r) => r.sourceMeetingId));
    const next = new Set([...copySelectedIds].filter((id) => !blocked.has(id)));
    setCopyOverrides({ scopeKey: copyScopeKey, selected: next });
  }

  function toggleMoveRow(meetingId: number) {
    setServerError(null);
    setMoveIncludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(meetingId)) next.delete(meetingId);
      else next.add(meetingId);
      return next;
    });
  }

  function excludeBlockedMove() {
    if (!movePreview) return;
    setServerError(null);
    const blocked = new Set(movePreview.rows.filter((r) => r.status === "blocked").map((r) => r.meetingId));
    setMoveIncludedIds((prev) => new Set([...prev].filter((id) => !blocked.has(id))));
  }

  function submitCopy() {
    if (!copyPreview || !copyPreview.canApply) return;
    setServerError(null);
    const scopeLabel =
      copyBatchId === "all"
        ? `All ${copyStream === "HSC" ? "HSC" : "Diploma"} batches`
        : (() => {
            const b = streamBatches.find((x) => x.id === copyBatchId);
            return b ? batchTag(b.stream, b.label) : copyStream;
          })();
    const items = copyPreview.operations.map((op) => ({
      sourceMeetingId: op.sourceMeetingId,
      expectedRevision: meetingRevisions[op.sourceMeetingId] ?? 1,
      dayOfWeek: op.dayOfWeek,
      startMinutes: op.startMinutes,
      endMinutes: op.endMinutes,
    }));

    startTransition(async () => {
      const res = await copyRoutinePatternAction({
        sourceDay: copySourceDay,
        targetDay: copyTargetDay,
        scopeLabel,
        items,
      });
      if (res.ok) {
        const created = res.created ?? [];
        onComplete({
          message: res.message,
          targetDay: copyTargetDay,
          targetStream: copyStream,
          undo: created.length
            ? () =>
                undoCopiedMeetingsAction({
                  items: created.map((c) => ({ meetingId: c.meetingId, expectedRevision: c.revision })),
                })
            : undefined,
        });
      } else {
        const isStale = res.outcome?.kind === "stale";
        setServerError({ message: res.message, stale: isStale });
        if (isStale || res.outcome?.kind === "conflict") router.refresh();
      }
    });
  }

  function submitMove() {
    if (!movePreview || !movePreview.canApply) return;
    setServerError(null);
    const meetingById = new Map(meetings.map((m) => [m.id, m]));
    const items = movePreview.operations.map((op) => ({
      meetingId: op.meetingId,
      expectedRevision: meetingRevisions[op.meetingId] ?? 1,
      dayOfWeek: op.dayOfWeek,
      startMinutes: op.startMinutes,
      endMinutes: op.endMinutes,
    }));
    const undoItems = items
      .map((item) => {
        const prev = meetingById.get(item.meetingId);
        if (!prev) return null;
        return {
          meetingId: item.meetingId,
          expectedRevision: item.expectedRevision + 1,
          dayOfWeek: prev.dayOfWeek,
          startMinutes: prev.startMinutes,
          endMinutes: prev.endMinutes,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const targetDays = [...new Set(items.map((i) => i.dayOfWeek))];
    const commonTargetDay = targetDays.length === 1 && mode.kind === "move" && targetDays[0] !== mode.activeDay
      ? targetDays[0]
      : undefined;

    startTransition(async () => {
      const res = await bulkMoveMeetingsAction({ items, intent: "move" });
      if (res.ok) {
        onComplete({
          message: res.message,
          targetDay: commonTargetDay,
          undo: undoItems.length === items.length
            ? () => bulkMoveMeetingsAction({ items: undoItems, intent: "undo" })
            : undefined,
        });
      } else {
        const isStale = res.outcome?.kind === "stale";
        setServerError({ message: res.message, stale: isStale });
        if (isStale || res.outcome?.kind === "conflict") router.refresh();
      }
    });
  }

  const isCopy = mode.kind === "copy";
  const targetDayOptions = streamDaysList.filter((d) => d !== copySourceDay);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (event.target !== dialogRef.current) return;
        event.preventDefault();
        onClose();
      }}
      onClose={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
      className="no-print m-auto flex max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-[56rem] flex-col overflow-hidden rounded-lg border border-[var(--color-line)] bg-sheet p-0 text-[var(--color-ink)] shadow-2xl backdrop:bg-[rgba(16,29,22,0.4)] max-sm:m-0 max-sm:h-full max-sm:max-h-none max-sm:w-full max-sm:max-w-none max-sm:rounded-none max-sm:border-0"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-[var(--color-line-soft)] bg-wash px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h2 id={titleId} className="font-display flex items-center gap-2 text-[18px] font-semibold leading-snug">
            {isCopy ? <Copy size={17} aria-hidden="true" className="shrink-0 text-[var(--color-pine)]" /> : <MoveRight size={17} aria-hidden="true" className="shrink-0 text-[var(--color-pine)]" />}
            {isCopy ? "Copy classes to another day" : `Move ${mode.meetingIds.length} selected class${mode.meetingIds.length === 1 ? "" : "es"}`}
          </h2>
          <p className="mt-0.5 text-[12.5px] text-muted">
            {isCopy
              ? "Review mapped times, weekly requirements and conflicts before adding to the working draft."
              : "All checked classes validate together in one atomic move (chained shifts supported)."}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close dialog"
          className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-md border border-[var(--color-line)] bg-sheet px-2.5 text-[13px] font-medium text-ink-2 hover:bg-white"
        >
          <X size={14} aria-hidden="true" />Close
        </button>
      </div>

      {/* Scrollable body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5 sm:px-5">
        {isCopy ? (
          <>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              <label className="block text-[12.5px] font-medium text-ink-2">
                Stream
                <select
                  value={copyStream}
                  onChange={(e) => handleStreamChange(e.target.value as Stream)}
                  className="mt-1 block min-h-[36px] w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] text-[var(--color-ink)]"
                >
                  <option value="HSC">HSC</option>
                  <option value="DIPLOMA">Diploma</option>
                </select>
              </label>

              <label className="block text-[12.5px] font-medium text-ink-2">
                Scope
                <select
                  value={copyBatchId}
                  onChange={(e) => {
                    setServerError(null);
                    setCopyBatchId(e.target.value === "all" ? "all" : Number(e.target.value));
                    setCopyOverrides(null);
                  }}
                  className="mt-1 block min-h-[36px] w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] text-[var(--color-ink)]"
                >
                  <option value="all">All {copyStream === "HSC" ? "HSC" : "Diploma"} batches</option>
                  {streamBatches.map((b) => (
                    <option key={b.id} value={b.id}>{batchTag(b.stream, b.label)}</option>
                  ))}
                </select>
              </label>

              <label className="block text-[12.5px] font-medium text-ink-2">
                From day
                <select
                  value={copySourceDay}
                  onChange={(e) => handleSourceDayChange(Number(e.target.value))}
                  className="mt-1 block min-h-[36px] w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] text-[var(--color-ink)]"
                >
                  {streamDaysList.map((d) => (
                    <option key={d} value={d}>{DAY_NAMES[d]}</option>
                  ))}
                </select>
              </label>

              <label className="block text-[12.5px] font-medium text-ink-2">
                To day
                <select
                  value={copyTargetDay}
                  disabled={targetDayOptions.length === 0}
                  onChange={(e) => { setServerError(null); setCopyTargetDay(Number(e.target.value)); }}
                  className="mt-1 block min-h-[36px] w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] text-[var(--color-ink)] disabled:bg-wash"
                >
                  {targetDayOptions.length === 0 ? (
                    <option value={copySourceDay}>No other teaching day</option>
                  ) : (
                    targetDayOptions.map((d) => (
                      <option key={d} value={d}>{DAY_NAMES[d]}</option>
                    ))
                  )}
                </select>
              </label>

              <label className="block text-[12.5px] font-medium text-ink-2">
                Times
                <select
                  value={copyMapping}
                  onChange={(e) => { setServerError(null); setCopyMapping(e.target.value as TimeMappingMode); }}
                  className="mt-1 block min-h-[36px] w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] text-[var(--color-ink)]"
                >
                  <option value="period_position">Match period position</option>
                  <option value="exact_time">Keep exact clock times</option>
                </select>
              </label>
            </div>

            {serverError ? (
              <div
                ref={alertRef}
                role="alert"
                tabIndex={-1}
                className="mt-3 rounded-md border border-[var(--color-clay)] border-l-4 bg-clay-tint px-3.5 py-2.5 text-[13px]"
              >
                <p className="font-semibold text-[#8e2813]">
                  {serverError.stale ? "Nothing was copied: a class changed first." : "Copy rejected."}
                </p>
                <p className="mt-0.5 text-[var(--color-ink)]">{serverError.message}</p>
              </div>
            ) : null}

            {copyPreview && copyPreview.rows.length === 0 ? (
              <div className="mt-4 rounded-md border border-dashed border-[var(--color-line)] bg-wash p-5 text-[13px] text-ink-2">
                No classes are scheduled for {copyBatchId === "all" ? (copyStream === "HSC" ? "HSC" : "Diploma") : "this batch"} on {DAY_NAMES[copySourceDay]}.
              </div>
            ) : copyPreview ? (
              <>
                <div role="status" className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-[var(--color-line)] bg-wash px-3 py-2 text-[12.5px]">
                  <span className="rounded-full bg-pine-tint px-2 py-0.5 font-semibold text-[var(--color-pine)]">Ready: {copyPreview.summary.ready}</span>
                  {copyPreview.summary.warning > 0 ? (
                    <span className="rounded-full bg-gold-tint px-2 py-0.5 font-semibold text-gold-text">Check: {copyPreview.summary.warning}</span>
                  ) : null}
                  <span className={`rounded-full px-2 py-0.5 font-semibold ${copyPreview.summary.blocked > 0 ? "border border-[var(--color-clay)]/35 bg-clay-tint text-[#8e2813]" : "bg-white text-muted"}`}>
                    Blocked: {copyPreview.summary.blocked}
                  </span>
                  <span className="rounded-full border border-[var(--color-line)] bg-white px-2 py-0.5 font-medium text-muted">
                    Skipped: {copyPreview.summary.skipped}
                  </span>
                  <span className="flex-1" />
                  {copyPreview.summary.blocked > 0 ? (
                    <button
                      type="button"
                      onClick={excludeBlockedCopy}
                      className="min-h-[30px] rounded-md border border-[var(--color-clay)]/50 bg-white px-2.5 text-[12.5px] font-semibold text-[var(--color-clay)] hover:bg-clay-tint"
                    >
                      Exclude blocked ({copyPreview.summary.blocked})
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setServerError(null);
                      setCopyOverrides({ scopeKey: copyScopeKey, selected: new Set(copyCandidates.map((c) => c.meeting.id)) });
                    }}
                    className="min-h-[30px] rounded border border-[var(--color-line)] bg-white px-2 text-[12px] font-medium text-ink-2 hover:bg-wash"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setServerError(null);
                      setCopyOverrides({ scopeKey: copyScopeKey, selected: new Set() });
                    }}
                    className="min-h-[30px] rounded border border-[var(--color-line)] bg-white px-2 text-[12px] font-medium text-ink-2 hover:bg-wash"
                  >
                    Select none
                  </button>
                </div>

                {copyPreview.limitError ? (
                  <p role="alert" className="mt-2 text-[13px] font-medium text-[var(--color-clay)]">{copyPreview.limitError}</p>
                ) : null}

                {/* Desktop preview table */}
                <div className="mt-3 hidden overflow-x-auto rounded-md border border-[var(--color-line)] sm:block">
                  <table className="w-full border-collapse text-[12.5px]">
                    <thead>
                      <tr className="border-b border-[var(--color-line)] bg-wash text-left text-[12px] text-ink-2">
                        <th scope="col" className="w-10 px-2.5 py-2">Use</th>
                        <th scope="col" className="px-2.5 py-2">Class &amp; audience</th>
                        <th scope="col" className="px-2.5 py-2">Target schedule</th>
                        <th scope="col" className="px-2.5 py-2">Validation &amp; coverage</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-line-soft)] bg-white">
                      {copyPreview.rows.map((row) => (
                        <tr
                          key={row.sourceMeetingId}
                          className={
                            row.status === "blocked"
                              ? "bg-[#fff9f7]"
                              : row.status === "skipped"
                                ? "bg-wash/75"
                                : ""
                          }
                        >
                          <td className="px-2.5 py-2.5 align-top">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={() => toggleCopyRow(row.sourceMeetingId)}
                              aria-label={`Include ${row.meeting.courseCode} (${formatAudienceShort(row.meeting)})`}
                              className="mt-0.5 h-4 w-4 accent-[var(--color-pine)]"
                            />
                          </td>
                          <td className="px-2.5 py-2 align-top">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-semibold">{row.meeting.courseCode}</span>
                              <span className="text-ink-2">{formatAudienceShort(row.meeting)}</span>
                              {row.isMerged ? (
                                <span className="rounded border border-[var(--color-gold)]/60 bg-gold-tint px-1.5 text-[11px] font-semibold text-gold-text">
                                  Merged
                                </span>
                              ) : null}
                            </div>
                            <div className="mt-0.5 font-mono text-[11.5px] text-muted">
                              {row.meeting.teachers.map((t) => t.shortCode).join(" + ") || "No teacher"} · {row.meeting.rooms.map((r) => r.code).join(" / ") || "No room"}
                            </div>
                          </td>
                          <td className="px-2.5 py-2 align-top">
                            {row.targetStart != null && row.targetEnd != null ? (
                              <div className="font-mono font-medium">
                                {DAY_SHORT[row.targetDay]} {fmtRangeShort(row.targetStart, row.targetEnd)}
                              </div>
                            ) : (
                              <div className="font-medium text-[var(--color-clay)]">Unmapped</div>
                            )}
                            <div className="mt-0.5 text-[11.5px] text-muted">{row.mappingNote}</div>
                          </td>
                          <td className="px-2.5 py-2 align-top">
                            <StatusBadge status={row.status} />
                            {row.coverageNote ? (
                              <p className="mt-1 text-[11.5px] text-muted">{row.coverageNote}</p>
                            ) : null}
                            {row.blockers.map((b, idx) => (
                              <p key={`b-${idx}`} className="mt-1 text-[11.5px] text-[var(--color-clay)]">
                                <span className="font-semibold">{b.title}:</span> {b.detail}
                              </p>
                            ))}
                            {row.warnings.map((w, idx) => (
                              <p key={`w-${idx}`} className="mt-1 text-[11.5px] text-gold-text">
                                <span className="font-semibold">{w.title}:</span> {w.detail}
                              </p>
                            ))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile stacked preview cards (< 640px, 0 px overflow at 390/320 px) */}
                <div className="mt-3 space-y-2 sm:hidden">
                  {copyPreview.rows.map((row) => (
                    <div
                      key={row.sourceMeetingId}
                      className={`rounded-md border border-l-[3px] border-[var(--color-line)] p-2.5 text-[12.5px] ${
                        row.status === "blocked"
                          ? "border-l-[var(--color-clay)] bg-[#fff9f7]"
                          : row.status === "skipped"
                            ? "border-l-[var(--color-muted)] bg-wash/75"
                            : row.status === "warning"
                              ? "border-l-[var(--color-gold)] bg-white"
                              : "border-l-[var(--color-pine)] bg-white"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex min-w-0 items-center gap-2 font-mono font-semibold">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={() => toggleCopyRow(row.sourceMeetingId)}
                            className="h-4 w-4 shrink-0 accent-[var(--color-pine)]"
                          />
                          <span className="truncate">{row.meeting.courseCode}</span>
                        </label>
                        <StatusBadge status={row.status} />
                      </div>
                      <p className="mt-1 break-words text-[12px] text-ink-2">
                        {formatAudienceShort(row.meeting)}
                        {row.isMerged ? " · Merged" : ""}
                      </p>
                      <p className="mt-0.5 break-words font-mono text-[11.5px] text-muted">
                        {row.targetStart != null && row.targetEnd != null
                          ? `${DAY_SHORT[row.targetDay]} ${fmtRangeShort(row.targetStart, row.targetEnd)}`
                          : "Unmapped"}{" "}
                        · {row.meeting.teachers.map((t) => t.shortCode).join("+") || "No teacher"} · {row.meeting.rooms.map((r) => r.code).join("/") || "No room"}
                      </p>
                      <p className="mt-0.5 break-words text-[11.5px] text-muted">{row.mappingNote}</p>
                      {row.coverageNote ? <p className="mt-0.5 break-words text-[11.5px] text-muted">{row.coverageNote}</p> : null}
                      {row.blockers.map((b, idx) => (
                        <p key={`mb-${idx}`} className="mt-1 break-words text-[11.5px] text-[var(--color-clay)]">
                          <span className="font-semibold">{b.title}:</span> {b.detail}
                        </p>
                      ))}
                      {row.warnings.map((w, idx) => (
                        <p key={`mw-${idx}`} className="mt-1 break-words text-[11.5px] text-gold-text">
                          <span className="font-semibold">{w.title}:</span> {w.detail}
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </>
        ) : (
          /* MOVE MODE */
          <>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <label className="block text-[12.5px] font-medium text-ink-2">
                Move action
                <select
                  value={moveKind}
                  onChange={(e) => { setServerError(null); setMoveKind(e.target.value as "day" | "period_step" | "minutes"); }}
                  className="mt-1 block min-h-[36px] w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] text-[var(--color-ink)]"
                >
                  <option value="day">Move to another day</option>
                  <option value="period_step">Shift by periods (same day)</option>
                  <option value="minutes">Shift by minutes (same day)</option>
                </select>
              </label>

              {moveKind === "day" ? (
                <>
                  <label className="block text-[12.5px] font-medium text-ink-2">
                    Target day
                    <select
                      value={moveTargetDay}
                      onChange={(e) => { setServerError(null); setMoveTargetDay(Number(e.target.value)); }}
                      className="mt-1 block min-h-[36px] w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] text-[var(--color-ink)]"
                    >
                      {moveDaysAvailable.map((d) => (
                        <option key={d} value={d}>{DAY_NAMES[d]}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-[12.5px] font-medium text-ink-2">
                    Times
                    <select
                      value={moveMapping}
                      onChange={(e) => { setServerError(null); setMoveMapping(e.target.value as TimeMappingMode); }}
                      className="mt-1 block min-h-[36px] w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] text-[var(--color-ink)]"
                    >
                      <option value="period_position">Match period position</option>
                      <option value="exact_time">Keep exact clock times</option>
                    </select>
                  </label>
                </>
              ) : moveKind === "period_step" ? (
                <label className="block text-[12.5px] font-medium text-ink-2 sm:col-span-2">
                  Period shift
                  <select
                    value={periodDelta}
                    onChange={(e) => { setServerError(null); setPeriodDelta(Number(e.target.value)); }}
                    className="mt-1 block min-h-[36px] w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] text-[var(--color-ink)]"
                  >
                    <option value={-2}>-2 periods (earlier)</option>
                    <option value={-1}>-1 period (earlier)</option>
                    <option value={1}>+1 period (later)</option>
                    <option value={2}>+2 periods (later)</option>
                  </select>
                </label>
              ) : (
                <div className="sm:col-span-2">
                  <label className="block text-[12.5px] font-medium text-ink-2">
                    Minutes shift (negative = earlier, positive = later)
                    <input
                      type="number"
                      step={5}
                      value={minuteDelta}
                      onChange={(e) => { setServerError(null); setMinuteDelta(e.target.value); }}
                      className="mt-1 block min-h-[36px] w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 font-mono text-[13px] text-[var(--color-ink)]"
                    />
                  </label>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {[-60, -30, 30, 60, 75].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => { setServerError(null); setMinuteDelta(String(preset)); }}
                        className="rounded border border-[var(--color-line)] bg-wash px-2 py-0.5 font-mono text-[11.5px] font-medium text-ink-2 hover:bg-pine-tint"
                      >
                        {preset > 0 ? `+${preset}` : preset} min
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {serverError ? (
              <div
                ref={alertRef}
                role="alert"
                tabIndex={-1}
                className="mt-3 rounded-md border border-[var(--color-clay)] border-l-4 bg-clay-tint px-3.5 py-2.5 text-[13px]"
              >
                <p className="font-semibold text-[#8e2813]">
                  {serverError.stale ? "Nothing was moved: a class changed first." : "Move rejected."}
                </p>
                <p className="mt-0.5 text-[var(--color-ink)]">{serverError.message}</p>
              </div>
            ) : null}

            {movePreview ? (
              <>
                <div role="status" className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-[var(--color-line)] bg-wash px-3 py-2 text-[12.5px]">
                  <span className="rounded-full bg-pine-tint px-2 py-0.5 font-semibold text-[var(--color-pine)]">Ready: {movePreview.summary.ready}</span>
                  {movePreview.summary.warning > 0 ? (
                    <span className="rounded-full bg-gold-tint px-2 py-0.5 font-semibold text-gold-text">Check: {movePreview.summary.warning}</span>
                  ) : null}
                  <span className={`rounded-full px-2 py-0.5 font-semibold ${movePreview.summary.blocked > 0 ? "border border-[var(--color-clay)]/35 bg-clay-tint text-[#8e2813]" : "bg-white text-muted"}`}>
                    Blocked: {movePreview.summary.blocked}
                  </span>
                  {movePreview.summary.unchanged > 0 ? (
                    <span className="rounded-full border border-[var(--color-line)] bg-white px-2 py-0.5 font-medium text-muted">
                      Unchanged: {movePreview.summary.unchanged}
                    </span>
                  ) : null}
                  {movePreview.summary.skipped > 0 ? (
                    <span className="rounded-full border border-[var(--color-line)] bg-white px-2 py-0.5 font-medium text-muted">
                      Skipped: {movePreview.summary.skipped}
                    </span>
                  ) : null}
                  <span className="flex-1" />
                  {movePreview.summary.blocked > 0 ? (
                    <button
                      type="button"
                      onClick={excludeBlockedMove}
                      className="min-h-[30px] rounded-md border border-[var(--color-clay)]/50 bg-white px-2.5 text-[12.5px] font-semibold text-[var(--color-clay)] hover:bg-clay-tint"
                    >
                      Exclude blocked ({movePreview.summary.blocked})
                    </button>
                  ) : null}
                </div>

                {movePreview.limitError ? (
                  <p role="alert" className="mt-2 text-[13px] font-medium text-[var(--color-clay)]">{movePreview.limitError}</p>
                ) : null}

                {/* Desktop move preview table */}
                <div className="mt-3 hidden overflow-x-auto rounded-md border border-[var(--color-line)] sm:block">
                  <table className="w-full border-collapse text-[12.5px]">
                    <thead>
                      <tr className="border-b border-[var(--color-line)] bg-wash text-left text-[12px] text-ink-2">
                        <th scope="col" className="w-10 px-2.5 py-2">Move</th>
                        <th scope="col" className="px-2.5 py-2">Class &amp; audience</th>
                        <th scope="col" className="px-2.5 py-2">Schedule change</th>
                        <th scope="col" className="px-2.5 py-2">Validation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-line-soft)] bg-white">
                      {movePreview.rows.map((row) => (
                        <tr
                          key={row.meetingId}
                          className={
                            row.status === "blocked"
                              ? "bg-[#fff9f7]"
                              : row.status === "skipped"
                                ? "bg-wash/75"
                                : ""
                          }
                        >
                          <td className="px-2.5 py-2.5 align-top">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={() => toggleMoveRow(row.meetingId)}
                              aria-label={`Move ${row.meeting.courseCode} (${formatAudienceShort(row.meeting)})`}
                              className="mt-0.5 h-4 w-4 accent-[var(--color-pine)]"
                            />
                          </td>
                          <td className="px-2.5 py-2 align-top">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-semibold">{row.meeting.courseCode}</span>
                              <span className="text-ink-2">{formatAudienceShort(row.meeting)}</span>
                              {row.isMerged ? (
                                <span className="rounded border border-[var(--color-gold)]/60 bg-gold-tint px-1.5 text-[11px] font-semibold text-gold-text">
                                  Merged
                                </span>
                              ) : null}
                            </div>
                            <div className="mt-0.5 font-mono text-[11.5px] text-muted">
                              {row.meeting.teachers.map((t) => t.shortCode).join(" + ") || "No teacher"} · {row.meeting.rooms.map((r) => r.code).join(" / ") || "No room"}
                            </div>
                          </td>
                          <td className="px-2.5 py-2 align-top">
                            <div className="font-mono text-[12px]">
                              <span className="text-muted">
                                {DAY_SHORT[row.meeting.dayOfWeek]} {fmtRangeShort(row.meeting.startMinutes, row.meeting.endMinutes)}
                              </span>
                              {" → "}
                              {row.targetStart != null && row.targetEnd != null ? (
                                <span className="font-semibold text-[var(--color-ink)]">
                                  {DAY_SHORT[row.targetDay]} {fmtRangeShort(row.targetStart, row.targetEnd)}
                                </span>
                              ) : (
                                <span className="font-semibold text-[var(--color-clay)]">Unmapped</span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11.5px] text-muted">{row.mappingNote}</div>
                          </td>
                          <td className="px-2.5 py-2 align-top">
                            <StatusBadge status={row.status} />
                            {row.blockers.map((b, idx) => (
                              <p key={`b-${idx}`} className="mt-1 text-[11.5px] text-[var(--color-clay)]">
                                <span className="font-semibold">{b.title}:</span> {b.detail}
                              </p>
                            ))}
                            {row.warnings.map((w, idx) => (
                              <p key={`w-${idx}`} className="mt-1 text-[11.5px] text-gold-text">
                                <span className="font-semibold">{w.title}:</span> {w.detail}
                              </p>
                            ))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile stacked move cards (< 640px) */}
                <div className="mt-3 space-y-2 sm:hidden">
                  {movePreview.rows.map((row) => (
                    <div
                      key={row.meetingId}
                      className={`rounded-md border border-l-[3px] border-[var(--color-line)] p-2.5 text-[12.5px] ${
                        row.status === "blocked"
                          ? "border-l-[var(--color-clay)] bg-[#fff9f7]"
                          : row.status === "skipped"
                            ? "border-l-[var(--color-muted)] bg-wash/75"
                            : row.status === "warning"
                              ? "border-l-[var(--color-gold)] bg-white"
                              : "border-l-[var(--color-pine)] bg-white"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex min-w-0 items-center gap-2 font-mono font-semibold">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={() => toggleMoveRow(row.meetingId)}
                            className="h-4 w-4 shrink-0 accent-[var(--color-pine)]"
                          />
                          <span className="truncate">{row.meeting.courseCode}</span>
                        </label>
                        <StatusBadge status={row.status} />
                      </div>
                      <p className="mt-1 break-words text-[12px] text-ink-2">
                        {formatAudienceShort(row.meeting)}
                        {row.isMerged ? " · Merged" : ""}
                      </p>
                      <p className="mt-0.5 break-words font-mono text-[11.5px] text-muted">
                        {DAY_SHORT[row.meeting.dayOfWeek]} {fmtRange(row.meeting.startMinutes, row.meeting.endMinutes)} →{" "}
                        {row.targetStart != null && row.targetEnd != null
                          ? `${DAY_SHORT[row.targetDay]} ${fmtRange(row.targetStart, row.targetEnd)}`
                          : "Unmapped"}
                      </p>
                      <p className="mt-0.5 break-words text-[11.5px] text-muted">{row.mappingNote}</p>
                      {row.blockers.map((b, idx) => (
                        <p key={`mb-${idx}`} className="mt-1 break-words text-[11.5px] text-[var(--color-clay)]">
                          <span className="font-semibold">{b.title}:</span> {b.detail}
                        </p>
                      ))}
                      {row.warnings.map((w, idx) => (
                        <p key={`mw-${idx}`} className="mt-1 break-words text-[11.5px] text-gold-text">
                          <span className="font-semibold">{w.title}:</span> {w.detail}
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </>
        )}
      </div>

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--color-line-soft)] bg-wash px-4 py-3 sm:px-5">
        <p className="min-w-0 text-[12.5px] text-muted">
          {isCopy && copyPreview
            ? copyPreview.summary.blocked > 0
              ? `Resolve or uncheck ${copyPreview.summary.blocked} blocked class${copyPreview.summary.blocked === 1 ? "" : "es"} before copying. Nothing is saved yet.`
              : copyPreview.summary.selected === 0
                ? "Select at least one class to copy."
                : "Copied classes start with no day exceptions and can be undone atomically."
            : movePreview
              ? movePreview.summary.blocked > 0
                ? `Resolve or uncheck ${movePreview.summary.blocked} blocked class${movePreview.summary.blocked === 1 ? "" : "es"} before moving. Nothing is saved yet.`
                : movePreview.operations.length === 0
                  ? "Choose a different day or non-zero shift to move classes."
                  : "All checked classes move together in one revision-checked transaction."
              : null}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] rounded-md border border-[var(--color-line)] bg-sheet px-3.5 text-[13px] font-medium text-ink-2 hover:bg-white"
          >
            Cancel
          </button>
          {isCopy ? (
            <button
              type="button"
              disabled={pending || !copyPreview?.canApply}
              onClick={submitCopy}
              className="min-h-[36px] rounded-md bg-[var(--color-pine)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {pending
                ? "Copying…"
                : `Copy ${copyPreview?.operations.length ?? 0} class${(copyPreview?.operations.length ?? 0) === 1 ? "" : "es"} to ${DAY_NAMES[copyTargetDay]}`}
            </button>
          ) : (
            <button
              type="button"
              disabled={pending || !movePreview?.canApply}
              onClick={submitMove}
              className="min-h-[36px] rounded-md bg-[var(--color-pine)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {pending
                ? "Moving…"
                : `Move ${movePreview?.operations.length ?? 0} class${(movePreview?.operations.length ?? 0) === 1 ? "" : "es"}`}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
