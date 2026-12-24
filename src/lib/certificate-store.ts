/**
 * CERT-01A database reads, locks and atomic serial allocation.
 * Every caller scopes reads to the actor's authorized `manage_certificates` departments.
 */
import { and, asc, desc, eq, gte, ilike, inArray, lte, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  academicTerms,
  auditEvents,
  batches,
  certificateBulkRuns,
  certificateFiles,
  certificateReprints,
  certificateSerialCounters,
  certificateTemplates,
  certificateTemplateVersions,
  courseEnrollments,
  courseOfferings,
  courses,
  departments,
  issuedCertificates,
  portalUsers,
  students,
  teachingGroupOfferings,
  teachingGroups,
} from "@/db/schema";
import { hasCapability, type Actor } from "./auth/policy";
import { capabilityDepartments } from "./leave-store";
import {
  CERT_CATEGORIES,
  CERT_ORIENTATIONS,
  CERT_PAGE_SIZES,
  type CertCategory,
  type CertFileKind,
  type CertImageType,
  type CertOrientation,
  type CertPageSize,
  type CertificateLayout,
} from "./certificates";
import {
  CERT_BULK_SOURCE_KINDS,
  type CertBulkSourceKind,
  type ExistingTemplateCertRef,
} from "./certificates-bulk";

export type CertDepartments = "all" | number[];
export const certDepartments = (actor: Actor, now = new Date()): CertDepartments =>
  capabilityDepartments(actor, "manage_certificates", now);
export const canManageCertsIn = (depts: CertDepartments, departmentId: number): boolean =>
  depts === "all" || depts.includes(departmentId);
export const canManageAnyCerts = (depts: CertDepartments): boolean =>
  depts === "all" || depts.length > 0;
export const canPickCertStudents = (actor: Actor, now = new Date()): boolean =>
  hasCapability(actor, "manage_students", null, now);

const deptFilter = <T extends { departmentId: typeof certificateTemplates.departmentId | typeof certificateFiles.departmentId | typeof issuedCertificates.departmentId | typeof certificateBulkRuns.departmentId }>(
  table: T,
  depts: CertDepartments,
) => (depts === "all" ? undefined : depts.length ? inArray(table.departmentId, depts) : sql`false`);

export interface DeptOption {
  id: number;
  code: string;
  name: string;
}

export async function authorizedCertDepartments(depts: CertDepartments): Promise<DeptOption[]> {
  if (!canManageAnyCerts(depts)) return [];
  const rows = await db.select({ id: departments.id, code: departments.code, name: departments.name })
    .from(departments)
    .where(depts === "all" ? undefined : inArray(departments.id, depts))
    .orderBy(asc(departments.code));
  return rows;
}

export interface FileMeta {
  id: number;
  departmentId: number;
  departmentCode: string;
  kind: CertFileKind;
  label: string;
  fileName: string;
  contentType: CertImageType;
  byteSize: number;
  widthPx: number;
  heightPx: number;
  sha256: string;
  status: "active" | "retired";
  uploadedByName: string;
  uploadedAt: string;
  retiredAt: string | null;
  inUseCount: number;
}

export interface TemplateVersionView {
  id: number;
  templateId: number;
  versionNumber: number;
  status: "draft" | "active" | "superseded";
  pageSize: CertPageSize;
  orientation: CertOrientation;
  backgroundFileId: number;
  backgroundFileName: string;
  backgroundWidthPx: number;
  backgroundHeightPx: number;
  backgroundByteSize: number;
  layout: CertificateLayout;
  changeNote: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  activatedByName: string | null;
  activatedAt: string | null;
  supersededAt: string | null;
  issuedCount: number;
}

export interface TemplateListItem {
  id: number;
  departmentId: number;
  departmentCode: string;
  name: string;
  category: CertCategory;
  serialPrefix: string;
  description: string | null;
  status: "active" | "archived";
  updatedAt: string;
  activeVersion: { id: number; versionNumber: number; pageSize: CertPageSize; orientation: CertOrientation } | null;
  draftVersion: { id: number; versionNumber: number } | null;
  versionCount: number;
  issuedCount: number;
}

export interface TemplateDetailView extends TemplateListItem {
  createdByName: string;
  createdAt: string;
  archivedAt: string | null;
  versions: TemplateVersionView[];
  canDelete: boolean;
  history: AuditEntryView[];
}

export interface AuditEntryView {
  id: number;
  at: string;
  actor: string;
  action: string;
  detail: Record<string, unknown> | null;
}

export interface IssuedCertificateSummary {
  id: number;
  departmentId: number;
  departmentCode: string;
  templateId: number;
  templateName: string;
  templateCategory: CertCategory;
  templateVersionId: number;
  versionNumber: number;
  versionStatus: "draft" | "active" | "superseded";
  serialNumber: string;
  recipientName: string;
  recipientCode: string | null;
  studentId: number | null;
  termId: number | null;
  termName: string | null;
  issueDate: string;
  status: "issued" | "voided";
  issuedByName: string;
  issuedAt: string;
  voidReason: string | null;
  voidedAt: string | null;
  voidedByName: string | null;
  replacesCertificateId: number | null;
  replacesSerial: string | null;
  bulkRunId: number | null;
  bulkRunTitle: string | null;
  reprintCount: number;
}

export interface ReprintEntryView {
  id: number;
  reprintedByName: string;
  reprintedAt: string;
  note: string | null;
}

export interface IssuedCertificateDetail extends IssuedCertificateSummary {
  fieldValues: Record<string, string>;
  version: TemplateVersionView;
  reprints: ReprintEntryView[];
  replacedBy: Array<{ id: number; serialNumber: string; status: "issued" | "voided" }>;
  history: AuditEntryView[];
}

const asCategory = (v: string): CertCategory =>
  (CERT_CATEGORIES as readonly string[]).includes(v) ? (v as CertCategory) : "other";
const asPageSize = (v: string): CertPageSize =>
  (CERT_PAGE_SIZES as readonly string[]).includes(v) ? (v as CertPageSize) : "a4";
const asOrientation = (v: string): CertOrientation =>
  (CERT_ORIENTATIONS as readonly string[]).includes(v) ? (v as CertOrientation) : "landscape";
const asSourceKind = (v: string): CertBulkSourceKind =>
  (CERT_BULK_SOURCE_KINDS as readonly string[]).includes(v) ? (v as CertBulkSourceKind) : "csv";

async function userNames(ids: Array<number | null | undefined>): Promise<Map<number, string>> {
  const unique = [...new Set(ids.filter((x): x is number => typeof x === "number" && x > 0))];
  if (!unique.length) return new Map();
  const rows = await db.select({ id: portalUsers.id, displayName: portalUsers.displayName })
    .from(portalUsers).where(inArray(portalUsers.id, unique));
  return new Map(rows.map((r) => [r.id, r.displayName]));
}

