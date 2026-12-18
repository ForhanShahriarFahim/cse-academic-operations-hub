/**
 * SET-01C (#14) — Database reads for Institution Profile, logo assets,
 * entity change history, and live Data & import status.
 */
import { desc, eq, inArray, sql } from "drizzle-orm";
import { databaseMode, databaseReadBatch, db } from "@/db";
import {
  academicTerms,
  auditEvents,
  batches,
  batchTermPlacements,
  courseOfferings,
  courses,
  institutionLogoAssets,
  institutionProfile,
  portalUsers,
  rooms,
  routineSourceReconciliations,
  scheduleVersions,
  teachers,
} from "@/db/schema";
import {
  DEFAULT_INSTITUTION_HEADER,
  institutionLogoUrl,
  type InstitutionHeader,
  type InstitutionLogoMeta,
  type InstitutionProfileRecord,
} from "./institution-profile";
import type { CertImageType } from "./certificates";
import { loadDecisionRegister } from "./decision-register-store";
import { summarizeDecisions, type DecisionSummaryCounts } from "./decision-register";

type Reader = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export const INSTITUTION_PROFILE_LOCK = 61037;

export async function lockInstitutionProfile(reader: Reader = db) {
  await reader.execute(sql`select pg_advisory_xact_lock(${INSTITUTION_PROFILE_LOCK}::integer, 1::integer)`);
}

export async function loadInstitutionHeader(reader: Reader = db): Promise<InstitutionHeader> {
  const [row] = await reader.select({
    universityName: institutionProfile.universityName,
    departmentName: institutionProfile.departmentName,
    departmentShortName: institutionProfile.departmentShortName,
    programmeName: institutionProfile.programmeName,
    campusLocation: institutionProfile.campusLocation,
    acronym: institutionProfile.acronym,
    acronymConfirmed: institutionProfile.acronymConfirmed,
    portalTitle: institutionProfile.portalTitle,
    timeZone: institutionProfile.timeZone,
    logoFileId: institutionProfile.logoFileId,
  }).from(institutionProfile).where(eq(institutionProfile.id, 1)).limit(1);

  if (!row) return DEFAULT_INSTITUTION_HEADER;
  return {
    universityName: row.universityName,
    departmentName: row.departmentName,
    departmentShortName: row.departmentShortName,
    programmeName: row.programmeName,
    campusLocation: row.campusLocation,
    acronym: row.acronym,
    acronymConfirmed: row.acronymConfirmed,
    portalTitle: row.portalTitle,
    timeZone: row.timeZone,
    logoAssetId: row.logoFileId,
    logoUrl: institutionLogoUrl(row.logoFileId),
  };
}

