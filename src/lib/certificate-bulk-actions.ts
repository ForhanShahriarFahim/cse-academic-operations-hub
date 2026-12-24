"use server";

/**
 * CERT-01B server actions for bulk certificate generation, preview/confirm
 * review proof, audited bulk reprints, audited ZIP downloads and bulk voiding.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, inDatabaseTransaction } from "@/db";
import {
  academicTerms,
  batches,
  certificateBulkRuns,
  certificateReprints,
  certificateTemplates,
  certificateTemplateVersions,
  courses,
  issuedCertificates,
  students,
  teachingGroups,
} from "@/db/schema";
import { auditedChange } from "./auth/audit";
import { actionActor } from "./auth/action-guard";
import type { Actor } from "./auth/policy";
import { conflicted, denied, invalid, stale, succeeded, type ActionResult } from "./action-result";
import {
  certificateRegisterCsv,
  formatSerialNumber,
  parseIsoDate,
  validateShortNote,
  type CertOrientation,
  type CertPageSize,
  type CertificateLayout,
} from "./certificates";
import {
  bulkMappableFields,
  CERT_BULK_MAX_ROWS,
  CERT_BULK_SOURCE_KINDS,
  CERT_BULK_UPLOAD_BYTES,
  decodeUtf8Csv,
  evaluateBulkRecipients,
  mapSpreadsheetRowsToDrafts,
  parseBulkCsv,
  suggestBulkColumnMapping,
  validateBulkColumnMapping,
  validateBulkRunTitle,
  type BulkEvaluationSummary,
  type BulkRecipientDraft,
  type CertBulkSourceKind,
} from "./certificates-bulk";
import {
  certificateWorkbookMessage,
  mapCertificateWorkbookRows,
  readCertificateWorkbook,
} from "./certificate-workbook";
import {
  allocateSerialBlock,
  canManageAnyCerts,
  canManageCertsIn,
  canPickCertStudents,
  certDepartments,
  loadBulkRunDetail,
  loadExistingTemplateCertRefs,
  loadPortalBatchStudents,
  loadPortalCourseStudents,
  lockCertificateTemplate,
} from "./certificate-store";

const refresh = () => revalidatePath("/certificates", "layout");
const inTransaction = <T>(work: () => Promise<T>) => db.transaction((tx) => inDatabaseTransaction(tx, work));
const isResult = (value: unknown): value is ActionResult =>
  typeof value === "object" && value != null && "ok" in value && "message" in value;
const validId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const positiveId = (value: unknown): number | null => {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const signedIn = async (): Promise<Actor | ActionResult> => {
  const actor = await actionActor("view_internal_portal");
  if (isResult(actor)) return actor;
  if (!canManageAnyCerts(certDepartments(actor))) return forbidden();
  return actor;
};
const forbidden = (message = "You do not have permission to manage certificates for this department."): ActionResult =>
  denied(message, "forbidden");
const conflict = (title: string, message: string): ActionResult =>
  conflicted(message, [{ severity: "blocker", title, detail: message }]);

const dhakaStamp = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka", hour12: false }).format(new Date(iso));

// ---------------------------------------------------------------------------
// Single-use HMAC-SHA256 bulk review proof (D-4, matching STU-01B)
// ---------------------------------------------------------------------------

function reviewSignature(payload: unknown, expires: number): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("Bulk certificate review signing is unavailable.");
  const key = createHmac("sha256", secret).update("cert-01b:bulk-preview:v1").digest();
  return createHmac("sha256", key).update(JSON.stringify([expires, payload])).digest("hex");
}

function issueBulkReviewToken(payload: unknown): string {
  const expires = Date.now() + 30 * 60_000;
  return `${expires}.${reviewSignature(payload, expires)}`;
}

function verifyBulkReviewToken(token: unknown, payload: unknown): string | null {
  if (typeof token !== "string" || !/^\d{13}\.[a-f0-9]{64}$/.test(token)) return null;
  const [timestamp, sig] = token.split(".");
  const expires = Number(timestamp);
  if (expires <= Date.now()) return null;
  const expected = reviewSignature(payload, expires);
  if (!timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(expected, "hex"))) return null;
  return createHash("sha256").update(token).digest("hex");
}

function canonicalCommitPayload(input: {
  actorId: number;
  templateId: number;
  expectedVersionId: number;
  sourceKind: CertBulkSourceKind;
  sourceBatchId: number | null;
  sourceTeachingGroupId: number | null;
  termId: number | null;
  title: string;
  defaultIssueDate: string;
  summary: BulkEvaluationSummary;
}) {
  const includedRows = input.summary.rows
    .filter((r) => r.included && r.resolved)
    .map((r) => [
      r.studentId,
      r.resolved!.recipientName,
      r.resolved!.recipientCode,
      r.resolved!.issueDate,
      Object.entries(r.resolved!.fieldValues).sort(([a], [b]) => a.localeCompare(b)),
    ]);
  const rowsHash = createHash("sha256").update(JSON.stringify(includedRows)).digest("hex");
  return [
    input.actorId,
    input.templateId,
    input.expectedVersionId,
    input.sourceKind,
    input.sourceBatchId,
    input.sourceTeachingGroupId,
    input.termId,
    input.title,
    input.defaultIssueDate,
    includedRows.length,
    rowsHash,
  ];
}

async function loadActiveTemplateForActor(actor: Actor, templateId: number): Promise<
  | { ok: true; tpl: typeof certificateTemplates.$inferSelect; activeVer: typeof certificateTemplateVersions.$inferSelect; layout: CertificateLayout }
  | { ok: false; error: ActionResult }
> {
  const [tpl] = await db.select().from(certificateTemplates).where(eq(certificateTemplates.id, templateId)).limit(1);
  if (!tpl || !canManageCertsIn(certDepartments(actor), tpl.departmentId)) return { ok: false, error: forbidden() };
  if (tpl.status !== "active") return { ok: false, error: stale(`"${tpl.name}" is archived and cannot issue new certificates.`) };
  const [activeVer] = await db.select().from(certificateTemplateVersions)
    .where(and(eq(certificateTemplateVersions.templateId, tpl.id), eq(certificateTemplateVersions.status, "active")))
    .limit(1);
  if (!activeVer) return { ok: false, error: stale(`"${tpl.name}" has no active version ready to issue.`) };
  return { ok: true, tpl, activeVer, layout: activeVer.layout as CertificateLayout };
}

// ---------------------------------------------------------------------------
// Portal batch & course recipient loaders (requires manage_certificates + manage_students)
// ---------------------------------------------------------------------------

export async function loadPortalBatchRecipientsAction(raw: {
  batchId: number;
}): Promise<ActionResult & { batchLabel?: string; drafts?: BulkRecipientDraft[] }> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!canManageAnyCerts(certDepartments(actor)) || !canPickCertStudents(actor)) {
    return forbidden("Loading portal batches requires student-directory permission.");
  }
  const batchId = positiveId(raw?.batchId);
  if (!batchId) return invalid("Choose a batch.");

  const loaded = await loadPortalBatchStudents(batchId);
  if (!loaded) return stale("That batch is no longer available.", "missing");
  if (!loaded.students.length) return invalid(`Batch ${loaded.batch.label} has no active students in the directory.`);
  if (loaded.students.length > 500) {
    return invalid(`Batch ${loaded.batch.label} has ${loaded.students.length} active students. Split into CSV/.xlsx files of up to ${CERT_BULK_MAX_ROWS} recipients.`);
  }

  const drafts: BulkRecipientDraft[] = loaded.students.map((stu, idx) => ({
    key: `stu-${stu.studentId}`,
    sourceRow: idx + 1,
    included: true,
    studentId: stu.studentId,
    recipientName: stu.fullName,
    recipientCode: stu.studentCode,
    issueDate: null,
    values: stu.batchLabel ? { batch: stu.batchLabel } : {},
  }));

  const capNote = drafts.length > CERT_BULK_MAX_ROWS
    ? ` Uncheck at least ${drafts.length - CERT_BULK_MAX_ROWS} students to fit the ${CERT_BULK_MAX_ROWS}-recipient run cap.`
    : "";
  return {
    ...succeeded(`Loaded ${drafts.length} active ${drafts.length === 1 ? "student" : "students"} from batch ${loaded.batch.label}.${capNote}`),
    batchLabel: loaded.batch.label,
    drafts,
  };
}

export async function loadPortalCourseRecipientsAction(raw: {
  termId: number;
  teachingGroupId: number;
}): Promise<ActionResult & { courseLabel?: string; termName?: string; drafts?: BulkRecipientDraft[] }> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!canManageAnyCerts(certDepartments(actor)) || !canPickCertStudents(actor)) {
    return forbidden("Loading portal course rosters requires student-directory permission.");
  }
  const termId = positiveId(raw?.termId);
  const teachingGroupId = positiveId(raw?.teachingGroupId);
  if (!termId || !teachingGroupId) return invalid("Choose a term and teaching group.");

  const loaded = await loadPortalCourseStudents(termId, teachingGroupId);
  if (!loaded) return stale("That teaching group is no longer available.", "missing");
  if (!loaded.students.length) {
    return invalid(`${loaded.group.courseLabel} (${loaded.group.termName}) has no active enrolled students.`);
  }
  if (loaded.students.length > 500) {
    return invalid(`This course roster has ${loaded.students.length} active students. Split into CSV/.xlsx files of up to ${CERT_BULK_MAX_ROWS} recipients.`);
  }

  const drafts: BulkRecipientDraft[] = loaded.students.map((stu, idx) => ({
    key: `stu-${stu.studentId}`,
    sourceRow: idx + 1,
    included: true,
    studentId: stu.studentId,
    recipientName: stu.fullName,
    recipientCode: stu.studentCode,
    issueDate: null,
    values: {
      ...(stu.batchLabel ? { batch: stu.batchLabel } : {}),
      course: loaded.group.courseLabel,
      term: loaded.group.termName,
    },
  }));

  const capNote = drafts.length > CERT_BULK_MAX_ROWS
    ? ` Uncheck at least ${drafts.length - CERT_BULK_MAX_ROWS} students to fit the ${CERT_BULK_MAX_ROWS}-recipient run cap.`
    : "";
  return {
    ...succeeded(`Loaded ${drafts.length} active enrolled ${drafts.length === 1 ? "student" : "students"} from ${loaded.group.courseLabel}.${capNote}`),
    courseLabel: loaded.group.courseLabel,
    termName: loaded.group.termName,
    drafts,
  };
}

// ---------------------------------------------------------------------------
// Spreadsheet inspection & mapping (CSV and .xlsx, available to all manage_certificates)
// ---------------------------------------------------------------------------

export interface SpreadsheetInspectResult extends ActionResult {
  format?: "csv" | "xlsx";
  choices?: Array<{ id: string; name: string }>;
  selectedSheetId?: string;
  headings?: string[];
  suggestedMapping?: Array<string | null>;
  rowCount?: number;
}

export async function inspectCertificateSpreadsheetAction(formData: FormData): Promise<SpreadsheetInspectResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  const templateId = positiveId(formData.get("templateId"));
  if (!templateId) return invalid("Choose an active certificate template first.");

  const loaded = await loadActiveTemplateForActor(actor, templateId);
  if (!loaded.ok) return loaded.error;

  const file = formData.get("file");
  if (!(file instanceof File)) return invalid("Choose a UTF-8 CSV or plain .xlsx file.");
  if (file.size === 0) return invalid("The uploaded file is empty.");
  if (file.size > CERT_BULK_UPLOAD_BYTES) return invalid("Choose a CSV or Excel file up to 256 KiB.");

  const format = /\.xlsx$/i.test(file.name) ? "xlsx" : /\.csv$/i.test(file.name) ? "csv" : null;
  if (!format) return invalid("Choose a .csv or .xlsx file.");

  const bytes = Buffer.from(await file.arrayBuffer());
  if (format === "xlsx") {
    const selection = formData.get("worksheet");
    if (selection !== null && (typeof selection !== "string" || selection.length > 120)) {
      return invalid("Choose a visible worksheet.");
    }
    let workbook;
    try {
      workbook = await readCertificateWorkbook(bytes, selection || undefined);
    } catch (err) {
      return invalid(certificateWorkbookMessage(err));
    }
    if (!workbook.selected) {
      return {
        ...succeeded(`Found ${workbook.choices.length} visible worksheets. Choose one to map columns.`),
        format: "xlsx",
        choices: workbook.choices,
      };
    }
    if (!workbook.selected.rows.length) {
      return invalid("The selected worksheet needs at least one recipient row.");
    }
    const suggestedMapping = suggestBulkColumnMapping(workbook.selected.headings, loaded.layout);
    return {
      ...succeeded(`Loaded "${workbook.selected.name}" (${workbook.selected.rows.length} rows). Check column mappings and build preview.`),
      format: "xlsx",
      choices: workbook.choices,
      selectedSheetId: workbook.selected.id,
      headings: workbook.selected.headings,
      suggestedMapping,
      rowCount: workbook.selected.rows.length,
    };
  }

  const decoded = decodeUtf8Csv(bytes);
  if (!decoded.ok) return invalid(decoded.message);
  const parsed = parseBulkCsv(decoded.text);
  if (!parsed.ok) return invalid(parsed.message);
  const suggestedMapping = suggestBulkColumnMapping(parsed.headings, loaded.layout);
  return {
    ...succeeded(`Loaded CSV (${parsed.rows.length} rows). Check column mappings and build preview.`),
    format: "csv",
    headings: parsed.headings,
    suggestedMapping,
    rowCount: parsed.rows.length,
  };
}

export async function parseCertificateSpreadsheetAction(
  formData: FormData,
): Promise<ActionResult & { format?: "csv" | "xlsx"; drafts?: BulkRecipientDraft[] }> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  const templateId = positiveId(formData.get("templateId"));
  if (!templateId) return invalid("Choose an active certificate template first.");

  const loaded = await loadActiveTemplateForActor(actor, templateId);
  if (!loaded.ok) return loaded.error;

  const file = formData.get("file");
  if (!(file instanceof File)) return invalid("Choose a UTF-8 CSV or plain .xlsx file.");
  if (file.size === 0) return invalid("The uploaded file is empty.");
  if (file.size > CERT_BULK_UPLOAD_BYTES) return invalid("Choose a CSV or Excel file up to 256 KiB.");

  const format = /\.xlsx$/i.test(file.name) ? "xlsx" : /\.csv$/i.test(file.name) ? "csv" : null;
  if (!format) return invalid("Choose a .csv or .xlsx file.");

  let rawMapping: unknown;
  try {
    rawMapping = JSON.parse(String(formData.get("mapping") ?? "[]"));
  } catch {
    return invalid("Column mapping payload is invalid.");
  }
  if (!Array.isArray(rawMapping)) return invalid("Map the columns from the uploaded spreadsheet.");
  const mappingStrings = rawMapping.map((v) => (typeof v === "string" && v ? v : null));

  const bytes = Buffer.from(await file.arrayBuffer());
  if (format === "xlsx") {
    const selection = formData.get("worksheet");
    let workbook;
    try {
      workbook = await readCertificateWorkbook(bytes, typeof selection === "string" && selection ? selection : undefined);
    } catch (err) {
      return invalid(certificateWorkbookMessage(err));
    }
    if (!workbook.selected) return invalid("Choose a visible worksheet.");
    if (!workbook.selected.rows.length) return invalid("The selected worksheet needs at least one recipient row.");
    const checkedMap = validateBulkColumnMapping(mappingStrings, workbook.selected.headings.length, loaded.layout);
    if (!checkedMap.ok) return invalid(checkedMap.message);

    const fields = bulkMappableFields(loaded.layout);
    const parsedRows = mapCertificateWorkbookRows(workbook.selected.rows, checkedMap.mapping, fields);
    const drafts = mapSpreadsheetRowsToDrafts(parsedRows, checkedMap.mapping);
    return { ...succeeded(`Mapped ${drafts.length} rows from Excel.`), format: "xlsx", drafts };
  }

  const decoded = decodeUtf8Csv(bytes);
  if (!decoded.ok) return invalid(decoded.message);
  const parsed = parseBulkCsv(decoded.text);
  if (!parsed.ok) return invalid(parsed.message);
  const checkedMap = validateBulkColumnMapping(mappingStrings, parsed.headings.length, loaded.layout);
  if (!checkedMap.ok) return invalid(checkedMap.message);

  const drafts = mapSpreadsheetRowsToDrafts(parsed.rows, checkedMap.mapping);
  return { ...succeeded(`Mapped ${drafts.length} rows from CSV.`), format: "csv", drafts };
}

// ---------------------------------------------------------------------------
// Preview & Atomic Bulk Commit (D-1, D-4, D-5)
// ---------------------------------------------------------------------------

export interface BulkIssueRequestInput {
  templateId: number;
  expectedVersionId: number;
  title: string;
  sourceKind: CertBulkSourceKind;
  sourceBatchId?: number | null;
  sourceTeachingGroupId?: number | null;
  termId?: number | null;
  defaultIssueDate: string;
  sharedDefaults?: Record<string, string | undefined>;
  drafts: BulkRecipientDraft[];
}

function sanitizeDrafts(
  rawDrafts: unknown,
  allowStudentLink: boolean,
): { ok: true; drafts: BulkRecipientDraft[] } | { ok: false; message: string } {
  if (!Array.isArray(rawDrafts) || rawDrafts.length === 0) {
    return { ok: false, message: "Add at least one recipient before previewing." };
  }
  if (rawDrafts.length > 500) {
    return { ok: false, message: `Too many rows loaded (maximum ${CERT_BULK_MAX_ROWS} included per run).` };
  }
  const drafts: BulkRecipientDraft[] = [];
  for (let i = 0; i < rawDrafts.length; i++) {
    const item = rawDrafts[i] as Partial<BulkRecipientDraft> | null;
    if (!item || typeof item !== "object") return { ok: false, message: "Malformed recipient row." };
    const sid = item.studentId == null ? null : positiveId(item.studentId);
    if (item.studentId != null && !sid) return { ok: false, message: "Invalid student reference." };
    if (sid != null && !allowStudentLink) {
      return { ok: false, message: "Linking portal student records is allowed only for portal batch/course sources with student-directory permission." };
    }
    const cleanValues: Record<string, string> = {};
    if (item.values && typeof item.values === "object") {
      for (const [k, v] of Object.entries(item.values)) {
        if (typeof v === "string") cleanValues[k] = v;
      }
    }
    drafts.push({
      key: typeof item.key === "string" && item.key.trim() ? item.key.trim().slice(0, 64) : `row-${i + 1}`,
      sourceRow: typeof item.sourceRow === "number" && Number.isSafeInteger(item.sourceRow) && item.sourceRow > 0 ? item.sourceRow : null,
      included: Boolean(item.included),
      studentId: sid,
      recipientName: String(item.recipientName ?? ""),
      recipientCode: item.recipientCode == null ? null : String(item.recipientCode),
      issueDate: item.issueDate == null ? null : String(item.issueDate),
      values: cleanValues,
      parseError: typeof item.parseError === "string" && item.parseError.trim() ? item.parseError.trim().slice(0, 300) : null,
    });
  }
  return { ok: true, drafts };
}

export async function previewBulkCertificatesAction(
  raw: BulkIssueRequestInput,
): Promise<ActionResult & { summary?: BulkEvaluationSummary; reviewToken?: string }> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.templateId) || !validId(raw?.expectedVersionId)) {
    return invalid("Choose an active certificate template.");
  }
  if (!(CERT_BULK_SOURCE_KINDS as readonly string[]).includes(raw.sourceKind)) {
    return invalid("Choose a valid recipient source.");
  }

  const isPortalSource = raw.sourceKind === "batch" || raw.sourceKind === "course";
  if (isPortalSource && !canPickCertStudents(actor)) {
    return forbidden("Loading portal batches or courses requires student-directory permission.");
  }

  const title = validateBulkRunTitle(String(raw.title ?? ""));
  if (!title) return invalid("Enter a run title between 2 and 160 characters.", { title: ["Enter 2–160 characters."] });
  const defaultIssueDate = String(raw.defaultIssueDate ?? "").trim();
  if (!parseIsoDate(defaultIssueDate)) return invalid("Choose a valid default issue date (YYYY-MM-DD).", { defaultIssueDate: ["Choose a valid date."] });

  const loaded = await loadActiveTemplateForActor(actor, raw.templateId);
  if (!loaded) return forbidden();
  if ("error" in loaded) return loaded.error;
  if (loaded.activeVer.id !== raw.expectedVersionId) {
    return stale(`"${loaded.tpl.name}" was updated to v${loaded.activeVer.versionNumber}. Reload to review v${loaded.activeVer.versionNumber} before issuing.`);
  }

  const sourceBatchId = raw.sourceKind === "batch" ? positiveId(raw.sourceBatchId) : null;
  const sourceTeachingGroupId = raw.sourceKind === "course" ? positiveId(raw.sourceTeachingGroupId) : null;
  const termId = raw.termId == null ? null : positiveId(raw.termId);
  if (raw.sourceKind === "batch" && !sourceBatchId) return invalid("Choose a batch.");
  if (raw.sourceKind === "course" && (!sourceTeachingGroupId || !termId)) return invalid("Choose a term and teaching group.");

  const checkedDrafts = sanitizeDrafts(raw.drafts, isPortalSource && canPickCertStudents(actor));
  if (!checkedDrafts.ok) return invalid(checkedDrafts.message);

  const existingCertificates = await loadExistingTemplateCertRefs(loaded.tpl.departmentId, loaded.tpl.id);
  const summary = evaluateBulkRecipients({
    layout: loaded.layout,
    defaultIssueDate,
    sharedDefaults: raw.sharedDefaults ?? {},
    drafts: checkedDrafts.drafts,
    existingCertificates,
  });

  if (summary.included > CERT_BULK_MAX_ROWS) {
    return {
      ...invalid(`Included recipients (${summary.included}) exceed the ${CERT_BULK_MAX_ROWS}-certificate cap per run. Uncheck ${summary.included - CERT_BULK_MAX_ROWS} rows or split into separate runs.`),
      summary,
    };
  }

  let reviewToken: string | undefined;
  if (summary.canCommit) {
    const payload = canonicalCommitPayload({
      actorId: actor.id,
      templateId: loaded.tpl.id,
      expectedVersionId: loaded.activeVer.id,
      sourceKind: raw.sourceKind,
      sourceBatchId,
      sourceTeachingGroupId,
      termId,
      title,
      defaultIssueDate,
      summary,
    });
    reviewToken = issueBulkReviewToken(payload);
  }

  const msg = summary.blockingErrors > 0
    ? `${summary.blockingErrors} included ${summary.blockingErrors === 1 ? "row has" : "rows have"} blocking errors. Fix or exclude them before issuing.`
    : summary.included === 0
      ? "Include at least one recipient to issue."
      : `Preview ready: ${summary.ready} ${summary.ready === 1 ? "certificate" : "certificates"} ready${summary.warnings ? ` (${summary.warnings} duplicate ${summary.warnings === 1 ? "warning" : "warnings"})` : ""}.`;

  return { ...succeeded(msg), summary, reviewToken };
}

export async function commitBulkCertificatesAction(
  raw: BulkIssueRequestInput & { reviewToken: string },
): Promise<ActionResult & { runId?: number; firstSerial?: string; lastSerial?: string; issuedCount?: number }> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.templateId) || !validId(raw?.expectedVersionId)) {
    return invalid("Choose an active certificate template.");
  }
  if (!(CERT_BULK_SOURCE_KINDS as readonly string[]).includes(raw.sourceKind)) {
    return invalid("Choose a valid recipient source.");
  }

  const isPortalSource = raw.sourceKind === "batch" || raw.sourceKind === "course";
  if (isPortalSource && !canPickCertStudents(actor)) {
    return forbidden("Issuing from portal batches or courses requires student-directory permission.");
  }

  const title = validateBulkRunTitle(String(raw.title ?? ""));
  if (!title) return invalid("Enter a run title between 2 and 160 characters.");
  const defaultIssueDate = String(raw.defaultIssueDate ?? "").trim();
  if (!parseIsoDate(defaultIssueDate)) return invalid("Choose a valid default issue date (YYYY-MM-DD).");

  const sourceBatchId = raw.sourceKind === "batch" ? positiveId(raw.sourceBatchId) : null;
  const sourceTeachingGroupId = raw.sourceKind === "course" ? positiveId(raw.sourceTeachingGroupId) : null;
  const termId = raw.termId == null ? null : positiveId(raw.termId);
  if (raw.sourceKind === "batch" && !sourceBatchId) return invalid("Choose a batch.");
  if (raw.sourceKind === "course" && (!sourceTeachingGroupId || !termId)) return invalid("Choose a term and teaching group.");

  const checkedDrafts = sanitizeDrafts(raw.drafts, isPortalSource && canPickCertStudents(actor));
  if (!checkedDrafts.ok) return invalid(checkedDrafts.message);

  return inTransaction(async () => {
    await lockCertificateTemplate(raw.templateId);
    const [tpl] = await db.select().from(certificateTemplates).where(eq(certificateTemplates.id, raw.templateId)).limit(1);
    if (!tpl) return stale("That certificate template no longer exists.", "missing");
    if (!canManageCertsIn(certDepartments(actor), tpl.departmentId)) return forbidden();
    if (tpl.status !== "active") {
      return stale(`"${tpl.name}" is archived and cannot issue new certificates.`);
    }

    const [activeVer] = await db.select().from(certificateTemplateVersions)
      .where(and(eq(certificateTemplateVersions.templateId, tpl.id), eq(certificateTemplateVersions.status, "active")))
      .limit(1);
    if (!activeVer) return stale(`"${tpl.name}" has no active version ready to issue.`);
    if (activeVer.id !== raw.expectedVersionId) {
      return stale(`"${tpl.name}" was updated to v${activeVer.versionNumber} while you were preparing this run. Reload to review v${activeVer.versionNumber} before issuing.`);
    }

    const layout = activeVer.layout as CertificateLayout;
    const summary = evaluateBulkRecipients({
      layout,
      defaultIssueDate,
      sharedDefaults: raw.sharedDefaults ?? {},
      drafts: checkedDrafts.drafts,
    });
    if (!summary.canCommit) {
      return invalid("Check the preview: all included rows must be valid and between 1 and 200 recipients. Nothing was issued.");
    }

    const payload = canonicalCommitPayload({
      actorId: actor.id,
      templateId: tpl.id,
      expectedVersionId: activeVer.id,
      sourceKind: raw.sourceKind,
      sourceBatchId,
      sourceTeachingGroupId,
      termId,
      title,
      defaultIssueDate,
      summary,
    });
    const reviewDigest = verifyBulkReviewToken(raw.reviewToken, payload);
    if (!reviewDigest) {
      return stale("The bulk preview changed or expired. Refresh the preview before issuing.");
    }

    const [alreadyCommitted] = await db.select({ id: certificateBulkRuns.id })
      .from(certificateBulkRuns).where(eq(certificateBulkRuns.reviewDigest, reviewDigest)).limit(1);
    if (alreadyCommitted) {
      return stale("This bulk preview was already issued. Open Bulk runs to view the issued certificates.");
    }

    // Verify source references and construct a safe non-PII sourceLabel.
    let sourceLabel = raw.sourceKind === "xlsx" ? "Excel (.xlsx) upload" : "CSV upload";
    if (raw.sourceKind === "batch" && sourceBatchId) {
      const [batch] = await db.select({ id: batches.id, stream: batches.stream, label: batches.label, status: batches.status })
        .from(batches).where(and(eq(batches.id, sourceBatchId), inArray(batches.status, ["active", "graduated"]))).limit(1);
      if (!batch) return stale("The selected batch is no longer available.");
      sourceLabel = `Batch ${batch.stream === "HSC" ? "HSC" : "DIP"}-${batch.label}`;
    } else if (raw.sourceKind === "course" && sourceTeachingGroupId && termId) {
      const [group] = await db.select({
        id: teachingGroups.id,
        termName: academicTerms.name,
        code: courses.code,
        title: courses.title,
      })
        .from(teachingGroups)
        .innerJoin(academicTerms, eq(academicTerms.id, teachingGroups.termId))
        .innerJoin(courses, eq(courses.id, teachingGroups.courseId))
        .where(and(eq(teachingGroups.id, sourceTeachingGroupId), eq(teachingGroups.termId, termId)))
        .limit(1);
      if (!group) return stale("The selected teaching group is no longer available.");
      sourceLabel = `${group.code} · ${group.title} (${group.termName})`.slice(0, 180);
    } else if (termId != null) {
      const [term] = await db.select({ id: academicTerms.id }).from(academicTerms).where(eq(academicTerms.id, termId)).limit(1);
      if (!term) return invalid("Choose a valid academic term.");
    }

    const readyRows = summary.rows.filter((r) => r.included && r.resolved);
    const linkedStudentIds = [...new Set(readyRows.flatMap((r) => (r.studentId != null ? [r.studentId] : [])))];
    if (linkedStudentIds.length) {
      const foundStudents = await db.select({ id: students.id }).from(students).where(inArray(students.id, linkedStudentIds));
      if (foundStudents.length !== linkedStudentIds.length) {
        return stale("One or more selected student records no longer exist. Reload the batch or course roster.");
      }
    }

    // Group row counts by issueYear (sorted ascending for deadlock-free counter locking).
    const yearCounts = new Map<number, number>();
    for (const row of readyRows) {
      const y = row.resolved!.issueYear;
      yearCounts.set(y, (yearCounts.get(y) ?? 0) + 1);
    }
    const sortedYears = [...yearCounts.keys()].sort((a, b) => a - b);

    const committed = await auditedChange("certificate.bulk_issue", "certificate_bulk_run", async (tx) => {
      const nextByYear = new Map<number, number>();
      for (const year of sortedYears) {
        const startSeq = await allocateSerialBlock(tx, tpl.departmentId, tpl.serialPrefix, year, yearCounts.get(year)!);
        nextByYear.set(year, startSeq);
      }

      const assigned = readyRows.map((row) => {
        const resolved = row.resolved!;
        const seq = nextByYear.get(resolved.issueYear)!;
        nextByYear.set(resolved.issueYear, seq + 1);
        const serialNumber = formatSerialNumber(tpl.serialPrefix, resolved.issueYear, seq);
        return { row, resolved, serialNumber };
      });

      const firstSerial = assigned[0].serialNumber;
      const lastSerial = assigned[assigned.length - 1].serialNumber;

      const [run] = await tx.insert(certificateBulkRuns).values({
        departmentId: tpl.departmentId,
        templateId: tpl.id,
        templateVersionId: activeVer.id,
        title,
        sourceKind: raw.sourceKind,
        sourceLabel,
        sourceBatchId,
        sourceTeachingGroupId,
        termId,
        issueDate: defaultIssueDate,
        issuedCount: assigned.length,
        firstSerial,
        lastSerial,
        reviewDigest,
        createdByUserId: actor.id,
      }).returning({ id: certificateBulkRuns.id });

      await tx.insert(issuedCertificates).values(
        assigned.map(({ row, resolved, serialNumber }) => ({
          departmentId: tpl.departmentId,
          templateId: tpl.id,
          templateVersionId: activeVer.id,
          serialNumber,
          recipientName: resolved.recipientName,
          recipientCode: resolved.recipientCode,
          studentId: row.studentId,
          termId,
          issueDate: resolved.issueDate,
          fieldValues: { ...resolved.fieldValues, serial_number: serialNumber },
          status: "issued",
          issuedByUserId: actor.id,
          bulkRunId: run.id,
        })),
      );

      return {
        result: { runId: run.id, firstSerial, lastSerial, issuedCount: assigned.length },
        entityId: run.id,
        detail: {
          runId: run.id,
          departmentId: tpl.departmentId,
          templateId: tpl.id,
          templateVersionId: activeVer.id,
          versionNumber: activeVer.versionNumber,
          sourceKind: raw.sourceKind,
          sourceLabel,
          issuedCount: assigned.length,
          firstSerial,
          lastSerial,
          termId,
        },
      };
    });

    refresh();
    return {
      ...succeeded(`Issued ${committed.issuedCount} ${committed.issuedCount === 1 ? "certificate" : "certificates"} (${committed.firstSerial}${committed.issuedCount > 1 ? ` – ${committed.lastSerial}` : ""}).`, {
        entityId: committed.runId,
      }),
      ...committed,
    };
  });
}

// ---------------------------------------------------------------------------
// Bulk reprint, audited ZIP authorization & Void remaining in run (D-6, D-7)
// ---------------------------------------------------------------------------

export async function recordBulkReprintAction(raw: {
  runId: number;
  note?: string | null;
}): Promise<ActionResult & { reprintedCount?: number }> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.runId)) return stale("That bulk run does not exist.", "missing");

  const note = validateShortNote(raw.note, 0, 300);
  if (!note.ok) return invalid(note.message, { note: [note.message] });

  return inTransaction(async () => {
    const [run] = await db.select().from(certificateBulkRuns).where(eq(certificateBulkRuns.id, raw.runId)).limit(1);
    if (!run || !canManageCertsIn(certDepartments(actor), run.departmentId)) return forbidden();

    const activeCerts = await db.select({ id: issuedCertificates.id })
      .from(issuedCertificates)
      .where(and(eq(issuedCertificates.bulkRunId, run.id), eq(issuedCertificates.status, "issued")))
      .for("update");
    if (!activeCerts.length) {
      return conflict("No active certificates", "All certificates in this bulk run are voided and cannot be reprinted.");
    }

    const reprintNote = note.value ? `Bulk run #${run.id}: ${note.value}`.slice(0, 300) : `Bulk run #${run.id} reprint`;
    await auditedChange("certificate.bulk_reprint", "certificate_bulk_run", async (tx) => {
      await tx.insert(certificateReprints).values(
        activeCerts.map((c) => ({
          certificateId: c.id,
          reprintedByUserId: actor.id,
          note: reprintNote,
        })),
      );
      return {
        result: activeCerts.length,
        entityId: run.id,
        detail: {
          runId: run.id,
          reprintedCount: activeCerts.length,
          note: note.value,
        },
      };
    });

    refresh();
    return {
      ...succeeded(`Recorded bulk reprint for ${activeCerts.length} active ${activeCerts.length === 1 ? "certificate" : "certificates"}.`, { entityId: run.id }),
      reprintedCount: activeCerts.length,
    };
  });
}

export interface BulkZipRenderPayload {
  runId: number;
  title: string;
  serialPrefix: string;
  pageSize: CertPageSize;
  orientation: CertOrientation;
  backgroundFileId: number;
  layout: CertificateLayout;
  certificates: Array<{
    id: number;
    serialNumber: string;
    recipientName: string;
    fieldValues: Record<string, string>;
  }>;
  registerCsv: string;
}

function buildBulkZipPayload(
  run: NonNullable<Awaited<ReturnType<typeof loadBulkRunDetail>>>,
  activeCerts: NonNullable<Awaited<ReturnType<typeof loadBulkRunDetail>>>["certificates"],
): BulkZipRenderPayload {
  const registerCsv = certificateRegisterCsv(
    activeCerts.map((c) => ({
      serialNumber: c.serialNumber,
      status: c.status,
      templateName: run.templateName,
      versionNumber: run.versionNumber,
      category: run.templateCategory,
      recipientName: c.recipientName,
      recipientCode: c.recipientCode,
      issueDate: c.issueDate,
      issuedByName: c.issuedByName,
      issuedAtDhaka: dhakaStamp(c.issuedAt),
      reprintCount: c.reprintCount,
      voidReason: c.voidReason,
      replacesSerial: c.replacesSerial,
    })),
  );
  return {
    runId: run.id,
    title: run.title,
    serialPrefix: run.serialPrefix,
    pageSize: run.version.pageSize,
    orientation: run.version.orientation,
    backgroundFileId: run.version.backgroundFileId,
    layout: run.version.layout,
    certificates: activeCerts.map((c) => ({
      id: c.id,
      serialNumber: c.serialNumber,
      recipientName: c.recipientName,
      fieldValues: c.fieldValues,
    })),
    registerCsv,
  };
}

/** Read-only preparation before rendering the ZIP in the browser; writes no audit row so a failed render is not logged as downloaded (FIX-02 D-7). */
export async function prepareBulkZipDownloadAction(raw: {
  runId: number;
}): Promise<ActionResult & { payload?: BulkZipRenderPayload }> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.runId)) return stale("That bulk run does not exist.", "missing");

  const run = await loadBulkRunDetail(raw.runId, certDepartments(actor));
  if (!run) return forbidden();

  const activeCerts = run.certificates.filter((c) => c.status === "issued");
  if (!activeCerts.length) {
    return conflict("No active certificates", "All certificates in this bulk run are voided. ZIP download is disabled.");
  }

  return {
    ...succeeded(`Prepared ${activeCerts.length} active ${activeCerts.length === 1 ? "certificate" : "certificates"} for ZIP rendering.`),
    payload: buildBulkZipPayload(run, activeCerts),
  };
}

