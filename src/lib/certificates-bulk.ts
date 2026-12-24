/**
 * CERT-01B pure, database-free bulk certificate rules (D-1–D-7).
 *
 * Covers run validation, dynamic template-field mapping, bounded UTF-8 CSV
 * parsing, template-specific sample generation, row evaluation with shared
 * defaults and duplicate detection, longest-name preview selection, safe
 * ZIP PDF filenames, and minimal exact-millimeter single-page PDF 1.4 wrapping.
 */
import { safeCsv } from "./csv-safe";
import {
  CERT_STANDARD_FIELDS,
  issueFormFields,
  validateIssueInput,
  type CertificateLayout,
  type ResolvedIssueInput,
} from "./certificates";

export const CERT_BULK_MAX_ROWS = 200;
export const CERT_BULK_UPLOAD_BYTES = 256 * 1024; // 256 KiB (D-2, matching STU-01B)
/** Why a spreadsheet is too large; asked before sending, because a host can cut off an oversized request. */
export const bulkUploadSizeRefusal = (file: { size: number }): string | null => file.size > CERT_BULK_UPLOAD_BYTES ? "Choose a CSV or Excel file up to 256 KiB." : null;
export const CERT_BULK_SOURCE_KINDS = ["batch", "course", "csv", "xlsx"] as const;
export type CertBulkSourceKind = (typeof CERT_BULK_SOURCE_KINDS)[number];

export const CERT_BULK_SOURCE_LABELS: Record<CertBulkSourceKind, string> = {
  batch: "Portal batch",
  course: "Portal course",
  csv: "CSV upload",
  xlsx: "Excel (.xlsx)",
};

const hasControlChars = (s: string) => /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s);

export function validateBulkRunTitle(raw: string): string | null {
  const title = raw.trim().replace(/\s+/g, " ");
  if (title.length < 2 || title.length > 160 || hasControlChars(title)) return null;
  return title;
}

export interface BulkTargetField {
  key: string;
  label: string;
  kind: "standard" | "custom";
  required: boolean;
  allowSharedDefault: boolean;
  defaultValue: string;
}

/** Ordered target fields available for spreadsheet mapping or preview editing on one active template version. */
export function bulkMappableFields(layout: CertificateLayout): BulkTargetField[] {
  const studentCodeRequired = layout.fields.some((f) => f.kind === "standard" && f.key === "student_code" && f.required);
  const fields: BulkTargetField[] = [
    {
      key: "recipient_name",
      label: CERT_STANDARD_FIELDS.recipient_name.label,
      kind: "standard",
      required: true,
      allowSharedDefault: false,
      defaultValue: "",
    },
    {
      key: "student_code",
      label: CERT_STANDARD_FIELDS.student_code.label,
      kind: "standard",
      required: studentCodeRequired,
      allowSharedDefault: false,
      defaultValue: "",
    },
  ];
  for (const spec of issueFormFields(layout)) {
    fields.push({
      key: spec.key,
      label: spec.label,
      kind: spec.kind,
      required: spec.required,
      allowSharedDefault: true,
      defaultValue: spec.defaultValue,
    });
  }
  fields.push({
    key: "issue_date",
    label: "Issue date (YYYY-MM-DD)",
    kind: "standard",
    required: false,
    allowSharedDefault: false,
    defaultValue: "",
  });
  return fields;
}

const STANDARD_ALIASES: Record<string, string> = {
  recipientname: "recipient_name",
  studentname: "recipient_name",
  studentsname: "recipient_name",
  name: "recipient_name",
  fullname: "recipient_name",
  participantname: "recipient_name",
  participant: "recipient_name",
  recipient: "recipient_name",
  studentid: "student_code",
  studentcode: "student_code",
  studentsid: "student_code",
  id: "student_code",
  roll: "student_code",
  rollno: "student_code",
  registrationno: "student_code",
  regno: "student_code",
  recipientcode: "student_code",
  batch: "batch",
  homebatch: "batch",
  cohort: "batch",
  batchname: "batch",
  course: "course",
  coursename: "course",
  coursetitle: "course",
  subject: "course",
  gradeaward: "grade_award",
  grade: "grade_award",
  award: "grade_award",
  position: "grade_award",
  rank: "grade_award",
  merit: "grade_award",
  achievement: "grade_award",
  result: "grade_award",
  prize: "grade_award",
  eventreason: "event_reason",
  event: "event_reason",
  reason: "event_reason",
  program: "event_reason",
  workshop: "event_reason",
  competition: "event_reason",
  occasion: "event_reason",
  term: "term",
  academicterm: "term",
  semester: "term",
  session: "term",
  issuedate: "issue_date",
  issuedateyyyymmdd: "issue_date",
  date: "issue_date",
  certificatedate: "issue_date",
};

