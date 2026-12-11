/**
 * CAL-01B pure, database-free calendar CSV export, sample generation and
 * reviewed two-step CSV import parser/classifier (D-2, D-3).
 */
import {
  CALENDAR_WEEKDAYS,
  ENTRY_KINDS,
  ENTRY_KIND_LABELS,
  calendarWeekdayOf,
  parseEntry,
  plainText,
  sameDaySwapDate,
  sameEntryIdentity,
  sortEntries,
  sourceUrl,
  weekdayName,
  SOURCE_MAX,
  type CalendarEntry,
  type CalendarTerm,
  type EntryFields,
  type EntryKind,
  type TeachingRange,
} from "./calendar-records";
import { safeCsv } from "./csv-safe";

export const CALENDAR_CSV_MAX_BYTES = 128 * 1024; // 128 KiB
export const CALENDAR_CSV_MAX_ROWS = 200;

export const CALENDAR_CSV_HEADERS = [
  "kind",
  "title",
  "start_date",
  "end_date",
  "regular_classes",
  "follows_weekday",
  "source",
  "source_url",
] as const;

export type CsvColumnKey = (typeof CALENDAR_CSV_HEADERS)[number];

const HEADER_ALIASES: Record<string, CsvColumnKey> = {
  kind: "kind",
  type: "kind",
  entrytype: "kind",
  rowtype: "kind",
  category: "kind",
  title: "title",
  name: "title",
  occasion: "title",
  event: "title",
  description: "title",
  startdate: "start_date",
  start: "start_date",
  date: "start_date",
  from: "start_date",
  fromdate: "start_date",
  enddate: "end_date",
  end: "end_date",
  to: "end_date",
  todate: "end_date",
  regularclasses: "regular_classes",
  effect: "regular_classes",
  classes: "regular_classes",
  classeffect: "regular_classes",
  followsweekday: "follows_weekday",
  followsday: "follows_weekday",
  routineday: "follows_weekday",
  swapweekday: "follows_weekday",
  swapto: "follows_weekday",
  source: "source",
  sourcereference: "source",
  notice: "source",
  reference: "source",
  sourceurl: "source_url",
  url: "source_url",
  link: "source_url",
  noticelink: "source_url",
};

const normKey = (raw: string) => raw.trim().toLowerCase().replace(/[^a-z0-9]/g, "");

const KIND_ALIASES: Record<string, EntryKind | "teaching_dates"> = {
  teachingdates: "teaching_dates",
  regularteachingdates: "teaching_dates",
  publicholiday: "public_holiday",
  universityholiday: "university_holiday",
  classsuspension: "class_suspension",
  suspension: "class_suspension",
  midterm: "midterm",
  midtermperiod: "midterm",
  midtermexam: "midterm",
  midtermexams: "midterm",
  final: "final",
  finalperiod: "final",
  finalexam: "final",
  finalexams: "final",
  dayswap: "day_swap",
  routineswap: "day_swap",
};

const EFFECT_ALIASES: Record<string, "continue" | "suspended"> = {
  continue: "continue",
  regularclassesmaycontinue: "continue",
  classescontinue: "continue",
  suspended: "suspended",
  regularclassessuspended: "suspended",
  classessuspended: "suspended",
};

export function calendarCsvFilename(term: Pick<CalendarTerm, "id" | "name">): string {
  const slug = term.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `academic-calendar-${slug || `term-${term.id}`}.csv`;
}

/** Canonical round-trippable CSV export matching the screen & A4 calendar projection (D-2). */
export function exportCalendarCsv(teaching: TeachingRange | null, entries: readonly CalendarEntry[]): string {
  const rows: string[][] = [[...CALENDAR_CSV_HEADERS]];
  if (teaching) {
    rows.push(["teaching_dates", "Regular teaching dates", teaching.start, teaching.end, "", "", teaching.source, teaching.sourceUrl ?? ""]);
  }
  for (const entry of sortEntries(entries)) {
    rows.push([
      entry.kind,
      entry.title,
      entry.startDate,
      entry.endDate,
      entry.regularClasses ?? "",
      entry.followsWeekday != null ? weekdayName(entry.followsWeekday) : "",
      entry.source,
      entry.sourceUrl ?? "",
    ]);
  }
  return safeCsv(rows);
}