async function departmentCodes(ids: number[]): Promise<Map<number, string>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const rows = await db.select({ id: departments.id, code: departments.code })
    .from(departments).where(inArray(departments.id, unique));
  return new Map(rows.map((r) => [r.id, r.code]));
}

/** Count how many template versions reference each signature fileId in their layout overlays. */
export async function signatureUsageCounts(departmentIds?: number[]): Promise<Map<number, number>> {
  const rows = await db.select({
    layout: certificateTemplateVersions.layout,
    departmentId: certificateTemplates.departmentId,
  })
    .from(certificateTemplateVersions)
    .innerJoin(certificateTemplates, eq(certificateTemplates.id, certificateTemplateVersions.templateId))
    .where(departmentIds && departmentIds.length ? inArray(certificateTemplates.departmentId, departmentIds) : undefined);

  const counts = new Map<number, number>();
  for (const row of rows) {
    const layout = row.layout as CertificateLayout | null;
    const seenInVersion = new Set<number>();
    for (const overlay of layout?.overlays ?? []) {
      if (typeof overlay.fileId === "number") seenInVersion.add(overlay.fileId);
    }
    for (const fid of seenInVersion) counts.set(fid, (counts.get(fid) ?? 0) + 1);
  }
  return counts;
}

export async function loadSignatures(depts: CertDepartments, onlyActive = false): Promise<FileMeta[]> {
  if (!canManageAnyCerts(depts)) return [];
  const rows = await db.select({
    id: certificateFiles.id,
    departmentId: certificateFiles.departmentId,
    kind: certificateFiles.kind,
    label: certificateFiles.label,
    fileName: certificateFiles.fileName,
    contentType: certificateFiles.contentType,
    byteSize: certificateFiles.byteSize,
    widthPx: certificateFiles.widthPx,
    heightPx: certificateFiles.heightPx,
    sha256: certificateFiles.sha256,
    status: certificateFiles.status,
    uploadedByUserId: certificateFiles.uploadedByUserId,
    uploadedAt: certificateFiles.uploadedAt,
    retiredAt: certificateFiles.retiredAt,
  })
    .from(certificateFiles)
    .where(and(
      deptFilter(certificateFiles, depts),
      eq(certificateFiles.kind, "signature"),
      onlyActive ? eq(certificateFiles.status, "active") : undefined,
    ))
    .orderBy(asc(certificateFiles.status), desc(certificateFiles.uploadedAt), desc(certificateFiles.id));

  if (!rows.length) return [];
  const [names, deptsMap, usage] = await Promise.all([
    userNames(rows.map((r) => r.uploadedByUserId)),
    departmentCodes(rows.map((r) => r.departmentId)),
    signatureUsageCounts(depts === "all" ? undefined : depts),
  ]);

  return rows.map((r) => ({
    id: r.id,
    departmentId: r.departmentId,
    departmentCode: deptsMap.get(r.departmentId) ?? "CSE",
    kind: "signature",
    label: r.label,
    fileName: r.fileName,
    contentType: r.contentType as CertImageType,
    byteSize: r.byteSize,
    widthPx: r.widthPx,
    heightPx: r.heightPx,
    sha256: r.sha256,
    status: r.status === "retired" ? "retired" : "active",
    uploadedByName: names.get(r.uploadedByUserId) ?? "Unknown user",
    uploadedAt: r.uploadedAt.toISOString(),
    retiredAt: r.retiredAt?.toISOString() ?? null,
    inUseCount: usage.get(r.id) ?? 0,
  }));
}

export async function loadCertificateFileBytes(fileId: number, depts: CertDepartments) {
  if (!canManageAnyCerts(depts)) return null;
  const [row] = await db.select().from(certificateFiles).where(eq(certificateFiles.id, fileId)).limit(1);
  if (!row || !canManageCertsIn(depts, row.departmentId)) return null;
  return row;
}

export async function loadTemplates(depts: CertDepartments): Promise<TemplateListItem[]> {
  if (!canManageAnyCerts(depts)) return [];
  const rows = await db.select().from(certificateTemplates)
    .where(deptFilter(certificateTemplates, depts))
    .orderBy(asc(certificateTemplates.status), asc(certificateTemplates.name), asc(certificateTemplates.id));
  if (!rows.length) return [];

  const templateIds = rows.map((r) => r.id);
  const [versions, issuedRows, deptsMap] = await Promise.all([
    db.select({
      id: certificateTemplateVersions.id,
      templateId: certificateTemplateVersions.templateId,
      versionNumber: certificateTemplateVersions.versionNumber,
      status: certificateTemplateVersions.status,
      pageSize: certificateTemplateVersions.pageSize,
      orientation: certificateTemplateVersions.orientation,
    }).from(certificateTemplateVersions).where(inArray(certificateTemplateVersions.templateId, templateIds)),
    db.select({
      templateId: issuedCertificates.templateId,
      count: sql<number>`count(*)::integer`,
    }).from(issuedCertificates).where(inArray(issuedCertificates.templateId, templateIds)).groupBy(issuedCertificates.templateId),
    departmentCodes(rows.map((r) => r.departmentId)),
  ]);

  const issuedMap = new Map(issuedRows.map((r) => [r.templateId, Number(r.count)]));
  return rows.map((t) => {
    const tVersions = versions.filter((v) => v.templateId === t.id);
    const active = tVersions.find((v) => v.status === "active");
    const draft = tVersions.find((v) => v.status === "draft");
    return {
      id: t.id,
      departmentId: t.departmentId,
      departmentCode: deptsMap.get(t.departmentId) ?? "CSE",
      name: t.name,
      category: asCategory(t.category),
      serialPrefix: t.serialPrefix,
      description: t.description,
      status: t.status === "archived" ? "archived" : "active",
      updatedAt: t.updatedAt.toISOString(),
      activeVersion: active
        ? { id: active.id, versionNumber: active.versionNumber, pageSize: asPageSize(active.pageSize), orientation: asOrientation(active.orientation) }
        : null,
      draftVersion: draft ? { id: draft.id, versionNumber: draft.versionNumber } : null,
      versionCount: tVersions.length,
      issuedCount: issuedMap.get(t.id) ?? 0,
    };
  });
}

