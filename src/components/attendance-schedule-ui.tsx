"use client";

/**
 * ATT-03B: the schedule basis fields (routine class or unscheduled), the create
 * form with calendar check and phase suggestion, and the Edit details dialog.
 * The server re-derives every suggestion on write.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { DatedChanges, MakeupChoice, RoutineChoice } from "@/lib/academic-operations";
import {
  UNSCHEDULED_KINDS, UNSCHEDULED_KIND_LABELS, UNSCHEDULED_REASON_HINT, WEEKDAY_PLURAL, calendarCheck, routineClassesOn, routineLabel, suggestPhase, weekdayOf,
  type RoutineSource, type UnscheduledKind,
} from "@/lib/attendance-schedule";
import { effectiveWeekdayOf, followsRoutineLabel, type CalendarEntry, type CalendarTerm, type TeachingRange } from "@/lib/calendar-records";
import { REASON_MAX } from "@/lib/attendance-lifecycle";
import { fmtDate, fmtRange } from "@/lib/time";

export interface TermCalendarData { term: CalendarTerm; teaching: Pick<TeachingRange, "start" | "end"> | null; entries: CalendarEntry[] }
export interface BasisState { basis: "routine" | "class_change" | "unscheduled" | null; meetingId: number | null; changeId: number | null; kind: UnscheduledKind; reason: string; startTime: string; endTime: string }
export const emptyBasis = (): BasisState => ({ basis: null, meetingId: null, changeId: null, kind: "makeup", reason: "", startTime: "", endTime: "" });

const control = "mt-1 block w-full min-h-11 rounded-md border border-[var(--color-line)] bg-white px-2.5 py-2 text-[13px] font-normal";
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const shortDate = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return y && m && d ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : iso; };

export type DatedRoutineChoice = RoutineChoice & { substitute?: string; changeId?: number };
export interface Choices { classes: DatedRoutineChoice[]; published: boolean; cancelled: Array<RoutineChoice & { note: string }>; makeups: MakeupChoice[]; unscheduled: boolean }

/** Routine classes and make-ups for a date after day swaps (CAL-01B) and class changes (RUT-05A), or the reason none apply. */
export function routineChoices(routine: RoutineSource<RoutineChoice> | null, date: string, dated?: DatedChanges | null, calendarEntries?: readonly CalendarEntry[] | null): Choices {
  if (!routine || weekdayOf(date) == null) return { classes: [], published: false, cancelled: [], makeups: [], unscheduled: !dated?.cover };
  const effectiveWeekday = calendarEntries?.length ? effectiveWeekdayOf(date, calendarEntries) : null;
  const { classes, published } = routineClassesOn(routine, date, undefined, effectiveWeekday);
  const cancelled = classes.flatMap(item => { const change = dated?.cancelled.find(c => c.meetingId === item.id && c.classDate === date); return change ? [{ ...item, note: change.note }] : []; });
  const open = classes.filter(item => !cancelled.some(c => c.id === item.id)).map((item): DatedRoutineChoice => {
    const change = dated?.substitutes.find(c => c.meetingId === item.id && c.classDate === date);
    return change ? { ...item, substitute: change.teacher, changeId: change.changeId } : item;
  });
  const cover = dated?.cover;
  return {
    classes: cover ? open.filter(item => item.changeId != null && cover.includes(item.changeId)) : open, published, cancelled,
    makeups: (dated?.makeups ?? []).filter(item => item.classDate === date && (!cover || cover.includes(item.changeId))), unscheduled: !cover,
  };
}

