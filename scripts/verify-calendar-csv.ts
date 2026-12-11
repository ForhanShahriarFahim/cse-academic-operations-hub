/** CAL-01B database-free CSV export/import and previous-term copy rules (AC-03, AC-04, AC-05). */
import assert from "node:assert/strict";
import {
  CALENDAR_CSV_MAX_ROWS,
  calendarCsvFilename,
  exportCalendarCsv,
  parseCsvRows,
  previewCalendarCsv,
  sampleCalendarCsv,
} from "../src/lib/calendar-csv";
import { buildCopyProposal, chooseDefaultCopySource, suggestAlignedHolidayRange, type CopySourceTerm } from "../src/lib/calendar-copy";
import type { CalendarEntry, CalendarTerm, TeachingRange } from "../src/lib/calendar-records";

const spring2027: CalendarTerm = { id: 2, name: "Spring 2027", status: "draft", startDate: "2027-01-01", endDate: "2027-06-30" };
const teaching: TeachingRange = { start: "2027-01-09", end: "2027-05-08", source: "Academic circular 2027/01", sourceUrl: "https://example.org/cal" };
const existing: CalendarEntry[] = [
  { id: 1, kind: "public_holiday", title: "Mother Language Day", startDate: "2027-02-21", endDate: "2027-02-21", regularClasses: null, followsWeekday: null, source: "Holiday circular 02", sourceUrl: null },
  { id: 2, kind: "midterm", title: "Midterm Exams", startDate: "2027-03-08", endDate: "2027-03-13", regularClasses: "continue", followsWeekday: null, source: "Exam notice 04", sourceUrl: null },
  { id: 3, kind: "day_swap", title: "Post-holiday adjustment", startDate: "2027-03-18", endDate: "2027-03-18", regularClasses: null, followsWeekday: 1, source: "Registrar notice 11", sourceUrl: null },
];

// 1. Export & filename & formula neutralization + round-trip into import.
assert.equal(calendarCsvFilename(spring2027), "academic-calendar-spring-2027.csv");
const exported = exportCalendarCsv(teaching, existing);
assert.ok(exported.startsWith("\uFEFF"), "UTF-8 BOM present");
assert.ok(exported.includes('"teaching_dates","Regular teaching dates","2027-01-09","2027-05-08","","","Academic circular 2027/01","https://example.org/cal"'));
assert.ok(exported.includes('"day_swap","Post-holiday adjustment","2027-03-18","2027-03-18","","Sunday","Registrar notice 11",""'));

const formulaExport = exportCalendarCsv(null, [
  { id: 9, kind: "public_holiday", title: "=HYPERLINK(\"x\")", startDate: "2027-04-14", endDate: "2027-04-14", regularClasses: null, followsWeekday: null, source: "+Notice", sourceUrl: null },
]);
assert.ok(formulaExport.includes(`"'=HYPERLINK(""x"")"`), "formula prefix neutralized");
assert.ok(formulaExport.includes(`"'+Notice"`), "leading plus neutralized");

// Round-trip exported CSV into empty term: teaching_dates skipped, all 3 entries ready.
const roundTripEmpty = previewCalendarCsv(exported, spring2027, []);
assert.equal(roundTripEmpty.ok, true);
assert.equal(roundTripEmpty.counts.skippedTeaching, 1);
assert.equal(roundTripEmpty.counts.ready, 3);
assert.equal(roundTripEmpty.counts.errors, 0);
assert.equal(roundTripEmpty.canCommit, true);
assert.equal(roundTripEmpty.rows[3].entry?.followsWeekday, 1);

// Round-trip exported CSV into already-populated term: all 3 skipped idempotently, 0 ready, 0 errors.
const roundTripSame = previewCalendarCsv(exported, spring2027, existing);
assert.equal(roundTripSame.ok, true);
assert.equal(roundTripSame.counts.skippedTeaching, 1);
assert.equal(roundTripSame.counts.duplicateExisting, 3);
assert.equal(roundTripSame.counts.ready, 0);
assert.equal(roundTripSame.canCommit, false);