function addDays(iso: string, offset: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

function clampDate(iso: string, min: string, max: string): string {
  return iso < min ? min : iso > max ? max : iso;
}

/** Valid synthetic sample CSV whose dates always lie inside the selected term's bounds (D-2). */
export function sampleCalendarCsv(term: CalendarTerm): string {
  const d1 = clampDate(addDays(term.startDate, 10), term.startDate, term.endDate);
  const d2 = clampDate(addDays(term.startDate, 45), term.startDate, term.endDate);
  const d3 = clampDate(addDays(d2, 5), d2, term.endDate);
  const d4 = clampDate(addDays(term.endDate, -14), term.startDate, term.endDate);
  const d5 = clampDate(addDays(d4, 7), d4, term.endDate);
  const dSwap = clampDate(addDays(term.startDate, 25), term.startDate, term.endDate);
  const swapTarget = ((calendarWeekdayOf(dSwap) ?? 0) + 1) % 7;
  return safeCsv([
    [...CALENDAR_CSV_HEADERS],
    ["public_holiday", "Example Public Holiday", d1, d1, "", "", "University holiday circular (example)", ""],
    ["midterm", "Example Midterm Period", d2, d3, "continue", "", "Exam controller notice (example)", ""],
    ["final", "Example Final Period", d4, d5, "suspended", "", "Exam controller notice (example)", ""],
    ["day_swap", "Example Day Swap", dSwap, dSwap, "", CALENDAR_WEEKDAYS[swapTarget], "Registrar notice (example)", ""],
  ]);
}

export interface ParsedCsvRow {
  rowNumber: number;
  cells: string[];
}

/** RFC 4180 UTF-8 CSV parser preserving 1-based physical line numbers for clear row errors. */
export function parseCsvRows(input: string): { ok: true; rows: ParsedCsvRow[] } | { ok: false; message: string } {
  if (input.includes("\u0000")) return { ok: false, message: "This file contains binary data. Upload a plain UTF-8 CSV file." };
  const text = input.startsWith("\uFEFF") ? input.slice(1) : input;
  const rows: ParsedCsvRow[] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let line = 1;
  let rowStartLine = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\n") line++;
        else if (ch === "\r") {
          if (text[i + 1] === "\n") i++;
          line++;
        }
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (cell.length === 0) {
        inQuotes = true;
      } else {
        return { ok: false, message: `Row ${line}: unexpected quotation mark inside an unquoted cell.` };
      }
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((v) => v.trim() !== "")) rows.push({ rowNumber: rowStartLine, cells: row });
      row = [];
      cell = "";
      line++;
      rowStartLine = line;
    } else {
      cell += ch;
    }
  }

  if (inQuotes) return { ok: false, message: `Row ${rowStartLine}: unclosed quotation mark in CSV.` };
  row.push(cell);
  if (row.some((v) => v.trim() !== "")) rows.push({ rowNumber: rowStartLine, cells: row });
  return { ok: true, rows };
}

export type CsvPreviewRowStatus = "ready" | "duplicate_existing" | "duplicate_file" | "skipped_teaching" | "error";

export interface CsvPreviewRow {
  rowNumber: number;
  status: CsvPreviewRowStatus;
  rawKind: string;
  rawTitle: string;
  rawStartDate: string;
  rawEndDate: string;
  rawRegularClasses: string;
  rawFollowsWeekday: string;
  rawSource: string;
  rawSourceUrl: string;
  usedFallbackSource: boolean;
  entry: EntryFields | null;
  note: string | null;
  errors: string[];
}

