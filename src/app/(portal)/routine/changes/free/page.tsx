import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { can, requireActor } from "@/lib/auth";
import { getPortalData } from "@/lib/data";
import { loadClassChangeState } from "@/lib/class-change-store";
import {
  LEAVE_NOTE, TIER_LABELS, audienceLabel, availabilityAt, clock, parseClassDate, parseClock, scheduleOn, shortDate,
  type RoomVerdict, type TeacherVerdict,
} from "@/lib/class-changes";
import { ROOM_CAPABILITIES } from "@/lib/room-records";
import { fmtRange, fmtTime } from "@/lib/time";

export const dynamic = "force-dynamic";

const control = "mt-1 block w-full min-h-11 rounded-md border border-[#818f83] bg-white px-2.5 py-2 text-[13px] font-normal";
const button = "inline-flex min-h-11 items-center justify-center rounded-md border px-3 text-[13px] font-semibold";
const str = (v: string | string[] | undefined) => typeof v === "string" ? v.trim() : "";

/** RUT-05B Find free (D-1, D-2, D-5): who and which rooms are free at a time on a date. Read-only, for every internal user. */
export default async function FindFreePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const data = await getPortalData();
  const actor = await requireActor();
  const state = await loadClassChangeState(data);
  const { ctx, env, today } = state;
  const canEdit = data.term.status === "active" && await can(actor, "manage_routine");

  const errors: Record<string, string> = {};
  const askedDate = str(query.date);
  const date = askedDate ? parseClassDate(askedDate) : (today < ctx.term.startDate ? ctx.term.startDate : today > ctx.term.endDate ? ctx.term.endDate : today);
  if (!date) errors.date = "Choose a real date.";
  const startRaw = str(query.start), endRaw = str(query.end);
  const start = startRaw ? parseClock(startRaw) : null, end = endRaw ? parseClock(endRaw) : null;
  if (startRaw && start == null) errors.start = "Enter a start time on a 5-minute step.";
  if (endRaw && end == null) errors.end = "Enter an end time on a 5-minute step.";
  else if (start != null && end != null && end <= start) errors.end = "End after the start time.";
  const groupRaw = str(query.group);
  const group = groupRaw ? ctx.groups.find(g => String(g.id) === groupRaw) ?? null : null;
  if (groupRaw && !group) errors.group = "Choose a listed class group.";
  const seatsRaw = str(query.seats);
  const seats = seatsRaw && /^\d{1,4}$/.test(seatsRaw) && Number(seatsRaw) > 0 ? Number(seatsRaw) : null;
  if (seatsRaw && seats == null) errors.seats = "Enter a positive whole number of seats.";
  const capabilityRaw = str(query.capability);
  const capability = (ROOM_CAPABILITIES as readonly string[]).includes(capabilityRaw) ? capabilityRaw : null;
  if (capabilityRaw && !capability) errors.capability = "Choose a listed capability.";

  const ready = !!date && start != null && end != null && !Object.keys(errors).length;
  const schedule = ready ? scheduleOn(ctx, date!) : null;
  const found = ready ? availabilityAt(ctx, schedule!, env, { classDate: date!, startMinutes: start!, endMinutes: end!, teachingGroupId: group?.id ?? null,
    seats: group ? null : seats, capability: group ? null : capability }) : null;
  const free = found?.teachers.filter(t => t.status === "free") ?? [], busy = found?.teachers.filter(t => t.status === "busy") ?? [];
  const roomGroups = (["free", "confirm", "unavailable"] as const).map(status => ({ status, rows: found?.rooms.filter(r => r.status === status) ?? [] }));
  const makeupHref = (room: RoomVerdict) => `/routine/changes?${new URLSearchParams({ date: date!, makeup: "1", start: clock(start!), end: clock(end!), room: String(room.room.id), ...(group ? { group: String(group.id) } : {}) })}`;
  const err = (field: string) => errors[field] ? <span id={`free-${field}-error`} role="alert" className="mt-1 block text-[12px] font-semibold text-[var(--color-clay)]">{errors[field]}</span> : null;
  const invalid = (field: string) => errors[field] ? { "aria-invalid": true, "aria-describedby": `free-${field}-error` } as const : {};

  return <div className="min-w-0 space-y-4">
    <Link href={`/routine/changes${date ? `?date=${date}` : ""}`} className="text-sm font-semibold underline">← Class changes</Link>
    <PageHeader context={`Routine · Class changes · ${data.term.name}`} title="Find free"
      description="Who is free and which rooms are free at a time on a date. It uses the schedule for that date, so cancellations free a slot and make-ups and substitutes take one." />
    <form action="/routine/changes/free" className="ruled grid min-w-0 gap-3 rounded-lg bg-white p-3 sm:grid-cols-2 lg:grid-cols-[auto_auto_auto_minmax(0,1fr)_auto]" noValidate>
      <label className="text-[12px] font-semibold text-muted">Date<input name="date" type="date" defaultValue={date ?? askedDate} min={ctx.term.startDate} max={ctx.term.endDate} className={control} {...invalid("date")} />{err("date")}</label>
      <label className="text-[12px] font-semibold text-muted">Start<input name="start" type="time" step={300} defaultValue={startRaw} className={control} {...invalid("start")} />{err("start")}</label>
      <label className="text-[12px] font-semibold text-muted">End<input name="end" type="time" step={300} defaultValue={endRaw} className={control} {...invalid("end")} />{err("end")}</label>
      <label className="min-w-0 text-[12px] font-semibold text-muted">Class group (optional)
        <select name="group" defaultValue={groupRaw} className={control} {...invalid("group")}><option value="">Any class</option>
          {ctx.groups.map(g => <option key={g.id} value={g.id}>{g.courseCode} · {audienceLabel(g.audiences, g.externalAudienceLabel)}</option>)}</select>{err("group")}</label>
      <div className="flex items-end"><button type="submit" className={`${button} w-full border-[var(--color-pine)] bg-[var(--color-pine)] text-white`}>Search</button></div>
      <details className="sm:col-span-2 lg:col-span-5" open={!!(seatsRaw || capabilityRaw)}>
        <summary className="min-h-9 cursor-pointer text-[12.5px] font-semibold">Room filters without a class group</summary>
        <div className="mt-1 grid gap-3 sm:grid-cols-2">
          <label className="text-[12px] font-semibold text-muted">Seats at least<input name="seats" inputMode="numeric" defaultValue={seatsRaw} className={control} {...invalid("seats")} />{err("seats")}</label>
          <label className="text-[12px] font-semibold text-muted">Capability<select name="capability" defaultValue={capabilityRaw} className={control} {...invalid("capability")}><option value="">Any</option>
            {ROOM_CAPABILITIES.map(c => <option key={c} value={c}>{c}</option>)}</select>{err("capability")}</label>
        </div>
        {group && (seatsRaw || capabilityRaw) && <p className="mt-1 text-[12px] text-muted">With a class group, its audience and course decide whether a room fits; these filters are not used.</p>}
      </details>
    </form>

    <div role="status" aria-live="polite" className="min-w-0">
      {!ready ? <p className="ruled rounded-lg bg-white p-6 text-center text-sm text-muted">{Object.keys(errors).length ? "Correct the highlighted fields to search." : "Choose a date, a start and an end time to see who and what is free."}</p>
        : found!.outsideTerm ? <p className="ruled rounded-lg bg-white p-6 text-center text-sm">Choose a date within {ctx.term.name} ({ctx.term.startDate} to {ctx.term.endDate}).</p>
        : <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="font-display text-xl font-semibold">{shortDate(date!)} · {fmtRange(start!, end!)}</h2>
            <p className="text-[12.5px] text-muted">{schedule!.published ? `Published routine${ctx.publishedVersion ? ` v${ctx.publishedVersion}` : ""}` : "Working draft routine"} · {free.length} teacher(s) free · {roomGroups[0].rows.length} room(s) free{group ? ` for ${group.courseCode} · ${audienceLabel(group.audiences, group.externalAudienceLabel)}` : ""}</p>
          </div>
          {found!.closure && <p className="mt-2 border-l-4 border-[var(--color-gold)] bg-[var(--color-gold-tint)] px-3 py-2 text-[12.5px]"><strong>{found!.closure}.</strong> Routine classes are closed. A make-up on this date needs “Hold this class anyway”.</p>}
          {date! < today && <p className="mt-2 text-[12.5px] text-muted">This date has passed; the results show what was recorded for it.</p>}
        </>}
    </div>

    {ready && !found!.outsideTerm && <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      <section aria-labelledby="free-teachers" className="min-w-0">
        <h2 id="free-teachers" className="font-display text-lg font-semibold">Teachers</h2>
        <p className="text-[12px] text-muted">{group ? "Assigned to this group first, then teachers of the same course, then fewer classes that day." : "Fewer classes that day first."} {LEAVE_NOTE}</p>
        {free.length ? <ul className="ruled mt-2 overflow-hidden rounded-lg">{free.map(v => <TeacherRow key={v.teacher.id} v={v} />)}</ul>
          : <p className="ruled mt-2 rounded-lg bg-white p-4 text-[13px]">No teacher is free at this time.</p>}
        {busy.length > 0 && <details className="ruled mt-2 rounded-lg bg-white">
          <summary className="min-h-11 cursor-pointer px-3 py-2.5 text-[13px] font-semibold">Busy ({busy.length})</summary>
          <ul>{busy.map(v => <TeacherRow key={v.teacher.id} v={v} date={date!} />)}</ul></details>}
      </section>
      <section aria-labelledby="free-rooms" className="min-w-0">
        <h2 id="free-rooms" className="font-display text-lg font-semibold">Rooms</h2>
        <p className="text-[12px] text-muted">{group ? "Rooms that fit first, smallest that seats the audience first." : `Active rooms${seats ? ` with at least ${seats} seats` : ""}${capability ? ` with ${capability}` : ""}, smallest first.`} Maintenance and verified room commitments count.</p>
        {roomGroups.map(({ status, rows }) => rows.length > 0 && (status === "unavailable"
          ? <details key={status} className="ruled mt-2 rounded-lg bg-white"><summary className="min-h-11 cursor-pointer px-3 py-2.5 text-[13px] font-semibold">Unavailable ({rows.length})</summary>
            <ul>{rows.map(v => <RoomRow key={v.room.id} v={v} date={date!} />)}</ul></details>
          : <ul key={status} className="ruled mt-2 overflow-hidden rounded-lg" aria-label={status === "free" ? "Free rooms" : "Rooms that need confirmation"}>
            {rows.map(v => <RoomRow key={v.room.id} v={v} date={date!} action={canEdit ? <Link prefetch={false} href={makeupHref(v)} className="inline-flex min-h-9 items-center rounded-md border border-[var(--color-pine)] bg-white px-2.5 text-[12px] font-semibold text-[var(--color-pine)]" aria-label={`Add make-up in ${v.room.code}`}>Add make-up here</Link> : null} />)}
          </ul>))}
        {!roomGroups[0].rows.length && !roomGroups[1].rows.length && <p className="ruled mt-2 rounded-lg bg-white p-4 text-[13px]">No room is free at this time{seats || capability ? " with these filters" : ""}.</p>}
      </section>
    </div>}
  </div>;
}