// 2. Sample CSV is valid and importable into both normal and 1-day terms.
const sample = sampleCalendarCsv(spring2027);
const samplePreview = previewCalendarCsv(sample, spring2027, []);
assert.equal(samplePreview.ok, true);
assert.equal(samplePreview.counts.ready, 4);
assert.equal(samplePreview.counts.errors, 0);

const oneDayTerm: CalendarTerm = { id: 9, name: "Short", status: "draft", startDate: "2027-04-01", endDate: "2027-04-01" };
const shortSamplePreview = previewCalendarCsv(sampleCalendarCsv(oneDayTerm), oneDayTerm, []);
assert.equal(shortSamplePreview.ok, true);
assert.equal(shortSamplePreview.counts.ready, 4);

// 3. RFC 4180 parser edge cases & flexible headers + shared fallback source.
assert.equal(parseCsvRows("a,b\u0000c").ok, false, "binary NUL refused");
assert.equal(parseCsvRows('"unclosed,cell').ok, false, "unclosed quote refused");

const customCsv = [
  "Type,Occasion,Date,Effect,Routine Day,Notice",
  'Public holiday,"Victory, ""National"" Day",2027-03-26,,,',
  "Public holiday,Victory Day dup,2027-03-26,,,",
  'Public holiday,"Victory, ""National"" Day",2027-03-26,,,',
  "Final period,Final exams,2027-05-17,Regular classes suspended,,Exam circular 12",
  "Day swap,Pre-Eid swap,2027-03-25,,Sun,Registrar 14",
].join("\r\n");

const customPreview = previewCalendarCsv(customCsv, spring2027, existing, { source: "Shared Holiday Circular 2027", sourceUrl: "https://example.org/h" });
assert.equal(customPreview.ok, true);
assert.equal(customPreview.counts.ready, 4);
assert.equal(customPreview.counts.duplicateFile, 1, "intra-file duplicate skipped");
assert.equal(customPreview.rows[0].entry?.title, 'Victory, "National" Day');
assert.equal(customPreview.rows[0].entry?.endDate, "2027-03-26", "optional end_date defaults to start_date");
assert.equal(customPreview.rows[0].entry?.source, "Shared Holiday Circular 2027", "fallback source applied");
assert.equal(customPreview.rows[0].entry?.sourceUrl, "https://example.org/h", "fallback URL applied when using fallback source");
assert.equal(customPreview.rows[3].entry?.source, "Exam circular 12", "per-row source overrides fallback");
assert.equal(customPreview.rows[3].entry?.sourceUrl, null, "per-row source does not inherit unrelated fallback URL");

// 4. Strict error blocking (bad dates, missing exam effect, unexpected effect/weekday, conflicting day swaps, row cap).
const badCsv = [
  "kind,title,start_date,end_date,regular_classes,follows_weekday,source",
  "public_holiday,Good day,2027-05-01,2027-05-01,,,Circular 1",
  "final,Bad final,2027-06-20,2027-07-05,,,Exam 1",
  "day_swap,Conflicting existing swap,2027-03-18,2027-03-18,,Tuesday,Reg 1",
  "day_swap,First new swap,2027-04-08,2027-04-08,,Sunday,Reg 2",
  "day_swap,Second same-date swap,2027-04-08,2027-04-08,,Monday,Reg 3",
  "public_holiday,Wrong effect,2027-04-14,2027-04-14,continue,,Circular 2",
].join("\n");
const badPreview = previewCalendarCsv(badCsv, spring2027, existing);
assert.equal(badPreview.ok, true);
assert.equal(badPreview.counts.ready, 2);
assert.equal(badPreview.counts.errors, 4);
assert.equal(badPreview.canCommit, false, "errors strictly block commit (D-3)");
assert.ok(badPreview.rows[2].errors[0].includes("already recorded"));
assert.ok(badPreview.rows[4].errors[0].includes("Conflicting day swap"));
assert.ok(badPreview.rows[5].errors[0].includes("Leave regular_classes blank"));

