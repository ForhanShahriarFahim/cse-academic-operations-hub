/**
 * CAL-01B pure, database-free previous-term calendar copy proposal rules (D-4).
 * Never invents institutional dates or recycles old source references.
 */
import { dateRange, sameEntryIdentity, sortEntries, type CalendarEntry, type CalendarTerm } from "./calendar-records";
import { validTermDate } from "./term-records";

export interface CopySourceTerm {
  id: number;
  name: string;
  status: string;
  startDate: string;
  endDate: string;
  hasTeaching: boolean;
  entryCount: number;
}

const SEASON_RE = /\b(spring|summer|fall|autumn|winter)\b/i;

export function seasonOfTermName(name: string): string | null {
  const match = SEASON_RE.exec(name);
  if (!match) return null;
  const word = match[1].toLowerCase();
  return word === "autumn" ? "fall" : word;
}

const newestFirst = (a: CopySourceTerm, b: CopySourceTerm) => b.startDate.localeCompare(a.startDate) || b.id - a.id;

/**
 * Picks the best default source term with a recorded calendar:
 * 1. Most recent earlier same-season term (e.g. Spring 2026 for Spring 2027), else any same-season term;
 * 2. Else the rollover source term from `term_rollovers`;
 * 3. Else the most recent earlier term with a calendar;
 * 4. Else the most recent other term with a calendar.
 */
export function chooseDefaultCopySource(
  target: Pick<CalendarTerm, "id" | "name" | "startDate">,
  sources: readonly CopySourceTerm[],
  rolloverSourceId: number | null,
): CopySourceTerm | null {
  const eligible = sources.filter((s) => s.id !== target.id && (s.hasTeaching || s.entryCount > 0));
  if (!eligible.length) return null;

  const targetSeason = seasonOfTermName(target.name);
  if (targetSeason) {
    const sameSeason = eligible.filter((s) => seasonOfTermName(s.name) === targetSeason).sort(newestFirst);
    const earlierSame = sameSeason.find((s) => s.startDate < target.startDate);
    if (earlierSame) return earlierSame;
    if (sameSeason.length) return sameSeason[0];
  }

  if (rolloverSourceId != null) {
    const rollover = eligible.find((s) => s.id === rolloverSourceId);
    if (rollover) return rollover;
  }

  const earlier = eligible.filter((s) => s.startDate < target.startDate).sort(newestFirst);
  if (earlier.length) return earlier[0];
  return [...eligible].sort(newestFirst)[0];
}

function daysBetween(start: string, end: string): number {
  const a = new Date(`${start}T00:00:00Z`).getTime();
  const b = new Date(`${end}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

function addCivilDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Aligns a fixed-date holiday (`public_holiday` / `university_holiday`) to a real
 * civil range wholly inside `[target.startDate, target.endDate]`, skipping Feb 29 on non-leap years.
 */
export function suggestAlignedHolidayRange(
  sourceStart: string,
  sourceEnd: string,
  target: Pick<CalendarTerm, "startDate" | "endDate">,
): { startDate: string; endDate: string } | null {
  if (!validTermDate(sourceStart) || !validTermDate(sourceEnd) || sourceEnd < sourceStart) return null;
  const span = daysBetween(sourceStart, sourceEnd);
  const mmdd = sourceStart.slice(5); // "MM-DD"
  const startYear = Number(target.startDate.slice(0, 4));
  const endYear = Number(target.endDate.slice(0, 4));
  for (let year = startYear; year <= endYear; year++) {
    const candidateStart = `${String(year).padStart(4, "0")}-${mmdd}`;
    if (!validTermDate(candidateStart)) continue;
    const candidateEnd = addCivilDays(candidateStart, span);
    if (candidateStart >= target.startDate && candidateEnd <= target.endDate) {
      return { startDate: candidateStart, endDate: candidateEnd };
    }
  }
  return null;
}

export type CopyDateStatus = "suggested" | "needs_dates" | "already_exists";

export interface CopyProposalItem {
  sourceEntryId: number;
  kind: string;
  title: string;
  regularClasses: string | null;
  previousDates: string;
  previousSource: string;
  previousSourceUrl: string | null;
  suggestedStartDate: string;
  suggestedEndDate: string;
  dateStatus: CopyDateStatus;
  defaultSelected: boolean;
}

export interface CopyProposal {
  items: CopyProposalItem[];
  excludedDaySwapsCount: number;
}

/**
 * Builds the editable review checklist for copying entries from a source term into `target`.
 * Excludes `day_swap` entries (one-off dated decisions); pre-aligns fixed-date holidays that fit
 * inside target bounds with a review flag; leaves variable-date entries blank for explicit confirmation.
 */
export function buildCopyProposal(
  sourceEntries: readonly CalendarEntry[],
  target: Pick<CalendarTerm, "startDate" | "endDate">,
  targetEntries: readonly CalendarEntry[],
): CopyProposal {
  const sorted = sortEntries(sourceEntries);
  let excludedDaySwapsCount = 0;
  const items: CopyProposalItem[] = [];

  for (const entry of sorted) {
    if (entry.kind === "day_swap") {
      excludedDaySwapsCount++;
      continue;
    }

    const alignable = entry.kind === "public_holiday" || entry.kind === "university_holiday";
    const aligned = alignable ? suggestAlignedHolidayRange(entry.startDate, entry.endDate, target) : null;
    const suggestedStartDate = aligned?.startDate ?? "";
    const suggestedEndDate = aligned?.endDate ?? "";
    const alreadyExists = aligned != null
      && targetEntries.some((existing) => sameEntryIdentity(existing, { kind: entry.kind, title: entry.title, startDate: aligned.startDate, endDate: aligned.endDate }));

    const dateStatus: CopyDateStatus = alreadyExists ? "already_exists" : aligned ? "suggested" : "needs_dates";
    items.push({
      sourceEntryId: entry.id,
      kind: entry.kind,
      title: entry.title,
      regularClasses: entry.regularClasses,
      previousDates: dateRange(entry.startDate, entry.endDate),
      previousSource: entry.source,
      previousSourceUrl: entry.sourceUrl,
      suggestedStartDate,
      suggestedEndDate,
      dateStatus,
      defaultSelected: dateStatus === "suggested",
    });
  }

  return { items, excludedDaySwapsCount };
}