export async function loadInstitutionProfile(reader: Reader = db): Promise<InstitutionProfileRecord> {
  const [row] = await reader.select().from(institutionProfile).where(eq(institutionProfile.id, 1)).limit(1);
  if (!row) {
    return {
      ...DEFAULT_INSTITUTION_HEADER,
      revision: 1,
      updatedAt: new Date(0).toISOString(),
      updatedByName: null,
      activeLogo: null,
    };
  }

  let activeLogoRow: {
    id: number;
    fileName: string;
    contentType: string;
    byteSize: number;
    widthPx: number;
    heightPx: number;
    sha256: string;
    uploadedAt: Date;
    uploadedByUserId: number | null;
  } | null = null;

  if (row.logoFileId != null) {
    const [asset] = await reader.select({
      id: institutionLogoAssets.id,
      fileName: institutionLogoAssets.fileName,
      contentType: institutionLogoAssets.contentType,
      byteSize: institutionLogoAssets.byteSize,
      widthPx: institutionLogoAssets.widthPx,
      heightPx: institutionLogoAssets.heightPx,
      sha256: institutionLogoAssets.sha256,
      uploadedAt: institutionLogoAssets.uploadedAt,
      uploadedByUserId: institutionLogoAssets.uploadedByUserId,
    }).from(institutionLogoAssets).where(eq(institutionLogoAssets.id, row.logoFileId)).limit(1);
    activeLogoRow = asset ?? null;
  }

  const userIds = [...new Set([row.updatedByUserId, activeLogoRow?.uploadedByUserId].filter((id): id is number => id != null))];
  const users = userIds.length
    ? await reader.select({ id: portalUsers.id, name: portalUsers.displayName }).from(portalUsers).where(inArray(portalUsers.id, userIds))
    : [];
  const nameOf = (id: number | null | undefined) => (id == null ? null : users.find((u) => u.id === id)?.name ?? "Unknown user");

  const activeLogo: InstitutionLogoMeta | null = activeLogoRow
    ? {
        id: activeLogoRow.id,
        fileName: activeLogoRow.fileName,
        contentType: activeLogoRow.contentType as CertImageType,
        byteSize: activeLogoRow.byteSize,
        widthPx: activeLogoRow.widthPx,
        heightPx: activeLogoRow.heightPx,
        sha256: activeLogoRow.sha256,
        uploadedAt: activeLogoRow.uploadedAt.toISOString(),
        uploadedByName: nameOf(activeLogoRow.uploadedByUserId),
      }
    : null;

  return {
    universityName: row.universityName,
    departmentName: row.departmentName,
    departmentShortName: row.departmentShortName,
    programmeName: row.programmeName,
    campusLocation: row.campusLocation,
    acronym: row.acronym,
    acronymConfirmed: row.acronymConfirmed,
    portalTitle: row.portalTitle,
    timeZone: row.timeZone,
    logoAssetId: row.logoFileId,
    logoUrl: institutionLogoUrl(row.logoFileId),
    revision: row.revision,
    updatedAt: row.updatedAt.toISOString(),
    updatedByName: nameOf(row.updatedByUserId),
    activeLogo,
  };
}

export interface InstitutionLogoBytes {
  id: number;
  fileName: string;
  contentType: CertImageType;
  content: Uint8Array;
  isPublicAsset: boolean;
}

/**
 * Load logo bytes for GET /api/institution/logo/[assetId].
 * An asset is publicly readable only when it is the currently active profile logo
 * OR referenced by any published routine snapshot's frozen `institutionHeader`.
 */
export async function loadInstitutionLogoBytes(
  assetId: number,
  authenticatedInternal: boolean,
  reader: Reader = db,
): Promise<InstitutionLogoBytes | null> {
  const [asset] = await reader.select({
    id: institutionLogoAssets.id,
    fileName: institutionLogoAssets.fileName,
    contentType: institutionLogoAssets.contentType,
    content: institutionLogoAssets.content,
  }).from(institutionLogoAssets).where(eq(institutionLogoAssets.id, assetId)).limit(1);
  if (!asset) return null;

  const [profile] = await reader.select({ logoFileId: institutionProfile.logoFileId })
    .from(institutionProfile).where(eq(institutionProfile.id, 1)).limit(1);
  let isPublicAsset = profile?.logoFileId === asset.id;

  if (!isPublicAsset) {
    const publishedRef = await reader.execute(sql`
      SELECT 1 FROM schedule_versions
      WHERE state = 'published'
        AND snapshot->'institutionHeader'->>'logoAssetId' = ${String(asset.id)}
      LIMIT 1
    `);
    isPublicAsset = (publishedRef.rows?.length ?? 0) > 0;
  }

  if (!isPublicAsset && !authenticatedInternal) return null;
  return {
    id: asset.id,
    fileName: asset.fileName,
    contentType: asset.contentType as CertImageType,
    content: asset.content,
    isPublicAsset,
  };
}

/** Load active logo bytes for server-side copy into CERT-01 certificate_files. */
export async function loadActiveInstitutionLogoForCopy(reader: Reader = db) {
  const [profile] = await reader.select({ logoFileId: institutionProfile.logoFileId })
    .from(institutionProfile).where(eq(institutionProfile.id, 1)).limit(1);
  if (!profile?.logoFileId) return null;
  const [asset] = await reader.select().from(institutionLogoAssets).where(eq(institutionLogoAssets.id, profile.logoFileId)).limit(1);
  return asset ?? null;
}