const tooManyRows = ["kind,title,start_date,source", ...Array.from({ length: CALENDAR_CSV_MAX_ROWS + 1 }, (_, i) => `public_holiday,Day ${i},2027-02-01,S`)].join("\n");
assert.equal(previewCalendarCsv(tooManyRows, spring2027, []).ok, false, "row cap enforced");

// 5. Copy from previous term: default source selection, leap-year holiday alignment, variable blanking, day_swap exclusion.
const sources: CopySourceTerm[] = [
  { id: 10, name: "Spring 2026", status: "completed", startDate: "2026-01-01", endDate: "2026-06-30", hasTeaching: true, entryCount: 5 },
  { id: 11, name: "Summer 2026", status: "active", startDate: "2026-07-01", endDate: "2026-12-31", hasTeaching: true, entryCount: 4 },
  { id: 12, name: "Fall 2026", status: "draft", startDate: "2026-09-01", endDate: "2026-12-31", hasTeaching: false, entryCount: 0 },
];
assert.equal(chooseDefaultCopySource(spring2027, sources, 11)?.id, 10, "same-season Spring 2026 preferred over rollover Summer 2026");
assert.equal(chooseDefaultCopySource({ id: 20, name: "Term Alpha", startDate: "2027-01-01" }, sources, 11)?.id, 11, "rollover source preferred when no season match");
assert.equal(chooseDefaultCopySource(spring2027, [sources[2]], null), null, "empty calendar terms excluded");

// Leap-year safety: Feb 29 2024 does not align into non-leap 2027, DOES align into leap 2028.
assert.equal(suggestAlignedHolidayRange("2024-02-29", "2024-02-29", spring2027), null, "Feb 29 skipped in non-leap year");
assert.deepEqual(suggestAlignedHolidayRange("2024-02-29", "2024-02-29", { startDate: "2028-01-01", endDate: "2028-06-30" }), { startDate: "2028-02-29", endDate: "2028-02-29" });
assert.deepEqual(suggestAlignedHolidayRange("2026-03-26", "2026-03-26", spring2027), { startDate: "2027-03-26", endDate: "2027-03-26" });
assert.equal(suggestAlignedHolidayRange("2026-12-16", "2026-12-16", spring2027), null, "December holiday outside Spring 2027");

const sourceEntries: CalendarEntry[] = [
  { id: 101, kind: "public_holiday", title: "Mother Language Day", startDate: "2026-02-21", endDate: "2026-02-21", regularClasses: null, followsWeekday: null, source: "Old 2026 notice", sourceUrl: null },
  { id: 102, kind: "public_holiday", title: "Independence Day", startDate: "2026-03-26", endDate: "2026-03-26", regularClasses: null, followsWeekday: null, source: "Old 2026 notice", sourceUrl: null },
  { id: 103, kind: "midterm", title: "Midterm Exams", startDate: "2026-03-07", endDate: "2026-03-12", regularClasses: "continue", followsWeekday: null, source: "Old 2026 exam", sourceUrl: null },
  { id: 104, kind: "day_swap", title: "Old swap", startDate: "2026-04-02", endDate: "2026-04-02", regularClasses: null, followsWeekday: 1, source: "Old 2026 reg", sourceUrl: null },
];
const proposal = buildCopyProposal(sourceEntries, spring2027, existing);
assert.equal(proposal.excludedDaySwapsCount, 1, "day_swap excluded from copy");
assert.equal(proposal.items.length, 3);
assert.equal(proposal.items[0].dateStatus, "already_exists", "Mother Language Day already in target");
assert.equal(proposal.items[0].defaultSelected, false);
assert.equal(proposal.items[1].dateStatus, "needs_dates", "Midterm left blank for explicit confirmation");
assert.equal(proposal.items[1].suggestedStartDate, "");
assert.equal(proposal.items[1].defaultSelected, false);
assert.equal(proposal.items[2].dateStatus, "suggested", "Independence Day aligned with review tag");
assert.equal(proposal.items[2].suggestedStartDate, "2027-03-26");
assert.equal(proposal.items[2].defaultSelected, true);

console.log("CAL-01B CSV export/import and previous-term copy rules: round-trip, formula safety, fallback source, strict error blocking, leap-year alignment and day-swap exclusion passed.");