async function hydrateVersions(rows: Array<typeof certificateTemplateVersions.$inferSelect>): Promise<TemplateVersionView[]> {
  if (!rows.length) return [];
  const bgIds = [...new Set(rows.map((r) => r.backgroundFileId))];
  const versionIds = rows.map((r) => r.id);
  const [bgs, names, counts] = await Promise.all([
    db.select({
      id: certificateFiles.id,
      fileName: certificateFiles.fileName,
      widthPx: certificateFiles.widthPx,
      heightPx: certificateFiles.heightPx,
      byteSize: certificateFiles.byteSize,
    }).from(certificateFiles).where(inArray(certificateFiles.id, bgIds)),
    userNames(rows.flatMap((r) => [r.createdByUserId, r.activatedByUserId])),
    db.select({
      versionId: issuedCertificates.templateVersionId,
      count: sql<number>`count(*)::integer`,
    }).from(issuedCertificates).where(inArray(issuedCertificates.templateVersionId, versionIds)).groupBy(issuedCertificates.templateVersionId),
  ]);
  const bgMap = new Map(bgs.map((b) => [b.id, b]));
  const countMap = new Map(counts.map((c) => [c.versionId, Number(c.count)]));
  return rows.map((v) => {
    const bg = bgMap.get(v.backgroundFileId);
    return {
      id: v.id,
      templateId: v.templateId,
      versionNumber: v.versionNumber,
      status: v.status === "active" ? "active" : v.status === "superseded" ? "superseded" : "draft",
      pageSize: asPageSize(v.pageSize),
      orientation: asOrientation(v.orientation),
      backgroundFileId: v.backgroundFileId,
      backgroundFileName: bg?.fileName ?? "background.png",
      backgroundWidthPx: bg?.widthPx ?? 1000,
      backgroundHeightPx: bg?.heightPx ?? 700,
      backgroundByteSize: bg?.byteSize ?? 0,
      layout: v.layout as CertificateLayout,
      changeNote: v.changeNote,
      createdByName: names.get(v.createdByUserId) ?? "Unknown user",
      createdAt: v.createdAt.toISOString(),
      updatedAt: v.updatedAt.toISOString(),
      activatedByName: v.activatedByUserId ? (names.get(v.activatedByUserId) ?? "Unknown user") : null,
      activatedAt: v.activatedAt?.toISOString() ?? null,
      supersededAt: v.supersededAt?.toISOString() ?? null,
      issuedCount: countMap.get(v.id) ?? 0,
    };
  });
}

export async function loadTemplateDetail(templateId: number, depts: CertDepartments): Promise<TemplateDetailView | null> {
  if (!canManageAnyCerts(depts)) return null;
  const [t] = await db.select().from(certificateTemplates).where(eq(certificateTemplates.id, templateId)).limit(1);
  if (!t || !canManageCertsIn(depts, t.departmentId)) return null;

  const [versionRows, deptMap, names, events] = await Promise.all([
    db.select().from(certificateTemplateVersions)
      .where(eq(certificateTemplateVersions.templateId, t.id))
      .orderBy(desc(certificateTemplateVersions.versionNumber)),
    departmentCodes([t.departmentId]),
    userNames([t.createdByUserId]),
    db.select().from(auditEvents)
      .where(and(eq(auditEvents.entity, "certificate_template"), eq(auditEvents.entityId, t.id)))
      .orderBy(desc(auditEvents.at), desc(auditEvents.id))
      .limit(40),
  ]);

  const versions = await hydrateVersions(versionRows);
  const active = versions.find((v) => v.status === "active");
  const draft = versions.find((v) => v.status === "draft");
  const issuedCount = versions.reduce((sum, v) => sum + v.issuedCount, 0);
  const hasActivated = versions.some((v) => v.status !== "draft");

  return {
    id: t.id,
    departmentId: t.departmentId,
    departmentCode: deptMap.get(t.departmentId) ?? "CSE",
    name: t.name,
    category: asCategory(t.category),
    serialPrefix: t.serialPrefix,
    description: t.description,
    status: t.status === "archived" ? "archived" : "active",
    createdByName: names.get(t.createdByUserId) ?? "Unknown user",
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    archivedAt: t.archivedAt?.toISOString() ?? null,
    activeVersion: active ? { id: active.id, versionNumber: active.versionNumber, pageSize: active.pageSize, orientation: active.orientation } : null,
    draftVersion: draft ? { id: draft.id, versionNumber: draft.versionNumber } : null,
    versionCount: versions.length,
    issuedCount,
    canDelete: issuedCount === 0 && !hasActivated,
    versions,
    history: events.map((e) => ({
      id: e.id,
      at: e.at.toISOString(),
      actor: e.actorDisplayName ?? e.actor,
      action: e.action,
      detail: (e.detail as Record<string, unknown> | null) ?? null,
    })),
  };
}

export async function loadActiveIssueTemplates(depts: CertDepartments) {
  if (!canManageAnyCerts(depts)) return { templates: [], terms: [], batches: [], courses: [] };
  const activeTemplates = await db.select().from(certificateTemplates)
    .where(and(deptFilter(certificateTemplates, depts), eq(certificateTemplates.status, "active")))
    .orderBy(asc(certificateTemplates.name), asc(certificateTemplates.id));

  const templateIds = activeTemplates.map((t) => t.id);
  const activeVersionsRaw = templateIds.length
    ? await db.select().from(certificateTemplateVersions)
      .where(and(inArray(certificateTemplateVersions.templateId, templateIds), eq(certificateTemplateVersions.status, "active")))
    : [];
  const activeVersions = await hydrateVersions(activeVersionsRaw);
  const versionByTemplate = new Map(activeVersions.map((v) => [v.templateId, v]));
  const deptMap = await departmentCodes(activeTemplates.map((t) => t.departmentId));

  const templates = activeTemplates
    .filter((t) => versionByTemplate.has(t.id))
    .map((t) => ({
      id: t.id,
      departmentId: t.departmentId,
      departmentCode: deptMap.get(t.departmentId) ?? "CSE",
      name: t.name,
      category: asCategory(t.category),
      serialPrefix: t.serialPrefix,
      version: versionByTemplate.get(t.id)!,
    }));

  const [terms, batchRows, activeTerm] = await Promise.all([
    db.select({ id: academicTerms.id, name: academicTerms.name, status: academicTerms.status })
      .from(academicTerms).orderBy(desc(academicTerms.startDate)),
    db.select({ id: batches.id, stream: batches.stream, label: batches.label })
      .from(batches).where(eq(batches.status, "active")).orderBy(asc(batches.stream), asc(batches.sortOrder), asc(batches.label)),
    db.select({ id: academicTerms.id }).from(academicTerms).where(eq(academicTerms.status, "active")).limit(1),
  ]);

  const activeTermId = activeTerm[0]?.id ?? null;
  const courseRows = activeTermId
    ? await db.selectDistinct({ code: courses.code, title: courses.title })
      .from(teachingGroups)
      .innerJoin(courses, eq(courses.id, teachingGroups.courseId))
      .where(eq(teachingGroups.termId, activeTermId))
      .orderBy(asc(courses.code))
    : [];

  return {
    templates,
    terms,
    batches: batchRows.map((b) => `${b.stream === "HSC" ? "HSC" : "DIP"}-${b.label}`),
    courses: courseRows.map((c) => `${c.code} · ${c.title}`),
  };
}

