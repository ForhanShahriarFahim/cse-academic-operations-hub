/** CAL-01 / CAL-01B injected term-calendar reads and writes; no configured client import. */
import { and, asc, eq, sql } from "drizzle-orm";
import type { db } from "@/db";
import { academicTerms, auditEvents, termCalendarEntries, termCalendars } from "@/db/schema";
import { hasCapability, type Actor } from "./auth/policy";
import { conflicted, denied, invalid, stale, succeeded, type ActionResult } from "./action-result";
import {
  calendarEditable,
  calendarReason,
  dateRange,
  isExamKind,
  kindLabel,
  parseEntry,
  parseTeaching,
  plainText,
  sameDaySwapDate,
  sameEntryIdentity,
  sortEntries,
  sourceUrl,
  strandedByTermDates,
  SOURCE_MAX,
  type CalendarEntry,
  type CalendarTerm,
  type EntryFields,
  type TeachingRange,
} from "./calendar-records";
import { CALENDAR_CSV_MAX_ROWS } from "./calendar-csv";
import { lockTermContext } from "./term-lock";

export type CalendarTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type CalendarReader = Pick<CalendarTx, "select">;

export interface TermCalendarView {
  term: CalendarTerm;
  /** 0 until the first save; every committed change increases it. */
  revision: number;
  teaching: TeachingRange | null;
  entries: CalendarEntry[];
  editable: boolean;
}
export interface CalendarResult extends ActionResult { revision?: number }

const integer = (value: unknown) => typeof value === "string" && /^[1-9][0-9]{0,9}$/.test(value.trim()) && Number(value) <= 2147483647 ? Number(value) : null;
const revisionOf = (value: unknown) => typeof value === "string" && /^(0|[1-9][0-9]{0,9})$/.test(value.trim()) ? Number(value) : null;
export const calendarInteger = integer;

function teachingOf(row: typeof termCalendars.$inferSelect | undefined): TeachingRange | null {
  return row?.teachingStart && row.teachingEnd && row.teachingSource ? { start: row.teachingStart, end: row.teachingEnd, source: row.teachingSource, sourceUrl: row.teachingSourceUrl } : null;
}
const entryOf = (row: typeof termCalendarEntries.$inferSelect): CalendarEntry => ({
  id: row.id,
  kind: row.kind,
  title: row.title,
  startDate: row.startDate,
  endDate: row.endDate,
  regularClasses: row.regularClasses,
  followsWeekday: row.followsWeekday ?? null,
  source: row.source,
  sourceUrl: row.sourceUrl,
});

/**
 * One consistent projection of a term's calendar. Every writer bumps the
 * calendar revision in the same commit, so an unchanged revision around the
 * entry read proves the parts belong together.
 */
export async function readTermCalendar(reader: CalendarReader, termId: number): Promise<TermCalendarView | null> {
  const [term] = await reader.select({ id: academicTerms.id, name: academicTerms.name, status: academicTerms.status, startDate: academicTerms.startDate, endDate: academicTerms.endDate }).from(academicTerms).where(eq(academicTerms.id, termId));
  if (!term) return null;
  for (let attempt = 0; ; attempt++) {
    const [calendar] = await reader.select().from(termCalendars).where(eq(termCalendars.termId, termId));
    const rows = calendar ? await reader.select().from(termCalendarEntries).where(eq(termCalendarEntries.termId, termId)).orderBy(asc(termCalendarEntries.startDate), asc(termCalendarEntries.id)) : [];
    const [check] = await reader.select({ revision: termCalendars.revision }).from(termCalendars).where(eq(termCalendars.termId, termId));
    if ((check?.revision ?? 0) === (calendar?.revision ?? 0) || attempt >= 4) {
      return { term, revision: calendar?.revision ?? 0, teaching: teachingOf(calendar), entries: sortEntries(rows.map(entryOf)), editable: calendarEditable(term.status) };
    }
  }
}

const STALE = "The calendar changed since you opened it. Your entries are kept and nothing was saved. Reload the calendar to see the current version.";
const audit = (tx: CalendarTx, actor: Actor, action: string, termId: number, before: unknown, after: unknown, detail: Record<string, unknown>) =>
  tx.insert(auditEvents).values({ actor: actor.displayName, actorUserId: actor.id, actorDisplayName: actor.displayName, actorKind: "user", action, entity: "term_calendar", entityId: termId, before, after, detail });

