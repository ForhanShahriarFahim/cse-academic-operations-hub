"use client";

/**
 * RUT-05A: Routine › Class changes. The schedule for one date with its changes,
 * the record and withdraw dialogs with the live check, upcoming changes,
 * Needs review and history. The server rechecks every write.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useTermActions } from "@/components/term-write-context";
import { checkClassChangeAction, type CheckResult } from "@/lib/class-change-actions";
import { SlotSuggestions, SubstitutePicker, clockOf, useAvailability } from "./free-pickers";
import {
  CONFIRMATION_LABELS, NOTE_HINT, NOTE_MAX, REASON_CATEGORIES, REASON_LABELS, addDays, clock,
  type ClassChange, type Confirmation, type ReasonCategory, type ScheduleEntry, type TeacherBrief,
} from "@/lib/class-changes";
import type { ActionResult } from "@/lib/action-result";
import { fmtDate, fmtRange } from "@/lib/time";

export type ChangeRow = ClassChange & { summary: string; substitute: string | null };
export interface GroupChoice { id: number; label: string; title: string; teacherIds: number[]; cancellations: Array<{ id: number; classDate: string; startMinutes: number; endMinutes: number }> }
interface RoomChoice { id: number; code: string; isActive: boolean }
interface DayInfo { weekday: number | null; label: string | null; status: string | null; /** What a day swap follows, on a teaching day. */ swap: string | null; entries: Array<{ id: number; title: string; source: string | null }> }

const control = "mt-1 block w-full min-h-11 rounded-md border border-[#818f83] bg-white px-2.5 py-2 text-[13px] font-normal";
const button = "inline-flex min-h-11 items-center justify-center gap-1 rounded-md border px-3 text-[13px] font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const small = "inline-flex min-h-9 items-center justify-center rounded-md border px-2.5 text-[12px] font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const shortDay = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return y && m && d ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : iso; };
const longDay = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return y && m && d ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }) : iso; };
const codes = (people: Array<{ shortCode: string }>) => people.map(p => p.shortCode).join(", ");
const KIND_NOUN: Record<ClassChange["kind"], string> = { cancel: "cancellation", makeup: "make-up", substitute: "substitute" };
const KIND_TAG: Record<ClassChange["kind"], { label: string; tone: string }> = {
  cancel: { label: "Cancelled", tone: "text-[var(--color-clay)]" }, makeup: { label: "Make-up", tone: "text-[var(--color-pine)]" }, substitute: { label: "Substitute", tone: "text-[var(--color-gold-text)]" },
};

function Tag({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`mr-1.5 inline-block rounded border border-current px-1.5 align-[0.1em] text-[10.5px] font-bold uppercase tracking-[0.05em] ${tone}`}>{children}</span>;
}

export interface MakeupPrefill { groupId?: number; replacesChangeId?: number | null; classDate?: string; startMinutes?: number; endMinutes?: number; roomIds?: number[]; teacherIds?: number[] }
/** LEAVE-01A D-7: "Cancel this class" or "Find a substitute" from a leave application opens the dialog filled in and linked to that leave. */
export interface LeavePrefill { requestId: number; teacherId: number; kind: "cancel" | "substitute"; meetingId: number; approved: boolean }
type LeaveLink = { requestId: number; teacherId: number; approved: boolean };
type DialogMode =
  | { kind: "cancel"; entry: ScheduleEntry; leave?: LeaveLink }
  | { kind: "substitute"; entry: ScheduleEntry; leave?: LeaveLink }
  | { kind: "makeup"; prefill: MakeupPrefill }
  | { kind: "withdraw"; change: ChangeRow };