export interface RegisterFilter {
  query?: string;
  templateId?: number | null;
  bulkRunId?: number | null;
  category?: CertCategory | null;
  status?: "all" | "issued" | "voided";
  fromDate?: string | null;
  toDate?: string | null;
  page?: number;
  pageSize?: number;
}

/** Every certificate matching the filter, read page by page. One issued meanwhile can shift a page, so repeats are dropped. */
export async function allIssuedCertificates(depts: CertDepartments, filter: Omit<RegisterFilter, "page" | "pageSize">, pageSize = 5000) {
  const found = new Map<number, IssuedCertificateSummary>();
  for (let page = 1, more = true; more; page++) {
    const result = await searchIssuedCertificates(depts, { ...filter, page, pageSize });
    for (const row of result.rows) found.set(row.id, row);
    more = result.more;
  }
  return [...found.values()];
}

export async function searchIssuedCertificates(depts: CertDepartments, filter: RegisterFilter = {}) {
  if (!canManageAnyCerts(depts)) return { rows: [] as IssuedCertificateSummary[], page: 1, more: false, total: 0 };

  const page = Math.max(1, Math.min(filter.page ?? 1, 100_000));
  const pageSize = Math.max(1, Math.min(filter.pageSize ?? 25, 5000));
  const q = (filter.query ?? "").trim().slice(0, 160);
  const literal = q.replace(/[\\%_]/g, "\\$&");

  const conditions = [
    deptFilter(issuedCertificates, depts),
    filter.templateId ? eq(issuedCertificates.templateId, filter.templateId) : undefined,
    filter.bulkRunId ? eq(issuedCertificates.bulkRunId, filter.bulkRunId) : undefined,
    filter.category ? eq(certificateTemplates.category, filter.category) : undefined,
    filter.status && filter.status !== "all" ? eq(issuedCertificates.status, filter.status) : undefined,
    filter.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(filter.fromDate) ? gte(issuedCertificates.issueDate, filter.fromDate) : undefined,
    filter.toDate && /^\d{4}-\d{2}-\d{2}$/.test(filter.toDate) ? lte(issuedCertificates.issueDate, filter.toDate) : undefined,
    q
      ? or(
        ilike(issuedCertificates.serialNumber, `%${literal}%`),
        ilike(issuedCertificates.recipientName, `%${literal}%`),
        ilike(issuedCertificates.recipientCode, `%${literal}%`),
      )
      : undefined,
  ].filter(Boolean);

  const whereClause = conditions.length ? and(...conditions) : undefined;

  const [countRow] = await db.select({ count: sql<number>`count(*)::integer` })
    .from(issuedCertificates)
    .innerJoin(certificateTemplates, eq(certificateTemplates.id, issuedCertificates.templateId))
    .where(whereClause);

  const rawRows = await db.select({
    cert: issuedCertificates,
    templateName: certificateTemplates.name,
    templateCategory: certificateTemplates.category,
    versionNumber: certificateTemplateVersions.versionNumber,
    versionStatus: certificateTemplateVersions.status,
    termName: academicTerms.name,
  })
    .from(issuedCertificates)
    .innerJoin(certificateTemplates, eq(certificateTemplates.id, issuedCertificates.templateId))
    .innerJoin(certificateTemplateVersions, eq(certificateTemplateVersions.id, issuedCertificates.templateVersionId))
    .leftJoin(academicTerms, eq(academicTerms.id, issuedCertificates.termId))
    .where(whereClause)
    .orderBy(desc(issuedCertificates.issuedAt), desc(issuedCertificates.id))
    .limit(pageSize + 1)
    .offset((page - 1) * pageSize);

  const slice = rawRows.slice(0, pageSize);
  if (!slice.length) return { rows: [] as IssuedCertificateSummary[], page, more: false, total: Number(countRow?.count ?? 0) };

  const certIds = slice.map((r) => r.cert.id);
  const replacesIds = [...new Set(slice.flatMap((r) => r.cert.replacesCertificateId ? [r.cert.replacesCertificateId] : []))];
  const bulkRunIds = [...new Set(slice.flatMap((r) => r.cert.bulkRunId ? [r.cert.bulkRunId] : []))];
  const [names, deptsMap, reprintRows, replacedRows, bulkRunRows] = await Promise.all([
    userNames(slice.flatMap((r) => [r.cert.issuedByUserId, r.cert.voidedByUserId])),
    departmentCodes(slice.map((r) => r.cert.departmentId)),
    db.select({ certificateId: certificateReprints.certificateId, count: sql<number>`count(*)::integer` })
      .from(certificateReprints).where(inArray(certificateReprints.certificateId, certIds)).groupBy(certificateReprints.certificateId),
    replacesIds.length
      ? db.select({ id: issuedCertificates.id, serialNumber: issuedCertificates.serialNumber })
        .from(issuedCertificates).where(inArray(issuedCertificates.id, replacesIds))
      : Promise.resolve([]),
    bulkRunIds.length
      ? db.select({ id: certificateBulkRuns.id, title: certificateBulkRuns.title })
        .from(certificateBulkRuns).where(inArray(certificateBulkRuns.id, bulkRunIds))
      : Promise.resolve([]),
  ]);

  const reprintMap = new Map(reprintRows.map((r) => [r.certificateId, Number(r.count)]));
  const replacesMap = new Map(replacedRows.map((r) => [r.id, r.serialNumber]));
  const bulkRunMap = new Map(bulkRunRows.map((r) => [r.id, r.title]));

  const rows: IssuedCertificateSummary[] = slice.map(({ cert, templateName, templateCategory, versionNumber, versionStatus, termName }) => ({
    id: cert.id,
    departmentId: cert.departmentId,
    departmentCode: deptsMap.get(cert.departmentId) ?? "CSE",
    templateId: cert.templateId,
    templateName,
    templateCategory: asCategory(templateCategory),
    templateVersionId: cert.templateVersionId,
    versionNumber,
    versionStatus: versionStatus === "active" ? "active" : versionStatus === "superseded" ? "superseded" : "draft",
    serialNumber: cert.serialNumber,
    recipientName: cert.recipientName,
    recipientCode: cert.recipientCode,
    studentId: cert.studentId,
    termId: cert.termId,
    termName: termName ?? null,
    issueDate: cert.issueDate,
    status: cert.status === "voided" ? "voided" : "issued",
    issuedByName: names.get(cert.issuedByUserId) ?? "Unknown user",
    issuedAt: cert.issuedAt.toISOString(),
    voidReason: cert.voidReason,
    voidedAt: cert.voidedAt?.toISOString() ?? null,
    voidedByName: cert.voidedByUserId ? (names.get(cert.voidedByUserId) ?? "Unknown user") : null,
    replacesCertificateId: cert.replacesCertificateId,
    replacesSerial: cert.replacesCertificateId ? (replacesMap.get(cert.replacesCertificateId) ?? null) : null,
    bulkRunId: cert.bulkRunId ?? null,
    bulkRunTitle: cert.bulkRunId ? (bulkRunMap.get(cert.bulkRunId) ?? null) : null,
    reprintCount: reprintMap.get(cert.id) ?? 0,
  }));

  return { rows, page, more: rawRows.length > pageSize, total: Number(countRow?.count ?? 0) };
}