/** Creates the calendar row on first save, otherwise advances its revision. */
async function advance(tx: CalendarTx, termId: number, exists: boolean, teaching?: TeachingRange | null) {
  const values = teaching === undefined ? {} : { teachingStart: teaching?.start ?? null, teachingEnd: teaching?.end ?? null, teachingSource: teaching?.source ?? null, teachingSourceUrl: teaching?.sourceUrl ?? null };
  const [row] = exists
    ? await tx.update(termCalendars).set({ ...values, revision: sql`${termCalendars.revision} + 1`, updatedAt: new Date() }).where(eq(termCalendars.termId, termId)).returning({ revision: termCalendars.revision })
    : await tx.insert(termCalendars).values({ termId, ...values }).returning({ revision: termCalendars.revision });
  return row.revision;
}
const sameTeaching = (a: TeachingRange | null, b: TeachingRange | null) => a === b || !!a && !!b && a.start === b.start && a.end === b.end && a.source === b.source && a.sourceUrl === b.sourceUrl;
const sameEntry = (a: CalendarEntry, b: EntryFields) =>
  a.kind === b.kind && a.title === b.title && a.startDate === b.startDate && a.endDate === b.endDate
  && a.regularClasses === b.regularClasses && (a.followsWeekday ?? null) === b.followsWeekday
  && a.source === b.source && a.sourceUrl === b.sourceUrl;
const reasonErrors = { reason: ["Enter a correction reason of up to 300 plain-text characters."] };

/** Shared lock + auth + revision guard for every calendar mutation. */
async function lockEditableCalendar(tx: CalendarTx, actor: Actor, termIdRaw: unknown, revisionRaw: unknown): Promise<
  | { ok: true; term: typeof academicTerms.$inferSelect; view: TermCalendarView; exists: boolean }
  | { ok: false; result: CalendarResult }
> {
  if (!hasCapability(actor, "manage_terms", null)) {
    return { ok: false, result: denied("Changing a term calendar needs a university-wide term management role.", "forbidden") };
  }
  await lockTermContext(tx, "share");
  const termId = integer(String(termIdRaw ?? "")), revision = revisionOf(String(revisionRaw ?? ""));
  if (!termId || revision == null) {
    return { ok: false, result: invalid("This calendar form is incomplete. Reload the calendar and try again.") };
  }
  const [term] = await tx.select().from(academicTerms).where(eq(academicTerms.id, termId)).for("update");
  if (!term) return { ok: false, result: stale("This academic term no longer exists.", "missing") };
  if (!calendarEditable(term.status)) {
    return {
      ok: false,
      result: conflicted("This term's calendar is read-only.", [{ severity: "blocker", title: "Term is not draft or active", detail: `${term.name} is ${term.status}. Its calendar is kept as recorded and cannot be changed.` }]),
    };
  }
  const view = (await readTermCalendar(tx, termId))!;
  if (revision !== view.revision) return { ok: false, result: { ...stale(STALE), revision: view.revision } };
  return { ok: true, term, view, exists: view.revision > 0 };
}

/**
 * Every calendar write: global `manage_terms`, the shared term-context lock,
 * then the term row lock; identity, status and revision are decided under
 * those locks and the change and its audit event commit together.
 */