export function ClassChangesView({ date, today, badDate, term, day, published, publishedVersion, entries, dayReview, upcoming, needsReview, history, groups, teachers, rooms, canEdit, openMakeup = null, openLeave = null }: {
  date: string; today: string; badDate: boolean; term: { name: string; startDate: string; endDate: string }; day: DayInfo;
  published: boolean; publishedVersion: number | null; entries: ScheduleEntry[]; dayReview: ChangeRow[];
  upcoming: ChangeRow[]; needsReview: ChangeRow[]; history: ChangeRow[];
  groups: GroupChoice[]; teachers: TeacherBrief[]; rooms: RoomChoice[]; canEdit: boolean;
  /** RUT-05B: "Add make-up here" from Find free opens the make-up form filled in. */
  openMakeup?: MakeupPrefill | null;
  openLeave?: LeavePrefill | null;
}) {
  const [teacher, setTeacher] = useState(""), [audience, setAudience] = useState(""), [room, setRoom] = useState("");
  const [mode, setMode] = useState<DialogMode | null>(() => {
    if (!canEdit) return null;
    const leaveEntry = openLeave ? entries.find(e => e.basis === "routine" && e.meetingId === openLeave.meetingId && e.status === "scheduled") : undefined;
    if (openLeave && leaveEntry) return { kind: openLeave.kind, entry: leaveEntry, leave: { requestId: openLeave.requestId, teacherId: openLeave.teacherId, approved: openLeave.approved } };
    return openMakeup ? { kind: "makeup", prefill: openMakeup } : null;
  });
  const [notice, setNotice] = useState<string | null>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const options = useMemo(() => ({
    teachers: [...new Map(entries.flatMap(e => [...e.teachers, ...e.routineTeachers]).map(t => [t.id, t])).values()].sort((a, b) => a.shortCode.localeCompare(b.shortCode)),
    audiences: [...new Set(entries.map(e => e.audience))].sort(),
    rooms: [...new Map(entries.flatMap(e => e.rooms).map(r => [r.id, r])).values()].sort((a, b) => a.code.localeCompare(b.code)),
  }), [entries]);
  const shown = entries.filter(e => (!teacher || [...e.teachers, ...e.routineTeachers].some(t => String(t.id) === teacher))
    && (!audience || e.audience === audience) && (!room || e.rooms.some(r => String(r.id) === room)));
  const counts = { cancelled: entries.filter(e => e.status === "cancelled").length, substitute: entries.filter(e => e.substitute).length, makeup: entries.filter(e => e.basis === "makeup").length };
  const closed = day.status === "suspended" || day.status === "outside_teaching";
  const finished = useCallback((message: string) => { setMode(null); setNotice(message); requestAnimationFrame(() => status.current?.focus()); }, []);
  const nav = (to: string) => `/routine/changes?date=${to}`;

  return <div className="min-w-0 space-y-4">
    <p ref={status} role="status" tabIndex={-1} className={notice ? "ruled rounded-md border-l-4 border-l-[var(--color-pine)] bg-wash p-3 text-sm outline-offset-2" : "sr-only"}>{notice ?? ""}</p>
    {badDate && <p role="status" className="ruled rounded-md p-3 text-sm">That date could not be read. Showing today instead.</p>}
    <div className="ruled flex min-w-0 flex-wrap items-end gap-3 rounded-lg bg-white p-3">
      <form action="/routine/changes" className="flex flex-wrap items-end gap-2">
        <label className="text-[12px] font-semibold text-muted">Date
          <input name="date" type="date" defaultValue={date} min={term.startDate} max={term.endDate} required className={`${control} w-auto`} /></label>
        <button type="submit" className={`${button} border-[var(--color-pine)] text-[var(--color-pine)]`}>Show</button>
      </form>
      <nav aria-label="Change date" className="flex items-center gap-1">
        {date > term.startDate && <Link prefetch={false} href={nav(addDays(date, -1))} className={`${small} border-[var(--color-line)]`} aria-label="Previous day">‹</Link>}
        {today >= term.startDate && today <= term.endDate && <Link prefetch={false} href={nav(today)} className={`${small} border-[var(--color-line)]`} aria-current={date === today ? "date" : undefined}>Today</Link>}
        {date < term.endDate && <Link prefetch={false} href={nav(addDays(date, 1))} className={`${small} border-[var(--color-line)]`} aria-label="Next day">›</Link>}
      </nav>
      <label className="text-[12px] font-semibold text-muted">Teacher
        <select value={teacher} onChange={e => setTeacher(e.target.value)} className={`${control} w-auto`}><option value="">All teachers</option>
          {options.teachers.map(t => <option key={t.id} value={t.id}>{t.shortCode}</option>)}</select></label>
      <label className="text-[12px] font-semibold text-muted">Batch
        <select value={audience} onChange={e => setAudience(e.target.value)} className={`${control} w-auto max-w-[14rem]`}><option value="">All batches</option>
          {options.audiences.map(a => <option key={a} value={a}>{a}</option>)}</select></label>
      <label className="text-[12px] font-semibold text-muted">Room
        <select value={room} onChange={e => setRoom(e.target.value)} className={`${control} w-auto`}><option value="">All rooms</option>
          {options.rooms.map(r => <option key={r.id} value={r.id}>{r.code}</option>)}</select></label>
      <div className="ml-auto flex flex-wrap gap-2">
        <Link prefetch={false} href={`/routine/changes/free?date=${date}`} className={`${button} border-[var(--color-pine)] bg-white text-[var(--color-pine)]`}>Find free</Link>
        <Link prefetch={false} href={`/routine/changes/notice?from=${date}`} className={`${button} border-[var(--color-pine)] bg-white text-[var(--color-pine)]`}>Change notice</Link>
        {canEdit && <button type="button" onClick={() => setMode({ kind: "makeup", prefill: {} })} className={`${button} border-[var(--color-pine)] bg-[var(--color-pine)] text-white`}>Add make-up</button>}
      </div>
    </div>

    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
      <section aria-labelledby="day-heading" className="min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="day-heading" className="font-display text-xl font-semibold">{longDay(date)} · {closed ? "closed" : day.status === "teaching" ? "teaching day" : (day.label ?? "date").toLowerCase()}</h2>
          <p className="text-[12.5px] text-muted">{published ? `Published routine${publishedVersion ? ` v${publishedVersion}` : ""}` : "Working draft routine"} · {entries.length} class(es) · {counts.cancelled} cancelled · {counts.substitute} substitute · {counts.makeup} make-up</p>
        </div>
        {(closed || day.status === "outside_term") && <div className="mt-2 border-l-4 border-[var(--color-gold)] bg-[var(--color-gold-tint)] px-3 py-2 text-[12.5px]">
          <p><strong>{day.label}.</strong> Routine classes stay listed as closed. No roll-call or cancellation is needed; add a make-up if a class must be held.</p>
          {day.entries.length > 0 && <ul>{day.entries.map(e => <li key={e.id}>{e.title}{e.source ? ` · source: ${e.source}` : ""}</li>)}</ul>}
        </div>}
        {day.swap && <p className="mt-2 border-l-4 border-[var(--color-gold)] bg-[var(--color-gold-tint)] px-3 py-2 text-[12.5px]"><strong>Day swap.</strong> {day.swap}</p>}
        {dayReview.length > 0 && <div className="mt-2 border-l-4 border-[var(--color-clay)] bg-[var(--color-clay-tint)] px-3 py-2 text-[12.5px]">
          <p><strong>{dayReview.length} change(s) on this date need review.</strong> The routine changed after they were recorded, so they are not applied. Withdraw them, then record them again if still needed.</p>
          <ul className="mt-1 space-y-1">{dayReview.map(c => <li key={c.id} className="flex flex-wrap items-center justify-between gap-2"><span><Tag tone="text-[var(--color-clay)]">Needs review</Tag>{KIND_TAG[c.kind].label} · {c.summary}</span>
            {canEdit && <button type="button" onClick={() => setMode({ kind: "withdraw", change: c })} className={`${small} border-[var(--color-clay)] bg-white text-[var(--color-clay)]`}>Withdraw</button>}</li>)}</ul>
        </div>}
        {shown.length ? <ul aria-label={`Classes on ${longDay(date)}`} className="ruled mt-3 overflow-hidden rounded-lg">
          {shown.map(entry => <EntryRow key={entry.key} entry={entry} canEdit={canEdit} onAct={setMode} />)}
        </ul> : <p className="ruled mt-3 rounded-lg bg-white p-6 text-center text-sm text-muted">
          {entries.length ? "No class matches these filters." : day.weekday == null ? "This date could not be read." : "No classes on the routine for this date."}
        </p>}
      </section>

      <aside className="min-w-0 space-y-4" aria-label="Upcoming changes and history">
        <section className="ruled rounded-lg bg-white p-4" aria-labelledby="upcoming-heading">
          <h2 id="upcoming-heading" className="font-display text-[16px] font-semibold">Upcoming changes · next 14 days</h2>
          {needsReview.length > 0 && <p className="mt-1 text-[12.5px] font-semibold text-[var(--color-clay)]">{needsReview.length} need(s) review. The routine changed after the change was recorded.</p>}
          <ChangeList rows={[...needsReview, ...upcoming.filter(c => !needsReview.some(r => r.id === c.id))]} review={new Set(needsReview.map(c => c.id))}
            empty="No changes recorded for the next 14 days." />
        </section>
        <details className="ruled rounded-lg bg-white p-4">
          <summary className="min-h-9 cursor-pointer font-display text-[15px] font-semibold">History of withdrawn changes ({history.length})</summary>
          <ChangeList rows={history} empty="No change has been withdrawn." withdrawn />
        </details>
      </aside>
    </div>
    {mode && <ChangeDialog mode={mode} date={date} groups={groups} teachers={teachers} rooms={rooms} onClose={() => setMode(null)} onDone={finished} />}
  </div>;
}