export async function loadIssuedCertificateDetail(certificateId: number, depts: CertDepartments): Promise<IssuedCertificateDetail | null> {
  if (!canManageAnyCerts(depts)) return null;
  const [row] = await db.select({
    cert: issuedCertificates,
    templateName: certificateTemplates.name,
    templateCategory: certificateTemplates.category,
    versionRow: certificateTemplateVersions,
    termName: academicTerms.name,
  })
    .from(issuedCertificates)
    .innerJoin(certificateTemplates, eq(certificateTemplates.id, issuedCertificates.templateId))
    .innerJoin(certificateTemplateVersions, eq(certificateTemplateVersions.id, issuedCertificates.templateVersionId))
    .leftJoin(academicTerms, eq(academicTerms.id, issuedCertificates.termId))
    .where(eq(issuedCertificates.id, certificateId))
    .limit(1);

  if (!row || !canManageCertsIn(depts, row.cert.departmentId)) return null;
  const { cert, templateName, templateCategory, versionRow, termName } = row;

  const [hydratedVersions, reprintsRaw, replacedByRows, replacesRow, bulkRunRow, deptMap, events] = await Promise.all([
    hydrateVersions([versionRow]),
    db.select().from(certificateReprints)
      .where(eq(certificateReprints.certificateId, cert.id))
      .orderBy(desc(certificateReprints.reprintedAt), desc(certificateReprints.id)),
    db.select({ id: issuedCertificates.id, serialNumber: issuedCertificates.serialNumber, status: issuedCertificates.status })
      .from(issuedCertificates).where(eq(issuedCertificates.replacesCertificateId, cert.id)).orderBy(asc(issuedCertificates.id)),
    cert.replacesCertificateId
      ? db.select({ serialNumber: issuedCertificates.serialNumber }).from(issuedCertificates)
        .where(eq(issuedCertificates.id, cert.replacesCertificateId)).limit(1)
      : Promise.resolve([]),
    cert.bulkRunId
      ? db.select({ title: certificateBulkRuns.title }).from(certificateBulkRuns)
        .where(eq(certificateBulkRuns.id, cert.bulkRunId)).limit(1)
      : Promise.resolve([]),
    departmentCodes([cert.departmentId]),
    db.select().from(auditEvents)
      .where(and(eq(auditEvents.entity, "issued_certificate"), eq(auditEvents.entityId, cert.id)))
      .orderBy(desc(auditEvents.at), desc(auditEvents.id))
      .limit(40),
  ]);

  const names = await userNames([cert.issuedByUserId, cert.voidedByUserId, ...reprintsRaw.map((r) => r.reprintedByUserId)]);

  return {
    id: cert.id,
    departmentId: cert.departmentId,
    departmentCode: deptMap.get(cert.departmentId) ?? "CSE",
    templateId: cert.templateId,
    templateName,
    templateCategory: asCategory(templateCategory),
    templateVersionId: cert.templateVersionId,
    versionNumber: versionRow.versionNumber,
    versionStatus: versionRow.status === "active" ? "active" : versionRow.status === "superseded" ? "superseded" : "draft",
    serialNumber: cert.serialNumber,
    recipientName: cert.recipientName,
    recipientCode: cert.recipientCode,
    studentId: cert.studentId,
    termId: cert.termId,
    termName: termName ?? null,
    issueDate: cert.issueDate,
    fieldValues: (cert.fieldValues ?? {}) as Record<string, string>,
    status: cert.status === "voided" ? "voided" : "issued",
    issuedByName: names.get(cert.issuedByUserId) ?? "Unknown user",
    issuedAt: cert.issuedAt.toISOString(),
    voidReason: cert.voidReason,
    voidedAt: cert.voidedAt?.toISOString() ?? null,
    voidedByName: cert.voidedByUserId ? (names.get(cert.voidedByUserId) ?? "Unknown user") : null,
    replacesCertificateId: cert.replacesCertificateId,
    replacesSerial: replacesRow[0]?.serialNumber ?? null,
    bulkRunId: cert.bulkRunId ?? null,
    bulkRunTitle: bulkRunRow[0]?.title ?? null,
    reprintCount: reprintsRaw.length,
    version: hydratedVersions[0],
    reprints: reprintsRaw.map((r) => ({
      id: r.id,
      reprintedByName: names.get(r.reprintedByUserId) ?? "Unknown user",
      reprintedAt: r.reprintedAt.toISOString(),
      note: r.note,
    })),
    replacedBy: replacedByRows.map((r) => ({
      id: r.id,
      serialNumber: r.serialNumber,
      status: r.status === "voided" ? "voided" : "issued",
    })),
    history: events.map((e) => ({
      id: e.id,
      at: e.at.toISOString(),
      actor: e.actorDisplayName ?? e.actor,
      action: e.action,
      detail: (e.detail as Record<string, unknown> | null) ?? null,
    })),
  };
}