export async function changeCalendarInTransaction(tx: CalendarTx, actor: Actor, raw: Record<string, unknown>): Promise<CalendarResult> {
  const command = raw.command;
  if (command !== "teaching" && command !== "create" && command !== "update" && command !== "remove") {
    if (!hasCapability(actor, "manage_terms", null)) return denied("Changing a term calendar needs a university-wide term management role.", "forbidden");
    return invalid("Choose a supported calendar action.");
  }
  const locked = await lockEditableCalendar(tx, actor, raw.termId, raw.revision);
  if (!locked.ok) return locked.result;
  const { term, view, exists } = locked;
  const termId = term.id;
  const reason = calendarReason(raw.reason);
  if (reason === undefined) return invalid("Check the reason.", reasonErrors);

  if (command === "teaching") {
    const parsed = parseTeaching(raw, view.term);
    if (!parsed.ok) return invalid("Check the highlighted teaching dates.", parsed.errors);
    if (sameTeaching(parsed.range, view.teaching)) return succeeded("Nothing changed.", { entityId: termId });
    if (view.teaching && !reason) return invalid(parsed.range ? "Enter a reason for correcting the teaching dates." : "Enter a reason for clearing the teaching dates.", reasonErrors);
    const next = await advance(tx, termId, exists, parsed.range);
    const action = !parsed.range ? "term_calendar.teaching.clear" : view.teaching ? "term_calendar.teaching.update" : "term_calendar.teaching.set";
    await audit(tx, actor, action, termId, view.teaching, parsed.range, { term: term.name, reason });
    return { ...succeeded(parsed.range ? `Regular teaching dates saved: ${dateRange(parsed.range.start, parsed.range.end)}.` : "Regular teaching dates cleared. The calendar now shows them as not recorded.", { entityId: termId }), revision: next };
  }

  let current: CalendarEntry | null = null;
  if (command !== "create") {
    const entryId = integer(raw.entryId);
    if (!entryId) return invalid("This calendar entry is not valid. Reload the calendar.");
    const [row] = await tx.select().from(termCalendarEntries).where(and(eq(termCalendarEntries.id, entryId), eq(termCalendarEntries.termId, termId)));
    if (!row) return stale("This calendar entry is no longer in this term's calendar.", "missing");
    current = entryOf(row);
  }

  if (command === "remove") {
    if (!reason) return invalid("Enter a reason for removing this entry.", reasonErrors);
    await tx.delete(termCalendarEntries).where(and(eq(termCalendarEntries.id, current!.id), eq(termCalendarEntries.termId, termId)));
    const next = await advance(tx, termId, true);
    await audit(tx, actor, "term_calendar.entry.remove", termId, current, null, { term: term.name, entryId: current!.id, title: current!.title, reason });
    return { ...succeeded(`${kindLabel(current!.kind)} “${current!.title}” was removed from the calendar.`, { entityId: termId }), revision: next };
  }

  // The type of a saved entry is fixed; a different type is a different notice.
  const parsed = parseEntry(raw, view.term, current?.kind);
  if (!parsed.ok) return invalid("Check the highlighted fields.", parsed.errors);
  const entry = parsed.entry;
  if (view.entries.some(other => other.id !== current?.id && sameEntryIdentity(other, entry))) {
    return invalid("This entry is already in the calendar.", { title: [`A ${kindLabel(entry.kind).toLowerCase()} with this title and these dates is already recorded. Edit that entry to change its source${isExamKind(entry.kind) ? " or effect" : entry.kind === "day_swap" ? " or routine weekday" : ""}.`] });
  }
  const swapConflict = view.entries.find(other => other.id !== current?.id && sameDaySwapDate(other, entry));
  if (swapConflict) {
    return invalid("A day swap is already recorded for this date.", { startDate: [`“${swapConflict.title}” is already recorded as a day swap on ${dateRange(entry.startDate, entry.startDate)}. Edit or remove that swap first.`] });
  }
  if (current) {
    if (sameEntry(current, entry)) return succeeded("Nothing changed.", { entityId: termId });
    if (!reason) return invalid("Enter a reason for correcting this entry.", reasonErrors);
    await tx.update(termCalendarEntries).set({ ...entry, updatedAt: new Date() }).where(and(eq(termCalendarEntries.id, current.id), eq(termCalendarEntries.termId, termId)));
    const next = await advance(tx, termId, true);
    await audit(tx, actor, "term_calendar.entry.update", termId, current, { id: current.id, ...entry }, { term: term.name, entryId: current.id, title: entry.title, reason });
    return { ...succeeded(`${kindLabel(entry.kind)} “${entry.title}” saved.`, { entityId: termId }), revision: next };
  }
  // Insert the calendar row first so the entry's foreign key holds.
  const next = await advance(tx, termId, exists);
  const [row] = await tx.insert(termCalendarEntries).values({ termId, ...entry }).returning();
  await audit(tx, actor, "term_calendar.entry.create", termId, null, entryOf(row), { term: term.name, entryId: row.id, title: entry.title, reason });
  return { ...succeeded(`${kindLabel(entry.kind)} “${entry.title}” added for ${dateRange(entry.startDate, entry.endDate)}.`, { entityId: termId }), revision: next };
}

export interface BatchCalendarImportInput {
  termId: string | number;
  revision: string | number;
  fileName?: string | null;
  reason?: string | null;
  entries: Array<Record<string, unknown>>;
}

/**
 * CAL-01B (D-3): atomic reviewed CSV import. Re-validates every entry under the term lock,
 * skips duplicates idempotently, refuses invalid rows or day-swap conflicts, bumps revision once
 * and writes one `term_calendar.import.csv` audit event.
 */