const normAscii = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const normUnicode = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Auto-suggest column mappings from spreadsheet headings to the active template version's fields. */
export function suggestBulkColumnMapping(
  headings: readonly string[],
  layout: CertificateLayout,
): Array<string | null> {
  const targets = bulkMappableFields(layout);
  const validKeys = new Set(targets.map((t) => t.key));
  const used = new Set<string>();

  const take = (key: string | null | undefined) => {
    if (!key || used.has(key)) return null;
    used.add(key);
    return key;
  };
  // The template's own labels win over general names, for every column first: a custom "Position" is not the grade.
  const exact = headings.map((heading) => {
    const ascii = normAscii(heading);
    const uni = normUnicode(heading);
    return take(targets.find((target) => (ascii && (normAscii(target.key) === ascii || normAscii(target.label) === ascii))
      || (uni && normUnicode(target.label) === uni))?.key);
  });
  return headings.map((heading, index) => {
    if (exact[index]) return exact[index];
    const ascii = normAscii(heading);
    const alias = ascii && Object.hasOwn(STANDARD_ALIASES, ascii) ? STANDARD_ALIASES[ascii] : null;
    return alias && validKeys.has(alias) ? take(alias) : null;
  });
}

/** Validate an explicit column mapping against a template layout and heading count. */
export function validateBulkColumnMapping(
  mapping: ReadonlyArray<string | null>,
  headingCount: number,
  layout: CertificateLayout,
): { ok: true; mapping: Array<string | null> } | { ok: false; message: string } {
  if (mapping.length !== headingCount || headingCount === 0) {
    return { ok: false, message: "Map the columns from the uploaded spreadsheet." };
  }
  const validKeys = new Set(bulkMappableFields(layout).map((t) => t.key));
  const seen = new Set<string>();
  const normalized: Array<string | null> = [];
  for (const raw of mapping) {
    if (raw == null || raw === "") {
      normalized.push(null);
      continue;
    }
    if (!validKeys.has(raw)) return { ok: false, message: `Unknown certificate field "${raw}" in column mapping.` };
    if (seen.has(raw)) return { ok: false, message: `Map each certificate field to at most one spreadsheet column.` };
    seen.add(raw);
    normalized.push(raw);
  }
  if (!seen.has("recipient_name")) {
    return { ok: false, message: "Map a spreadsheet column to Recipient name." };
  }
  return { ok: true, mapping: normalized };
}

/** Build template-specific sample headings and two synthetic example rows (English + Bangla). */
export function buildBulkSampleRows(
  layout: CertificateLayout,
  defaultIssueDate: string,
): string[][] {
  const targets = bulkMappableFields(layout);
  const headings = targets.map((t) => t.label);
  const sampleEn: string[] = [];
  const sampleBn: string[] = [];

  for (const target of targets) {
    if (target.key === "recipient_name") {
      sampleEn.push("Tanvir Ahmed");
      sampleBn.push("নুসরাত জাহান");
    } else if (target.key === "student_code") {
      sampleEn.push("221014018");
      sampleBn.push("00221014004");
    } else if (target.key === "issue_date") {
      sampleEn.push(defaultIssueDate);
      sampleBn.push(defaultIssueDate);
    } else if (target.kind === "standard" && target.key in CERT_STANDARD_FIELDS) {
      const meta = CERT_STANDARD_FIELDS[target.key as keyof typeof CERT_STANDARD_FIELDS];
      sampleEn.push(meta.sampleEn);
      sampleBn.push(meta.sampleBn);
    } else {
      sampleEn.push(target.defaultValue || `Example ${target.label}`);
      sampleBn.push(target.defaultValue || `উদাহরণ ${target.label}`);
    }
  }
  return [headings, sampleEn, sampleBn];
}

export function buildBulkSampleCsv(layout: CertificateLayout, defaultIssueDate: string): string {
  return safeCsv(buildBulkSampleRows(layout, defaultIssueDate));
}

// ---------------------------------------------------------------------------
// Bounded UTF-8 CSV parsing (D-2)
// ---------------------------------------------------------------------------

function csvCells(line: string): string[] | null {
  const field = /[ \t]*(?:"((?:[^"]|"")*)"[ \t]*|([^",]*))(,|$)/y;
  const cells: string[] = [];
  while (true) {
    const match = field.exec(line);
    if (!match) return null;
    cells.push((match[1]?.replaceAll('""', '"') ?? match[2]).trim());
    if (!match[3]) return cells;
  }
}