export interface SettingsAuditEntry {
  id: number;
  action: string;
  actor: string;
  createdAt: string;
  entity: string;
  entityId: number | null;
  reason: string | null;
  summary: string;
}

function summarizeAuditEvent(action: string, detail: Record<string, unknown> | null, after: Record<string, unknown> | null): string {
  switch (action) {
    case "institution_profile.update": {
      const changed = Array.isArray(detail?.changedFields) ? (detail.changedFields as string[]).join(", ") : "";
      return changed ? `Updated profile fields: ${changed}` : "Updated institution profile";
    }
    case "institution_profile.logo_upload":
      return `Uploaded logo ${String(after?.fileName ?? "")}${after?.widthPx && after?.heightPx ? ` (${after.widthPx} × ${after.heightPx} px)` : ""}`.trim();
    case "institution_profile.logo_remove":
      return "Removed active institution logo (previous asset archived for published history)";
    case "institutional_decision.create":
      return `Added ${String(after?.code ?? "decision")} (${String(after?.status ?? "open")})`;
    case "institutional_decision.decide":
      return `Marked ${String(after?.code ?? "decision")} Decided · Owner: ${String(after?.ownerName ?? "—")}`;
    case "institutional_decision.reopen":
      return `Reopened ${String(after?.code ?? "decision")} → ${String(after?.status ?? "open")}`;
    case "institutional_decision.update":
      return `Updated ${String(after?.code ?? "decision")} (${String(after?.status ?? "")})`.trim();
    case "institutional_decision.archive":
      return `Archived ${String(after?.code ?? "decision")}`;
    case "institutional_decision.reactivate":
      return `Reactivated ${String(after?.code ?? "decision")}`;
    default:
      return action;
  }
}

export async function loadSettingsAuditHistory(
  entity: "institution_profile" | "institutional_decision",
  entityId: number | null = null,
  reader: Reader = db,
): Promise<SettingsAuditEntry[]> {
  const rows = await reader.select().from(auditEvents)
    .where(entity === "institution_profile"
      ? eq(auditEvents.entity, "institution_profile")
      : entityId != null
        ? sql`${auditEvents.entity} = 'institutional_decision' AND ${auditEvents.entityId} = ${entityId}`
        : eq(auditEvents.entity, "institutional_decision"))
    .orderBy(desc(auditEvents.at), desc(auditEvents.id))
    .limit(50);

  return rows.map((row) => {
    const detail = (row.detail && typeof row.detail === "object" ? row.detail : null) as Record<string, unknown> | null;
    const after = (row.after && typeof row.after === "object" ? row.after : null) as Record<string, unknown> | null;
    const reason = typeof detail?.reason === "string" && detail.reason.trim() ? detail.reason.trim() : null;
    return {
      id: row.id,
      action: row.action,
      actor: row.actorDisplayName ?? row.actor,
      createdAt: row.at.toISOString(),
      entity: row.entity,
      entityId: row.entityId,
      reason,
      summary: summarizeAuditEvent(row.action, detail, after),
    };
  });
}

export interface SettingsDataStatus {
  databaseAdapter: "pglite" | "postgresql";
  appliedMigrations: number | null;
  terms: {
    active: { id: number; name: string; startDate: string; endDate: string; effectiveFrom: string | null } | null;
    ambiguousActiveCount: number;
    total: number;
    draftCount: number;
    completedCount: number;
  };
  publication: {
    versionNumber: number;
    publishedAt: string | null;
    publishedBy: string | null;
    contactsIncluded: boolean | null;
  } | null;
  reconciliations: { total: number; pending: number };
  directory: {
    teachersTotal: number;
    teachersActive: number;
    teachersUnresolved: number;
    teachersVacancy: number;
    roomsTotal: number;
    roomsActive: number;
    batchesTotal: number;
    activeTermPlacements: number;
    catalogCoursesTotal: number;
    activeTermOfferings: number;
  };
  decisions: DecisionSummaryCounts;
}