function EntryRow({ entry, canEdit, onAct }: { entry: ScheduleEntry; canEdit: boolean; onAct: (mode: DialogMode) => void }) {
  const tone = entry.status === "cancelled" ? "bg-[var(--color-clay-tint)]" : entry.status === "closed" ? "bg-[#eceae3]" : entry.basis === "makeup" ? "bg-wash" : "bg-white";
  const change = entry.cancellation ?? entry.substitute ?? entry.makeup;
  const replaced = entry.substitute ? entry.routineTeachers.filter(t => !entry.teachers.some(x => x.id === t.id)) : [];
  return <li id={`entry-${entry.key}`} className={`grid scroll-mt-24 grid-cols-1 gap-x-4 gap-y-1 border-t border-[#e3e7df] px-3 py-2.5 first:border-t-0 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:items-start ${tone}`}>
    <span className="text-[13.5px] font-bold tabular-nums">{fmtRange(entry.startMinutes, entry.endMinutes)}</span>
    <div className="min-w-0 text-[13px] [overflow-wrap:anywhere]">
      {entry.status === "closed" ? <Tag tone="text-muted">Closed</Tag> : entry.status === "cancelled" ? <Tag tone={KIND_TAG.cancel.tone}>Cancelled</Tag>
        : entry.basis === "makeup" ? <Tag tone={KIND_TAG.makeup.tone}>Make-up</Tag> : entry.substitute ? <Tag tone={KIND_TAG.substitute.tone}>Substitute</Tag> : <Tag tone="text-[var(--color-pine)]">Routine</Tag>}
      <b className={entry.status === "cancelled" ? "text-muted line-through" : ""}>{entry.courseCode}</b> {entry.courseTitle}
      <span className="block text-[12.5px] text-muted">{[entry.audience, entry.rooms.map(r => r.code).join(" / "), entry.substitute ? `${codes(entry.teachers.filter(t => t.id === entry.substitute?.substituteTeacherId))} for ${codes(replaced)}` : codes(entry.teachers)].filter(Boolean).join(" · ")}</span>
      {entry.status === "closed" && entry.closed && <span className="block text-[12.5px] text-muted">Closed: {entry.closed}</span>}
      {entry.cancellation && <span className="block text-[12.5px]">{entry.cancellation.reasonCategory ? REASON_LABELS[entry.cancellation.reasonCategory] : "Cancelled"}: “{entry.cancellation.note}”{entry.replacedBy ? ` · make-up on ${shortDay(entry.replacedBy.classDate)} ${fmtRange(entry.replacedBy.startMinutes, entry.replacedBy.endMinutes)}` : ""}</span>}
      {entry.substitute?.note && <span className="block text-[12.5px]">“{entry.substitute.note}”</span>}
      {entry.makeup && <span className="block text-[12.5px]">{entry.replaces ? `Replaces ${shortDay(entry.replaces.classDate)} (cancelled)` : "Stand-alone"}{entry.makeup.note ? ` · “${entry.makeup.note}”` : ""}</span>}
      {change && <span className="block text-[11.5px] text-muted">Recorded by {change.recordedBy}</span>}
    </div>
    {canEdit && <div className="flex flex-wrap gap-1.5 sm:justify-end">
      {entry.basis === "routine" && entry.status === "scheduled" && !entry.substitute && <>
        <button type="button" onClick={() => onAct({ kind: "substitute", entry })} className={`${small} border-[var(--color-pine)] bg-white text-[var(--color-pine)]`} aria-label={`Substitute for ${entry.courseCode} at ${fmtRange(entry.startMinutes, entry.endMinutes)}`}>Substitute</button>
        <button type="button" onClick={() => onAct({ kind: "cancel", entry })} className={`${small} border-[var(--color-clay)] bg-white text-[var(--color-clay)]`} aria-label={`Cancel ${entry.courseCode} at ${fmtRange(entry.startMinutes, entry.endMinutes)}`}>Cancel this class</button>
      </>}
      {(entry.status === "closed" || (entry.status === "cancelled" && !entry.replacedBy)) && <button type="button" className={`${small} border-[var(--color-pine)] bg-white text-[var(--color-pine)]`}
        onClick={() => onAct({ kind: "makeup", prefill: { groupId: entry.teachingGroupId, replacesChangeId: entry.cancellation?.id ?? null, startMinutes: entry.startMinutes, endMinutes: entry.endMinutes,
          roomIds: entry.rooms.map(r => r.id), teacherIds: entry.routineTeachers.map(t => t.id) } })} aria-label={`Add make-up for ${entry.courseCode}`}>Add make-up</button>}
      {change && <button type="button" onClick={() => onAct({ kind: "withdraw", change: { ...change, summary: `${entry.courseCode} · ${entry.audience}, ${fmtRange(entry.startMinutes, entry.endMinutes)}`, substitute: null } })}
        className={`${small} border-[var(--color-line)] bg-white`} aria-label={`Withdraw ${KIND_NOUN[change.kind]} for ${entry.courseCode}`}>Withdraw</button>}
    </div>}
  </li>;
}