export type CsvPreviewResult =
  | {
      ok: true;
      rows: CsvPreviewRow[];
      counts: { total: number; ready: number; duplicateExisting: number; duplicateFile: number; skippedTeaching: number; errors: number };
      canCommit: boolean;
    }
  | { ok: false; message: string; fieldErrors?: Record<string, string[]> };

function normalizeKindCell(raw: string): EntryKind | "teaching_dates" | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if ((ENTRY_KINDS as readonly string[]).includes(trimmed)) return trimmed as EntryKind;
  if (trimmed === "teaching_dates") return "teaching_dates";
  const key = normKey(trimmed);
  return Object.hasOwn(KIND_ALIASES, key) ? KIND_ALIASES[key] : null;
}

function normalizeEffectCell(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const key = normKey(trimmed);
  return Object.hasOwn(EFFECT_ALIASES, key) ? EFFECT_ALIASES[key] : trimmed;
}

/**
 * Parses and classifies every CSV data row against `term` and `existing` calendar entries.
 * Strict on validation errors, idempotent on duplicates and round-tripped `teaching_dates` rows (D-3).
 */
export function previewCalendarCsv(
  csvText: string,
  term: CalendarTerm,
  existing: readonly CalendarEntry[],
  fallback: { source?: string; sourceUrl?: string } = {},
): CsvPreviewResult {
  if (Buffer.byteLength(csvText, "utf8") > CALENDAR_CSV_MAX_BYTES) {
    return { ok: false, message: "Choose a CSV file up to 128 KiB.", fieldErrors: { file: ["CSV file exceeds the 128 KiB limit."] } };
  }

  const fbErrors: Record<string, string[]> = {};
  const fallbackSource = plainText(fallback.source ?? "", SOURCE_MAX);
  if (fallbackSource === undefined) fbErrors.sharedSource = [`Use up to ${SOURCE_MAX} plain-text characters.`];
  const fallbackUrl = sourceUrl(fallback.sourceUrl ?? "");
  if (fallbackUrl === undefined) fbErrors.sharedSourceUrl = ["Enter a public link starting with http:// or https://, or leave it blank."];
  if (Object.keys(fbErrors).length) return { ok: false, message: "Check the shared source fields.", fieldErrors: fbErrors };

  const parsed = parseCsvRows(csvText);
  if (!parsed.ok) return { ok: false, message: parsed.message, fieldErrors: { file: [parsed.message] } };
  if (parsed.rows.length < 2) {
    return { ok: false, message: "The CSV needs a header row and at least one entry row.", fieldErrors: { file: ["Add at least one data row beneath the CSV header."] } };
  }

  const headerRow = parsed.rows[0];
  const dataRows = parsed.rows.slice(1);
  if (dataRows.length > CALENDAR_CSV_MAX_ROWS) {
    return { ok: false, message: `Import up to ${CALENDAR_CSV_MAX_ROWS} rows at a time (found ${dataRows.length}).`, fieldErrors: { file: [`Maximum ${CALENDAR_CSV_MAX_ROWS} data rows per import.`] } };
  }

  const columnIndex = new Map<CsvColumnKey, number>();
  for (let i = 0; i < headerRow.cells.length; i++) {
    const mapped = HEADER_ALIASES[normKey(headerRow.cells[i])];
    if (mapped && !columnIndex.has(mapped)) columnIndex.set(mapped, i);
  }

  const missing: string[] = [];
  if (!columnIndex.has("kind")) missing.push("kind");
  if (!columnIndex.has("title")) missing.push("title");
  if (!columnIndex.has("start_date")) missing.push("start_date");
  if (!columnIndex.has("source") && !fallbackSource) missing.push("source (or enter a shared source reference)");
  if (missing.length) {
    const message = `Missing required CSV column(s): ${missing.join(", ")}. Download the sample CSV to see the expected headers.`;
    return { ok: false, message, fieldErrors: { file: [message] } };
  }

  const getCell = (cells: string[], key: CsvColumnKey) => {
    const idx = columnIndex.get(key);
    return idx == null ? "" : (cells[idx] ?? "").trim();
  };

  const results: CsvPreviewRow[] = [];
  const seenReady: Array<{ rowNumber: number; entry: EntryFields }> = [];
  const counts = { total: dataRows.length, ready: 0, duplicateExisting: 0, duplicateFile: 0, skippedTeaching: 0, errors: 0 };

  for (const dataRow of dataRows) {
    const rawKind = getCell(dataRow.cells, "kind");
    const rawTitle = getCell(dataRow.cells, "title");
    const rawStartDate = getCell(dataRow.cells, "start_date");
    const rawEndDateCell = getCell(dataRow.cells, "end_date");
    const rawEndDate = rawEndDateCell || rawStartDate;
    const rawRegularClasses = getCell(dataRow.cells, "regular_classes");
    const rawFollowsWeekday = getCell(dataRow.cells, "follows_weekday");
    const rowSource = getCell(dataRow.cells, "source");
    const rowSourceUrl = getCell(dataRow.cells, "source_url");
    const usedFallbackSource = !rowSource && !!fallbackSource;
    const effectiveSource = rowSource || (fallbackSource ?? "");
    const effectiveSourceUrl = rowSourceUrl || (usedFallbackSource ? (fallbackUrl ?? "") : "");

    const normalizedKind = normalizeKindCell(rawKind);
    if (normalizedKind === "teaching_dates") {
      counts.skippedTeaching++;
      results.push({
        rowNumber: dataRow.rowNumber,
        status: "skipped_teaching",
        rawKind,
        rawTitle: rawTitle || "Regular teaching dates",
        rawStartDate,
        rawEndDate,
        rawRegularClasses,
        rawFollowsWeekday,
        rawSource: effectiveSource,
        rawSourceUrl: effectiveSourceUrl,
        usedFallbackSource,
        entry: null,
        note: "Teaching dates are not overwritten by CSV import. Use Edit teaching dates instead.",
        errors: [],
      });
      continue;
    }

    const rowErrors: string[] = [];
    if (!normalizedKind) {
      rowErrors.push(`Unsupported kind "${rawKind || "(blank)"}". Use ${ENTRY_KINDS.map((k) => `${k} (${ENTRY_KIND_LABELS[k]})`).join(", ")}.`);
    } else {
      const isExam = normalizedKind === "midterm" || normalizedKind === "final";
      if (!isExam && rawRegularClasses) {
        rowErrors.push("Leave regular_classes blank for non-exam entries (it applies to midterm and final periods only).");
      }
      if (normalizedKind !== "day_swap" && rawFollowsWeekday) {
        rowErrors.push("Leave follows_weekday blank for non-swap entries (it applies to day_swap only).");
      }
    }

    const checked = parseEntry(
      {
        kind: normalizedKind ?? rawKind,
        title: rawTitle,
        startDate: rawStartDate,
        endDate: rawEndDate,
        regularClasses: normalizeEffectCell(rawRegularClasses),
        followsWeekday: rawFollowsWeekday,
        source: effectiveSource,
        sourceUrl: effectiveSourceUrl,
      },
      term,
    );

    if (!checked.ok || rowErrors.length > 0) {
      if (!checked.ok) {
        for (const [field, messages] of Object.entries(checked.errors)) {
          if (field === "kind" && !normalizedKind) continue;
          rowErrors.push(...messages);
        }
      }
      counts.errors++;
      results.push({
        rowNumber: dataRow.rowNumber,
        status: "error",
        rawKind,
        rawTitle,
        rawStartDate,
        rawEndDate,
        rawRegularClasses,
        rawFollowsWeekday,
        rawSource: effectiveSource,
        rawSourceUrl: effectiveSourceUrl,
        usedFallbackSource,
        entry: null,
        note: null,
        errors: rowErrors,
      });
      continue;
    }

    const entry = checked.entry;

    if (existing.some((other) => sameEntryIdentity(other, entry))) {
      counts.duplicateExisting++;
      results.push({
        rowNumber: dataRow.rowNumber,
        status: "duplicate_existing",
        rawKind,
        rawTitle: entry.title,
        rawStartDate: entry.startDate,
        rawEndDate: entry.endDate,
        rawRegularClasses: entry.regularClasses ?? "",
        rawFollowsWeekday: entry.followsWeekday != null ? weekdayName(entry.followsWeekday) : "",
        rawSource: entry.source,
        rawSourceUrl: entry.sourceUrl ?? "",
        usedFallbackSource,
        entry,
        note: "Already recorded in this term's calendar.",
        errors: [],
      });
      continue;
    }

    const earlierSame = seenReady.find((item) => sameEntryIdentity(item.entry, entry));
    if (earlierSame) {
      counts.duplicateFile++;
      results.push({
        rowNumber: dataRow.rowNumber,
        status: "duplicate_file",
        rawKind,
        rawTitle: entry.title,
        rawStartDate: entry.startDate,
        rawEndDate: entry.endDate,
        rawRegularClasses: entry.regularClasses ?? "",
        rawFollowsWeekday: entry.followsWeekday != null ? weekdayName(entry.followsWeekday) : "",
        rawSource: entry.source,
        rawSourceUrl: entry.sourceUrl ?? "",
        usedFallbackSource,
        entry,
        note: `Duplicate of CSV row ${earlierSame.rowNumber}.`,
        errors: [],
      });
      continue;
    }

    const existingSwap = existing.find((other) => sameDaySwapDate(other, entry));
    if (existingSwap) {
      counts.errors++;
      results.push({
        rowNumber: dataRow.rowNumber,
        status: "error",
        rawKind,
        rawTitle: entry.title,
        rawStartDate: entry.startDate,
        rawEndDate: entry.endDate,
        rawRegularClasses: "",
        rawFollowsWeekday: entry.followsWeekday != null ? weekdayName(entry.followsWeekday) : "",
        rawSource: entry.source,
        rawSourceUrl: entry.sourceUrl ?? "",
        usedFallbackSource,
        entry: null,
        note: null,
        errors: [`A day swap (“${existingSwap.title}”) is already recorded for ${entry.startDate}. Only one day swap per date is allowed.`],
      });
      continue;
    }

    const earlierSwap = seenReady.find((item) => sameDaySwapDate(item.entry, entry));
    if (earlierSwap) {
      counts.errors++;
      results.push({
        rowNumber: dataRow.rowNumber,
        status: "error",
        rawKind,
        rawTitle: entry.title,
        rawStartDate: entry.startDate,
        rawEndDate: entry.endDate,
        rawRegularClasses: "",
        rawFollowsWeekday: entry.followsWeekday != null ? weekdayName(entry.followsWeekday) : "",
        rawSource: entry.source,
        rawSourceUrl: entry.sourceUrl ?? "",
        usedFallbackSource,
        entry: null,
        note: null,
        errors: [`Conflicting day swap on ${entry.startDate} (already defined on CSV row ${earlierSwap.rowNumber}). Only one day swap per date is allowed.`],
      });
      continue;
    }

    seenReady.push({ rowNumber: dataRow.rowNumber, entry });
    counts.ready++;
    results.push({
      rowNumber: dataRow.rowNumber,
      status: "ready",
      rawKind,
      rawTitle: entry.title,
      rawStartDate: entry.startDate,
      rawEndDate: entry.endDate,
      rawRegularClasses: entry.regularClasses ?? "",
      rawFollowsWeekday: entry.followsWeekday != null ? weekdayName(entry.followsWeekday) : "",
      rawSource: entry.source,
      rawSourceUrl: entry.sourceUrl ?? "",
      usedFallbackSource,
      entry,
      note: usedFallbackSource ? "Uses shared source reference." : null,
      errors: [],
    });
  }

  return {
    ok: true,
    rows: results,
    counts,
    canCommit: counts.errors === 0 && counts.ready > 0,
  };
}
