"use client";

import Link from "next/link";
import { AlertTriangle, XCircle } from "lucide-react";
import { commitmentDateLabel } from "@/lib/commitment-records";
import {
  formatDurationMinutes,
  maintenanceDateRangeLabel,
  type CommonBreakBand,
  type PeriodPreset,
  type ResourceExternalItem,
  type ResourceFitBand,
  type ResourceMaintenanceItem,
  type ResourceMeetingItem,
  type RoomRowProjection,
  type TeacherRowProjection,
  type TimelineAxis,
} from "@/lib/routine-resource-projection";
import type { MeetingView } from "@/lib/serialize";
import { DAY_NAMES, fmtRange } from "@/lib/time";
import { statusLabel } from "@/lib/teacher-records";
import type { ClassStatus } from "./grid";

const LANE_HEIGHT = 76;
const LANE_GAP = 6;
const TRACK_PAD = 6;

const batchName = (stream: string, label: string) => `${stream === "HSC" ? "HSC" : "DIP"}-${label}`;

function audienceSummary(m: MeetingView): string {
  const parts = m.audiences.map((a) => batchName(a.stream, a.batchLabel));
  if (m.externalAudienceLabel) parts.push(m.externalAudienceLabel);
  return parts.join(" + ") || "Audience unrecorded";
}

function fmtHourTick(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const clock12 = ((h + 11) % 12) + 1;
  return `${clock12}:00 ${h < 12 ? "AM" : "PM"}`;
}

const visibleStatus = (status: ClassStatus, showWarnings: boolean): ClassStatus =>
  status === "blocker" || (status === "warning" && showWarnings) ? status : "clear";

export interface ResourceGridProps {
  mode: "teachers" | "rooms";
  day: number;
  axis: TimelineAxis | null;
  rows: Array<TeacherRowProjection | RoomRowProjection>;
  commonBreaks: CommonBreakBand[];
  activePreset: PeriodPreset | null;
  showWarnings: boolean;
  selectedId: number | null;
  related: { meetingIds: Set<number>; externalIds: Set<number> };
  fits: Map<number, ResourceFitBand[]>;
  fitCourseCode: string | null;
  fitGroupId: number | null;
  canManage: boolean;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  onSelect: (meeting: MeetingView, trigger: HTMLElement) => void;
  onAddGap: (resourceId: number, start: number, end: number, trigger: HTMLElement, fitGroupId?: number) => void;
  onDragStart: (meeting: MeetingView) => void;
  onDragEnd: () => void;
  selectionMode?: boolean;
  selectedMeetingIds?: ReadonlySet<number>;
  onToggleSelect?: (meeting: MeetingView) => void;
}

