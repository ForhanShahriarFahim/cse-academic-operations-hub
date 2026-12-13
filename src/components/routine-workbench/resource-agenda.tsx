"use client";

import Link from "next/link";
import { commitmentDateLabel } from "@/lib/commitment-records";
import {
  formatDurationMinutes,
  formatFreeGapSummary,
  maintenanceDateRangeLabel,
  type PeriodPreset,
  type RoomRowProjection,
  type TeacherRowProjection,
} from "@/lib/routine-resource-projection";
import type { MeetingView } from "@/lib/serialize";
import { DAY_NAMES, fmtRange } from "@/lib/time";
import { statusLabel } from "@/lib/teacher-records";
import type { ClassStatus } from "./grid";

const batchName = (stream: string, label: string) => `${stream === "HSC" ? "HSC" : "DIP"}-${label}`;

function audienceSummary(m: MeetingView): string {
  const parts = m.audiences.map((a) => batchName(a.stream, a.batchLabel));
  if (m.externalAudienceLabel) parts.push(m.externalAudienceLabel);
  return parts.join(" + ") || "Audience unrecorded";
}

const visibleStatus = (status: ClassStatus, showWarnings: boolean): ClassStatus =>
  status === "blocker" || (status === "warning" && showWarnings) ? status : "clear";

