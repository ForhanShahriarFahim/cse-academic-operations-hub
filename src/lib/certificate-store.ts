/**
 * CERT-01A database reads, locks and atomic serial allocation.
 * Every caller scopes reads to the actor's authorized `manage_certificates` departments.
 */
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  academicTerms,
  auditEvents,
  batches,
  certificateFiles,
  certificateReprints,
  certificateSerialCounters,
  certificateTemplates,
  certificateTemplateVersions,
  courses,
  departments,
  issuedCertificates,
  portalUsers,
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

export type CertDepartments = "all" | number[];
export const certDepartments = (actor: Actor, now = new Date()): CertDepartments =>
  capabilityDepartments(actor, "manage_certificates", now);
export const canManageCertsIn = (depts: CertDepartments, departmentId: number): boolean =>
  depts === "all" || depts.includes(departmentId);
export const canManageAnyCerts = (depts: CertDepartments): boolean =>
  depts === "all" || depts.length > 0;
export const canPickCertStudents = (actor: Actor, now = new Date()): boolean =>
  hasCapability(actor, "manage_students", null, now);

const deptFilter = <T extends { departmentId: typeof certificateTemplates.departmentId | typeof certificateFiles.departmentId | typeof issuedCertificates.departmentId }>(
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
  category?: CertCategory | null;
  status?: "all" | "issued" | "voided";
  fromDate?: string | null;
  toDate?: string | null;
  page?: number;
  pageSize?: number;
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
  const [names, deptsMap, reprintRows, replacedRows] = await Promise.all([
    userNames(slice.flatMap((r) => [r.cert.issuedByUserId, r.cert.voidedByUserId])),
    departmentCodes(slice.map((r) => r.cert.departmentId)),
    db.select({ certificateId: certificateReprints.certificateId, count: sql<number>`count(*)::integer` })
      .from(certificateReprints).where(inArray(certificateReprints.certificateId, certIds)).groupBy(certificateReprints.certificateId),
    replacesIds.length
      ? db.select({ id: issuedCertificates.id, serialNumber: issuedCertificates.serialNumber })
        .from(issuedCertificates).where(inArray(issuedCertificates.id, replacesIds))
      : Promise.resolve([]),
  ]);

  const reprintMap = new Map(reprintRows.map((r) => [r.certificateId, Number(r.count)]));
  const replacesMap = new Map(replacedRows.map((r) => [r.id, r.serialNumber]));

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

  const [hydratedVersions, reprintsRaw, replacedByRows, replacesRow, deptMap, events] = await Promise.all([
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

/** Atomically allocate the next sequential serial counter for (department, prefix, year). */
export async function allocateNextSerialSequence(
  tx: Tx,
  departmentId: number,
  serialPrefix: string,
  issueYear: number,
): Promise<number> {
  const [row] = await tx.insert(certificateSerialCounters)
    .values({ departmentId, serialPrefix, issueYear, lastNumber: 1 })
    .onConflictDoUpdate({
      target: [certificateSerialCounters.departmentId, certificateSerialCounters.serialPrefix, certificateSerialCounters.issueYear],
      set: { lastNumber: sql`${certificateSerialCounters.lastNumber} + 1` },
    })
    .returning({ lastNumber: certificateSerialCounters.lastNumber });
  return row.lastNumber;
}