function TeacherRow({ v, date }: { v: TeacherVerdict; date?: string }) {
  const busy = v.status === "busy";
  return <li className={`grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 border-t border-[#e3e7df] px-3 py-2 text-[13px] first:border-t-0 ${busy ? "bg-[#f3f2ee] text-muted" : "bg-white"}`}>
    <span className={`font-bold ${busy ? "text-[var(--color-clay)]" : "text-[var(--color-pine)]"}`}>{busy ? "Busy" : "Free"}</span>
    <span className="min-w-0 [overflow-wrap:anywhere]"><b>{v.teacher.shortCode}</b> · {v.teacher.fullName}
      {!busy && v.tier !== "other" && <span className="ml-1 text-[11.5px] font-bold text-[var(--color-pine)]">{TIER_LABELS[v.tier]}</span>}
      <span className="block text-[12px] text-muted">{busy ? <>{v.reason}{v.entryKey && date && <> <Link prefetch={false} href={`/routine/changes?date=${date}#entry-${v.entryKey}`} className="font-semibold text-[var(--color-pine)] underline">Show class</Link></>}</>
        : [`${v.classesThatDay} class${v.classesThatDay === 1 ? "" : "es"} that day`, v.before && `before: ${v.before.courseCode} ends ${fmtTime(v.before.endMinutes)}`, v.after && `next: ${v.after.courseCode} at ${fmtTime(v.after.startMinutes)}`].filter(Boolean).join(" · ")}</span></span>
  </li>;
}