export async function loadSettingsDataStatus(reader: Reader = db): Promise<SettingsDataStatus> {
  const [termRows, teacherRows, roomRows, batchRows, courseRows, decisionRows] = await databaseReadBatch([
    () => reader.select().from(academicTerms).orderBy(desc(academicTerms.startDate), desc(academicTerms.id)),
    () => reader.select({ status: teachers.status }).from(teachers),
    () => reader.select({ isActive: rooms.isActive }).from(rooms),
    () => reader.select({ id: batches.id }).from(batches),
    () => reader.select({ id: courses.id }).from(courses),
    () => loadDecisionRegister(reader),
  ]);

  const activeTerms = termRows.filter((t) => t.status === "active");
  const active = activeTerms.length === 1 ? activeTerms[0] : null;

  let publication: SettingsDataStatus["publication"] = null;
  let reconciliations = { total: 0, pending: 0 };
  let activeTermPlacements = 0;
  let activeTermOfferings = 0;

  if (active) {
    const [pubRows, reconRows, placeRows, offerRows] = await databaseReadBatch([
      () => reader.select({
        versionNumber: scheduleVersions.versionNumber,
        publishedAt: scheduleVersions.publishedAt,
        publishedBy: scheduleVersions.publishedBy,
        snapshot: scheduleVersions.snapshot,
      }).from(scheduleVersions)
        .where(sql`${scheduleVersions.termId} = ${active.id} AND ${scheduleVersions.state} = 'published'`)
        .orderBy(desc(scheduleVersions.versionNumber))
        .limit(1),
      () => reader.select({ status: routineSourceReconciliations.status })
        .from(routineSourceReconciliations)
        .where(eq(routineSourceReconciliations.termId, active.id)),
      () => reader.select({ id: batchTermPlacements.id })
        .from(batchTermPlacements)
        .where(eq(batchTermPlacements.termId, active.id)),
      () => reader.select({ id: courseOfferings.id })
        .from(courseOfferings)
        .where(eq(courseOfferings.termId, active.id)),
    ]);

    const pub = pubRows[0];
    if (pub) {
      const snap = pub.snapshot as { schemaVersion?: number; publicContacts?: { enabled?: boolean } } | null;
      publication = {
        versionNumber: pub.versionNumber,
        publishedAt: pub.publishedAt?.toISOString() ?? null,
        publishedBy: pub.publishedBy ?? null,
        contactsIncluded: snap?.schemaVersion === 6 ? Boolean(snap.publicContacts?.enabled) : false,
      };
    }
    reconciliations = {
      total: reconRows.length,
      pending: reconRows.filter((r) => r.status !== "resolved" && r.status !== "verified").length,
    };
    activeTermPlacements = placeRows.length;
    activeTermOfferings = offerRows.length;
  }

  let appliedMigrations: number | null = null;
  try {
    const res = await reader.execute(sql`SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations`);
    const count = Number((res.rows?.[0] as { count?: unknown } | undefined)?.count);
    if (Number.isFinite(count)) appliedMigrations = count;
  } catch {
    appliedMigrations = null;
  }

  return {
    databaseAdapter: databaseMode,
    appliedMigrations,
    terms: {
      active: active
        ? { id: active.id, name: active.name, startDate: active.startDate, endDate: active.endDate, effectiveFrom: active.effectiveFrom }
        : null,
      ambiguousActiveCount: activeTerms.length > 1 ? activeTerms.length : 0,
      total: termRows.length,
      draftCount: termRows.filter((t) => t.status === "draft").length,
      completedCount: termRows.filter((t) => t.status === "completed").length,
    },
    publication,
    reconciliations,
    directory: {
      teachersTotal: teacherRows.length,
      teachersActive: teacherRows.filter((t) => t.status === "active").length,
      teachersUnresolved: teacherRows.filter((t) => t.status === "unresolved").length,
      teachersVacancy: teacherRows.filter((t) => t.status === "vacancy").length,
      roomsTotal: roomRows.length,
      roomsActive: roomRows.filter((r) => r.isActive).length,
      batchesTotal: batchRows.length,
      activeTermPlacements,
      catalogCoursesTotal: courseRows.length,
      activeTermOfferings,
    },
    decisions: summarizeDecisions(decisionRows),
  };
}
