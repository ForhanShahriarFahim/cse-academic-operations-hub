"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { actionActor } from "./auth/action-guard";
import { hasCapability } from "./auth/policy";
import { denied, invalid } from "./action-result";
import {
  CALENDAR_CSV_MAX_BYTES,
  previewCalendarCsv,
  type CsvPreviewResult,
} from "./calendar-csv";
import {
  calendarInteger,
  changeCalendarInTransaction,
  copyCalendarInTransaction,
  importCalendarInTransaction,
  readTermCalendar,
  type BatchCalendarImportInput,
  type CalendarResult,
  type CopyCalendarInput,
} from "./calendar-store";
import { getCalendarChanges } from "./calendar-data";

const FIELDS = [
  "command",
  "termId",
  "revision",
  "entryId",
  "kind",
  "title",
  "startDate",
  "endDate",
  "regularClasses",
  "followsWeekday",
  "source",
  "sourceUrl",
  "teachingStart",
  "teachingEnd",
  "reason",
] as const;

function uniqueViolationMessage(error: unknown): CalendarResult | null {
  const err = error as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const code = err?.code ?? err?.cause?.code;
  const constraint = err?.constraint ?? err?.cause?.constraint ?? "";
  if (code !== "23505") return null;
  if (constraint.includes("day_swap")) {
    return invalid("A day swap is already recorded for this date.", { startDate: ["Only one day swap per date is allowed."] });
  }
  return invalid("This entry is already in the calendar.", { title: ["An entry with this type, title and dates is already recorded."] });
}

export async function changeCalendarAction(_previous: CalendarResult | null, form: FormData): Promise<CalendarResult> {
  const actor = await actionActor("manage_terms");
  if ("ok" in actor) return actor;
  if (!(form instanceof FormData)) return invalid("Submit a valid calendar form.");
  const raw: Record<string, unknown> = {};
  for (const field of FIELDS) {
    const values = form.getAll(field);
    if (values.length > 1 || values.some(value => typeof value !== "string")) return invalid("Submit each calendar field once as text.", { [field]: ["Repeated or file values are not supported."] });
    raw[field] = values[0];
  }
  let result: CalendarResult;
  try { result = await db.transaction(tx => changeCalendarInTransaction(tx, actor, raw)); }
  catch (error) {
    const dup = uniqueViolationMessage(error);
    if (dup) return dup;
    return invalid("The calendar could not be saved. Your entries are kept. Try again.");
  }
  if (result.ok && result.message !== "Nothing changed.") revalidatePath("/", "layout");
  return result;
}

export interface CsvPreviewActionResult {
  ok: boolean;
  message: string;
  fieldErrors?: Record<string, string[]>;
  revision?: number;
  fileName?: string;
  preview?: Extract<CsvPreviewResult, { ok: true }>;
}

/** Step 1 of reviewed CSV import (D-3): parses and previews without writing to the database. */
export async function previewCalendarCsvAction(form: FormData): Promise<CsvPreviewActionResult> {
  const actor = await actionActor("manage_terms");
  if ("ok" in actor) return { ok: false, message: actor.message };
  if (!hasCapability(actor, "manage_terms", null)) {
    return { ok: false, message: "Importing a term calendar needs a university-wide term management role." };
  }
  if (!(form instanceof FormData)) return { ok: false, message: "Submit a valid CSV upload form." };

  const termId = calendarInteger(String(form.get("termId") ?? ""));
  if (!termId) return { ok: false, message: "Invalid academic term. Reload and try again." };
  const view = await readTermCalendar(db, termId);
  if (!view) return { ok: false, message: "This academic term no longer exists." };
  if (!view.editable) return { ok: false, message: `${view.term.name} is ${view.term.status}. Its calendar is read-only.` };

  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, message: "Choose a CSV file to preview.", fieldErrors: { file: ["Select a non-empty .csv file."] } };
  }
  if (file.size > CALENDAR_CSV_MAX_BYTES) {
    return { ok: false, message: "Choose a CSV file up to 128 KiB.", fieldErrors: { file: ["CSV file exceeds the 128 KiB limit."] } };
  }

  let csvText: string;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    csvText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, message: "This file is not valid UTF-8 text. Save it as UTF-8 CSV and try again.", fieldErrors: { file: ["File must be UTF-8 encoded CSV."] } };
  }

  const sharedSource = typeof form.get("sharedSource") === "string" ? String(form.get("sharedSource")) : "";
  const sharedSourceUrl = typeof form.get("sharedSourceUrl") === "string" ? String(form.get("sharedSourceUrl")) : "";
  const preview = previewCalendarCsv(csvText, view.term, view.entries, { source: sharedSource, sourceUrl: sharedSourceUrl });
  if (!preview.ok) {
    return { ok: false, message: preview.message, fieldErrors: preview.fieldErrors };
  }

  const summary = preview.counts.errors > 0
    ? `Preview found ${preview.counts.errors} row ${preview.counts.errors === 1 ? "error" : "errors"}. Fix the CSV and preview again before importing.`
    : preview.counts.ready === 0
      ? "Every row in this CSV is already recorded or skipped. Nothing new to import."
      : `Preview ready: ${preview.counts.ready} ${preview.counts.ready === 1 ? "entry" : "entries"} ready to import.`;
  return {
    ok: true,
    message: summary,
    revision: view.revision,
    fileName: file.name.slice(0, 120) || "uploaded.csv",
    preview,
  };
}

/** Step 2 of reviewed CSV import (D-3): re-validates under lock and commits atomically. */
export async function commitCalendarCsvAction(input: BatchCalendarImportInput): Promise<CalendarResult> {
  const actor = await actionActor("manage_terms");
  if ("ok" in actor) return actor;
  if (!hasCapability(actor, "manage_terms", null)) {
    return denied("Importing a term calendar needs a university-wide term management role.", "forbidden");
  }
  let result: CalendarResult;
  try {
    result = await db.transaction(tx => importCalendarInTransaction(tx, actor, input));
  } catch (error) {
    const dup = uniqueViolationMessage(error);
    if (dup) return dup;
    return invalid("The CSV import could not be saved. Nothing was changed. Try again.");
  }
  if (result.ok && result.message !== "Nothing changed.") revalidatePath("/", "layout");
  return result;
}

/** CAL-01B (D-4): atomic copy from another term's calendar with fresh target-term provenance. */
export async function copyCalendarAction(input: CopyCalendarInput): Promise<CalendarResult> {
  const actor = await actionActor("manage_terms");
  if ("ok" in actor) return actor;
  if (!hasCapability(actor, "manage_terms", null)) {
    return denied("Copying a term calendar needs a university-wide term management role.", "forbidden");
  }
  let result: CalendarResult;
  try {
    result = await db.transaction(tx => copyCalendarInTransaction(tx, actor, input));
  } catch (error) {
    const dup = uniqueViolationMessage(error);
    if (dup) return dup;
    return invalid("The calendar copy could not be saved. Nothing was changed. Try again.");
  }
  if (result.ok && result.message !== "Nothing changed.") revalidatePath("/", "layout");
  return result;
}

export async function loadCalendarChangesAction(termId: number, before: number) { return getCalendarChanges(termId, before); }
