"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, XCircle } from "lucide-react";
import { fmtRange } from "@/lib/time";
import type { ExternalCommitmentView, MeetingView } from "@/lib/serialize";
import type { RoutineDayGroup, SlotDef } from "@/lib/routine-projection";
import { matchesColumns, rowCells, type GridCell } from "@/lib/routine-workbench";
import {
  navigateBatchGrid,
  resolveActiveBatchKey,
  type BatchNavItem,
} from "@/lib/routine-keyboard";

export type ClassStatus = "blocker" | "warning" | "clear";

export interface DropPreview { ok: boolean; reason: string }

export interface GridProps {
  group: RoutineDayGroup;
  /** Show the pattern name above the grid (the day has more than one period group). */
  showLabel: boolean;
  /** Other departments' bookings for the day, shown once, under the stream's own group. */
  externals: ExternalCommitmentView[] | null;
  meetings: MeetingView[];
  statusById: Map<number, ClassStatus>;
  showWarnings: boolean;
  selectedId: number | null;
  related: { meetingIds: Set<number>; externalIds: Set<number> };
  matches: (m: MeetingView) => boolean;
  fits: Map<string, string>;
  dragging: MeetingView | null;
  dropTarget: string | null;
  dropPreview: DropPreview | null;
  onSelect: (meeting: MeetingView, trigger: HTMLElement) => void;
  onAdd: (batchId: number, slot: SlotDef, trigger: HTMLElement) => void;
  onDragStart: (meeting: MeetingView) => void;
  onDragEnd: () => void;
  onDragOverCell: (batchId: number, slot: SlotDef) => boolean;
  onDrop: (batchId: number, slot: SlotDef) => void;
  canManage?: boolean;
  selectionMode?: boolean;
  selectedMeetingIds?: ReadonlySet<number>;
  onToggleSelect?: (meeting: MeetingView) => void;
  keyboardMoveMeetingId?: number | null;
  keyboardMoveTargetKey?: string | null;
  keyboardMovePreview?: DropPreview | null;
  singleKeyEnabled?: boolean;
  onKeyboardMoveStart?: (meeting: MeetingView, batchId: number, trigger: HTMLElement) => void;
  focusGridKey?: string;
  registerFocusActive?: (key: string, fn: (() => boolean) | null) => void;
}

const batchName = (stream: string, label: string) => `${stream === "HSC" ? "HSC" : "DIP"}-${label}`;
/** "9:30–10:45 AM", or "11:30 AM–12:45 PM" when the period changes. */
function clock(start: number, end: number): string {
  const part = (minutes: number) => `${((Math.floor(minutes / 60) + 11) % 12) + 1}:${String(minutes % 60).padStart(2, "0")}`;
  const period = (minutes: number) => (minutes < 12 * 60 ? "AM" : "PM");
  return period(start) === period(end) ? `${part(start)}–${part(end)} ${period(end)}` : `${part(start)} ${period(start)}–${part(end)} ${period(end)}`;
}

const visibleStatus = (status: ClassStatus | undefined, showWarnings: boolean): ClassStatus =>
  status === "blocker" || (status === "warning" && showWarnings) ? status : "clear";

/** The only column of a day that has classes but no periods; its cards show their exact times (AUDIT-02 B1). */
const OWN_TIMES: SlotDef[] = [{ start: 0, end: 24 * 60 }];

const classNavKey = (batchId: number, meetingId: number) => `c:${batchId}:${meetingId}`;
const addNavKey = (batchId: number, slotStart: number) => `a:${batchId}:${slotStart}`;