export function decodeUtf8Csv(bytes: Uint8Array): { ok: true; text: string } | { ok: false; message: string } {
  if (!bytes.length) return { ok: false, message: "The uploaded CSV file is empty." };
  if (bytes.byteLength > CERT_BULK_UPLOAD_BYTES) {
    return { ok: false, message: "Choose a CSV or Excel file up to 256 KiB." };
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, message: "Save the file as UTF-8 CSV and try again." };
  }
  if (text.includes("\0")) return { ok: false, message: "Save the file as plain UTF-8 CSV without binary bytes." };
  return { ok: true, text };
}

export interface ParsedSpreadsheetInputRow {
  row: number;
  values?: string[];
  error?: string;
}

export function parseBulkCsv(text: string): { ok: true; headings: string[]; rows: ParsedSpreadsheetInputRow[] } | { ok: false; message: string } {
  const clean = text.replace(/^\uFEFF/, "");
  const nonBlank = clean
    .split(/\r?\n/)
    .map((line, idx) => ({ line, row: idx + 1 }))
    .filter(({ line }) => line.trim().length > 0);

  if (nonBlank.length < 2) {
    return { ok: false, message: "CSV needs a heading row and at least one recipient row." };
  }
  const dataCount = nonBlank.length - 1;
  if (dataCount > CERT_BULK_MAX_ROWS) {
    return {
      ok: false,
      message: `This file has ${dataCount} data rows. Split it into runs of up to ${CERT_BULK_MAX_ROWS} recipients.`,
    };
  }
  const headings = csvCells(nonBlank[0].line);
  if (!headings || !headings.length || headings.length > 64 || headings.every((h) => !h)) {
    return { ok: false, message: "Check the CSV heading row (up to 64 columns with valid quotes)." };
  }

  const rows: ParsedSpreadsheetInputRow[] = nonBlank.slice(1).map(({ line, row }) => {
    const cells = csvCells(line);
    if (!cells || cells.length > headings.length) {
      return { row, error: "Check CSV quotes and the number of columns on this row." };
    }
    return { row, values: cells };
  });
  return { ok: true, headings, rows };
}

/** Convert spreadsheet input rows into BulkRecipientDrafts using a validated column mapping. */
export function mapSpreadsheetRowsToDrafts(
  rows: readonly ParsedSpreadsheetInputRow[],
  mapping: ReadonlyArray<string | null>,
): BulkRecipientDraft[] {
  return rows.map((entry) => {
    const key = `row-${entry.row}`;
    if (entry.error || !entry.values) {
      return {
        key,
        sourceRow: entry.row,
        included: true,
        studentId: null,
        recipientName: "",
        recipientCode: null,
        issueDate: null,
        values: {},
        parseError: entry.error ?? "Row could not be read.",
      };
    }
    let recipientName = "";
    let recipientCode: string | null = null;
    let issueDate: string | null = null;
    const values: Record<string, string> = {};
    for (let i = 0; i < mapping.length; i++) {
      const targetKey = mapping[i];
      if (!targetKey) continue;
      const cell = (entry.values[i] ?? "").trim();
      if (targetKey === "recipient_name") recipientName = cell;
      else if (targetKey === "student_code") recipientCode = cell || null;
      else if (targetKey === "issue_date") issueDate = cell || null;
      else if (cell) values[targetKey] = cell;
    }
    return {
      key,
      sourceRow: entry.row,
      included: true,
      studentId: null,
      recipientName,
      recipientCode,
      issueDate,
      values,
    };
  });
}

// ---------------------------------------------------------------------------
// Row evaluation, duplicate detection & longest-name preview (D-3, D-4)
// ---------------------------------------------------------------------------

export interface BulkRecipientDraft {
  key: string;
  sourceRow: number | null;
  included: boolean;
  studentId: number | null;
  recipientName: string;
  recipientCode: string | null;
  /** Optional per-row ISO date override (falls back to run default issueDate). */
  issueDate?: string | null;
  values: Record<string, string | undefined>;
  parseError?: string | null;
}

export type BulkRowStatus = "ready" | "warning" | "error" | "excluded";

export interface EvaluatedBulkRow {
  key: string;
  sourceRow: number | null;
  included: boolean;
  studentId: number | null;
  status: BulkRowStatus;
  recipientName: string;
  recipientCode: string | null;
  issueDate: string;
  resolved: ResolvedIssueInput | null;
  errors: string[];
  warnings: string[];
}