export async function importCalendarInTransaction(tx: CalendarTx, actor: Actor, input: BatchCalendarImportInput): Promise<CalendarResult> {
  const locked = await lockEditableCalendar(tx, actor, input?.termId, input?.revision);
  if (!locked.ok) return locked.result;
  const { term, view, exists } = locked;
  const termId = term.id;

  const reason = calendarReason(input.reason ?? "");
  if (reason === undefined) return invalid("Check the note.", reasonErrors);
  const fileName = plainText(input.fileName ?? "", 120);
  if (fileName === undefined) return invalid("Invalid CSV file name.");
  if (!Array.isArray(input.entries) || input.entries.length === 0) {
    return invalid("Select at least one valid entry from the CSV preview to import.");
  }
  if (input.entries.length > CALENDAR_CSV_MAX_ROWS) {
    return invalid(`Import up to ${CALENDAR_CSV_MAX_ROWS} entries at a time.`);
  }

  const toInsert: EntryFields[] = [];
  let skippedCount = 0;
  for (let i = 0; i < input.entries.length; i++) {
    const raw = input.entries[i];
    if (!raw || typeof raw !== "object") return invalid(`Row ${i + 1}: invalid calendar entry payload.`);
    const parsed = parseEntry(raw, view.term);
    if (!parsed.ok) {
      const firstError = Object.values(parsed.errors).flat()[0] ?? "Invalid calendar entry.";
      return invalid(`Import refused at item ${i + 1}: ${firstError}`, parsed.errors);
    }
    const entry = parsed.entry;
    if (view.entries.some(other => sameEntryIdentity(other, entry)) || toInsert.some(other => sameEntryIdentity(other, entry))) {
      skippedCount++;
      continue;
    }
    const swapExisting = view.entries.find(other => sameDaySwapDate(other, entry));
    if (swapExisting) {
      return invalid(`Import refused: a day swap (“${swapExisting.title}”) is already recorded for ${entry.startDate}.`);
    }
    if (toInsert.some(other => sameDaySwapDate(other, entry))) {
      return invalid(`Import refused: conflicting day swaps on ${entry.startDate}.`);
    }
    toInsert.push(entry);
  }

  if (toInsert.length === 0) return succeeded("Nothing changed.", { entityId: termId });

  const next = await advance(tx, termId, exists);
  const inserted = await tx.insert(termCalendarEntries).values(toInsert.map(entry => ({ termId, ...entry }))).returning();
  const summaries = inserted.map(entryOf);
  await audit(tx, actor, "term_calendar.import.csv", termId, null, summaries, {
    term: term.name,
    fileName: fileName ?? "uploaded.csv",
    addedCount: inserted.length,
    skippedCount,
    entryIds: inserted.map(r => r.id),
    reason,
  });
  return {
    ...succeeded(`Imported ${inserted.length} calendar ${inserted.length === 1 ? "entry" : "entries"} from CSV${skippedCount ? ` (${skippedCount} already recorded skipped)` : ""}.`, { entityId: termId }),
    revision: next,
  };
}

export interface CopyCalendarInput {
  termId: string | number;
  sourceTermId: string | number;
  revision: string | number;
  sharedSource?: string | null;
  sharedSourceUrl?: string | null;
  reason?: string | null;
  items: Array<{
    key?: string;
    kind: string;
    title: string;
    startDate: string;
    endDate: string;
    regularClasses?: string | null;
    source?: string | null;
    sourceUrl?: string | null;
  }>;
}

/**
 * CAL-01B (D-4): atomic copy from another term's calendar with fresh target-term provenance.
 * Never modifies the source term; never copies `day_swap` entries; does not freeze draft identity.
 */