export async function recordBulkZipDownloadAction(raw: {
  runId: number;
  expectedActiveIds?: number[];
}): Promise<ActionResult & { payload?: BulkZipRenderPayload }> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.runId)) return stale("That bulk run does not exist.", "missing");

  const run = await loadBulkRunDetail(raw.runId, certDepartments(actor));
  if (!run) return forbidden();

  const activeCerts = run.certificates.filter((c) => c.status === "issued");
  if (!activeCerts.length) {
    return conflict("No active certificates", "All certificates in this bulk run are voided. ZIP download is disabled.");
  }
  if (Array.isArray(raw.expectedActiveIds)) {
    const expected = [...raw.expectedActiveIds].sort((a, b) => a - b);
    const current = activeCerts.map((c) => c.id).sort((a, b) => a - b);
    if (expected.length !== current.length || expected.some((id, index) => id !== current[index])) {
      return stale("The active certificates in this run changed while the ZIP was being prepared. Refresh and try again.", "changed");
    }
  }

  await auditedChange("certificate.bulk_zip_download", "certificate_bulk_run", async () => ({
    result: activeCerts.length,
    entityId: run.id,
    detail: {
      runId: run.id,
      departmentId: run.departmentId,
      templateId: run.templateId,
      templateVersionId: run.templateVersionId,
      activeCount: activeCerts.length,
      voidedSkipped: run.voidedCount,
    },
  }));

  return {
    ...succeeded(`Prepared ${activeCerts.length} active ${activeCerts.length === 1 ? "certificate" : "certificates"} for ZIP download.`),
    payload: buildBulkZipPayload(run, activeCerts),
  };
}