export interface BulkEvaluationSummary {
  total: number;
  included: number;
  ready: number;
  warnings: number;
  blockingErrors: number;
  excluded: number;
  longestNameRowKey: string | null;
  canCommit: boolean;
  rows: EvaluatedBulkRow[];
}

export interface ExistingTemplateCertRef {
  serialNumber: string;
  recipientName: string;
  recipientCode: string | null;
  issueDate: string;
}

const normDupName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** Evaluate all candidate bulk rows with shared defaults, CERT-01A validation and duplicate warnings. */
export function evaluateBulkRecipients(input: {
  layout: CertificateLayout;
  defaultIssueDate: string;
  sharedDefaults: Readonly<Record<string, string | undefined>>;
  drafts: readonly BulkRecipientDraft[];
  existingCertificates?: readonly ExistingTemplateCertRef[];
}): BulkEvaluationSummary {
  const { layout, defaultIssueDate, sharedDefaults, drafts, existingCertificates = [] } = input;
  const formFields = issueFormFields(layout);

  // Index existing non-voided certificates on this template for register duplicate warnings.
  const existingByCode = new Map<string, string>();
  const existingByNameDate = new Map<string, string>();
  for (const cert of existingCertificates) {
    if (cert.recipientCode) {
      const codeKey = cert.recipientCode.trim();
      if (codeKey && !existingByCode.has(codeKey)) existingByCode.set(codeKey, cert.serialNumber);
    }
    const nameDateKey = `${normDupName(cert.recipientName)}|${cert.issueDate}`;
    if (!existingByNameDate.has(nameDateKey)) existingByNameDate.set(nameDateKey, cert.serialNumber);
  }

  // First pass: merge defaults and validate each row.
  const evaluated: EvaluatedBulkRow[] = drafts.map((draft) => {
    const effectiveDate = (draft.issueDate ?? "").trim() || defaultIssueDate.trim();
    const mergedValues: Record<string, string | undefined> = {};
    for (const f of formFields) {
      const perRow = (draft.values[f.key] ?? "").trim();
      const shared = (sharedDefaults[f.key] ?? "").trim();
      mergedValues[f.key] = perRow || shared || "";
    }

    const errors: string[] = [];
    if (draft.parseError) errors.push(draft.parseError);

    const checked = validateIssueInput({
      layout,
      recipientName: draft.recipientName,
      recipientCode: draft.recipientCode,
      issueDate: effectiveDate,
      values: mergedValues,
    });
    if (!checked.ok) {
      for (const msgs of Object.values(checked.errors)) {
        for (const msg of msgs) if (!errors.includes(msg)) errors.push(msg);
      }
    }

    const resolved = !draft.parseError && checked.ok ? checked.resolved : null;
    const status: BulkRowStatus = !draft.included
      ? "excluded"
      : errors.length > 0
        ? "error"
        : "ready";

    return {
      key: draft.key,
      sourceRow: draft.sourceRow,
      included: draft.included,
      studentId: draft.studentId,
      status,
      recipientName: draft.recipientName.trim(),
      recipientCode: draft.recipientCode?.trim() || null,
      issueDate: effectiveDate,
      resolved,
      errors,
      warnings: [],
    };
  });

  // Second pass: detect in-run duplicates and register duplicates among included valid rows.
  const seenCodeRow = new Map<string, string>();
  const seenNameRow = new Map<string, string>();

  for (const row of evaluated) {
    if (!row.included || !row.resolved) continue;
    const label = row.sourceRow ? `row ${row.sourceRow}` : row.recipientCode || row.recipientName;

    if (row.resolved.recipientCode) {
      const codeKey = row.resolved.recipientCode;
      const firstLabel = seenCodeRow.get(codeKey);
      if (firstLabel) {
        row.warnings.push(`Duplicate Student ID (${codeKey}) in this run (also on ${firstLabel}).`);
      } else {
        seenCodeRow.set(codeKey, label);
      }
      const existingSerial = existingByCode.get(codeKey);
      if (existingSerial) {
        row.warnings.push(`Already issued on this template (${existingSerial}).`);
      }
    } else {
      const nameKey = normDupName(row.resolved.recipientName);
      const firstLabel = seenNameRow.get(nameKey);
      if (firstLabel) {
        row.warnings.push(`Duplicate recipient name in this run (also on ${firstLabel}).`);
      } else {
        seenNameRow.set(nameKey, label);
      }
      const existingSerial = existingByNameDate.get(`${nameKey}|${row.resolved.issueDate}`);
      if (existingSerial) {
        row.warnings.push(`Already issued on this template for this date (${existingSerial}).`);
      }
    }

    if (row.warnings.length > 0 && row.status === "ready") {
      row.status = "warning";
    }
  }

  let included = 0;
  let ready = 0;
  let warnings = 0;
  let blockingErrors = 0;
  let excluded = 0;
  let longestNameRowKey: string | null = null;
  let longestLen = -1;

  for (const row of evaluated) {
    if (!row.included) {
      excluded++;
      continue;
    }
    included++;
    if (row.status === "error") {
      blockingErrors++;
    } else {
      ready++;
      if (row.status === "warning") warnings++;
      const nameLen = Array.from(row.recipientName).length;
      if (nameLen > longestLen) {
        longestLen = nameLen;
        longestNameRowKey = row.key;
      }
    }
  }

  return {
    total: evaluated.length,
    included,
    ready,
    warnings,
    blockingErrors,
    excluded,
    longestNameRowKey,
    canCommit: included >= 1 && included <= CERT_BULK_MAX_ROWS && blockingErrors === 0,
    rows: evaluated,
  };
}