/** Mobile / narrow layout (< 1024 px): stacked details cards per teacher or room with 0 px page overflow. */
export function ResourceAgenda({
  mode,
  day,
  rows,
  presets,
  activePreset,
  showWarnings,
  canManage,
  hasActiveFilters,
  onResetFilters,
  onSelect,
  onAdd,
  selectionMode = false,
  selectedMeetingIds,
  onToggleSelect,
}: {
  mode: "teachers" | "rooms";
  day: number;
  rows: Array<TeacherRowProjection | RoomRowProjection>;
  presets: PeriodPreset[];
  activePreset: PeriodPreset | null;
  showWarnings: boolean;
  canManage: boolean;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  onSelect: (meeting: MeetingView, trigger: HTMLElement) => void;
  onAdd: (resourceId: number, start: number, end: number, trigger: HTMLElement) => void;
  selectionMode?: boolean;
  selectedMeetingIds?: ReadonlySet<number>;
  onToggleSelect?: (meeting: MeetingView) => void;
}) {
  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-[var(--color-line)] bg-sheet p-5 text-[13px] text-ink-2">
        <p>No {mode === "teachers" ? "teachers" : "rooms"} match the current filters on {DAY_NAMES[day]}.</p>
        {hasActiveFilters ? (
          <button
            type="button"
            onClick={onResetFilters}
            className="mt-2 rounded-md border border-[var(--color-line)] bg-white px-3 py-1.5 text-[13px] font-medium text-[var(--color-pine)]"
          >
            Reset filters
          </button>
        ) : null}
      </div>
    );
  }

  const fallbackSlot = activePreset ?? presets[0] ?? { start: 540, end: 615 };

  return (
    <div className="space-y-2">
      {rows.map((row) => {
        const defaultOpen = row.clashCount > 0 || rows.length <= 5;
        const chronological = [...row.items].sort((a, b) => a.start - b.start || a.end - b.end);
        const addStart = activePreset ? activePreset.start : row.freeGaps[0]?.defaultStart ?? fallbackSlot.start;
        const addEnd = activePreset ? activePreset.end : row.freeGaps[0]?.defaultEnd ?? fallbackSlot.end;

        return (
          <details key={`${mode}-${row.id}`} open={defaultOpen} className="rounded-lg border border-[var(--color-line)] bg-sheet">
            <summary className={`flex cursor-pointer flex-wrap items-baseline gap-x-2 gap-y-1 px-3.5 py-3 text-[13.5px] ${row.unassigned ? "bg-clay-tint/70" : ""}`}>
              <span className={`font-mono font-semibold ${row.unassigned ? "text-[var(--color-clay)]" : ""}`}>{row.code}</span>
              {mode === "teachers" ? (
                <>
                  <span className="min-w-0 truncate text-ink-2">{(row as TeacherRowProjection).title}</span>
                  {!row.unassigned && (row as TeacherRowProjection).departmentCode && (row as TeacherRowProjection).departmentCode !== "CSE" ? (
                    <span className="rounded border border-[var(--color-line)] bg-wash px-1.5 text-[11px] font-semibold text-ink-2">
                      {(row as TeacherRowProjection).departmentCode}
                    </span>
                  ) : null}
                  {!row.unassigned && (row as TeacherRowProjection).status !== "active" ? (
                    <span className="rounded border border-[var(--color-gold)]/45 bg-gold-tint px-1.5 text-[11px] font-semibold text-gold-text">
                      {statusLabel((row as TeacherRowProjection).status)}
                    </span>
                  ) : null}
                </>
              ) : (
                <>
                  {!row.unassigned ? (
                    <span className="text-ink-2">
                      {(row as RoomRowProjection).roomType === "lab" ? "Lab" : "Classroom"}
                      {(row as RoomRowProjection).capacity != null ? ` · ${(row as RoomRowProjection).capacity} seats` : " · Seats unrecorded"}
                    </span>
                  ) : null}
                  {!row.unassigned && !(row as RoomRowProjection).isActive ? (
                    <span className="rounded border border-[var(--color-clay)]/40 bg-clay-tint px-1.5 text-[11px] font-semibold text-[var(--color-clay)]">Inactive</span>
                  ) : null}
                  {(row as RoomRowProjection).maintenanceCount > 0 ? (
                    <span className="rounded border border-[var(--color-gold)]/45 bg-gold-tint px-1.5 text-[11px] font-semibold text-gold-text">Maintenance</span>
                  ) : null}
                </>
              )}
              {row.clashCount > 0 ? (
                <span className="text-[12px] font-semibold text-[var(--color-clay)]">{row.clashCount} clash{row.clashCount === 1 ? "" : "es"}</span>
              ) : null}
              <span className="ml-auto text-[12px] text-muted">
                {row.classCount > 0
                  ? `${row.classCount} class${row.classCount === 1 ? "" : "es"} · ${formatDurationMinutes(row.totalMinutes)}`
                  : row.externalCount > 0
                    ? `${row.externalCount} OD`
                    : "Free"}
              </span>
            </summary>

            <ol className="px-2.5 pb-2.5">
              {chronological.map((item) => {
                if (item.kind === "meeting") {
                  const m = item.meeting;
                  const status = visibleStatus(item.status, showWarnings);
                  const picked = Boolean(selectedMeetingIds?.has(m.id));
                  return (
                    <li key={item.key} className={`border-t border-[var(--color-line-soft)] ${selectionMode && picked ? "bg-[#f3f8f2]" : ""}`}>
                      <button
                        type="button"
                        aria-pressed={selectionMode ? picked : undefined}
                        onClick={(event) => (selectionMode && onToggleSelect ? onToggleSelect(m) : onSelect(m, event.currentTarget))}
                        className="grid w-full grid-cols-[minmax(0,98px)_minmax(0,1fr)] gap-2 px-1 py-2.5 text-left text-[13px]"
                      >
                        <span className="flex items-start gap-1.5 font-mono text-[12px] text-ink-2">
                          {selectionMode ? (
                            <span
                              aria-hidden="true"
                              className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border text-[11px] font-bold ${
                                picked
                                  ? "border-[var(--color-pine)] bg-[var(--color-pine)] text-white"
                                  : "border-[var(--color-pine)]/60 bg-white text-transparent"
                              }`}
                            >
                              ✓
                            </span>
                          ) : null}
                          <span>{fmtRange(m.startMinutes, m.endMinutes)}</span>
                        </span>
                        <span className="min-w-0">
                          <span className={`font-mono font-semibold ${status === "blocker" ? "text-[var(--color-clay)]" : ""}`}>
                            {status === "blocker" ? "✕ " : status === "warning" ? "! " : ""}
                            {m.courseCode}
                          </span>
                          <span className="block break-words text-[12px] text-muted">
                            {audienceSummary(m)}
                            {" · "}
                            {mode === "teachers"
                              ? (m.rooms.map((r) => r.code).join("/") || "No room")
                              : (m.teachers.map((t) => t.shortCode).join("+") || "No teacher")}
                            {item.merged ? " · merged" : ""}
                            {status === "blocker" ? " · clash" : status === "warning" ? " · check" : ""}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                }
                if (item.kind === "external") {
                  const e = item.external;
                  const dateLabel = commitmentDateLabel(e);
                  return (
                    <li key={item.key} className="border-t border-[var(--color-line-soft)] py-2">
                      <Link href="/od" className="grid grid-cols-[minmax(0,98px)_minmax(0,1fr)] gap-2 px-1 text-[12.5px] no-underline">
                        <span className="font-mono text-[12px] text-ink-2">{fmtRange(item.start, item.end)}</span>
                        <span className="min-w-0">
                          <span className="font-mono font-semibold text-[var(--color-clay)]">OD · {e.counterpartDepartment}</span>
                          <span className="block break-words text-[12px] text-muted">
                            {[e.courseLabel, e.audienceLabel, e.verificationStatus !== "verified" ? "Pending" : "Verified", dateLabel].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                }
                const range = maintenanceDateRangeLabel(item.firstDate, item.lastDate);
                return (
                  <li key={item.key} className="border-t border-[var(--color-line-soft)] py-2">
                    <Link href={`/rooms/${row.id}/maintenance`} className="grid grid-cols-[minmax(0,98px)_minmax(0,1fr)] gap-2 px-1 text-[12.5px] no-underline">
                      <span className="font-mono text-[12px] text-ink-2">{fmtRange(item.start, item.end)}</span>
                      <span className="min-w-0">
                        <span className="font-semibold text-[var(--color-clay)]">Maintenance · {range}</span>
                        <span className="block break-words text-[12px] text-muted">{item.entry.reason}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}

              <li className="border-t border-[var(--color-line-soft)] px-1 py-2 text-[12px] text-muted">
                <strong className="font-semibold text-ink-2">Free:</strong>{" "}
                {row.assignable ? formatFreeGapSummary(row.freeGaps) : "Not assignable"}
              </li>

              {canManage && !selectionMode && row.assignable ? (
                <li>
                  <button
                    type="button"
                    onClick={(event) => onAdd(row.id, addStart, addEnd, event.currentTarget)}
                    className="mt-1 w-full rounded-md border border-dashed border-[var(--color-line)] py-2 text-[13px] font-medium text-[var(--color-pine)]"
                  >
                    + Add a class {mode === "teachers" ? `for ${row.code}` : `in ${row.code}`}
                  </button>
                </li>
              ) : null}
            </ol>
          </details>
        );
      })}
      <p className="pt-1 text-[12px] text-muted">
        Weekly draft pattern. For dated leave or class changes, use{" "}
        <Link href="/routine/changes/free" className="font-semibold text-[var(--color-pine)] underline underline-offset-2">
          Class changes → Find free
        </Link>
        .
      </p>
    </div>
  );
}