export async function voidBulkRunRemainingAction(raw: {
  runId: number;
  reason: string;
  confirmed: boolean;
}): Promise<ActionResult & { voidedCount?: number }> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.runId)) return stale("That bulk run does not exist.", "missing");
  if (!raw.confirmed) return invalid("Confirm before voiding the remaining certificates in this run.");

  const reason = validateShortNote(raw.reason, 3, 300);
  if (!reason.ok || !reason.value) {
    return invalid("Enter a void reason (3–300 characters).", { reason: ["Enter 3–300 characters."] });
  }

  return inTransaction(async () => {
    const [run] = await db.select().from(certificateBulkRuns).where(eq(certificateBulkRuns.id, raw.runId)).limit(1);
    if (!run || !canManageCertsIn(certDepartments(actor), run.departmentId)) return forbidden();

    const activeCerts = await db.select({ id: issuedCertificates.id })
      .from(issuedCertificates)
      .where(and(eq(issuedCertificates.bulkRunId, run.id), eq(issuedCertificates.status, "issued")))
      .for("update");
    if (!activeCerts.length) {
      return stale("All certificates in this bulk run are already voided.");
    }

    const now = new Date();
    const activeIds = activeCerts.map((c) => c.id);
    await auditedChange("certificate.bulk_void", "certificate_bulk_run", async (tx) => {
      await tx.update(issuedCertificates).set({
        status: "voided",
        voidedByUserId: actor.id,
        voidedAt: now,
        voidReason: reason.value,
      }).where(inArray(issuedCertificates.id, activeIds));

      return {
        result: activeIds.length,
        entityId: run.id,
        detail: {
          runId: run.id,
          voidedCount: activeIds.length,
          voidReason: reason.value,
        },
      };
    });

    refresh();
    return {
      ...succeeded(`Voided ${activeIds.length} remaining ${activeIds.length === 1 ? "certificate" : "certificates"} in Run #${run.id}. All serial numbers remain permanently retired.`, {
        entityId: run.id,
      }),
      voidedCount: activeIds.length,
    };
  });
}