/** Lock one template row inside an active transaction to serialize draft/activate/delete/issue checks. */
export async function lockCertificateTemplate(templateId: number): Promise<void> {
  await db.select({ id: certificateTemplates.id })
    .from(certificateTemplates).where(eq(certificateTemplates.id, templateId)).for("update");
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Serial numbers are unique across the portal but counted per department, so a prefix belongs to one
 * department: sharing it would make the second department's first certificate fail. Call in the saving transaction.
 */
export async function prefixTakenElsewhere(departmentId: number, serialPrefix: string): Promise<boolean> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext('certificate-serial-prefix'))`);
  const [template] = await db.select({ id: certificateTemplates.id }).from(certificateTemplates)
    .where(and(eq(certificateTemplates.serialPrefix, serialPrefix), ne(certificateTemplates.departmentId, departmentId))).limit(1);
  if (template) return true;
  const [counter] = await db.select({ departmentId: certificateSerialCounters.departmentId }).from(certificateSerialCounters)
    .where(and(eq(certificateSerialCounters.serialPrefix, serialPrefix), ne(certificateSerialCounters.departmentId, departmentId))).limit(1);
  return !!counter;
}

/** Atomically allocate a contiguous block of `count` serial numbers for (department, prefix, year). Returns first sequence number. */
export async function allocateSerialBlock(
  tx: Tx,
  departmentId: number,
  serialPrefix: string,
  issueYear: number,
  count: number,
): Promise<number> {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error("Invalid serial block size");
  const [row] = await tx.insert(certificateSerialCounters)
    .values({ departmentId, serialPrefix, issueYear, lastNumber: count })
    .onConflictDoUpdate({
      target: [certificateSerialCounters.departmentId, certificateSerialCounters.serialPrefix, certificateSerialCounters.issueYear],
      set: { lastNumber: sql`${certificateSerialCounters.lastNumber} + ${count}` },
    })
    .returning({ lastNumber: certificateSerialCounters.lastNumber });
  return row.lastNumber - count + 1;
}

/** Atomically allocate the next sequential serial counter for (department, prefix, year). */
export async function allocateNextSerialSequence(
  tx: Tx,
  departmentId: number,
  serialPrefix: string,
  issueYear: number,
): Promise<number> {
  return allocateSerialBlock(tx, departmentId, serialPrefix, issueYear, 1);
}

// ---------------------------------------------------------------------------
// CERT-01B Bulk runs, duplicate lookups & portal batch/course sources
// ---------------------------------------------------------------------------

export interface BulkRunListItem {
  id: number;
  departmentId: number;
  departmentCode: string;
  templateId: number;
  templateName: string;
  templateCategory: CertCategory;
  templateVersionId: number;
  versionNumber: number;
  versionStatus: "draft" | "active" | "superseded";
  pageSize: CertPageSize;
  orientation: CertOrientation;
  title: string;
  sourceKind: CertBulkSourceKind;
  sourceLabel: string;
  termId: number | null;
  termName: string | null;
  issueDate: string;
  issuedCount: number;
  activeCount: number;
  voidedCount: number;
  firstSerial: string;
  lastSerial: string;
  createdByName: string;
  createdAt: string;
}

export interface BulkRunCertificateItem {
  id: number;
  serialNumber: string;
  recipientName: string;
  recipientCode: string | null;
  studentId: number | null;
  issueDate: string;
  fieldValues: Record<string, string>;
  status: "issued" | "voided";
  issuedByName: string;
  issuedAt: string;
  reprintCount: number;
  voidReason: string | null;
  voidedAt: string | null;
  replacesSerial: string | null;
}

export interface BulkRunDetailView extends BulkRunListItem {
  serialPrefix: string;
  version: TemplateVersionView;
  certificates: BulkRunCertificateItem[];
  history: AuditEntryView[];
}

/** The Bulk runs page and the register's run filter list at most this many, newest first, and say so. */
export const BULK_RUN_LIST_LIMIT = 200;
export async function loadBulkRuns(depts: CertDepartments): Promise<BulkRunListItem[]> {
  if (!canManageAnyCerts(depts)) return [];
  const rows = await db.select({
    run: certificateBulkRuns,
    templateName: certificateTemplates.name,
    templateCategory: certificateTemplates.category,
    versionNumber: certificateTemplateVersions.versionNumber,
    versionStatus: certificateTemplateVersions.status,
    pageSize: certificateTemplateVersions.pageSize,
    orientation: certificateTemplateVersions.orientation,
    termName: academicTerms.name,
  })
    .from(certificateBulkRuns)
    .innerJoin(certificateTemplates, eq(certificateTemplates.id, certificateBulkRuns.templateId))
    .innerJoin(certificateTemplateVersions, eq(certificateTemplateVersions.id, certificateBulkRuns.templateVersionId))
    .leftJoin(academicTerms, eq(academicTerms.id, certificateBulkRuns.termId))
    .where(deptFilter(certificateBulkRuns, depts))
    .orderBy(desc(certificateBulkRuns.createdAt), desc(certificateBulkRuns.id))
    .limit(BULK_RUN_LIST_LIMIT);

  if (!rows.length) return [];
  const runIds = rows.map((r) => r.run.id);
  const [names, deptsMap, statusCounts] = await Promise.all([
    userNames(rows.map((r) => r.run.createdByUserId)),
    departmentCodes(rows.map((r) => r.run.departmentId)),
    db.select({
      bulkRunId: issuedCertificates.bulkRunId,
      status: issuedCertificates.status,
      count: sql<number>`count(*)::integer`,
    })
      .from(issuedCertificates)
      .where(inArray(issuedCertificates.bulkRunId, runIds))
      .groupBy(issuedCertificates.bulkRunId, issuedCertificates.status),
  ]);

  const activeMap = new Map<number, number>();
  const voidedMap = new Map<number, number>();
  for (const c of statusCounts) {
    if (c.bulkRunId == null) continue;
    if (c.status === "voided") voidedMap.set(c.bulkRunId, Number(c.count));
    else activeMap.set(c.bulkRunId, Number(c.count));
  }

  return rows.map(({ run, templateName, templateCategory, versionNumber, versionStatus, pageSize, orientation, termName }) => ({
    id: run.id,
    departmentId: run.departmentId,
    departmentCode: deptsMap.get(run.departmentId) ?? "CSE",
    templateId: run.templateId,
    templateName,
    templateCategory: asCategory(templateCategory),
    templateVersionId: run.templateVersionId,
    versionNumber,
    versionStatus: versionStatus === "active" ? "active" : versionStatus === "superseded" ? "superseded" : "draft",
    pageSize: asPageSize(pageSize),
    orientation: asOrientation(orientation),
    title: run.title,
    sourceKind: asSourceKind(run.sourceKind),
    sourceLabel: run.sourceLabel,
    termId: run.termId,
    termName: termName ?? null,
    issueDate: run.issueDate,
    issuedCount: run.issuedCount,
    activeCount: activeMap.get(run.id) ?? 0,
    voidedCount: voidedMap.get(run.id) ?? 0,
    firstSerial: run.firstSerial,
    lastSerial: run.lastSerial,
    createdByName: names.get(run.createdByUserId) ?? "Unknown user",
    createdAt: run.createdAt.toISOString(),
  }));
}

export async function loadBulkRunDetail(runId: number, depts: CertDepartments): Promise<BulkRunDetailView | null> {
  if (!canManageAnyCerts(depts)) return null;
  const [row] = await db.select({
    run: certificateBulkRuns,
    templateName: certificateTemplates.name,
    templateCategory: certificateTemplates.category,
    serialPrefix: certificateTemplates.serialPrefix,
    versionRow: certificateTemplateVersions,
    termName: academicTerms.name,
  })
    .from(certificateBulkRuns)
    .innerJoin(certificateTemplates, eq(certificateTemplates.id, certificateBulkRuns.templateId))
    .innerJoin(certificateTemplateVersions, eq(certificateTemplateVersions.id, certificateBulkRuns.templateVersionId))
    .leftJoin(academicTerms, eq(academicTerms.id, certificateBulkRuns.termId))
    .where(eq(certificateBulkRuns.id, runId))
    .limit(1);

  if (!row || !canManageCertsIn(depts, row.run.departmentId)) return null;
  const { run, templateName, templateCategory, serialPrefix, versionRow, termName } = row;

  const [hydratedVersions, certRows, deptMap, events] = await Promise.all([
    hydrateVersions([versionRow]),
    db.select().from(issuedCertificates)
      .where(eq(issuedCertificates.bulkRunId, run.id))
      .orderBy(asc(issuedCertificates.id)),
    departmentCodes([run.departmentId]),
    db.select().from(auditEvents)
      .where(and(eq(auditEvents.entity, "certificate_bulk_run"), eq(auditEvents.entityId, run.id)))
      .orderBy(desc(auditEvents.at), desc(auditEvents.id))
      .limit(40),
  ]);

  const certIds = certRows.map((c) => c.id);
  const replacesIds = [...new Set(certRows.flatMap((c) => c.replacesCertificateId ? [c.replacesCertificateId] : []))];
  const [names, reprintRows, replacedRows] = await Promise.all([
    userNames([run.createdByUserId, ...certRows.map((c) => c.issuedByUserId)]),
    certIds.length
      ? db.select({ certificateId: certificateReprints.certificateId, count: sql<number>`count(*)::integer` })
        .from(certificateReprints).where(inArray(certificateReprints.certificateId, certIds)).groupBy(certificateReprints.certificateId)
      : Promise.resolve([]),
    replacesIds.length
      ? db.select({ id: issuedCertificates.id, serialNumber: issuedCertificates.serialNumber })
        .from(issuedCertificates).where(inArray(issuedCertificates.id, replacesIds))
      : Promise.resolve([]),
  ]);

  const reprintMap = new Map(reprintRows.map((r) => [r.certificateId, Number(r.count)]));
  const replacesMap = new Map(replacedRows.map((r) => [r.id, r.serialNumber]));

  let activeCount = 0;
  let voidedCount = 0;
  const certificates: BulkRunCertificateItem[] = certRows.map((c) => {
    const status = c.status === "voided" ? "voided" : "issued";
    if (status === "voided") voidedCount++;
    else activeCount++;
    return {
      id: c.id,
      serialNumber: c.serialNumber,
      recipientName: c.recipientName,
      recipientCode: c.recipientCode,
      studentId: c.studentId,
      issueDate: c.issueDate,
      fieldValues: (c.fieldValues ?? {}) as Record<string, string>,
      status,
      issuedByName: names.get(c.issuedByUserId) ?? "Unknown user",
      issuedAt: c.issuedAt.toISOString(),
      reprintCount: reprintMap.get(c.id) ?? 0,
      voidReason: c.voidReason,
      voidedAt: c.voidedAt?.toISOString() ?? null,
      replacesSerial: c.replacesCertificateId ? (replacesMap.get(c.replacesCertificateId) ?? null) : null,
    };
  });

  const version = hydratedVersions[0];
  return {
    id: run.id,
    departmentId: run.departmentId,
    departmentCode: deptMap.get(run.departmentId) ?? "CSE",
    templateId: run.templateId,
    templateName,
    templateCategory: asCategory(templateCategory),
    serialPrefix,
    templateVersionId: run.templateVersionId,
    versionNumber: versionRow.versionNumber,
    versionStatus: versionRow.status === "active" ? "active" : versionRow.status === "superseded" ? "superseded" : "draft",
    pageSize: version.pageSize,
    orientation: version.orientation,
    title: run.title,
    sourceKind: asSourceKind(run.sourceKind),
    sourceLabel: run.sourceLabel,
    termId: run.termId,
    termName: termName ?? null,
    issueDate: run.issueDate,
    issuedCount: run.issuedCount,
    activeCount,
    voidedCount,
    firstSerial: run.firstSerial,
    lastSerial: run.lastSerial,
    createdByName: names.get(run.createdByUserId) ?? "Unknown user",
    createdAt: run.createdAt.toISOString(),
    version,
    certificates,
    history: events.map((e) => ({
      id: e.id,
      at: e.at.toISOString(),
      actor: e.actorDisplayName ?? e.actor,
      action: e.action,
      detail: (e.detail as Record<string, unknown> | null) ?? null,
    })),
  };
}

/** Load non-voided certificates for one (department, template) to flag register duplicate warnings. */
export async function loadExistingTemplateCertRefs(
  departmentId: number,
  templateId: number,
): Promise<ExistingTemplateCertRef[]> {
  const rows = await db.select({
    serialNumber: issuedCertificates.serialNumber,
    recipientName: issuedCertificates.recipientName,
    recipientCode: issuedCertificates.recipientCode,
    issueDate: issuedCertificates.issueDate,
  })
    .from(issuedCertificates)
    .where(and(
      eq(issuedCertificates.departmentId, departmentId),
      eq(issuedCertificates.templateId, templateId),
      eq(issuedCertificates.status, "issued"),
    ))
    .orderBy(desc(issuedCertificates.id));
  return rows;
}

export interface PortalBatchOption {
  id: number;
  label: string;
  stream: string;
  status: string;
  activeStudentCount: number;
}

export interface PortalCourseGroupOption {
  teachingGroupId: number;
  termId: number;
  termName: string;
  courseLabel: string;
  audienceLabel: string;
  activeStudentCount: number;
}

/** Non-PII summary options for Portal batch & Portal course pickers (callers must gate with `manage_students`). */
export async function loadPortalBulkSourceOptions(): Promise<{
  batches: PortalBatchOption[];
  courseGroups: PortalCourseGroupOption[];
}> {
  const [batchRows, batchCounts, groupRows, groupLinks, groupEnrollCounts] = await Promise.all([
    db.select({ id: batches.id, stream: batches.stream, label: batches.label, status: batches.status })
      .from(batches)
      .where(inArray(batches.status, ["active", "graduated"]))
      .orderBy(asc(batches.status), asc(batches.stream), asc(batches.sortOrder), asc(batches.label)),
    db.select({ homeBatchId: students.homeBatchId, count: sql<number>`count(*)::integer` })
      .from(students)
      .where(eq(students.status, "active"))
      .groupBy(students.homeBatchId),
    db.select({
      teachingGroupId: teachingGroups.id,
      termId: teachingGroups.termId,
      termName: academicTerms.name,
      termStart: academicTerms.startDate,
      courseCode: courses.code,
      courseTitle: courses.title,
      externalAudienceLabel: teachingGroups.externalAudienceLabel,
    })
      .from(teachingGroups)
      .innerJoin(academicTerms, eq(academicTerms.id, teachingGroups.termId))
      .innerJoin(courses, eq(courses.id, teachingGroups.courseId))
      .orderBy(desc(academicTerms.startDate), asc(courses.code), asc(teachingGroups.id)),
    db.select({
      teachingGroupId: teachingGroupOfferings.teachingGroupId,
      stream: batches.stream,
      label: batches.label,
    })
      .from(teachingGroupOfferings)
      .innerJoin(courseOfferings, eq(courseOfferings.id, teachingGroupOfferings.offeringId))
      .innerJoin(batches, eq(batches.id, courseOfferings.batchId))
      .orderBy(asc(batches.stream), asc(batches.sortOrder), asc(batches.label)),
    db.select({
      teachingGroupId: courseEnrollments.teachingGroupId,
      termId: courseEnrollments.termId,
      count: sql<number>`count(*)::integer`,
    })
      .from(courseEnrollments)
      .innerJoin(students, eq(students.id, courseEnrollments.studentId))
      .where(and(eq(courseEnrollments.status, "active"), eq(students.status, "active")))
      .groupBy(courseEnrollments.teachingGroupId, courseEnrollments.termId),
  ]);

  const batchCountMap = new Map<number, number>();
  for (const row of batchCounts) {
    if (row.homeBatchId != null) batchCountMap.set(row.homeBatchId, Number(row.count));
  }

  const audienceMap = new Map<number, string[]>();
  for (const link of groupLinks) {
    const list = audienceMap.get(link.teachingGroupId) ?? [];
    list.push(`${link.stream === "HSC" ? "HSC" : "DIP"}-${link.label}`);
    audienceMap.set(link.teachingGroupId, list);
  }

  const enrollCountMap = new Map<string, number>();
  for (const row of groupEnrollCounts) {
    enrollCountMap.set(`${row.termId}:${row.teachingGroupId}`, Number(row.count));
  }

  return {
    batches: batchRows.map((b) => ({
      id: b.id,
      label: `${b.stream === "HSC" ? "HSC" : "DIP"}-${b.label}`,
      stream: b.stream,
      status: b.status,
      activeStudentCount: batchCountMap.get(b.id) ?? 0,
    })),
    courseGroups: groupRows.map((g) => {
      const audiences = [...(audienceMap.get(g.teachingGroupId) ?? [])];
      if (g.externalAudienceLabel) audiences.push(g.externalAudienceLabel);
      return {
        teachingGroupId: g.teachingGroupId,
        termId: g.termId,
        termName: g.termName,
        courseLabel: `${g.courseCode} · ${g.courseTitle}`,
        audienceLabel: audiences.length ? audiences.join(" + ") : "Direct roster",
        activeStudentCount: enrollCountMap.get(`${g.termId}:${g.teachingGroupId}`) ?? 0,
      };
    }),
  };
}

export interface PortalRecipientRow {
  studentId: number;
  studentCode: string;
  fullName: string;
  batchLabel: string | null;
}

/** Load active students in one batch without private phone numbers or legacy notes (caller MUST verify manage_students). */
export async function loadPortalBatchStudents(batchId: number): Promise<{
  batch: { id: number; label: string; status: string };
  students: PortalRecipientRow[];
} | null> {
  const [batch] = await db.select({ id: batches.id, stream: batches.stream, label: batches.label, status: batches.status })
    .from(batches)
    .where(and(eq(batches.id, batchId), inArray(batches.status, ["active", "graduated"])))
    .limit(1);
  if (!batch) return null;

  const batchLabel = `${batch.stream === "HSC" ? "HSC" : "DIP"}-${batch.label}`;
  const rows = await db.select({
    studentId: students.id,
    studentCode: students.studentCode,
    fullName: students.fullName,
  })
    .from(students)
    .where(and(eq(students.homeBatchId, batch.id), eq(students.status, "active")))
    .orderBy(asc(students.studentCode), asc(students.id));

  return {
    batch: { id: batch.id, label: batchLabel, status: batch.status },
    students: rows.map((r) => ({ ...r, batchLabel })),
  };
}

/** Load active enrolled students in one term teaching group without private phones or notes (caller MUST verify manage_students). */
export async function loadPortalCourseStudents(termId: number, teachingGroupId: number): Promise<{
  group: { id: number; termId: number; termName: string; courseLabel: string };
  students: PortalRecipientRow[];
} | null> {
  const [group] = await db.select({
    id: teachingGroups.id,
    termId: teachingGroups.termId,
    termName: academicTerms.name,
    courseCode: courses.code,
    courseTitle: courses.title,
  })
    .from(teachingGroups)
    .innerJoin(academicTerms, eq(academicTerms.id, teachingGroups.termId))
    .innerJoin(courses, eq(courses.id, teachingGroups.courseId))
    .where(and(eq(teachingGroups.id, teachingGroupId), eq(teachingGroups.termId, termId)))
    .limit(1);
  if (!group) return null;

  const rows = await db.select({
    studentId: students.id,
    studentCode: students.studentCode,
    fullName: students.fullName,
    batchStream: batches.stream,
    batchLabel: batches.label,
  })
    .from(courseEnrollments)
    .innerJoin(students, eq(students.id, courseEnrollments.studentId))
    .leftJoin(batches, eq(batches.id, students.homeBatchId))
    .where(and(
      eq(courseEnrollments.termId, termId),
      eq(courseEnrollments.teachingGroupId, teachingGroupId),
      eq(courseEnrollments.status, "active"),
      eq(students.status, "active"),
    ))
    .orderBy(asc(students.studentCode), asc(students.id));

  return {
    group: {
      id: group.id,
      termId: group.termId,
      termName: group.termName,
      courseLabel: `${group.courseCode} · ${group.courseTitle}`,
    },
    students: rows.map((r) => ({
      studentId: r.studentId,
      studentCode: r.studentCode,
      fullName: r.fullName,
      batchLabel: r.batchLabel ? `${r.batchStream === "HSC" ? "HSC" : "DIP"}-${r.batchLabel}` : null,
    })),
  };
}