export async function copyCalendarInTransaction(tx: CalendarTx, actor: Actor, input: CopyCalendarInput): Promise<CalendarResult> {
  const locked = await lockEditableCalendar(tx, actor, input?.termId, input?.revision);
  if (!locked.ok) return locked.result;
  const { term, view, exists } = locked;
  const termId = term.id;

  const sourceTermId = integer(String(input?.sourceTermId ?? ""));
  if (!sourceTermId || sourceTermId === termId) {
    return invalid("Choose another academic term to copy from.");
  }
  const [sourceTerm] = await tx.select({ id: academicTerms.id, name: academicTerms.name }).from(academicTerms).where(eq(academicTerms.id, sourceTermId));
  if (!sourceTerm) return stale("The source academic term no longer exists.", "missing");

  const reason = calendarReason(input.reason ?? "");
  if (reason === undefined) return invalid("Check the note.", reasonErrors);

  const sharedErrors: Record<string, string[]> = {};
  const sharedSource = plainText(input.sharedSource ?? "", SOURCE_MAX);
  if (sharedSource === undefined) sharedErrors.sharedSource = [`Use up to ${SOURCE_MAX} plain-text characters.`];
  const sharedUrl = sourceUrl(input.sharedSourceUrl ?? "");
  if (sharedUrl === undefined) sharedErrors.sharedSourceUrl = ["Enter a public link starting with http:// or https://, or leave it blank."];
  if (Object.keys(sharedErrors).length) return invalid("Check the target-term source reference.", sharedErrors);

  if (!Array.isArray(input.items) || input.items.length === 0) {
    return invalid("Select at least one calendar entry to copy.");
  }
  if (input.items.length > CALENDAR_CSV_MAX_ROWS) {
    return invalid(`Copy up to ${CALENDAR_CSV_MAX_ROWS} entries at a time.`);
  }

  const fieldErrors: Record<string, string[]> = {};
  const toInsert: EntryFields[] = [];
  let skippedCount = 0;

  for (let i = 0; i < input.items.length; i++) {
    const item = input.items[i];
    const prefix = item?.key ? `item_${item.key}` : `item_${i}`;
    if (!item || typeof item !== "object") {
      fieldErrors[prefix] = ["Invalid copied entry."];
      continue;
    }
    if (item.kind === "day_swap") {
      fieldErrors[prefix] = ["Day swaps are one-off dated decisions and are not copied from another term."];
      continue;
    }
    const rowSource = typeof item.source === "string" ? item.source.trim() : "";
    const rowUrl = typeof item.sourceUrl === "string" ? item.sourceUrl.trim() : "";
    const useShared = !rowSource && !!sharedSource;
    const parsed = parseEntry(
      {
        kind: item.kind,
        title: item.title,
        startDate: item.startDate,
        endDate: item.endDate || item.startDate,
        regularClasses: item.regularClasses ?? "",
        source: rowSource || (sharedSource ?? ""),
        sourceUrl: rowUrl || (useShared ? (sharedUrl ?? "") : ""),
      },
      view.term,
    );
    if (!parsed.ok) {
      for (const [field, messages] of Object.entries(parsed.errors)) {
        fieldErrors[`${prefix}_${field}`] = messages;
        if (field === "source" && !sharedSource) {
          fieldErrors.sharedSource = ["Enter a fresh approved notice or document for this term (or fill each row's source)."];
        }
      }
      continue;
    }
    const entry = parsed.entry;
    if (view.entries.some(other => sameEntryIdentity(other, entry)) || toInsert.some(other => sameEntryIdentity(other, entry))) {
      skippedCount++;
      continue;
    }
    toInsert.push(entry);
  }

  if (Object.keys(fieldErrors).length > 0) {
    return invalid("Check the highlighted rows; nothing was copied.", fieldErrors);
  }
  if (toInsert.length === 0) return succeeded("Nothing changed.", { entityId: termId });

  const next = await advance(tx, termId, exists);
  const inserted = await tx.insert(termCalendarEntries).values(toInsert.map(entry => ({ termId, ...entry }))).returning();
  const summaries = inserted.map(entryOf);
  await audit(tx, actor, "term_calendar.copy", termId, null, summaries, {
    term: term.name,
    sourceTermId: sourceTerm.id,
    sourceTermName: sourceTerm.name,
    addedCount: inserted.length,
    skippedCount,
    entryIds: inserted.map(r => r.id),
    reason,
  });
  return {
    ...succeeded(`Copied ${inserted.length} calendar ${inserted.length === 1 ? "entry" : "entries"} from ${sourceTerm.name}${skippedCount ? ` (${skippedCount} already recorded skipped)` : ""}.`, { entityId: termId }),
    revision: next,
  };
}

/** Calendar dates a proposed draft term-date edit would leave outside the term. */
export async function calendarDatesOutside(reader: CalendarReader, termId: number, startDate: string, endDate: string) {
  const view = await readTermCalendar(reader, termId);
  if (!view) return [];
  return strandedByTermDates(startDate, endDate, view.teaching, view.entries);
}