/** Pick the class when exactly one applies (ATT-01 rule: auto-selected but still visible), otherwise keep a valid choice. */
export function settleBasis(state: BasisState, choices: Pick<Choices, "classes" | "makeups" | "unscheduled">, preferred?: { meetingId?: number | null; changeId?: number | null }): BasisState {
  const { classes, makeups } = choices;
  if (state.basis === "routine" && classes.some(item => item.id === state.meetingId)) return state;
  if (state.basis === "class_change" && makeups.some(item => item.changeId === state.changeId)) return state;
  const wantedMakeup = preferred?.changeId != null ? makeups.find(item => item.changeId === preferred.changeId) : undefined;
  if (wantedMakeup) return { ...state, basis: "class_change", meetingId: null, changeId: wantedMakeup.changeId };
  const wanted = preferred?.meetingId != null ? classes.find(item => item.id === preferred.meetingId) : classes.length === 1 && !makeups.length ? classes[0] : undefined;
  if (wanted) return { ...state, basis: "routine", meetingId: wanted.id, changeId: null };
  if (!wanted && makeups.length === 1 && !classes.length) return { ...state, basis: "class_change", meetingId: null, changeId: makeups[0].changeId };
  const any = classes.length + makeups.length > 0;
  return { ...state, basis: state.basis === "unscheduled" && choices.unscheduled ? "unscheduled" : any || !choices.unscheduled ? null : "unscheduled", meetingId: null, changeId: null };
}

/** The routine, make-up or unscheduled choice with its dependent fields. */
export function ScheduleFields({ date, classes, published, cancelled = [], makeups = [], unscheduled = true, value, onChange, disabled, errors = {} }: {
  date: string; classes: DatedRoutineChoice[]; published: boolean; cancelled?: Choices["cancelled"]; makeups?: MakeupChoice[]; unscheduled?: boolean;
  value: BasisState; onChange: (next: BasisState) => void; disabled?: boolean; errors?: Record<string, string | undefined>;
}) {
  const id = useId();
  const weekday = weekdayOf(date);
  const selected = value.basis === "routine" ? classes.find(item => item.id === value.meetingId) : value.basis === "class_change" ? makeups.find(item => item.changeId === value.changeId) : undefined;
  const card = (on: boolean) => `flex min-h-11 cursor-pointer items-start gap-2.5 rounded-md border bg-white px-3 py-2.5 text-[12.5px] ${on ? "border-[var(--color-pine)] bg-[var(--color-pine-tint)] shadow-[inset_4px_0_0_var(--color-pine)]" : "border-[var(--color-line)]"}`;
  return <fieldset className="min-w-0" disabled={disabled}>
    <legend className="text-[13px] font-semibold">Which class is this?</legend>
    {weekday != null && classes.length === 0 && makeups.length === 0 && !cancelled.length && <p className="mt-0.5 text-[12px] text-muted">{unscheduled ? `No routine class for this group on ${WEEKDAY_PLURAL[weekday]}.` : "You are not covering a class of this group on this date."}</p>}
    {cancelled.length > 0 && <ul className="mt-1 space-y-0.5 text-[12px]">{cancelled.map(item => <li key={item.id} className="border-l-[3px] border-[var(--color-clay)] bg-wash px-2.5 py-1">
      <b>{routineLabel(item)}</b> is cancelled on this date{item.note ? ` · ${item.note}` : ""}. No roll-call is taken for it.</li>)}</ul>}
    <div role="radiogroup" aria-invalid={errors.basis || errors.meetingId || errors.changeId ? true : undefined} aria-describedby={errors.meetingId || errors.changeId ? `${id}-meeting-error` : undefined}
      className="mt-1.5 grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">
      {classes.map(item => <label key={item.id} className={card(value.basis === "routine" && value.meetingId === item.id)}>
        <input type="radio" name={`${id}-basis`} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-pine)]" checked={value.basis === "routine" && value.meetingId === item.id}
          onChange={() => onChange({ ...value, basis: "routine", meetingId: item.id, changeId: null })} />
        <span className="min-w-0"><b className="block">{routineLabel(item)}</b>
          <span className="text-muted">{[item.rooms.join(" / "), item.substitute ? `Substitute ${item.substitute}` : item.teachers.join(", "), published ? "Published routine" : "Working draft routine"].filter(Boolean).join(" · ")}</span></span>
      </label>)}
      {makeups.map(item => <label key={`m${item.changeId}`} className={card(value.basis === "class_change" && value.changeId === item.changeId)}>
        <input type="radio" name={`${id}-basis`} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-pine)]" checked={value.basis === "class_change" && value.changeId === item.changeId}
          onChange={() => onChange({ ...value, basis: "class_change", meetingId: null, changeId: item.changeId })} />
        <span className="min-w-0"><b className="block">Make-up · {fmtRange(item.startMinutes, item.endMinutes)}</b>
          <span className="text-muted">{[item.rooms.join(" / "), item.teachers.join(", "), "Recorded class change"].filter(Boolean).join(" · ")}</span></span>
      </label>)}
      {unscheduled && <label className={card(value.basis === "unscheduled")}>
        <input type="radio" name={`${id}-basis`} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-pine)]" checked={value.basis === "unscheduled"}
          onChange={() => onChange({ ...value, basis: "unscheduled", meetingId: null, changeId: null })} />
        <span className="min-w-0"><b className="block">Unscheduled class</b><span className="text-muted">Extra or moved class not recorded as a make-up — give a reason</span></span>
      </label>}
    </div>
    {(errors.meetingId || errors.changeId) && <p id={`${id}-meeting-error`} className="mt-1 text-[12px] font-semibold text-[var(--color-clay)]">{errors.meetingId ?? errors.changeId}</p>}
    {selected && <p className="mt-2 text-[12px] text-muted">Time from the {value.basis === "class_change" ? "make-up" : "routine"}: <strong className="text-[var(--color-ink)]">{fmtRange(selected.startMinutes, selected.endMinutes)}</strong>.{unscheduled ? " To record a different time, choose Unscheduled class." : ""}</p>}
    {value.basis === "unscheduled" && <div className="mt-3 grid gap-3 sm:grid-cols-3">
      <label className="text-[12.5px] font-semibold">Kind
        <select name="unscheduledKind" value={value.kind} onChange={event => onChange({ ...value, kind: event.target.value as UnscheduledKind })} className={control}
          aria-invalid={errors.unscheduledKind ? true : undefined}>
          {UNSCHEDULED_KINDS.map(kind => <option key={kind} value={kind}>{UNSCHEDULED_KIND_LABELS[kind]}</option>)}
        </select></label>
      <label className="text-[12.5px] font-semibold">Start (optional)
        <input name="startTime" type="time" value={value.startTime} onChange={event => onChange({ ...value, startTime: event.target.value })} className={control}
          aria-invalid={errors.startTime ? true : undefined} /></label>
      <label className="text-[12.5px] font-semibold">End (optional)
        <input name="endTime" type="time" value={value.endTime} onChange={event => onChange({ ...value, endTime: event.target.value })} className={control}
          aria-invalid={errors.endTime ? true : undefined} /></label>
      <label className="text-[12.5px] font-semibold sm:col-span-3">Reason
        <textarea name="unscheduledReason" rows={2} maxLength={REASON_MAX + 50} value={value.reason} onChange={event => onChange({ ...value, reason: event.target.value })}
          className={control} aria-invalid={errors.unscheduledReason ? true : undefined} aria-describedby={`${id}-reason-hint`} />
        <span id={`${id}-reason-hint`} className="mt-1 block text-[11.5px] font-normal text-muted">{UNSCHEDULED_REASON_HINT}</span></label>
    </div>}
  </fieldset>;
}