export function RoutineGrid(props: GridProps) {
  const {
    group,
    canManage = true,
    selectionMode = false,
    selectedMeetingIds,
    onToggleSelect,
    keyboardMoveMeetingId = null,
    keyboardMoveTargetKey = null,
    keyboardMovePreview = null,
    singleKeyEnabled = true,
    onKeyboardMoveStart,
    focusGridKey,
    registerFocusActive,
  } = props;
  const ownTimes = group.slots.length === 0;
  const slots = ownTimes ? OWN_TIMES : group.slots;
  const breakAfter = (index: number) => group.breaks.filter((b) => b.afterSlot === index);
  const breaksInside = (cell: GridCell) => group.breaks.filter((b) => b.afterSlot >= cell.first && b.afterSlot < cell.last).length;
  const batchList = group.rows.map(({ batch }) => batchName(batch.stream, batch.label)).join(", ");

  const rowLayouts = useMemo(
    () =>
      group.rows.map(({ batch, unplanned }, rowIndex) => {
        const rowMeetings = props.meetings.filter((m) => m.audiences.some((a) => a.batchId === batch.id));
        const cells = rowCells(rowMeetings, slots);
        return { batch, unplanned, rowIndex, cells };
      }),
    [group.rows, props.meetings, slots],
  );

  const navItems = useMemo<BatchNavItem[]>(() => {
    const list: BatchNavItem[] = [];
    for (const { batch, unplanned, rowIndex, cells } of rowLayouts) {
      for (const cell of cells) {
        const slot = slots[cell.first];
        cell.meetings.forEach((m, stackIndex) => {
          list.push({
            key: classNavKey(batch.id, m.id),
            rowIndex,
            batchId: batch.id,
            slotFirst: cell.first,
            slotLast: cell.last,
            stackIndex,
            kind: "class",
            meetingId: m.id,
          });
        });
        if (canManage && !selectionMode && cell.meetings.length === 0 && !unplanned && !ownTimes) {
          list.push({
            key: addNavKey(batch.id, slot.start),
            rowIndex,
            batchId: batch.id,
            slotFirst: cell.first,
            slotLast: cell.last,
            stackIndex: 0,
            kind: "add",
            slotStart: slot.start,
          });
        }
      }
    }
    return list;
  }, [rowLayouts, slots, ownTimes, canManage, selectionMode]);

  const [requestedKey, setRequestedKey] = useState<string | null>(null);
  const [lastCoords, setLastCoords] = useState<{ rowIndex: number; slotFirst: number } | null>(null);
  const [preferredSlot, setPreferredSlot] = useState<number | null>(null);
  const regionRef = useRef<HTMLDivElement>(null);

  const activeKey = resolveActiveBatchKey(navItems, requestedKey, lastCoords);

  function focusNavKeyIn(root: HTMLElement | null, navKey: string): boolean {
    if (!root) return false;
    const el = Array.from(root.querySelectorAll<HTMLElement>("[data-nav-key]")).find(
      (node) => node.dataset.navKey === navKey,
    );
    if (!el?.isConnected) return false;
    el.focus();
    return true;
  }

  useEffect(() => {
    if (!registerFocusActive || !focusGridKey) return;
    registerFocusActive(focusGridKey, () => (activeKey ? focusNavKeyIn(regionRef.current, activeKey) : false));
    return () => registerFocusActive(focusGridKey, null);
  }, [registerFocusActive, focusGridKey, activeKey]);

  function handleItemFocus(itemKey: string, rowIndex: number, slotFirst: number) {
    setRequestedKey(itemKey);
    setLastCoords({ rowIndex, slotFirst });
  }

  function handleItemKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    itemKey: string,
    meeting?: MeetingView,
    batchId?: number,
  ) {
    if (keyboardMoveMeetingId != null) return;
    if (event.altKey) return;

    const nav = navigateBatchGrid(navItems, itemKey, event.key, {
      ctrlOrMeta: event.ctrlKey || event.metaKey,
      preferredSlot,
    });
    if (nav) {
      event.preventDefault();
      setPreferredSlot(nav.preferredSlot);
      setRequestedKey(nav.nextKey);
      const nextItem = navItems.find((item) => item.key === nav.nextKey);
      if (nextItem) setLastCoords({ rowIndex: nextItem.rowIndex, slotFirst: nextItem.slotFirst });
      focusNavKeyIn(event.currentTarget.closest<HTMLElement>("[data-grid-region]"), nav.nextKey);
      return;
    }

    if (
      meeting &&
      batchId != null &&
      canManage &&
      !selectionMode &&
      singleKeyEnabled &&
      !event.ctrlKey &&
      !event.metaKey &&
      event.key.toLowerCase() === "m" &&
      onKeyboardMoveStart
    ) {
      event.preventDefault();
      event.stopPropagation();
      onKeyboardMoveStart(meeting, batchId, event.currentTarget);
    }
  }

  return (
    <div className="mb-3 last:mb-0">
      {props.showLabel ? (
        <p className="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-[13px]">
          <span className="font-semibold">{group.name}</span>
          <span className="text-muted">{batchList}</span>
        </p>
      ) : null}
      <div
        ref={regionRef}
        data-grid-region="true"
        role="region"
        aria-label={props.showLabel ? `Routine grid, ${group.name} periods` : "Routine grid for the selected day"}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget || keyboardMoveMeetingId != null) return;
          if ((event.key === "ArrowDown" || event.key === "ArrowRight") && activeKey) {
            if (focusNavKeyIn(event.currentTarget, activeKey)) event.preventDefault();
          }
        }}
        className="table-region overflow-auto rounded-lg border border-[var(--color-line)] bg-sheet"
      >
        <table className="w-full border-separate border-spacing-0 text-[13px]">
          <caption className="sr-only">
            Classes by batch and time{props.showLabel ? ` for ${batchList}` : ""}. Use arrow keys to move between cells and classes, Enter to open{canManage ? ", or press ? for keyboard shortcuts" : ""}.
          </caption>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 top-0 z-[3] w-[96px] border-b border-r border-[var(--color-line)] bg-wash px-3 py-2 text-left font-semibold">Batch</th>
              {slots.map((slot, index) => (
                <Fragment key={slot.start}>
                  <th scope="col" className="sticky top-0 z-[2] min-w-[150px] border-b border-r border-[var(--color-line-soft)] border-b-[var(--color-line)] bg-wash px-3 py-2 text-left font-semibold">
                    {ownTimes ? <span className="text-[12.5px]">Classes at their own times</span> : <span className="font-mono text-[12.5px]">{clock(slot.start, slot.end)}</span>}
                  </th>
                  {breakAfter(index).map((b) => (
                    <th key={b.id} scope="col" className="break-column sticky top-0 z-[2] w-[26px] border-b border-r border-[var(--color-line)] px-0 py-2">
                      <span className="inline-block rotate-180 text-[11px] font-medium text-muted [writing-mode:vertical-rl]">{b.name}</span>
                    </th>
                  ))}
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {rowLayouts.map(({ batch, unplanned, rowIndex, cells }) => (
              <tr key={batch.id}>
                <th scope="row" className="sticky left-0 z-[1] border-b border-r border-[var(--color-line-soft)] bg-sheet px-3 py-2 text-left align-top font-normal">
                  <span className="block font-mono text-[13px] font-semibold">{batchName(batch.stream, batch.label)}</span>
                  {unplanned ? <span className="text-[12px] font-semibold text-[var(--color-clay)]">No classes planned</span>
                    : batch.semester ? <span className="text-[12px] text-muted">Semester {batch.semester}</span> : null}
                </th>
                {cells.map((cell) => {
                  const slot = slots[cell.first];
                  const key = `${batch.id}:${slot.start}`;
                  const isKeyboardTarget = keyboardMoveTargetKey != null && keyboardMoveTargetKey === key;
                  const isTarget = isKeyboardTarget || props.dropTarget === key;
                  const activePreview = isKeyboardTarget ? keyboardMovePreview : props.dropPreview;
                  return (
                    <Fragment key={cell.first}>
                      <td
                        colSpan={cell.last - cell.first + 1 + breaksInside(cell)}
                        onDragOver={canManage && !ownTimes ? (event) => { if (props.onDragOverCell(batch.id, slot)) event.preventDefault(); } : undefined}
                        onDrop={canManage && !ownTimes ? (event) => { event.preventDefault(); props.onDrop(batch.id, slot); } : undefined}
                        className={`relative border-b border-r border-[var(--color-line-soft)] p-1.5 align-top ${isTarget ? (activePreview?.ok ? "bg-pine-tint outline outline-2 -outline-offset-2 outline-[var(--color-pine)]" : "bg-clay-tint outline outline-2 -outline-offset-2 outline-[var(--color-clay)]") : ""}`}
                      >
                        {cell.meetings.map((m) => {
                          const itemKey = classNavKey(batch.id, m.id);
                          return (
                            <ClassCard
                              key={m.id}
                              meeting={m}
                              status={visibleStatus(props.statusById.get(m.id), props.showWarnings)}
                              batchId={batch.id}
                              exact={matchesColumns(m, slots, cell)}
                              selected={props.selectedId === m.id}
                              related={props.related.meetingIds.has(m.id)}
                              dim={!props.matches(m)}
                              canManage={canManage}
                              selectionMode={selectionMode}
                              picked={Boolean(selectedMeetingIds?.has(m.id))}
                              movingOrigin={keyboardMoveMeetingId === m.id}
                              tabIndex={activeKey === itemKey ? 0 : -1}
                              navKey={itemKey}
                              onFocus={() => handleItemFocus(itemKey, rowIndex, cell.first)}
                              onKeyDown={(event) => handleItemKeyDown(event, itemKey, m, batch.id)}
                              onToggleSelect={onToggleSelect}
                              onSelect={props.onSelect}
                              onDragStart={props.onDragStart}
                              onDragEnd={props.onDragEnd}
                            />
                          );
                        })}
                        {canManage && !selectionMode && cell.meetings.length === 0 && !unplanned && !ownTimes ? (() => {
                          const itemKey = addNavKey(batch.id, slot.start);
                          return (
                            <AddButton
                              label={props.fits.get(key)}
                              batch={batchName(batch.stream, batch.label)}
                              time={clock(slot.start, slot.end)}
                              tabIndex={activeKey === itemKey ? 0 : -1}
                              navKey={itemKey}
                              onFocus={() => handleItemFocus(itemKey, rowIndex, cell.first)}
                              onKeyDown={(event) => handleItemKeyDown(event, itemKey)}
                              onClick={(trigger) => props.onAdd(batch.id, slot, trigger)}
                            />
                          );
                        })() : null}
                        {isTarget && activePreview ? (
                          <p className={`pointer-events-none absolute inset-x-1.5 bottom-1.5 z-10 rounded bg-white/95 px-1.5 py-0.5 text-[12px] font-semibold shadow-sm ${activePreview.ok ? "text-[var(--color-pine)]" : "text-[#8e2813]"}`}>
                            {activePreview.reason}
                          </p>
                        ) : null}
                      </td>
                      {breakAfter(cell.last).map((b) => <td key={b.id} aria-hidden="true" className="break-column border-b border-r border-[var(--color-line-soft)]" />)}
                    </Fragment>
                  );
                })}
              </tr>
            ))}
            {props.externals ? (
              <tr>
                <th scope="row" className="sticky left-0 z-[1] border-r border-[var(--color-line-soft)] bg-wash px-3 py-2 text-left align-top font-normal">
                  <span className="block text-[13px] font-semibold text-[var(--color-clay)]">Other departments</span>
                  <span className="text-[12px] text-muted">Bookings</span>
                  {props.externals.filter((e) => e.startMinutes != null && e.endMinutes != null
                    && !slots.some((slot) => e.startMinutes! < slot.end && e.endMinutes! > slot.start))
                    .map((e) => <Booking key={e.id} booking={e} related={props.related.externalIds.has(e.id)} />)}
                </th>
                {slots.map((slot, index) => (
                  <Fragment key={slot.start}>
                    <td className="border-r border-[var(--color-line-soft)] bg-wash p-1.5 align-top">
                      {props.externals!.filter((e) => e.startMinutes != null && e.endMinutes != null && e.startMinutes < slot.end && e.endMinutes > slot.start
                        && (index === 0 || !(e.startMinutes < slots[index - 1].end && e.endMinutes! > slots[index - 1].start)))
                        .map((e) => <Booking key={e.id} booking={e} related={props.related.externalIds.has(e.id)} />)}
                    </td>
                    {breakAfter(index).map((b) => <td key={b.id} aria-hidden="true" className="break-column border-r border-[var(--color-line-soft)]" />)}
                  </Fragment>
                ))}
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ClassCard({
  meeting: m,
  status,
  batchId,
  exact,
  selected,
  related,
  dim,
  canManage,
  selectionMode,
  picked,
  movingOrigin,
  tabIndex,
  navKey,
  onFocus,
  onKeyDown,
  onToggleSelect,
  onSelect,
  onDragStart,
  onDragEnd,
}: {
  meeting: MeetingView;
  status: ClassStatus;
  batchId: number;
  exact: boolean;
  selected: boolean;
  related: boolean;
  dim: boolean;
  canManage: boolean;
  selectionMode: boolean;
  picked: boolean;
  movingOrigin: boolean;
  tabIndex: number;
  navKey: string;
  onFocus: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
  onToggleSelect?: (meeting: MeetingView) => void;
  onSelect: GridProps["onSelect"];
  onDragStart: GridProps["onDragStart"];
  onDragEnd: GridProps["onDragEnd"];
}) {
  const others = m.audiences.filter((a) => a.batchId !== batchId).map((a) => batchName(a.stream, a.batchLabel));
  if (m.externalAudienceLabel) others.push(m.externalAudienceLabel);
  const edge = status === "blocker" ? "border-l-[var(--color-clay)] bg-[#fffaf7]" : others.length ? "border-l-[var(--color-gold)] bg-white" : "border-l-[var(--color-pine)] bg-white";
  const statusWord = status === "blocker" ? "Clash" : status === "warning" ? "Check" : null;
  const baseLabel = `${m.courseCode}, ${m.teachers.map((t) => t.shortCode).join(" and ") || "no teacher"}, ${m.rooms.map((r) => r.code).join(" and ") || "no room"}, ${fmtRange(m.startMinutes, m.endMinutes)}${statusWord ? `, ${statusWord === "Clash" ? "has a blocking clash" : "has a warning"}` : ""}${others.length ? `, merged with ${others.join(", ")}` : ""}`;
  return (
    <button
      type="button"
      tabIndex={tabIndex}
      data-nav-key={navKey}
      draggable={canManage && !selectionMode}
      onDragStart={canManage && !selectionMode ? (event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", String(m.id)); onDragStart(m); } : undefined}
      onDragEnd={canManage && !selectionMode ? onDragEnd : undefined}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      onClick={(event) => (selectionMode && onToggleSelect ? onToggleSelect(m) : onSelect(m, event.currentTarget))}
      aria-pressed={selectionMode ? picked : selected}
      aria-label={selectionMode ? `${picked ? "Selected" : "Select"} ${baseLabel}` : baseLabel}
      className={`mb-1.5 block w-full cursor-pointer rounded-[5px] border border-l-[3px] border-[var(--color-line)] px-2 py-1.5 text-left last:mb-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-pine)] ${edge} ${
        movingOrigin ? "border-dashed bg-wash" : ""
      } ${
        selectionMode && picked
          ? "bg-[#f3f8f2] outline outline-2 outline-offset-1 outline-[var(--color-pine)]"
          : selected
            ? "outline outline-2 outline-offset-1 outline-[var(--color-pine)]"
            : ""
      } ${related && !selected && !selectionMode ? "shadow-[0_0_0_2px_var(--color-gold-tint),0_0_0_3px_var(--color-gold)]" : ""} ${dim ? "opacity-35" : ""}`}
    >
      <span className="flex items-center gap-1.5 font-mono text-[13px] font-semibold">
        {selectionMode ? (
          <span
            aria-hidden="true"
            className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border text-[11px] font-bold ${
              picked
                ? "border-[var(--color-pine)] bg-[var(--color-pine)] text-white"
                : "border-[var(--color-pine)]/60 bg-white text-transparent"
            }`}
          >
            ✓
          </span>
        ) : null}
        {m.courseCode}
        {statusWord ? (
          <span className={`ml-auto inline-flex items-center gap-0.5 font-sans text-[11.5px] font-semibold ${status === "blocker" ? "text-[var(--color-clay)]" : "text-gold-text"}`}>
            {status === "blocker" ? <XCircle size={12} aria-hidden="true" /> : <AlertTriangle size={12} aria-hidden="true" />}{statusWord}
          </span>
        ) : null}
      </span>
      <span className="mt-0.5 block font-mono text-[12px] text-ink-2">{m.teachers.map((t) => t.shortCode).join(" + ") || "No teacher"} · {m.rooms.map((r) => r.code).join(" / ") || "No room"}</span>
      {others.length ? <span className="mt-0.5 block text-[12px] text-muted">With {others.join(", ")}</span> : null}
      {!exact ? <span className="mt-1 inline-block rounded bg-pine-tint px-1.5 text-[11.5px] font-semibold text-[var(--color-pine)]">{fmtRange(m.startMinutes, m.endMinutes)}</span> : null}
      {m.isException ? <span className="mt-1 block text-[11.5px] font-semibold text-gold-text">Approved exception</span> : null}
      {related && !selected ? <span className="mt-1 block text-[11.5px] font-semibold text-gold-text">Same teacher or room</span> : null}
    </button>
  );
}

function AddButton({
  label,
  batch,
  time,
  tabIndex,
  navKey,
  onFocus,
  onKeyDown,
  onClick,
}: {
  label?: string;
  batch: string;
  time: string;
  tabIndex: number;
  navKey: string;
  onFocus: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
  onClick: (trigger: HTMLElement) => void;
}) {
  return (
    <button
      type="button"
      tabIndex={tabIndex}
      data-nav-key={navKey}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      onClick={(event) => onClick(event.currentTarget)}
      aria-label={label ? `${label} — add it to ${batch} at ${time}` : `Add a class to ${batch} at ${time}`}
      className={`grid min-h-[46px] w-full place-items-center rounded-[5px] border border-dashed text-[12.5px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-pine)] ${label
        ? "border-[var(--color-pine)] bg-pine-tint text-[var(--color-pine)]"
        : "border-transparent text-transparent hover:border-[var(--color-line)] hover:bg-pine-tint hover:text-[var(--color-pine)] focus-visible:border-[var(--color-pine)] focus-visible:bg-pine-tint focus-visible:text-[var(--color-pine)]"}`}
    >
      {label ? `+ ${label}` : "+ Add class"}
    </button>
  );
}

function Booking({ booking: e, related }: { booking: ExternalCommitmentView; related: boolean }) {
  return (
    <div className={`mb-1 rounded-[5px] border border-dashed border-[#d9b7aa] bg-white px-2 py-1 text-[12px] last:mb-0 ${related ? "outline outline-2 outline-offset-1 outline-[var(--color-gold)]" : ""}`}>
      <span className="font-mono font-semibold text-[var(--color-clay)]">{e.counterpartDepartment}</span>{" "}
      <span className="font-mono">{e.kind === "room_reservation" ? e.roomCode ?? "Room" : e.teacherShortCode ?? "Teacher"}</span>
      <span className="block text-muted">{fmtRange(e.startMinutes!, e.endMinutes!)}{e.verificationStatus !== "verified" ? " · not confirmed" : ""}</span>
      {e.effectiveFrom && <span className="block text-muted">{e.effectiveFrom} through {e.effectiveTo}</span>}
      {related ? <span className="block font-semibold text-gold-text">Same teacher or room</span> : null}
    </div>
  );
}