function RoomRow({ v, date, action }: { v: RoomVerdict; date: string; action?: React.ReactNode }) {
  const label = v.status === "free" ? "Free" : v.status === "confirm" ? "Confirm" : "Unavailable";
  const tone = v.status === "free" ? "text-[var(--color-pine)]" : v.status === "confirm" ? "text-[var(--color-gold-text)]" : "text-[var(--color-clay)]";
  return <li className={`grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 border-t border-[#e3e7df] px-3 py-2 text-[13px] first:border-t-0 sm:grid-cols-[5.5rem_minmax(0,1fr)_auto] ${v.status === "unavailable" ? "bg-[#f3f2ee] text-muted" : v.status === "confirm" ? "bg-[var(--color-gold-tint)]" : "bg-white"}`}>
    <span className={`font-bold ${tone}`}>{label}</span>
    <span className="min-w-0 [overflow-wrap:anywhere]"><b>{v.room.code}</b> · {v.room.capacity == null ? "Seats unknown" : `${v.room.capacity} seats`}{v.room.roomType ? ` · ${v.room.roomType}` : ""}
      {v.reason && <span className="block text-[12px]">{v.reason}{v.entryKey && <> <Link prefetch={false} href={`/routine/changes?date=${date}#entry-${v.entryKey}`} className="font-semibold text-[var(--color-pine)] underline">Show class</Link></>}</span>}</span>
    {action && <span className="col-span-2 sm:col-span-1 sm:justify-self-end">{action}</span>}
  </li>;
}