/** Calendar status for a date in words, with the confirmation D-8 requires. */
function CalendarNotice({ date, calendar, hold, onHold, disabled, error, recorded }: { date: string; calendar: TermCalendarData | null; hold: boolean; onHold: (value: boolean) => void; disabled?: boolean; error?: string; recorded?: boolean }) {
  if (!calendar || weekdayOf(date) == null) return null;
  const raw = calendarCheck(date, calendar.term, calendar.teaching, calendar.entries);
  // A make-up held on a closure was confirmed when it was recorded (RUT-05A D-5).
  const check = recorded ? { ...raw, needsConfirmation: false } : raw;
  const tone = check.refused ? "border-[var(--color-clay)] bg-[var(--color-clay-tint)]" : check.needsConfirmation ? "border-[var(--color-gold)] bg-[var(--color-gold-tint)]" : "border-[var(--color-pine)] bg-[var(--color-pine-tint)]";
  const listed = check.closures.length ? check.closures : check.entries;
  return <div role="status" className={`mt-3 border-l-4 px-3 py-2 text-[12.5px] ${tone}`}>
    <p><strong>{check.label} on {fmtDate(date)}.</strong>{check.status === "no_teaching_dates" ? " Check the term calendar before holding the class." : ""}</p>
    {check.daySwap && <p className="mt-0.5 font-semibold text-[var(--color-gold-text)]">Day swap: {followsRoutineLabel(check.daySwap.followsWeekday)} ({check.daySwap.title}).</p>}
    {listed.length > 0 && <ul className="mt-0.5">{listed.map(entry => <li key={entry.id}>{entry.title} · {entry.startDate === entry.endDate ? shortDate(entry.startDate) : `${shortDate(entry.startDate)}–${shortDate(entry.endDate)}`}{entry.source ? ` · source: ${entry.source}` : ""}</li>)}</ul>}
    {check.status === "teaching" && !listed.length && <p className="text-muted">No holidays or exams are recorded on this date.</p>}
    {check.refused && <p>Choose a date within {calendar.term.name}.</p>}
    {check.needsConfirmation && <label className="mt-1 flex min-h-11 items-center gap-2 font-semibold">
      <input type="checkbox" name="holdAnyway" value="yes" checked={hold} disabled={disabled} onChange={event => onHold(event.target.checked)}
        aria-invalid={error ? true : undefined} className="h-5 w-5 accent-[var(--color-pine)]" />Hold this class anyway</label>}
  </div>;
}

