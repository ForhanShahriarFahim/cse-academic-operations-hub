"use client";

import { INSTITUTION } from "@/lib/constants";
import { DEFAULT_INSTITUTION_HEADER, type InstitutionHeader } from "@/lib/institution-profile";
import { commitmentDateLabel } from "@/lib/commitment-records";
import {
  formatFreeGapSummary,
  maintenanceDateRangeLabel,
  type RoomRowProjection,
  type TeacherRowProjection,
} from "@/lib/routine-resource-projection";
import type { MeetingView } from "@/lib/serialize";
import { DAY_NAMES, fmtRange } from "@/lib/time";
import { statusLabel } from "@/lib/teacher-records";

const batchName = (stream: string, label: string) => `${stream === "HSC" ? "HSC" : "DIP"}-${label}`;

function audienceSummary(m: MeetingView): string {
  const parts = m.audiences.map((a) => batchName(a.stream, a.batchLabel));
  if (m.externalAudienceLabel) parts.push(m.externalAudienceLabel);
  return parts.join(" + ") || "Audience unrecorded";
}

/**
 * Print-only A4 landscape draft sheet for Teacher rows or Room rows, driven
 * by the exact same filtered projection shown on screen (AC-08).
 */
export function ResourcePrintDocument({
  mode,
  day,
  termName,
  generatedAt,
  filterSummary,
  dayBlockerCount,
  rows,
  institution = DEFAULT_INSTITUTION_HEADER,
}: {
  mode: "teachers" | "rooms";
  day: number;
  termName: string;
  generatedAt: string;
  filterSummary: string;
  dayBlockerCount: number;
  rows: Array<TeacherRowProjection | RoomRowProjection>;
  institution?: InstitutionHeader;
}) {
  const stamp = new Date(generatedAt).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: INSTITUTION.timeZone,
  });

  return (
    <section className="print-only print-surface bg-white text-[var(--color-ink)]" aria-label="Printable resource day schedule">
      <header className="border-b-2 border-[var(--color-pine)] pb-3 text-center">
        {institution.logoUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element -- institution emblem */
          <img src={institution.logoUrl} alt="" className="mx-auto mb-1.5 h-10 w-10 object-contain" />
        ) : null}
        <h1 className="font-display text-[17px] font-bold">{institution.universityName}</h1>
        <p className="text-[11px] font-medium text-ink-2">{institution.departmentName}</p>
        <h2 className="mt-1 text-[13px] font-semibold text-[var(--color-pine)]">
          {mode === "teachers" ? "Teacher Day Schedule (Working Draft)" : "Room Day Schedule (Working Draft)"} — {DAY_NAMES[day]}
        </h2>
        <p className="mt-0.5 text-[10.5px] text-muted">
          {termName} · {filterSummary} · Generated {stamp} ({INSTITUTION.timeZone})
        </p>
        <p className="mx-auto mt-1.5 w-fit rounded bg-[var(--color-clay)] px-2.5 py-0.5 text-[9.5px] font-bold tracking-[0.14em] text-white">
          DRAFT — NOT OFFICIAL
        </p>
      </header>

      <table className="mt-3 w-full border-collapse text-[10.5px]">
        <thead>
          <tr className="bg-[#f2efe5]">
            <th className="w-[18%] border border-[#c9c3b3] px-2 py-1.5 text-left font-semibold">{mode === "teachers" ? "Teacher" : "Room"}</th>
            <th className="w-[42%] border border-[#c9c3b3] px-2 py-1.5 text-left font-semibold">Scheduled classes (HSC &amp; Diploma)</th>
            <th className="w-[18%] border border-[#c9c3b3] px-2 py-1.5 text-left font-semibold">{mode === "teachers" ? "Cross-dept (OD)" : "OD & Maintenance"}</th>
            <th className="w-[14%] border border-[#c9c3b3] px-2 py-1.5 text-left font-semibold">Free windows</th>
            <th className="w-[8%] border border-[#c9c3b3] px-2 py-1.5 text-left font-semibold">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={5} className="border border-[#c9c3b3] px-2 py-3 text-center text-muted">
                No {mode === "teachers" ? "teachers" : "rooms"} match the active filters.
              </td>
            </tr>
          ) : rows.map((row) => {
            const meetings = row.items.filter((i) => i.kind === "meeting").sort((a, b) => a.start - b.start);
            const nonMeetings = row.items.filter((i) => i.kind !== "meeting").sort((a, b) => a.start - b.start);
            return (
              <tr key={`${mode}-${row.id}`}>
                <td className="border border-[#c9c3b3] px-2 py-1.5 align-top">
                  <strong className="font-mono">{row.code}</strong>
                  {mode === "teachers" ? (
                    <>
                      <div className="text-[10px] text-ink-2">{(row as TeacherRowProjection).title}</div>
                      {!row.unassigned && (row as TeacherRowProjection).departmentCode && (row as TeacherRowProjection).departmentCode !== "CSE" ? (
                        <div className="text-[9.5px] text-muted">{(row as TeacherRowProjection).departmentCode}</div>
                      ) : null}
                      {!row.unassigned && (row as TeacherRowProjection).status !== "active" ? (
                        <div className="text-[9.5px] font-semibold text-gold-text">{statusLabel((row as TeacherRowProjection).status)}</div>
                      ) : null}
                    </>
                  ) : (
                    !row.unassigned ? (
                      <div className="text-[10px] text-ink-2">
                        {(row as RoomRowProjection).roomType === "lab" ? "Lab" : "Classroom"} ·{" "}
                        {(row as RoomRowProjection).capacity != null ? `${(row as RoomRowProjection).capacity} seats` : "Seats unrecorded"}
                        {!(row as RoomRowProjection).isActive ? " · Inactive" : ""}
                      </div>
                    ) : <div className="text-[10px] text-ink-2">Unassigned</div>
                  )}
                </td>
                <td className="border border-[#c9c3b3] px-2 py-1.5 align-top">
                  {meetings.length === 0 ? (
                    <span className="text-muted">—</span>
                  ) : meetings.map((item) => {
                    const m = item.meeting;
                    return (
                      <div key={item.key} className="mb-0.5 last:mb-0">
                        <span className="font-mono">{fmtRange(m.startMinutes, m.endMinutes)}</span> ·{" "}
                        <strong className="font-mono">{m.courseCode}</strong> ({audienceSummary(m)} ·{" "}
                        {mode === "teachers"
                          ? (m.rooms.map((r) => r.code).join("/") || "No room")
                          : (m.teachers.map((t) => t.shortCode).join("+") || "No teacher")}
                        )
                        {item.status === "blocker" ? <strong className="ml-1 text-[var(--color-clay)]">[Clash]</strong> : null}
                      </div>
                    );
                  })}
                </td>
                <td className="border border-[#c9c3b3] px-2 py-1.5 align-top">
                  {nonMeetings.length === 0 ? (
                    <span className="text-muted">—</span>
                  ) : nonMeetings.map((item) => {
                    if (item.kind === "external") {
                      const e = item.external;
                      const dateLabel = commitmentDateLabel(e);
                      return (
                        <div key={item.key} className="mb-0.5 last:mb-0">
                          <span className="font-mono">{fmtRange(item.start, item.end)}</span> · OD {e.counterpartDepartment}
                          {e.verificationStatus !== "verified" ? " (Pending)" : ""}
                          {dateLabel ? ` · ${dateLabel}` : ""}
                        </div>
                      );
                    }
                    return (
                      <div key={item.key} className="mb-0.5 last:mb-0">
                        <span className="font-mono">{fmtRange(item.start, item.end)}</span> · Maintenance ({maintenanceDateRangeLabel(item.firstDate, item.lastDate)}) — {item.entry.reason}
                      </div>
                    );
                  })}
                </td>
                <td className="border border-[#c9c3b3] px-2 py-1.5 align-top font-mono text-[9.5px]">
                  {row.assignable ? formatFreeGapSummary(row.freeGaps) : "Not assignable"}
                </td>
                <td className="border border-[#c9c3b3] px-2 py-1.5 align-top">
                  {row.clashCount > 0 ? (
                    <strong className="text-[var(--color-clay)]">{row.clashCount} clash{row.clashCount === 1 ? "" : "es"}</strong>
                  ) : row.unassigned ? (
                    <strong className="text-[var(--color-clay)]">Unassigned</strong>
                  ) : mode === "teachers" && (row as TeacherRowProjection).status !== "active" ? (
                    <span>{statusLabel((row as TeacherRowProjection).status)}</span>
                  ) : mode === "rooms" && !(row as RoomRowProjection).isActive ? (
                    <span>Inactive</span>
                  ) : (
                    <span>Clear</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <footer className="mt-3 border-t border-[var(--color-line)] pt-2 text-[9.5px] text-muted">
        Weekly working draft across HSC and Diploma streams. Dated leave and class changes are managed in Class changes → Find free. Validation: {dayBlockerCount} blocking clash{dayBlockerCount === 1 ? "" : "es"} on {DAY_NAMES[day]}.
      </footer>
    </section>
  );
}