function ChangeList({ rows, review = new Set(), empty, withdrawn = false }: { rows: ChangeRow[]; review?: Set<number>; empty: string; withdrawn?: boolean }) {
  if (!rows.length) return <p className="mt-2 text-[12.5px] text-muted">{empty}</p>;
  return <ul className="mt-2 text-[12.5px]">{rows.map(c => <li key={c.id} className="border-t border-dotted border-[var(--color-line)] py-1.5 first:border-t-0 [overflow-wrap:anywhere]">
    {review.has(c.id) && <Tag tone="text-[var(--color-clay)]">Needs review</Tag>}<Tag tone={withdrawn ? "text-muted" : KIND_TAG[c.kind].tone}>{KIND_TAG[c.kind].label}</Tag>
    <Link prefetch={false} href={`/routine/changes?date=${c.classDate}`} className="font-semibold text-[var(--color-pine)] underline underline-offset-2">{shortDay(c.classDate)}</Link> · {c.summary}
    {withdrawn && <span className="block text-muted">Withdrawn by {c.withdrawnBy}{c.withdrawReason ? `: “${c.withdrawReason}”` : ""}</span>}
  </li>)}</ul>;
}

/** One dialog for the four writes. Make-up and substitute show the live check next to Save change. */
function ChangeDialog({ mode, date, groups, teachers, rooms, onClose, onDone }: {
  mode: DialogMode; date: string; groups: GroupChoice[]; teachers: TeacherBrief[]; rooms: RoomChoice[]; onClose: () => void; onDone: (message: string) => void;
}) {
  const id = useId();
  const router = useRouter();
  const { recordClassChangeAction, withdrawClassChangeAction } = useTermActions();
  const dialog = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [pending, setPending] = useState(false);
  const [answer, setAnswer] = useState<{ key: string; response: ActionResult } | null>(null);
  const leave = mode.kind === "cancel" || mode.kind === "substitute" ? mode.leave ?? null : null;
  // LEAVE-01A: the note "On leave" is editable; the leave type and reason are never copied (D-6),
  // and while the application is pending the note does not mention leave, because everyone can read it.
  const [note, setNote] = useState(leave?.approved ? "On leave" : "");
  const [reason, setReason] = useState<ReasonCategory | "">(leave ? "teacher_unavailable" : "");
  const entry = mode.kind === "cancel" || mode.kind === "substitute" ? mode.entry : null;
  const [substituteId, setSubstituteId] = useState("");
  const [replaced, setReplaced] = useState<number[]>(() => leave && entry?.routineTeachers.some(t => t.id === leave.teacherId) ? [leave.teacherId]
    : entry?.routineTeachers.length === 1 ? [entry.routineTeachers[0].id] : []);
  const pre = mode.kind === "makeup" ? mode.prefill : {};
  const [groupId, setGroupId] = useState(pre.groupId ? String(pre.groupId) : "");
  const [replaces, setReplaces] = useState(pre.replacesChangeId ? String(pre.replacesChangeId) : "");
  const [classDate, setClassDate] = useState(pre.classDate ?? date);
  const [start, setStart] = useState(pre.startMinutes != null ? clock(pre.startMinutes) : "");
  const [end, setEnd] = useState(pre.endMinutes != null ? clock(pre.endMinutes) : "");
  const [roomIds, setRoomIds] = useState<string[]>(() => [pre.roomIds?.[0] ? String(pre.roomIds[0]) : "", pre.roomIds?.[1] ? String(pre.roomIds[1]) : ""]);
  const [teacherIds, setTeacherIds] = useState<number[]>(pre.teacherIds ?? []);
  const [extraTeacher, setExtraTeacher] = useState("");
  const [confirmed, setConfirmed] = useState<Confirmation[]>([]);
  const [checked, setChecked] = useState<{ key: string; result: CheckResult } | null>(null);
  const group = groups.find(g => String(g.id) === groupId);
  // Every teacher that is saved has a box here, also one of the closed or cancelled class who is not assigned any more.
  const offeredTeachers = group ? [...new Set([...group.teacherIds, ...(pre.groupId === group.id ? pre.teacherIds ?? [] : []), ...teacherIds])] : [];
  // RUT-05B: verdicts for the make-up's time, so busy rooms and teachers cannot be chosen.
  const free = useAvailability(mode.kind === "makeup" && groupId && classDate && start && end && end > start ? { classDate, startTime: start, endTime: end, teachingGroupId: groupId } : null);
  const roomVerdict = (roomId: number) => free?.ok ? free.found.rooms.find(r => r.room.id === roomId) : undefined;
  const teacherVerdict = (teacherId: number) => free?.ok ? free.found.teachers.find(t => t.teacher.id === teacherId) : undefined;
  const useSlot = (slot: { startMinutes: number; endMinutes: number; freeTeachers: TeacherBrief[]; bestRoom: { id: number } | null }) => {
    setStart(clockOf(slot.startMinutes)); setEnd(clockOf(slot.endMinutes));
    setTeacherIds(slot.freeTeachers.map(t => t.id)); setExtraTeacher("");
    setRoomIds([slot.bestRoom ? String(slot.bestRoom.id) : "", ""]);
  };
  // Rooms in verdict order (free, needs confirmation, unavailable); busy rooms stay visible but cannot be chosen.
  const roomChoices = free?.ok
    ? [...free.found.rooms.map(v => v.room), ...rooms.filter(r => roomIds.includes(String(r.id)) && !free.found.rooms.some(v => v.room.id === r.id))]
    : rooms.filter(r => r.isActive || roomIds.includes(String(r.id)));
  const roomLabel = (roomId: number) => {
    const v = roomVerdict(roomId);
    if (!v) return "";
    const why = (v.reason ?? "").replace(/^[^:]*?(is |: )/, "").replace(/\.$/, "");
    return v.status === "free" ? " · free" : v.status === "confirm" ? ` · needs confirmation: ${why}` : ` · unavailable: ${why}`;
  };

  useEffect(() => { returnFocus.current = document.activeElement as HTMLElement | null; dialog.current?.showModal(); }, []);
  const close = useCallback(() => { dialog.current?.close(); onClose(); const target = returnFocus.current; if (target?.isConnected) target.focus(); }, [onClose]);

  const raw = useMemo((): Record<string, unknown> | null => {
    const link = mode.kind !== "makeup" && mode.kind !== "withdraw" && mode.leave ? { leaveRequestId: mode.leave.requestId } : {};
    if (mode.kind === "cancel") return { kind: "cancel", classDate: date, meetingId: mode.entry.meetingId, reasonCategory: reason, note, ...link };
    if (mode.kind === "substitute") return { kind: "substitute", classDate: date, meetingId: mode.entry.meetingId, substituteTeacherId: substituteId, replacedTeacherIds: replaced, note, ...link };
    if (mode.kind === "makeup") return { kind: "makeup", classDate, teachingGroupId: groupId, startTime: start, endTime: end, roomIds: roomIds.filter(Boolean),
      teacherIds: [...new Set([...teacherIds, ...(extraTeacher ? [Number(extraTeacher)] : [])])], replacesChangeId: replaces || null, note };
    return null;
  }, [mode, date, reason, note, substituteId, replaced, classDate, groupId, start, end, roomIds, teacherIds, extraTeacher, replaces]);
  // The note does not change the check, so it does not trigger one.
  // A result belongs to the values it answered; editing the form clears it.
  const formKey = JSON.stringify(mode.kind === "withdraw" ? { note } : raw);
  const result = answer?.key === formKey ? answer.response : null;
  const checkKey = mode.kind === "substitute" || mode.kind === "makeup" ? JSON.stringify({ ...raw, note: undefined }) : null;
  const ready = mode.kind === "substitute" ? !!substituteId && replaced.length > 0 : mode.kind === "makeup" ? !!groupId && !!start && !!end && !!roomIds[0] && !!classDate : false;

  useEffect(() => {
    if (!checkKey || !ready) return;
    let live = true;
    const timer = setTimeout(() => {
      // A placeholder note lets a stand-alone make-up parse; the note never changes the result.
      checkClassChangeAction({ ...JSON.parse(checkKey), note: "check" }).then(found => { if (live) setChecked({ key: checkKey, result: found }); })
        .catch(() => { if (live) setChecked({ key: checkKey, result: { ok: false, message: "The check could not be run. Try again.", items: [] } }); });
    }, 350);
    return () => { live = false; clearTimeout(timer); };
  }, [checkKey, ready]);
  const check = ready && checked?.key === checkKey ? checked.result : null;
  const checking = ready && !check;

  const needed = [...new Set((check?.items ?? []).flatMap(i => i.level === "confirm" && i.confirmation ? [i.confirmation] : []))];
  const blockers = (check?.items ?? []).filter(i => i.level === "blocker").length;
  const fieldErrors = result?.outcome?.kind === "validation" ? result.outcome.fieldErrors : {};
  const error = (field: string) => fieldErrors[field]?.[0] ?? check?.errors?.[field];

  async function submit() {
    if (pending) return;
    setPending(true); setAnswer(null);
    let response: ActionResult;
    try {
      response = mode.kind === "withdraw" ? await withdrawClassChangeAction(mode.change.id, note)
        : await recordClassChangeAction({ ...raw!, confirmations: confirmed.filter(c => needed.includes(c)) });
    } catch { response = { ok: false, message: "The result could not be confirmed. Reload the page to see the latest changes before trying again." }; }
    setPending(false);
    if (response.ok) { router.refresh(); onDone(response.message); dialog.current?.close(); return; }
    setAnswer({ key: formKey, response });
  }

  const title = mode.kind === "cancel" ? `Cancel ${mode.entry.courseCode} on ${longDay(date)}?` : mode.kind === "substitute" ? `Substitute for ${mode.entry.courseCode} on ${longDay(date)}`
    : mode.kind === "makeup" ? "Add a make-up class" : `Withdraw this ${KIND_NOUN[mode.change.kind]}?`;
  const noteField = (label: string, required: boolean) => <label className="mt-3 block text-[13px] font-semibold">{label}{required ? "" : " (optional)"}
    <textarea name="note" rows={2} maxLength={NOTE_MAX + 50} value={note} onChange={e => setNote(e.target.value)} className={control}
      aria-invalid={error(mode.kind === "withdraw" ? "reason" : "note") ? true : undefined} aria-describedby={`${id}-note-hint`} />
    <span id={`${id}-note-hint`} className={`mt-1 block text-[11.5px] ${error(mode.kind === "withdraw" ? "reason" : "note") ? "font-semibold text-[var(--color-clay)]" : "font-normal text-muted"}`}>{error(mode.kind === "withdraw" ? "reason" : "note") ?? NOTE_HINT}</span></label>;

  return <dialog ref={dialog} aria-labelledby={`${id}-title`} onCancel={e => { e.preventDefault(); close(); }}
    className="m-auto max-h-[calc(100dvh-24px)] w-[min(600px,calc(100vw-24px))] overflow-y-auto rounded-xl border border-[var(--color-line)] bg-sheet p-0 text-[var(--color-ink)] shadow-2xl backdrop:bg-[rgba(16,29,22,0.45)]">
    <form className="p-4 sm:p-5" noValidate onSubmit={e => { e.preventDefault(); void submit(); }}>
      <h2 id={`${id}-title`} className="font-display text-[18px] font-semibold leading-snug">{title}</h2>
      {entry && <p className="mt-1 text-[12.5px] text-muted">{fmtRange(entry.startMinutes, entry.endMinutes)} · {entry.audience} · {entry.rooms.map(r => r.code).join(" / ")} · {codes(entry.teachers)}</p>}
      {leave && <p className="mt-2 rounded-md border-l-4 border-l-[var(--color-gold)] bg-[var(--color-gold-tint)] px-2.5 py-1.5 text-[12.5px]">For {teachers.find(t => t.id === leave.teacherId)?.shortCode ?? "the teacher"}&apos;s leave. The change is linked to it; the leave type and reason are not copied.</p>}
      {mode.kind === "withdraw" && <p className="mt-1 text-[12.5px] text-muted">{shortDay(mode.change.classDate)} · {mode.change.summary}. It stays in history with your reason.</p>}

      {mode.kind === "cancel" && <fieldset className="mt-3"><legend className="text-[13px] font-semibold">Reason</legend>
        <div className="mt-1 flex flex-wrap gap-1.5" aria-invalid={error("reasonCategory") ? true : undefined}>{REASON_CATEGORIES.map(r => <label key={r}
          className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3 text-[12.5px] ${reason === r ? "border-[var(--color-pine)] bg-[var(--color-pine-tint)] font-semibold" : "border-[var(--color-line)] bg-white"}`}>
          <input type="radio" name="reasonCategory" value={r} checked={reason === r} onChange={() => setReason(r)} className="accent-[var(--color-pine)]" />{REASON_LABELS[r]}</label>)}</div>
        {error("reasonCategory") && <p className="mt-1 text-[12px] font-semibold text-[var(--color-clay)]">{error("reasonCategory")}</p>}
      </fieldset>}

      {mode.kind === "substitute" && <>
        <SubstitutePicker entry={mode.entry} date={date} value={substituteId} onChange={setSubstituteId} error={error("substituteTeacherId")} />
        {mode.entry.routineTeachers.length > 1 && <fieldset className="mt-3"><legend className="text-[13px] font-semibold">Replaces</legend>
          <div className="mt-1 flex flex-wrap gap-3">{mode.entry.routineTeachers.map(t => <label key={t.id} className="inline-flex min-h-11 items-center gap-2 text-[13px]">
            <input type="checkbox" checked={replaced.includes(t.id)} onChange={e => setReplaced(cur => e.target.checked ? [...cur, t.id] : cur.filter(x => x !== t.id))} className="h-5 w-5 accent-[var(--color-pine)]" />{t.shortCode}</label>)}</div>
        </fieldset>}
      </>}

      {mode.kind === "makeup" && <>
        <label className="mt-3 block text-[13px] font-semibold">Class group
          <select name="teachingGroupId" value={groupId} onChange={e => { setGroupId(e.target.value); setReplaces(""); setTeacherIds([]); setExtraTeacher(""); }} className={control} aria-invalid={error("teachingGroupId") ? true : undefined}>
            <option value="">Choose a class group</option>{groups.map(g => <option key={g.id} value={g.id}>{g.label} · {g.title}</option>)}</select></label>
        {group && <label className="mt-3 block text-[13px] font-semibold">Replaces
          <select name="replacesChangeId" value={replaces} onChange={e => setReplaces(e.target.value)} className={control} aria-invalid={error("replacesChangeId") ? true : undefined}>
            <option value="">Stand-alone (give a reason)</option>
            {group.cancellations.map(c => <option key={c.id} value={c.id}>{shortDay(c.classDate)} · {fmtRange(c.startMinutes, c.endMinutes)} (cancelled)</option>)}</select>
          {error("replacesChangeId") && <span className="mt-1 block text-[12px] text-[var(--color-clay)]">{error("replacesChangeId")}</span>}</label>}
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="text-[13px] font-semibold">Date<input name="classDate" type="date" value={classDate} onChange={e => setClassDate(e.target.value)} className={control} aria-invalid={error("classDate") ? true : undefined} /></label>
          <label className="text-[13px] font-semibold">Start<input name="startTime" type="time" step={300} value={start} onChange={e => setStart(e.target.value)} className={control} aria-invalid={error("startTime") ? true : undefined} /></label>
          <label className="text-[13px] font-semibold">End<input name="endTime" type="time" step={300} value={end} onChange={e => setEnd(e.target.value)} className={control} aria-invalid={error("endTime") ? true : undefined} /></label>
        </div>
        {(error("startTime") || error("endTime") || error("classDate")) && <p className="mt-1 text-[12px] text-[var(--color-clay)]">{error("classDate") ?? error("startTime") ?? error("endTime")}</p>}
        <SlotSuggestions classDate={classDate} groupId={groupId} replaces={replaces} onUse={useSlot} />
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {[0, 1].map(i => <label key={i} className="text-[13px] font-semibold">{i === 0 ? "Room" : "Second room (optional)"}
            <select name={i === 0 ? "roomIds" : undefined} value={roomIds[i]} onChange={e => setRoomIds(cur => cur.map((v, j) => j === i ? e.target.value : v))} className={control} aria-invalid={i === 0 && error("roomIds") ? true : undefined}>
              <option value="">{i === 0 ? "Choose a room" : "None"}</option>{roomChoices.map(r => <option key={r.id} value={r.id} disabled={roomVerdict(r.id)?.status === "unavailable" && !roomIds.includes(String(r.id))}>{r.code}{roomLabel(r.id)}</option>)}</select></label>)}
        </div>
        {group && <fieldset className="mt-3"><legend className="text-[13px] font-semibold">Teachers</legend>
          <div className="mt-1 flex flex-wrap gap-x-4">{offeredTeachers.map(tid => teachers.find(t => t.id === tid)).filter((t): t is TeacherBrief => !!t).map(t => <label key={t.id} className="inline-flex min-h-11 items-center gap-2 text-[13px]">
            <input type="checkbox" checked={teacherIds.includes(t.id)} onChange={e => setTeacherIds(cur => e.target.checked ? [...cur, t.id] : cur.filter(x => x !== t.id))} className="h-5 w-5 accent-[var(--color-pine)]" />{t.shortCode}{group.teacherIds.includes(t.id) ? " (assigned)" : " (not assigned now)"}{teacherVerdict(t.id) ? teacherVerdict(t.id)!.status === "free" ? " · free" : " · busy" : ""}</label>)}</div>
          <label className="mt-1 block text-[12.5px] font-semibold">Or another teacher
            <select value={extraTeacher} onChange={e => setExtraTeacher(e.target.value)} className={control}><option value="">None</option>
              {teachers.filter(t => t.status === "active" && !offeredTeachers.includes(t.id) && (!free?.ok || teacherVerdict(t.id)?.status === "free" || String(t.id) === extraTeacher)).map(t => <option key={t.id} value={t.id}>{t.shortCode} · {t.fullName}{free?.ok ? " · free" : ""}</option>)}</select></label>
          {free?.ok && <p className="mt-1 text-[11.5px] text-muted">Only teachers free at this time are listed.</p>}
          {error("teacherIds") && <p className="mt-1 text-[12px] text-[var(--color-clay)]">{error("teacherIds")}</p>}
        </fieldset>}
      </>}

      {mode.kind === "cancel" && noteField("Note", true)}
      {mode.kind === "substitute" && noteField("Note", true)}
      {mode.kind === "makeup" && noteField(replaces ? "Note" : "Reason", !replaces)}
      {mode.kind === "withdraw" && noteField("Reason for withdrawing", true)}

      {mode.kind === "cancel" && <p className="mt-3 text-[12px] text-muted">The weekly routine and published versions stay as they are. Teachers and coordinators see this class as cancelled on Today, My routine and Class changes.</p>}

      {(mode.kind === "substitute" || mode.kind === "makeup") && <section aria-live="polite" aria-busy={checking} className="mt-4 rounded-md border border-[var(--color-line)] bg-white p-3 text-[12.5px]">
        <h3 className="font-semibold">Checks{raw?.classDate ? ` for ${longDay(String(raw.classDate))}` : ""}{mode.kind === "makeup" && start && end ? `, ${start}–${end}` : ""}</h3>
        {!ready ? <p className="mt-1 text-muted">Complete the {mode.kind === "makeup" ? "class group, date, times and room" : "substitute teacher"} to check for clashes.</p>
          : checking && !check ? <p className="mt-1 text-muted">Checking…</p>
          : check ? <>
            {!check.items.length && <p className="mt-1">{check.message}</p>}
            <ul className="mt-1 space-y-1">{check.items.map((item, i) => <li key={`${item.code}-${i}`}>
              <Tag tone={item.level === "blocker" ? "text-[var(--color-clay)]" : item.level === "confirm" ? "text-[var(--color-gold-text)]" : item.level === "clear" ? "text-[var(--color-pine)]" : "text-muted"}>
                {item.level === "blocker" ? "Blocker" : item.level === "confirm" ? "Confirm" : item.level === "clear" ? "Clear" : "Note"}</Tag>{item.message}
              {item.entryKey && String(raw?.classDate) === date && <> <a href={`#entry-${item.entryKey}`} onClick={() => close()} className="font-semibold text-[var(--color-pine)] underline underline-offset-2">Show class</a></>}
            </li>)}</ul>
            {needed.map(c => <label key={c} className="mt-2 flex min-h-11 items-center gap-2 font-semibold"><input type="checkbox" checked={confirmed.includes(c)}
              onChange={e => setConfirmed(cur => e.target.checked ? [...cur, c] : cur.filter(x => x !== c))} className="h-5 w-5 accent-[var(--color-pine)]" />{CONFIRMATION_LABELS[c]}</label>)}
          </> : null}
      </section>}

      {result && <div role="alert" className="mt-3 border-l-4 border-[var(--color-clay)] bg-[var(--color-clay-tint)] px-3 py-2 text-[12.5px]">
        <p className="font-semibold">{result.message}</p>
        {result.issues && result.issues.some(issue => issue.detail !== result.message) && <ul className="mt-1 list-disc pl-5">{result.issues.filter(issue => issue.detail !== result.message).map((issue, i) => <li key={i}>{issue.detail}</li>)}</ul>}
      </div>}

      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        {(mode.kind === "makeup" || mode.kind === "substitute") && blockers > 0 && <span className="mr-auto text-[12px] font-semibold text-[var(--color-clay)]">Resolve the blocker(s) to save.</span>}
        <button type="button" onClick={close} className={`${button} border-[var(--color-line)] bg-sheet font-medium`}>{mode.kind === "cancel" ? "Keep the class" : "Close"}</button>
        <button type="submit" disabled={pending || ((mode.kind === "makeup" || mode.kind === "substitute") && (!ready || checking || blockers > 0 || needed.some(c => !confirmed.includes(c))))}
          className={`${button} ${mode.kind === "cancel" || mode.kind === "withdraw" ? "border-[var(--color-clay)] bg-[var(--color-clay)]" : "border-[var(--color-pine)] bg-[var(--color-pine)]"} text-white`}>
          {pending ? "Saving…" : mode.kind === "cancel" ? "Cancel this class" : mode.kind === "withdraw" ? "Withdraw change" : "Save change"}</button>
      </div>
    </form>
  </dialog>;
}