export interface CreatePrefill { date: string; meetingId: number | null; changeId?: number | null; teacherId: number | null }
export function AttendanceCreateForm({ groupId, teachers, routine, dated = null, calendar, rosterCount, prefill, pending, disabled, errors, onSubmit, feedback }: {
  groupId: number; teachers: Array<{ id: number; shortCode: string }>; routine: RoutineSource<RoutineChoice> | null; dated?: DatedChanges | null; calendar: TermCalendarData | null;
  rosterCount: number; prefill?: CreatePrefill; pending: boolean; disabled: boolean; errors: Record<string, string | undefined>;
  onSubmit: (data: FormData, reset: () => void) => void; feedback: ReactNode;
}) {
  const termStart = calendar?.term.startDate, termEnd = calendar?.term.endDate;
  const [date, setDate] = useState(prefill?.date ?? "");
  const initial = useMemo(() => routineChoices(routine, prefill?.date ?? "", dated, calendar?.entries), [routine, prefill?.date, dated, calendar?.entries]);
  const [basis, setBasis] = useState<BasisState>(() => settleBasis(emptyBasis(), initial, { meetingId: prefill?.meetingId, changeId: prefill?.changeId }));
  const [phase, setPhase] = useState<"midterm" | "final">(() => (prefill?.date && calendar ? suggestPhase(prefill.date, calendar.entries)?.phase : undefined) ?? "midterm");
  const [phaseTouched, setPhaseTouched] = useState(false);
  const [teacherId, setTeacherId] = useState(prefill?.teacherId != null && teachers.some(t => t.id === prefill.teacherId) ? String(prefill.teacherId) : "");
  const [hold, setHold] = useState(false);
  const choices = routineChoices(routine, date, dated, calendar?.entries);
  const suggestion = calendar && date ? suggestPhase(date, calendar.entries) : null;
  const check = calendar && weekdayOf(date) != null ? calendarCheck(date, calendar.term, calendar.teaching, calendar.entries) : null;
  const recorded = basis.basis === "class_change";
  const ready = !!date && weekdayOf(date) != null && basis.basis != null && !check?.refused && (!check?.needsConfirmation || hold || recorded) && rosterCount > 0;


  function changeDate(next: string) {
    setDate(next); setHold(false);
    setBasis(current => settleBasis(current, routineChoices(routine, next, dated, calendar?.entries)));
    const suggested = calendar && next ? suggestPhase(next, calendar.entries) : null;
    if (!phaseTouched && suggested) setPhase(suggested.phase);
  }
  const reset = useCallback(() => { setDate(""); setBasis(emptyBasis()); setHold(false); setPhaseTouched(false); setPhase("midterm"); }, []);

  return <form className="p-4" noValidate onSubmit={(event) => {
    event.preventDefault();
    if (!ready) return;
    const data = new FormData();
    data.set("teachingGroupId", String(groupId)); data.set("classDate", date); data.set("phase", phase); data.set("teacherId", teacherId);
    data.set("basis", basis.basis!);
    if (basis.basis === "routine") data.set("meetingId", String(basis.meetingId ?? ""));
    else if (basis.basis === "class_change") data.set("changeId", String(basis.changeId ?? ""));
    else { data.set("unscheduledKind", basis.kind); data.set("unscheduledReason", basis.reason); data.set("startTime", basis.startTime); data.set("endTime", basis.endTime); }
    if (hold && !recorded) data.set("holdAnyway", "yes");
    onSubmit(data, reset);
  }}>
    <fieldset className="contents" disabled={pending}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-[12.5px] font-semibold">Date
          <input name="classDate" type="date" min={termStart} max={termEnd} value={date} required onChange={event => changeDate(event.target.value)}
            className={control} aria-invalid={errors.classDate ? true : undefined} /></label>
        <label className="text-[12.5px] font-semibold">Phase
          <select name="phase" value={phase} onChange={event => { setPhase(event.target.value as "midterm" | "final"); setPhaseTouched(true); }} className={control}
            aria-invalid={errors.phase ? true : undefined} aria-describedby={suggestion ? "attendance-phase-hint" : undefined}>
            <option value="midterm">Before / midterm</option><option value="final">After midterm / final</option></select>
          {suggestion && <span id="attendance-phase-hint" className="mt-1 block text-[11.5px] font-normal text-muted">
            Suggested from the calendar: {suggestion.phase === "midterm" ? "before" : "after"} midterm exams {shortDate(suggestion.examStart)}–{shortDate(suggestion.examEnd)}.</span>}
        </label>
        <label className="text-[12.5px] font-semibold">Teacher
          <select name="teacherId" value={teacherId} onChange={event => setTeacherId(event.target.value)} className={control} aria-invalid={errors.teacherId ? true : undefined}>
            <option value="">—</option>{teachers.map(teacher => <option key={teacher.id} value={teacher.id}>{teacher.shortCode}</option>)}</select></label>
      </div>
      {date && weekdayOf(date) != null ? <div className="mt-4">
        <ScheduleFields date={date} classes={choices.classes} published={choices.published} cancelled={choices.cancelled} makeups={choices.makeups} unscheduled={choices.unscheduled}
          value={basis} onChange={setBasis} errors={errors} />
        <CalendarNotice date={date} calendar={calendar} hold={hold} onHold={setHold} error={errors.holdAnyway} recorded={recorded} />
      </div> : <p className="mt-3 text-[12px] text-muted">Choose a date to see this group&apos;s routine classes and the calendar for that day.</p>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-line-soft)] pt-3">
        <span className="text-[12px] text-muted">{rosterCount ? <>{rosterCount} student(s) on the roster will start as <strong className="text-[var(--color-ink)]">Present</strong>.</> : "Add or import students before creating a session."}</span>
        <button id="attendance-create-submit" type="submit" disabled={pending || disabled || !ready}
          className="min-h-11 rounded-md bg-[var(--color-pine)] px-4 text-[13px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">Create and open roll-call</button>
      </div>
    </fieldset>
    {feedback}
  </form>;
}