// ---------------------------------------------------------------------------
// Safe PDF filenames & minimal exact-mm single-page PDF 1.4 wrapper (D-6)
// ---------------------------------------------------------------------------

/** Build an ASCII-safe, deduplicated PDF filename for a certificate inside a ZIP bundle. */
export function safePdfFileName(
  serialNumber: string,
  recipientName: string,
  usedNames: Set<string>,
): string {
  const cleanSerial = serialNumber.replace(/[^A-Za-z0-9-]/g, "_");
  const slug = recipientName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

  const base = slug ? `${cleanSerial}-${slug}` : cleanSerial;
  let candidate = `${base}.pdf`;
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${base}-${suffix++}.pdf`;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

const enc = new TextEncoder();

/**
 * Wrap one JPEG image in a standards-compliant, exact-millimeter single-page PDF 1.4
 * using `/DCTDecode` (zero external dependencies; exact MediaBox in points).
 */
export function wrapJpegAsSinglePagePdf(
  jpegBytes: Uint8Array,
  pixelWidth: number,
  pixelHeight: number,
  pageWidthPt: number,
  pageHeightPt: number,
): Uint8Array {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    throw new Error("Expected JPEG bytes for PDF embedding.");
  }
  if (!Number.isSafeInteger(pixelWidth) || pixelWidth < 1 || !Number.isSafeInteger(pixelHeight) || pixelHeight < 1) {
    throw new Error("Invalid JPEG pixel dimensions.");
  }
  if (!Number.isFinite(pageWidthPt) || pageWidthPt <= 0 || !Number.isFinite(pageHeightPt) || pageHeightPt <= 0) {
    throw new Error("Invalid PDF page dimensions.");
  }

  const wPt = Number(pageWidthPt.toFixed(2));
  const hPt = Number(pageHeightPt.toFixed(2));
  const contentStream = `q\n${wPt} 0 0 ${hPt} 0 0 cm\n/Im0 Do\nQ\n`;
  const contentBytes = enc.encode(contentStream);

  const chunks: Uint8Array[] = [];
  let offset = 0;
  const push = (bytes: Uint8Array) => {
    chunks.push(bytes);
    offset += bytes.byteLength;
  };
  const pushAscii = (text: string) => push(enc.encode(text));

  // Header with 4 high-bit binary comment bytes per PDF 1.4 spec §3.4.1
  push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const offsets: number[] = [0]; // object 0 is the free head entry

  // 1 0 obj — Catalog
  offsets.push(offset);
  pushAscii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  // 2 0 obj — Pages
  offsets.push(offset);
  pushAscii("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

  // 3 0 obj — Page
  offsets.push(offset);
  pushAscii(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
  );

  // 4 0 obj — Image XObject (DCTDecode JPEG)
  offsets.push(offset);
  pushAscii(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.byteLength} >>\nstream\n`,
  );
  push(jpegBytes);
  pushAscii("\nendstream\nendobj\n");

  // 5 0 obj — Page Content Stream
  offsets.push(offset);
  pushAscii(`5 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`);
  push(contentBytes);
  pushAscii("endstream\nendobj\n");

  // Cross-reference table
  const xrefOffset = offset;
  pushAscii(`xref\n0 ${offsets.length}\n`);
  pushAscii("0000000000 65535 f \n");
  for (let i = 1; i < offsets.length; i++) {
    pushAscii(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  pushAscii(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(offset);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return out;
}