export function ResourceGrid(props: ResourceGridProps) {
  const { mode, day, axis, rows, commonBreaks, activePreset, canManage, selectionMode = false, selectedMeetingIds, onToggleSelect } = props;

  if (!axis) {
    return (
      <div className="rounded-lg border border-dashed border-[var(--color-line)] bg-sheet p-6 text-[13px] text-ink-2">
        <p>No periods or classes are scheduled for {DAY_NAMES[day]}.</p>
        {canManage ? (
          <p className="mt-1">
            <Link href="/routine/periods" className="font-semibold text-[var(--color-pine)] underline underline-offset-2">
              Set up days and periods
            </Link>
          </p>
        ) : null}
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-[var(--color-line)] bg-sheet p-6 text-[13px] text-ink-2">
        <p>No {mode === "teachers" ? "teachers" : "rooms"} match the current filters on {DAY_NAMES[day]}.</p>
        {props.hasActiveFilters ? (
          <button
            type="button"
            onClick={props.onResetFilters}
            className="mt-2 rounded-md border border-[var(--color-line)] bg-white px-3 py-1.5 text-[13px] font-medium text-[var(--color-pine)] hover:bg-pine-tint"
          >
            Reset filters
          </button>
        ) : null}
      </div>
    );
  }

  const totalMinutes = axis.end - axis.start;
  const trackMinWidth = Math.max(660, axis.hours.length * 132);
  const pctLeft = (minutes: number) => `${Math.max(0, Math.min(100, ((minutes - axis.start) / totalMinutes) * 100))}%`;
  const pctWidth = (start: number, end: number) =>
    `${Math.max(3, Math.min(100, ((Math.min(end, axis.end) - Math.max(start, axis.start)) / totalMinutes) * 100))}%`;

  const gridBgStyle = {
    backgroundImage: [
      `repeating-linear-gradient(to right, transparent 0, transparent calc(100% / ${axis.hours.length * 2} - 1px), #f1ede2 calc(100% / ${axis.hours.length * 2} - 1px), #f1ede2 calc(100% / ${axis.hours.length * 2}))`,
      `repeating-linear-gradient(to right, transparent 0, transparent calc(100% / ${axis.hours.length} - 1px), var(--color-line-soft) calc(100% / ${axis.hours.length} - 1px), var(--color-line-soft) calc(100% / ${axis.hours.length}))`,
    ].join(", "),
  };

  return (
    <div>
      <div
        role="region"
        aria-label={`${mode === "teachers" ? "Teacher" : "Room"} timeline grid for ${DAY_NAMES[day]}`}
        tabIndex={0}
        className="table-region overflow-auto rounded-lg border border-[var(--color-line)] bg-sheet"
      >
        <div style={{ minWidth: `${204 + trackMinWidth}px` }}>
          {/* Sticky ruler header */}
          <div className="sticky top-0 z-[3] flex border-b border-[var(--color-line)] bg-wash text-[12.5px] font-semibold text-ink-2">
            <div className="sticky left-0 z-[4] w-[204px] shrink-0 border-r border-[var(--color-line)] bg-wash px-3 py-2">
              {mode === "teachers" ? "Teacher" : "Room"} · {DAY_NAMES[day]}
            </div>
            <div className="relative grid flex-1" style={{ gridTemplateColumns: `repeat(${axis.hours.length}, minmax(0, 1fr))` }}>
              {axis.hours.map((hour) => (
                <div key={hour} className="border-r border-[var(--color-line-soft)] px-2 py-2 font-mono text-[12px] last:border-r-0">
                  {fmtHourTick(hour)}
                </div>
              ))}
              {activePreset ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 border-x-2 border-[var(--color-pine)] bg-[var(--color-pine-tint)]/45"
                  style={{ left: pctLeft(activePreset.start), width: pctWidth(activePreset.start, activePreset.end) }}
                />
              ) : null}
            </div>
          </div>

          {/* Resource rows */}
          <div role="list" aria-label={mode === "teachers" ? "Teachers" : "Rooms"}>
            {rows.map((row) => {
              const trackHeight = row.laneCount * LANE_HEIGHT + (row.laneCount - 1) * LANE_GAP + TRACK_PAD * 2;
              const rowFits = props.fits.get(row.id) ?? [];
              const showPresetAdd = canManage && !selectionMode && row.assignable && activePreset != null;
              const showFreeGaps = canManage && !selectionMode && row.assignable && !showPresetAdd && rowFits.length === 0;

              return (
                <div
                  key={`${mode}-${row.id}`}
                  role="listitem"
                  className="flex border-b border-[var(--color-line-soft)] last:border-b-0"
                >
                  {/* Sticky left resource summary */}
                  <div
                    className={`sticky left-0 z-[2] w-[204px] shrink-0 border-r border-[var(--color-line-soft)] px-3 py-2 ${
                      row.unassigned ? "bg-clay-tint" : "bg-sheet"
                    }`}
                  >
                    {mode === "teachers" ? (
                      <TeacherRowHeader row={row as TeacherRowProjection} />
                    ) : (
                      <RoomRowHeader row={row as RoomRowProjection} />
                    )}
                  </div>

                  {/* Proportional exact-minute track */}
                  <div className="relative flex-1" style={{ height: `${trackHeight}px`, ...gridBgStyle }}>
                    {/* Shared blocking break bands */}
                    {commonBreaks.map((br) => (
                      <div
                        key={`${br.name}-${br.start}`}
                        aria-hidden="true"
                        title={`${br.name} (${fmtRange(br.start, br.end)})`}
                        className="break-column pointer-events-none absolute inset-y-0 flex items-start justify-center border-x border-[var(--color-line)] pt-1"
                        style={{ left: pctLeft(br.start), width: pctWidth(br.start, br.end) }}
                      >
                        <span className="rounded bg-white/85 px-1 text-[10.5px] font-semibold text-muted">{br.name}</span>
                      </div>
                    ))}

                    {/* Highlighted Free during band */}
                    {activePreset ? (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 border-x-2 border-[var(--color-pine)] bg-[var(--color-pine-tint)]/35"
                        style={{ left: pctLeft(activePreset.start), width: pctWidth(activePreset.start, activePreset.end) }}
                      />
                    ) : null}

                    {/* Clickable Free during slot button */}
                    {showPresetAdd && activePreset ? (
                      <button
                        type="button"
                        onClick={(event) => props.onAddGap(row.id, activePreset.start, activePreset.end, event.currentTarget)}
                        aria-label={`Add a class ${mode === "teachers" ? `for ${row.code}` : `in ${row.code}`} at ${fmtRange(activePreset.start, activePreset.end)}`}
                        style={{
                          left: pctLeft(activePreset.start),
                          width: pctWidth(activePreset.start, activePreset.end),
                          top: `${TRACK_PAD}px`,
                          height: `${trackHeight - TRACK_PAD * 2}px`,
                        }}
                        className="absolute z-[1] flex cursor-pointer items-center justify-center rounded-[5px] border border-dashed border-[var(--color-pine)] bg-pine-tint/75 px-1.5 text-center text-[12px] font-semibold text-[var(--color-pine)] hover:bg-pine-tint"
                      >
                        + Add · {fmtRange(activePreset.start, activePreset.end)}
                      </button>
                    ) : null}

                    {/* "Where does it fit?" highlighted bands */}
                    {canManage && !selectionMode && row.assignable && rowFits.map((band) => (
                      <button
                        key={`fit-${band.start}-${band.end}`}
                        type="button"
                        onClick={(event) => props.onAddGap(row.id, band.start, band.end, event.currentTarget, props.fitGroupId ?? undefined)}
                        aria-label={`Fits ${props.fitCourseCode ?? "class"} — add ${mode === "teachers" ? `for ${row.code}` : `in ${row.code}`} at ${fmtRange(band.start, band.end)}`}
                        style={{
                          left: pctLeft(band.start),
                          width: pctWidth(band.start, band.end),
                          top: `${TRACK_PAD}px`,
                          height: `${trackHeight - TRACK_PAD * 2}px`,
                        }}
                        className="absolute z-[1] flex cursor-pointer items-center justify-center rounded-[5px] border border-dashed border-[var(--color-pine)] bg-pine-tint px-1.5 text-center text-[12px] font-semibold text-[var(--color-pine)] hover:bg-[#d3e2d2]"
                      >
                        + Fits {props.fitCourseCode}
                      </button>
                    ))}

                    {/* Contiguous free-gap add buttons */}
                    {showFreeGaps && row.freeGaps.map((gap) => {
                      const emptyRow = row.items.length === 0;
                      const gapSpanMinutes = gap.end - gap.start;
                      if (gapSpanMinutes < 30 && !emptyRow) return null;
                      return (
                        <button
                          key={`gap-${gap.start}-${gap.end}`}
                          type="button"
                          onClick={(event) => props.onAddGap(row.id, gap.defaultStart, gap.defaultEnd, event.currentTarget)}
                          aria-label={`Add a class ${mode === "teachers" ? `for ${row.code}` : `in ${row.code}`}, free ${fmtRange(gap.start, gap.end)}`}
                          style={{
                            left: pctLeft(gap.start),
                            width: pctWidth(gap.start, gap.end),
                            top: `${TRACK_PAD}px`,
                            height: `${trackHeight - TRACK_PAD * 2}px`,
                          }}
                          className={`absolute flex cursor-pointer items-center justify-center rounded-[5px] border border-dashed px-1.5 text-center text-[12px] font-medium transition-colors ${
                            emptyRow
                              ? "border-[var(--color-line-soft)] bg-wash/55 text-muted hover:border-[var(--color-pine)] hover:bg-pine-tint hover:text-[var(--color-pine)] focus-visible:border-[var(--color-pine)] focus-visible:bg-pine-tint focus-visible:text-[var(--color-pine)]"
                              : "border-transparent text-transparent hover:border-[var(--color-pine)] hover:bg-pine-tint/90 hover:text-[var(--color-pine)] focus-visible:border-[var(--color-pine)] focus-visible:bg-pine-tint focus-visible:text-[var(--color-pine)]"
                          }`}
                        >
                          {emptyRow ? `Free in weekly draft · + Add class` : `+ Add · ${fmtRange(gap.defaultStart, gap.defaultEnd)}`}
                        </button>
                      );
                    })}

                    {/* Scheduled meetings, OD commitments, and dated maintenance items */}
                    {row.items.map((item) => {
                      const posStyle = {
                        left: pctLeft(item.start),
                        width: pctWidth(item.start, item.end),
                        top: `${TRACK_PAD + item.lane * (LANE_HEIGHT + LANE_GAP)}px`,
                        height: `${LANE_HEIGHT}px`,
                      };
                      if (item.kind === "meeting") {
                        return (
                          <TimelineMeetingCard
                            key={item.key}
                            item={item}
                            mode={mode}
                            rowId={row.id}
                            status={visibleStatus(item.status, props.showWarnings)}
                            selected={props.selectedId === item.meeting.id}
                            related={props.related.meetingIds.has(item.meeting.id)}
                            canManage={canManage}
                            selectionMode={selectionMode}
                            picked={Boolean(selectedMeetingIds?.has(item.meeting.id))}
                            onToggleSelect={onToggleSelect}
                            style={posStyle}
                            onSelect={props.onSelect}
                            onDragStart={props.onDragStart}
                            onDragEnd={props.onDragEnd}
                          />
                        );
                      }
                      if (item.kind === "external") {
                        return (
                          <TimelineExternalCard
                            key={item.key}
                            item={item}
                            related={props.related.externalIds.has(item.external.id)}
                            style={posStyle}
                          />
                        );
                      }
                      return (
                        <TimelineMaintenanceCard
                          key={item.key}
                          item={item}
                          roomId={row.id}
                          style={posStyle}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-muted">
        <span>Green edge: class</span>
        <span>Gold edge: merged across batches (stored once)</span>
        <span>Clay edge and “Clash”: must be fixed</span>
        <span>Dashed clay: cross-department commitment (OD)</span>
        {mode === "rooms" ? <span>Hatched band: active-term dated maintenance</span> : null}
        <span>
          Weekly draft pattern for the active term. Dated class changes and approved leave apply by date in{" "}
          <Link href="/routine/changes/free" className="font-semibold text-[var(--color-pine)] underline underline-offset-2">
            Class changes → Find free
          </Link>
          .
        </span>
      </p>
    </div>
  );
}

function TeacherRowHeader({ row }: { row: TeacherRowProjection }) {
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-1.5">
        <span className={`font-mono text-[13px] font-semibold ${row.unassigned ? "text-[var(--color-clay)]" : ""}`}>{row.code}</span>
        {!row.unassigned && row.departmentCode && row.departmentCode !== "CSE" ? (
          <span className="rounded border border-[var(--color-line)] bg-wash px-1.5 text-[11px] font-semibold text-ink-2">{row.departmentCode}</span>
        ) : null}
        {!row.unassigned && row.status !== "active" ? (
          <span className={`rounded border px-1.5 text-[11px] font-semibold ${
            row.status === "inactive"
              ? "border-[var(--color-clay)]/40 bg-clay-tint text-[var(--color-clay)]"
              : "border-[var(--color-gold)]/45 bg-gold-tint text-gold-text"
          }`}>
            {statusLabel(row.status)}
          </span>
        ) : null}
      </div>
      <span className="mt-0.5 block truncate text-[12px] text-ink-2" title={row.title}>{row.title}</span>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-muted">
        <span>
          {row.classCount === 0
            ? (row.externalCount ? `${row.externalCount} OD` : "0 classes")
            : `${row.classCount} class${row.classCount === 1 ? "" : "es"} · ${formatDurationMinutes(row.totalMinutes)}`}
        </span>
        {row.classCount > 0 && row.externalCount > 0 ? <span>{row.externalCount} OD</span> : null}
        {row.clashCount > 0 ? (
          <span className="font-semibold text-[var(--color-clay)]">{row.clashCount} clash{row.clashCount === 1 ? "" : "es"}</span>
        ) : null}
      </div>
    </div>
  );
}

function RoomRowHeader({ row }: { row: RoomRowProjection }) {
  const typeLabel = row.roomType === "lab" ? "Lab" : row.roomType === "classroom" ? "Classroom" : row.roomType ?? "";
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-1.5">
        <span className={`font-mono text-[13px] font-semibold ${row.unassigned ? "text-[var(--color-clay)]" : ""}`}>{row.code}</span>
        {!row.unassigned && !row.isActive ? (
          <span className="rounded border border-[var(--color-clay)]/40 bg-clay-tint px-1.5 text-[11px] font-semibold text-[var(--color-clay)]">Inactive</span>
        ) : null}
        {!row.unassigned && row.owningDepartmentCode && row.owningDepartmentCode !== "CSE" ? (
          <span className="rounded border border-[var(--color-line)] bg-wash px-1.5 text-[11px] font-semibold text-ink-2">{row.owningDepartmentCode}</span>
        ) : null}
      </div>
      {!row.unassigned ? (
        <span className="mt-0.5 block truncate text-[12px] text-ink-2">
          {typeLabel} · {row.capacity != null ? `${row.capacity} seats` : "Seats unrecorded"}
        </span>
      ) : (
        <span className="mt-0.5 block text-[12px] text-ink-2">Classes missing a room</span>
      )}
      {!row.unassigned && row.capabilities.length > 0 ? (
        <div className="mt-1 flex flex-wrap gap-1">
          {row.capabilities.slice(0, 3).map((cap) => (
            <span key={cap} className="rounded border border-[var(--color-line-soft)] bg-wash px-1 text-[10.5px] text-muted">{cap}</span>
          ))}
          {row.capabilities.length > 3 ? <span className="text-[10.5px] text-muted">+{row.capabilities.length - 3}</span> : null}
        </div>
      ) : null}
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-muted">
        <span>{row.classCount} class{row.classCount === 1 ? "" : "es"}</span>
        {row.externalCount > 0 ? <span>{row.externalCount} OD</span> : null}
        {row.maintenanceCount > 0 ? <span className="font-semibold text-gold-text">Maintenance</span> : null}
        {row.clashCount > 0 ? (
          <span className="font-semibold text-[var(--color-clay)]">{row.clashCount} clash{row.clashCount === 1 ? "" : "es"}</span>
        ) : null}
      </div>
    </div>
  );
}

function TimelineMeetingCard({ item, mode, rowId, status, selected, related, canManage, selectionMode, picked, onToggleSelect, style, onSelect, onDragStart, onDragEnd }: {
  item: ResourceMeetingItem;
  mode: "teachers" | "rooms";
  rowId: number;
  status: ClassStatus;
  selected: boolean;
  related: boolean;
  canManage: boolean;
  selectionMode: boolean;
  picked: boolean;
  onToggleSelect?: (meeting: MeetingView) => void;
  style: React.CSSProperties;
  onSelect: ResourceGridProps["onSelect"];
  onDragStart: ResourceGridProps["onDragStart"];
  onDragEnd: ResourceGridProps["onDragEnd"];
}) {
  const m = item.meeting;
  const edge = status === "blocker"
    ? "border-l-[var(--color-clay)] bg-[#fffaf7]"
    : item.merged
      ? "border-l-[var(--color-gold)] bg-white"
      : "border-l-[var(--color-pine)] bg-white";
  const statusWord = status === "blocker" ? "Clash" : status === "warning" ? "Check" : null;
  const audience = audienceSummary(m);
  const coTeachers = m.teachers.filter((t) => t.id !== rowId).map((t) => t.shortCode);
  const secondaryLine = mode === "teachers"
    ? `${audience} · ${m.rooms.map((r) => r.code).join("/") || "No room"}${coTeachers.length ? ` · +${coTeachers.join("+")}` : ""}`
    : `${audience} · ${m.teachers.map((t) => t.shortCode).join("+") || "No teacher"}`;
  const baseLabel = `${m.courseCode}, ${audience}, ${m.teachers.map((t) => t.shortCode).join(" and ") || "no teacher"}, ${m.rooms.map((r) => r.code).join(" and ") || "no room"}, ${fmtRange(m.startMinutes, m.endMinutes)}${statusWord ? `, ${statusWord === "Clash" ? "has a blocking clash" : "has a warning"}` : ""}${item.merged ? ", merged class" : ""}`;

  return (
    <button
      type="button"
      draggable={canManage && !selectionMode}
      onDragStart={canManage && !selectionMode ? (event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", String(m.id));
        onDragStart(m);
      } : undefined}
      onDragEnd={canManage && !selectionMode ? onDragEnd : undefined}
      onClick={(event) => (selectionMode && onToggleSelect ? onToggleSelect(m) : onSelect(m, event.currentTarget))}
      aria-pressed={selectionMode ? picked : selected}
      aria-label={selectionMode ? `${picked ? "Selected" : "Select"} ${baseLabel}` : baseLabel}
      style={style}
      className={`absolute z-[1] flex cursor-pointer flex-col justify-between overflow-hidden rounded-[5px] border border-l-[3px] border-[var(--color-line)] px-2 py-1 text-left ${edge} ${
        selectionMode && picked
          ? "z-[2] bg-[#f3f8f2] outline outline-2 outline-offset-1 outline-[var(--color-pine)]"
          : selected
            ? "z-[2] outline outline-2 outline-offset-1 outline-[var(--color-pine)]"
            : ""
      } ${related && !selected && !selectionMode ? "shadow-[0_0_0_2px_var(--color-gold-tint),0_0_0_3px_var(--color-gold)]" : ""}`}
    >
      <span className="flex w-full items-center gap-1 font-mono text-[12.5px] font-semibold leading-tight">
        {selectionMode ? (
          <span
            aria-hidden="true"
            className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border text-[10px] font-bold ${
              picked
                ? "border-[var(--color-pine)] bg-[var(--color-pine)] text-white"
                : "border-[var(--color-pine)]/60 bg-white text-transparent"
            }`}
          >
            ✓
          </span>
        ) : null}
        <span className="truncate">{m.courseCode}</span>
        {statusWord ? (
          <span className={`ml-auto inline-flex shrink-0 items-center gap-0.5 font-sans text-[11px] font-semibold ${status === "blocker" ? "text-[var(--color-clay)]" : "text-gold-text"}`}>
            {status === "blocker" ? <XCircle size={11} aria-hidden="true" /> : <AlertTriangle size={11} aria-hidden="true" />}
            {statusWord}
          </span>
        ) : null}
      </span>
      <span className="block truncate text-[11.5px] text-ink-2" title={secondaryLine}>{secondaryLine}</span>
      <span className="flex items-center gap-1.5 text-[11px]">
        <span className="rounded bg-pine-tint px-1 font-mono font-semibold text-[var(--color-pine)]">{fmtRange(m.startMinutes, m.endMinutes)}</span>
        {related && !selected ? <span className="truncate font-semibold text-gold-text">Related</span> : null}
      </span>
    </button>
  );
}

function TimelineExternalCard({ item, related, style }: {
  item: ResourceExternalItem;
  related: boolean;
  style: React.CSSProperties;
}) {
  const e = item.external;
  const dateLabel = commitmentDateLabel(e);
  const titleText = [e.courseLabel, e.audienceLabel, e.verificationStatus !== "verified" ? "Pending" : null, dateLabel].filter(Boolean).join(" · ");
  return (
    <Link
      href="/od"
      style={style}
      aria-label={`Cross-department commitment ${e.counterpartDepartment}, ${fmtRange(item.start, item.end)}${e.verificationStatus !== "verified" ? ", pending verification" : ""}, open Commitments`}
      className={`absolute z-[1] flex flex-col justify-between overflow-hidden rounded-[5px] border border-dashed border-l-[3px] border-[#c78b78] border-l-[var(--color-clay)] bg-[#fffdf9] px-2 py-1 text-left no-underline hover:bg-clay-tint/45 ${
        related ? "outline outline-2 outline-offset-1 outline-[var(--color-gold)]" : ""
      }`}
    >
      <span className="flex items-center gap-1 font-mono text-[12px] font-semibold leading-tight text-[var(--color-clay)]">
        <span className="truncate">OD · {e.counterpartDepartment}</span>
        {item.status === "blocker" ? <span className="ml-auto shrink-0 font-sans text-[10.5px]">Clash</span> : null}
      </span>
      <span className="block truncate text-[11.5px] text-ink-2" title={titleText || e.kind}>
        {titleText || (e.kind === "room_reservation" ? "Room booking" : "External teaching")}
      </span>
      <span className="font-mono text-[11px] text-muted">{fmtRange(item.start, item.end)}</span>
    </Link>
  );
}

function TimelineMaintenanceCard({ item, roomId, style }: {
  item: ResourceMaintenanceItem;
  roomId: number;
  style: React.CSSProperties;
}) {
  const range = maintenanceDateRangeLabel(item.firstDate, item.lastDate);
  return (
    <Link
      href={`/rooms/${roomId}/maintenance`}
      style={style}
      aria-label={`Room maintenance ${range}, ${fmtRange(item.start, item.end)}, ${item.entry.reason}, open Room maintenance`}
      className="break-column absolute z-[1] flex flex-col justify-between overflow-hidden rounded-[5px] border border-l-[3px] border-[var(--color-gold)] border-l-[var(--color-clay)] bg-gold-tint/70 px-2 py-1 text-left no-underline hover:bg-gold-tint"
    >
      <span className="flex items-center gap-1 text-[11.5px] font-semibold leading-tight text-[var(--color-clay)]">
        <span className="truncate">Maintenance · {range}</span>
        {item.status === "blocker" ? <span className="ml-auto shrink-0 text-[10.5px]">Clash</span> : null}
      </span>
      <span className="block truncate text-[11.5px] text-ink-2" title={item.entry.reason}>{item.entry.reason}</span>
      <span className="font-mono text-[11px] text-muted">{fmtRange(item.start, item.end)}</span>
    </Link>
  );
}