export interface DetailsSession { id: number; classDate: string; revision: number; scheduleBasis: string; meetingId: number | null; unscheduledKind: string | null; unscheduledReason: string | null;
  startMinutes: number | null; endMinutes: number | null; basisLabel: string }
export type DetailsResult = { basis: "routine" | "unscheduled"; meetingId: number | null; unscheduledKind: string | null; unscheduledReason: string | null; startTime: string | null; endTime: string | null };

/** Edit details dialog: resolves the chosen basis, or null when cancelled. */
export function useDetailsDialog(routine: RoutineSource<RoutineChoice> | null, dated: DatedChanges | null = null, calendarEntries?: readonly CalendarEntry[] | null): [(session: DetailsSession) => Promise<DetailsResult | null>, ReactNode] {
  const [session, setSession] = useState<DetailsSession | null>(null);
  const [value, setValue] = useState<BasisState>(emptyBasis());
  const [error, setError] = useState<string | null>(null);
  const resolver = useRef<((value: DetailsResult | null) => void) | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const settle = useCallback((result: DetailsResult | null) => {
    resolver.current?.(result); resolver.current = null; setSession(null); dialog.current?.close();
    const target = returnFocus.current; returnFocus.current = null; if (target?.isConnected) target.focus();
  }, []);
  useEffect(() => { const element = dialog.current; if (session && element && !element.open) element.showModal(); }, [session]);

  const ask = useCallback((next: DetailsSession) => {
    resolver.current?.(null);
    returnFocus.current = document.activeElement as HTMLElement | null;
    const kind = UNSCHEDULED_KINDS.includes(next.unscheduledKind as UnscheduledKind) ? next.unscheduledKind as UnscheduledKind : "makeup";
    const times = { startTime: next.startMinutes != null ? hhmm(next.startMinutes) : "", endTime: next.endMinutes != null ? hhmm(next.endMinutes) : "" };
    const classes = routineChoices(routine, next.classDate, dated, calendarEntries).classes.filter(item => !item.substitute);
    const matching = next.scheduleBasis === "unrecorded" ? classes.find(item => item.id === next.meetingId || (item.startMinutes === next.startMinutes && item.endMinutes === next.endMinutes)) : undefined;
    setValue(next.scheduleBasis === "routine" ? { ...emptyBasis(), ...times, basis: "routine", meetingId: next.meetingId }
      : next.scheduleBasis === "unscheduled" ? { ...emptyBasis(), ...times, basis: "unscheduled", kind, reason: next.unscheduledReason ?? "" }
      : matching ? { ...emptyBasis(), ...times, basis: "routine", meetingId: matching.id } : { ...emptyBasis(), ...times });
    setError(null); setSession(next);
    return new Promise<DetailsResult | null>((resolve) => { resolver.current = resolve; });
  }, [routine, dated, calendarEntries]);

  // Make-ups and substitute classes are started from their own roll-call, not moved into (RUT-05A).
  const found = session ? routineChoices(routine, session.classDate, dated, calendarEntries) : null;
  const choices = { classes: found?.classes.filter(item => !item.substitute) ?? [], published: found?.published ?? false, cancelled: found?.cancelled ?? [] };
  function submitRequest() {
    if (value.basis == null || value.basis === "class_change") { setError("Choose a routine class or Unscheduled class."); return; }
    if (value.basis === "routine" && value.meetingId == null) { setError("Choose a routine class."); return; }
    if (value.basis === "unscheduled" && value.reason.replace(/\s+/g, " ").trim().length < 3) { setError("Enter a reason of 3–300 characters."); return; }
    settle({ basis: value.basis, meetingId: value.basis === "routine" ? value.meetingId : null, unscheduledKind: value.basis === "unscheduled" ? value.kind : null,
      unscheduledReason: value.basis === "unscheduled" ? value.reason : null, startTime: value.basis === "unscheduled" ? value.startTime || null : null, endTime: value.basis === "unscheduled" ? value.endTime || null : null });
  }

  const element = <dialog ref={dialog} aria-labelledby="details-title" onCancel={(event) => { event.preventDefault(); settle(null); }}
    className="m-auto w-[min(560px,calc(100vw-32px))] rounded-xl border border-[var(--color-line)] bg-sheet p-0 text-[var(--color-ink)] shadow-2xl backdrop:bg-[rgba(16,29,22,0.45)]">
    {session ? <form className="p-5" onSubmit={(event) => { event.preventDefault(); submitRequest(); }}>
      <h2 id="details-title" className="font-display text-[18px] font-semibold leading-snug">Edit details · {fmtDate(session.classDate)} session</h2>
      <p className="mt-1 text-[12.5px] text-muted">Currently: {session.basisLabel}{session.scheduleBasis === "unrecorded" ? " (created before schedule details were recorded)" : ""}</p>
      <div className="mt-3"><ScheduleFields date={session.classDate} classes={choices.classes} published={choices.published} cancelled={choices.cancelled} value={value} onChange={(next) => { setValue(next); setError(null); }} /></div>
      <p className="mt-3 text-[11.5px] text-muted">The change is kept in the session history with before and after values. It is refused if the session changed meanwhile or if it would duplicate another session.</p>
      {error && <p role="alert" className="mt-2 text-[12px] font-semibold text-[var(--color-clay)]">{error}</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => settle(null)} className="min-h-9 rounded-md border border-[var(--color-line)] bg-sheet px-4 text-[13.5px] font-medium">Cancel</button>
        <button type="submit" className="min-h-9 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white">Save details</button>
      </div>
    </form> : null}
  </dialog>;
  return [ask, element];
}
