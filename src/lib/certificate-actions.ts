"use server";

/**
 * CERT-01A server actions (D-1–D-8).
 * Every write verifies `manage_certificates` for the resource's department, runs
 * inside one transaction and writes one audit event via `auditedChange`.
 * Student directory lookup additionally requires `manage_students` and excludes
 * private phone numbers and legacy notes.
 */
import { createHash } from "node:crypto";
import { and, asc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, inDatabaseTransaction } from "@/db";
import {
  academicTerms,
  batches,
  certificateFiles,
  certificateReprints,
  certificateTemplates,
  certificateTemplateVersions,
  courseEnrollments,
  courses,
  departments,
  issuedCertificates,
  students,
  teachingGroups,
} from "@/db/schema";
import { auditedChange } from "./auth/audit";
import { actionActor } from "./auth/action-guard";
import type { Actor } from "./auth/policy";
import { conflicted, denied, invalid, stale, succeeded, type ActionResult } from "./action-result";
import {
  CERT_ORIENTATIONS,
  CERT_PAGE_SIZES,
  checkCertificateImage,
  defaultStarterLayout,
  formatSerialNumber,
  validateImageLabel,
  validateIssueInput,
  validateLayout,
  validateShortNote,
  validateTemplateDetails,
  type CertCategory,
  type CertOrientation,
  type CertPageSize,
  type CertificateLayout,
} from "./certificates";
import {
  allocateNextSerialSequence,
  canManageAnyCerts,
  canManageCertsIn,
  canPickCertStudents,
  certDepartments,
  lockCertificateTemplate,
  prefixTakenElsewhere,
  searchIssuedCertificates,
  signatureUsageCounts,
  type IssuedCertificateSummary,
  type RegisterFilter,
} from "./certificate-store";
import { loadActiveInstitutionLogoForCopy } from "./institution-store";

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
const sha256Hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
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

async function readUploadBytes(file: FormDataEntryValue | null): Promise<{ name: string; bytes: Uint8Array } | null> {
  if (!(file instanceof File)) return null;
  const buf = new Uint8Array(await file.arrayBuffer());
  return { name: file.name, bytes: buf };
}

async function cleanupUnreferencedFile(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], fileId: number) {
  const [stillBg] = await tx.select({ id: certificateTemplateVersions.id })
    .from(certificateTemplateVersions).where(eq(certificateTemplateVersions.backgroundFileId, fileId)).limit(1);
  if (stillBg) return;
  await tx.delete(certificateFiles).where(and(eq(certificateFiles.id, fileId), eq(certificateFiles.kind, "background")));
}

// ---------------------------------------------------------------------------
// Signatures & seals (D-4)
// ---------------------------------------------------------------------------

export async function uploadSignatureAction(formData: FormData): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  const departmentId = positiveId(formData.get("departmentId"));
  if (!departmentId || !canManageCertsIn(certDepartments(actor), departmentId)) return forbidden();

  const label = validateImageLabel(String(formData.get("label") ?? ""));
  if (!label) return invalid("Enter a signature label between 2 and 120 characters.", { label: ["Enter 2–120 characters."] });

  const uploaded = await readUploadBytes(formData.get("file"));
  if (!uploaded) return invalid("Choose a PNG or JPEG signature image.", { file: ["Choose an image file."] });
  const checked = checkCertificateImage(uploaded.name, uploaded.bytes, "signature");
  if (!checked.ok) return invalid(checked.message, { file: [checked.message] });

  const [dept] = await db.select({ id: departments.id }).from(departments).where(eq(departments.id, departmentId)).limit(1);
  if (!dept) return invalid("Choose a valid department.");

  const { image } = checked;
  const sha256 = sha256Hex(image.bytes);
  return inTransaction(async () => {
    const id = await auditedChange("certificate.signature_upload", "certificate_file", async (tx) => {
      const [row] = await tx.insert(certificateFiles).values({
        departmentId,
        kind: "signature",
        label,
        fileName: image.fileName,
        contentType: image.contentType,
        byteSize: image.bytes.byteLength,
        widthPx: image.widthPx,
        heightPx: image.heightPx,
        sha256,
        content: image.bytes,
        status: "active",
        uploadedByUserId: actor.id,
      }).returning({ id: certificateFiles.id });
      return {
        result: row.id,
        entityId: row.id,
        detail: { departmentId, label, fileName: image.fileName, contentType: image.contentType, byteSize: image.bytes.byteLength, widthPx: image.widthPx, heightPx: image.heightPx, sha256 },
      };
    });
    refresh();
    return succeeded(`Uploaded signature "${label}".`, { entityId: id });
  });
}

/**
 * SET-01C (D-3): copy the current active Institution Logo into `certificate_files`
 * (kind = "signature") for a department, deduplicated by SHA-256 so existing
 * certificate templates and issued certificates stay immutable.
 */
export async function importInstitutionLogoToCertificatesAction(rawDepartmentId: unknown): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  const departmentId = positiveId(rawDepartmentId);
  if (!departmentId || !canManageCertsIn(certDepartments(actor), departmentId)) return forbidden();

  const [dept] = await db.select({ id: departments.id }).from(departments).where(eq(departments.id, departmentId)).limit(1);
  if (!dept) return invalid("Choose a valid department.");

  const logo = await loadActiveInstitutionLogoForCopy();
  if (!logo) {
    return invalid("No active institution logo is uploaded yet. Upload a logo under Decisions & settings first.");
  }

  return inTransaction(async () => {
    const [existing] = await db.select({ id: certificateFiles.id, label: certificateFiles.label, status: certificateFiles.status })
      .from(certificateFiles)
      .where(and(
        eq(certificateFiles.departmentId, departmentId),
        eq(certificateFiles.kind, "signature"),
        eq(certificateFiles.sha256, logo.sha256),
      ))
      .limit(1);

    if (existing) {
      if (existing.status !== "active") {
        await auditedChange("certificate.signature_restore", "certificate_file", async (tx) => {
          await tx.update(certificateFiles)
            .set({ status: "active", retiredAt: null, retiredByUserId: null })
            .where(eq(certificateFiles.id, existing.id));
          return { result: existing.id, entityId: existing.id, detail: { departmentId, source: "institution_logo", logoAssetId: logo.id } };
        }, actor);
        refresh();
        return succeeded(`Restored existing "${existing.label}" from the institution logo.`, { entityId: existing.id });
      }
      return succeeded(`The current institution logo is already available as "${existing.label}".`, { entityId: existing.id });
    }

    const label = "Institution Logo";
    const id = await auditedChange("certificate.signature_upload", "certificate_file", async (tx) => {
      const [row] = await tx.insert(certificateFiles).values({
        departmentId,
        kind: "signature",
        label,
        fileName: logo.fileName,
        contentType: logo.contentType,
        byteSize: logo.byteSize,
        widthPx: logo.widthPx,
        heightPx: logo.heightPx,
        sha256: logo.sha256,
        content: logo.content,
        status: "active",
        uploadedByUserId: actor.id,
      }).returning({ id: certificateFiles.id });
      return {
        result: row.id,
        entityId: row.id,
        detail: {
          departmentId,
          label,
          source: "institution_logo",
          institutionLogoAssetId: logo.id,
          fileName: logo.fileName,
          contentType: logo.contentType,
          byteSize: logo.byteSize,
          widthPx: logo.widthPx,
          heightPx: logo.heightPx,
          sha256: logo.sha256,
        },
      };
    }, actor);
    refresh();
    return succeeded("Imported the active institution logo into Signatures & stamps.", { entityId: id });
  });
}

export async function setSignatureStatusAction(raw: { id: number; status: "active" | "retired" }): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.id) || (raw.status !== "active" && raw.status !== "retired")) return invalid("Choose a valid signature action.");

  return inTransaction(async () => {
    const [row] = await db.select().from(certificateFiles)
      .where(and(eq(certificateFiles.id, raw.id), eq(certificateFiles.kind, "signature"))).for("update");
    if (!row || !canManageCertsIn(certDepartments(actor), row.departmentId)) return forbidden();
    if (row.status === raw.status) return succeeded(`Signature "${row.label}" is already ${raw.status}.`, { entityId: row.id });

    await auditedChange(
      raw.status === "retired" ? "certificate.signature_retire" : "certificate.signature_restore",
      "certificate_file",
      async (tx) => {
        await tx.update(certificateFiles).set({
          status: raw.status,
          retiredAt: raw.status === "retired" ? new Date() : null,
          retiredByUserId: raw.status === "retired" ? actor.id : null,
        }).where(eq(certificateFiles.id, row.id));
        return { result: row.id, entityId: row.id, before: { status: row.status }, after: { status: raw.status }, detail: { label: row.label } };
      },
    );
    refresh();
    return succeeded(raw.status === "retired"
      ? `Retired "${row.label}". Existing template versions and reprints keep it unchanged.`
      : `Restored "${row.label}" to the active signature picker.`, { entityId: row.id });
  });
}

export async function deleteSignatureAction(raw: { id: number; confirmed: boolean }): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.id)) return stale("That signature no longer exists.", "missing");
  if (!raw.confirmed) return invalid("Confirm before deleting an unused signature.");

  return inTransaction(async () => {
    const [row] = await db.select().from(certificateFiles)
      .where(and(eq(certificateFiles.id, raw.id), eq(certificateFiles.kind, "signature"))).for("update");
    if (!row || !canManageCertsIn(certDepartments(actor), row.departmentId)) return forbidden();

    const usage = await signatureUsageCounts([row.departmentId]);
    if ((usage.get(row.id) ?? 0) > 0) {
      return conflict("Signature in use", "This signature is referenced by a template version and cannot be deleted. Retire it instead.");
    }

    await auditedChange("certificate.signature_delete", "certificate_file", async (tx) => {
      await tx.delete(certificateFiles).where(eq(certificateFiles.id, row.id));
      return { result: row.id, entityId: row.id, detail: { label: row.label, sha256: row.sha256 } };
    });
    refresh();
    return succeeded(`Deleted unused signature "${row.label}".`, { entityId: row.id });
  });
}

// ---------------------------------------------------------------------------
// Templates & immutable versions (D-2, D-3, D-6)
// ---------------------------------------------------------------------------

export async function createTemplateAction(formData: FormData): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  const departmentId = positiveId(formData.get("departmentId"));
  if (!departmentId || !canManageCertsIn(certDepartments(actor), departmentId)) return forbidden();

  const details = validateTemplateDetails({
    name: String(formData.get("name") ?? ""),
    category: String(formData.get("category") ?? ""),
    serialPrefix: String(formData.get("serialPrefix") ?? ""),
    description: String(formData.get("description") ?? ""),
  });
  if (details.errors || !details.values) {
    return invalid("Check the highlighted fields; nothing was created.", details.errors ?? undefined);
  }

  const uploaded = await readUploadBytes(formData.get("background"));
  if (!uploaded) return invalid("Upload a PNG or JPEG certificate background image.", { background: ["Choose a PNG or JPEG image."] });
  const checked = checkCertificateImage(uploaded.name, uploaded.bytes, "background");
  if (!checked.ok) return invalid(checked.message, { background: [checked.message] });

  const pageSizeRaw = String(formData.get("pageSize") ?? "a4").trim();
  const orientationRaw = String(formData.get("orientation") ?? "").trim();
  const pageSize: CertPageSize = (CERT_PAGE_SIZES as readonly string[]).includes(pageSizeRaw) ? (pageSizeRaw as CertPageSize) : "a4";
  const orientation: CertOrientation = (CERT_ORIENTATIONS as readonly string[]).includes(orientationRaw)
    ? (orientationRaw as CertOrientation)
    : checked.image.suggestedOrientation;

  const [dept] = await db.select({ id: departments.id }).from(departments).where(eq(departments.id, departmentId)).limit(1);
  if (!dept) return invalid("Choose a valid department.");

  const { name, category, serialPrefix, description } = details.values;
  const { image } = checked;
  const sha256 = sha256Hex(image.bytes);

  return inTransaction(async () => {
    const [duplicate] = await db.select({ id: certificateTemplates.id })
      .from(certificateTemplates)
      .where(and(eq(certificateTemplates.departmentId, departmentId), eq(sql`lower(${certificateTemplates.name})`, name.toLowerCase())))
      .limit(1);
    if (duplicate) {
      return invalid("A template with this name already exists in the department.", { name: ["Choose a different template name."] });
    }
    if (await prefixTakenElsewhere(departmentId, serialPrefix)) return invalid("Another department already uses this serial prefix.", { serialPrefix: ["Choose a prefix that no other department uses."] });

    const created = await auditedChange("certificate.template_create", "certificate_template", async (tx) => {
      const [bg] = await tx.insert(certificateFiles).values({
        departmentId,
        kind: "background",
        label: `${name} — v1 background`.slice(0, 120),
        fileName: image.fileName,
        contentType: image.contentType,
        byteSize: image.bytes.byteLength,
        widthPx: image.widthPx,
        heightPx: image.heightPx,
        sha256,
        content: image.bytes,
        status: "active",
        uploadedByUserId: actor.id,
      }).returning({ id: certificateFiles.id });

      const [tpl] = await tx.insert(certificateTemplates).values({
        departmentId,
        name,
        category,
        serialPrefix,
        description,
        status: "active",
        createdByUserId: actor.id,
      }).returning({ id: certificateTemplates.id });

      const [ver] = await tx.insert(certificateTemplateVersions).values({
        templateId: tpl.id,
        versionNumber: 1,
        status: "draft",
        pageSize,
        orientation,
        backgroundFileId: bg.id,
        layout: defaultStarterLayout(),
        createdByUserId: actor.id,
      }).returning({ id: certificateTemplateVersions.id });

      return {
        result: { templateId: tpl.id, versionId: ver.id },
        entityId: tpl.id,
        detail: { departmentId, name, category, serialPrefix, versionId: ver.id, pageSize, orientation, backgroundSha256: sha256 },
      };
    });

    refresh();
    return succeeded(`Created template "${name}" (Draft v1). Open the designer to position fields and activate it.`, { entityId: created.templateId });
  });
}

export async function editTemplateDetailsAction(raw: {
  id: number;
  expectedUpdatedAt: string;
  name: string;
  category: string;
  serialPrefix: string;
  description?: string | null;
}): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.id)) return stale("That template no longer exists.", "missing");

  const details = validateTemplateDetails({
    name: String(raw.name ?? ""),
    category: String(raw.category ?? ""),
    serialPrefix: String(raw.serialPrefix ?? ""),
    description: raw.description ?? "",
  });
  if (details.errors || !details.values) {
    return invalid("Check the highlighted fields; nothing was saved.", details.errors ?? undefined);
  }
  const { name, category, serialPrefix, description } = details.values;

  return inTransaction(async () => {
    await lockCertificateTemplate(raw.id);
    const [current] = await db.select().from(certificateTemplates).where(eq(certificateTemplates.id, raw.id)).limit(1);
    if (!current) return stale("That template no longer exists.", "missing");
    if (!canManageCertsIn(certDepartments(actor), current.departmentId)) return forbidden();
    if (raw.expectedUpdatedAt !== current.updatedAt.toISOString()) {
      return stale("This template changed since you opened it. Reload to see the latest details.");
    }
    const [dup] = await db.select({ id: certificateTemplates.id })
      .from(certificateTemplates)
      .where(and(
        eq(certificateTemplates.departmentId, current.departmentId),
        eq(sql`lower(${certificateTemplates.name})`, name.toLowerCase()),
        sql`${certificateTemplates.id} <> ${current.id}`,
      ))
      .limit(1);
    if (dup) return invalid("Another template in this department already uses that name.", { name: ["Choose a different name."] });
    if (serialPrefix !== current.serialPrefix && await prefixTakenElsewhere(current.departmentId, serialPrefix)) return invalid("Another department already uses this serial prefix.", { serialPrefix: ["Choose a prefix that no other department uses."] });

    await auditedChange("certificate.template_update", "certificate_template", async (tx) => {
      await tx.update(certificateTemplates).set({
        name,
        category,
        serialPrefix,
        description,
        updatedAt: new Date(),
      }).where(eq(certificateTemplates.id, current.id));
      return {
        result: current.id,
        entityId: current.id,
        before: { name: current.name, category: current.category, serialPrefix: current.serialPrefix, description: current.description },
        after: { name, category, serialPrefix, description },
      };
    });
    refresh();
    return succeeded(`Saved details for "${name}".`, { entityId: current.id });
  });
}

export async function setTemplateArchiveAction(raw: { id: number; expectedUpdatedAt: string; archive: boolean }): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.id)) return stale("That template no longer exists.", "missing");

  return inTransaction(async () => {
    await lockCertificateTemplate(raw.id);
    const [current] = await db.select().from(certificateTemplates).where(eq(certificateTemplates.id, raw.id)).limit(1);
    if (!current) return stale("That template no longer exists.", "missing");
    if (!canManageCertsIn(certDepartments(actor), current.departmentId)) return forbidden();
    if (raw.expectedUpdatedAt !== current.updatedAt.toISOString()) {
      return stale("This template changed since you opened it. Reload before continuing.");
    }
    const nextStatus = raw.archive ? "archived" : "active";
    if (current.status === nextStatus) return succeeded(`Template "${current.name}" is already ${nextStatus}.`, { entityId: current.id });

    await auditedChange(raw.archive ? "certificate.template_archive" : "certificate.template_reactivate", "certificate_template", async (tx) => {
      const now = new Date();
      await tx.update(certificateTemplates).set({
        status: nextStatus,
        archivedAt: raw.archive ? now : null,
        archivedByUserId: raw.archive ? actor.id : null,
        updatedAt: now,
      }).where(eq(certificateTemplates.id, current.id));
      return { result: current.id, entityId: current.id, before: { status: current.status }, after: { status: nextStatus } };
    });
    refresh();
    return succeeded(raw.archive
      ? `Archived "${current.name}". Existing certificates stay readable and reprintable.`
      : `Reactivated "${current.name}".`, { entityId: current.id });
  });
}

export async function deleteTemplateAction(raw: { id: number; confirmed: boolean }): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.id)) return stale("That template no longer exists.", "missing");
  if (!raw.confirmed) return invalid("Confirm before deleting this draft template.");

  return inTransaction(async () => {
    await lockCertificateTemplate(raw.id);
    const [current] = await db.select().from(certificateTemplates).where(eq(certificateTemplates.id, raw.id)).limit(1);
    if (!current) return stale("That template no longer exists.", "missing");
    if (!canManageCertsIn(certDepartments(actor), current.departmentId)) return forbidden();

    const [issued] = await db.select({ id: issuedCertificates.id })
      .from(issuedCertificates).where(eq(issuedCertificates.templateId, current.id)).limit(1);
    if (issued) return conflict("Template has issued certificates", "Templates with issued certificates cannot be deleted. Archive this template instead.");

    const versions = await db.select().from(certificateTemplateVersions)
      .where(eq(certificateTemplateVersions.templateId, current.id));
    if (versions.some((v) => v.status !== "draft")) {
      return conflict("Template already activated", "Once a template version has been activated, it is preserved permanently. Archive this template instead.");
    }

    const bgIds = [...new Set(versions.map((v) => v.backgroundFileId))];
    await auditedChange("certificate.template_delete", "certificate_template", async (tx) => {
      await tx.delete(certificateTemplateVersions).where(eq(certificateTemplateVersions.templateId, current.id));
      await tx.delete(certificateTemplates).where(eq(certificateTemplates.id, current.id));
      for (const bgId of bgIds) await cleanupUnreferencedFile(tx, bgId);
      return { result: current.id, entityId: current.id, detail: { name: current.name, serialPrefix: current.serialPrefix } };
    });
    refresh();
    return succeeded(`Deleted draft template "${current.name}".`, { entityId: current.id });
  });
}

export async function createDraftVersionAction(raw: { templateId: number; changeNote?: string | null }): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.templateId)) return stale("That template no longer exists.", "missing");
  const note = validateShortNote(raw.changeNote, 0, 300);
  if (!note.ok) return invalid(note.message, { changeNote: [note.message] });

  return inTransaction(async () => {
    await lockCertificateTemplate(raw.templateId);
    const [tpl] = await db.select().from(certificateTemplates).where(eq(certificateTemplates.id, raw.templateId)).limit(1);
    if (!tpl) return stale("That template no longer exists.", "missing");
    if (!canManageCertsIn(certDepartments(actor), tpl.departmentId)) return forbidden();

    const versions = await db.select().from(certificateTemplateVersions)
      .where(eq(certificateTemplateVersions.templateId, tpl.id));
    const existingDraft = versions.find((v) => v.status === "draft");
    if (existingDraft) {
      return conflict("Draft already open", `Draft v${existingDraft.versionNumber} is already open. Edit or discard it before starting another draft.`);
    }
    const source = versions.find((v) => v.status === "active")
      ?? [...versions].sort((a, b) => b.versionNumber - a.versionNumber)[0];
    if (!source) return stale("No base version was found to clone.");

    const nextNumber = Math.max(...versions.map((v) => v.versionNumber)) + 1;
    const versionId = await auditedChange("certificate.version_create", "certificate_template", async (tx) => {
      const [inserted] = await tx.insert(certificateTemplateVersions).values({
        templateId: tpl.id,
        versionNumber: nextNumber,
        status: "draft",
        pageSize: source.pageSize,
        orientation: source.orientation,
        backgroundFileId: source.backgroundFileId, // Shared reference; zero byte duplication
        layout: source.layout,
        changeNote: note.value,
        createdByUserId: actor.id,
      }).returning({ id: certificateTemplateVersions.id });
      await tx.update(certificateTemplates).set({ updatedAt: new Date() }).where(eq(certificateTemplates.id, tpl.id));
      return {
        result: inserted.id,
        entityId: tpl.id,
        detail: { versionId: inserted.id, versionNumber: nextNumber, clonedFromVersion: source.versionNumber, changeNote: note.value },
      };
    });
    refresh();
    return succeeded(`Created Draft v${nextNumber} cloned from v${source.versionNumber}.`, { entityId: versionId });
  });
}

export async function saveDraftVersionAction(raw: {
  versionId: number;
  expectedUpdatedAt: string;
  pageSize: string;
  orientation: string;
  changeNote?: string | null;
  layout: unknown;
}): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.versionId)) return stale("That draft version no longer exists.", "missing");

  if (!(CERT_PAGE_SIZES as readonly string[]).includes(raw.pageSize)) return invalid("Choose A4 or Letter page size.");
  if (!(CERT_ORIENTATIONS as readonly string[]).includes(raw.orientation)) return invalid("Choose landscape or portrait orientation.");
  const note = validateShortNote(raw.changeNote, 0, 300);
  if (!note.ok) return invalid(note.message);

  return inTransaction(async () => {
    const [ver] = await db.select().from(certificateTemplateVersions)
      .where(eq(certificateTemplateVersions.id, raw.versionId)).limit(1);
    if (!ver) return stale("That draft version no longer exists.", "missing");

    await lockCertificateTemplate(ver.templateId);
    const [tpl] = await db.select().from(certificateTemplates).where(eq(certificateTemplates.id, ver.templateId)).limit(1);
    if (!tpl || !canManageCertsIn(certDepartments(actor), tpl.departmentId)) return forbidden();

    const [freshVer] = await db.select().from(certificateTemplateVersions).where(eq(certificateTemplateVersions.id, ver.id)).limit(1);
    if (!freshVer) return stale("That draft version was discarded.", "missing");
    if (freshVer.status !== "draft") return stale(`Version v${freshVer.versionNumber} is already ${freshVer.status} and cannot be edited.`);
    if (raw.expectedUpdatedAt !== freshVer.updatedAt.toISOString()) {
      return stale("This draft changed since you opened the designer. Reload to avoid overwriting newer edits.");
    }

    // Allowed signatures: active signatures of this department plus any already placed on this draft (e.g. cloned from v1).
    const existingIds = new Set(((freshVer.layout as CertificateLayout | null)?.overlays ?? []).map((o) => o.fileId));
    const deptSigs = await db.select({ id: certificateFiles.id, status: certificateFiles.status })
      .from(certificateFiles)
      .where(and(eq(certificateFiles.departmentId, tpl.departmentId), eq(certificateFiles.kind, "signature")));
    const allowedSigIds = new Set(deptSigs.filter((s) => s.status === "active" || existingIds.has(s.id)).map((s) => s.id));

    const checkedLayout = validateLayout(raw.layout, allowedSigIds);
    if (!checkedLayout.ok) return invalid(checkedLayout.message);

    const updatedAt = new Date();
    await auditedChange("certificate.version_save", "certificate_template", async (tx) => {
      await tx.update(certificateTemplateVersions).set({
        pageSize: raw.pageSize,
        orientation: raw.orientation,
        changeNote: note.value,
        layout: checkedLayout.layout,
        updatedAt,
      }).where(eq(certificateTemplateVersions.id, freshVer.id));
      await tx.update(certificateTemplates).set({ updatedAt }).where(eq(certificateTemplates.id, tpl.id));
      return {
        result: freshVer.id,
        entityId: tpl.id,
        detail: {
          versionId: freshVer.id,
          versionNumber: freshVer.versionNumber,
          pageSize: raw.pageSize,
          orientation: raw.orientation,
          fieldCount: checkedLayout.layout.fields.length,
          overlayCount: checkedLayout.layout.overlays.length,
        },
      };
    });
    refresh();
    return succeeded(`Saved Draft v${freshVer.versionNumber}.`, { entityId: freshVer.id });
  });
}

export async function replaceDraftBackgroundAction(formData: FormData): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  const versionId = positiveId(formData.get("versionId"));
  const expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "");
  if (!versionId) return stale("That draft version no longer exists.", "missing");

  const uploaded = await readUploadBytes(formData.get("background"));
  if (!uploaded) return invalid("Choose a PNG or JPEG background image.", { background: ["Choose an image file."] });
  const checked = checkCertificateImage(uploaded.name, uploaded.bytes, "background");
  if (!checked.ok) return invalid(checked.message, { background: [checked.message] });

  const { image } = checked;
  const sha256 = sha256Hex(image.bytes);

  return inTransaction(async () => {
    const [ver] = await db.select().from(certificateTemplateVersions).where(eq(certificateTemplateVersions.id, versionId)).limit(1);
    if (!ver) return stale("That draft version no longer exists.", "missing");
    await lockCertificateTemplate(ver.templateId);
    const [tpl] = await db.select().from(certificateTemplates).where(eq(certificateTemplates.id, ver.templateId)).limit(1);
    if (!tpl || !canManageCertsIn(certDepartments(actor), tpl.departmentId)) return forbidden();

    const [fresh] = await db.select().from(certificateTemplateVersions).where(eq(certificateTemplateVersions.id, versionId)).limit(1);
    if (!fresh) return stale("That draft version was discarded.", "missing");
    if (fresh.status !== "draft") return stale(`Version v${fresh.versionNumber} is already ${fresh.status} and cannot be edited.`);
    if (expectedUpdatedAt !== fresh.updatedAt.toISOString()) {
      return stale("This draft changed since you opened the designer. Reload before replacing the background.");
    }

    const oldBgId = fresh.backgroundFileId;
    await auditedChange("certificate.version_background", "certificate_template", async (tx) => {
      const [bg] = await tx.insert(certificateFiles).values({
        departmentId: tpl.departmentId,
        kind: "background",
        label: `${tpl.name} — v${fresh.versionNumber} background`.slice(0, 120),
        fileName: image.fileName,
        contentType: image.contentType,
        byteSize: image.bytes.byteLength,
        widthPx: image.widthPx,
        heightPx: image.heightPx,
        sha256,
        content: image.bytes,
        status: "active",
        uploadedByUserId: actor.id,
      }).returning({ id: certificateFiles.id });

      const now = new Date();
      await tx.update(certificateTemplateVersions).set({ backgroundFileId: bg.id, updatedAt: now })
        .where(eq(certificateTemplateVersions.id, fresh.id));
      await tx.update(certificateTemplates).set({ updatedAt: now }).where(eq(certificateTemplates.id, tpl.id));
      await cleanupUnreferencedFile(tx, oldBgId);

      return {
        result: bg.id,
        entityId: tpl.id,
        detail: { versionId: fresh.id, versionNumber: fresh.versionNumber, fileName: image.fileName, widthPx: image.widthPx, heightPx: image.heightPx, sha256 },
      };
    });
    refresh();
    return succeeded(`Replaced background on Draft v${fresh.versionNumber} (${image.widthPx} × ${image.heightPx} px).`, { entityId: fresh.id });
  });
}

export async function activateVersionAction(raw: { versionId: number; expectedUpdatedAt: string }): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.versionId)) return stale("That draft version no longer exists.", "missing");

  return inTransaction(async () => {
    const [ver] = await db.select().from(certificateTemplateVersions).where(eq(certificateTemplateVersions.id, raw.versionId)).limit(1);
    if (!ver) return stale("That draft version no longer exists.", "missing");
    await lockCertificateTemplate(ver.templateId);
    const [tpl] = await db.select().from(certificateTemplates).where(eq(certificateTemplates.id, ver.templateId)).limit(1);
    if (!tpl || !canManageCertsIn(certDepartments(actor), tpl.departmentId)) return forbidden();

    const [fresh] = await db.select().from(certificateTemplateVersions).where(eq(certificateTemplateVersions.id, raw.versionId)).limit(1);
    if (!fresh) return stale("That draft version was discarded.", "missing");
    if (fresh.status !== "draft") return stale(`Version v${fresh.versionNumber} is already ${fresh.status}.`);
    if (raw.expectedUpdatedAt !== fresh.updatedAt.toISOString()) {
      return stale("This draft changed since you opened it. Save or reload before activating.");
    }

    const layout = fresh.layout as CertificateLayout;
    if (!layout?.fields?.length) {
      return invalid("Place at least one field on the certificate before activating this version.");
    }

    await auditedChange("certificate.version_activate", "certificate_template", async (tx) => {
      const now = new Date();
      const [prevActive] = await tx.select({ id: certificateTemplateVersions.id, versionNumber: certificateTemplateVersions.versionNumber })
        .from(certificateTemplateVersions)
        .where(and(eq(certificateTemplateVersions.templateId, tpl.id), eq(certificateTemplateVersions.status, "active")))
        .limit(1);

      if (prevActive) {
        await tx.update(certificateTemplateVersions)
          .set({ status: "superseded", supersededAt: now, updatedAt: now })
          .where(eq(certificateTemplateVersions.id, prevActive.id));
      }

      await tx.update(certificateTemplateVersions)
        .set({ status: "active", activatedByUserId: actor.id, activatedAt: now, updatedAt: now })
        .where(eq(certificateTemplateVersions.id, fresh.id));
      await tx.update(certificateTemplates).set({ updatedAt: now }).where(eq(certificateTemplates.id, tpl.id));

      return {
        result: fresh.id,
        entityId: tpl.id,
        detail: { versionId: fresh.id, versionNumber: fresh.versionNumber, supersededVersion: prevActive?.versionNumber ?? null },
      };
    });
    refresh();
    return succeeded(`Activated v${fresh.versionNumber} for "${tpl.name}". It is now frozen and ready to issue certificates.`, { entityId: fresh.id });
  });
}

export async function discardDraftVersionAction(raw: { versionId: number; confirmed: boolean }): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.versionId)) return stale("That draft version no longer exists.", "missing");
  if (!raw.confirmed) return invalid("Confirm before discarding this draft version.");

  return inTransaction(async () => {
    const [ver] = await db.select().from(certificateTemplateVersions).where(eq(certificateTemplateVersions.id, raw.versionId)).limit(1);
    if (!ver) return stale("That draft version no longer exists.", "missing");
    await lockCertificateTemplate(ver.templateId);
    const [tpl] = await db.select().from(certificateTemplates).where(eq(certificateTemplates.id, ver.templateId)).limit(1);
    if (!tpl || !canManageCertsIn(certDepartments(actor), tpl.departmentId)) return forbidden();

    const versions = await db.select().from(certificateTemplateVersions).where(eq(certificateTemplateVersions.templateId, tpl.id));
    const fresh = versions.find((v) => v.id === raw.versionId);
    if (!fresh) return stale("That draft version was already discarded.", "missing");
    if (fresh.status !== "draft") return conflict("Version is frozen", "Only a draft version can be discarded.");
    if (versions.length <= 1) return conflict("Only version", "This is the only version of the template. Delete the draft template instead.");

    await auditedChange("certificate.version_discard", "certificate_template", async (tx) => {
      await tx.delete(certificateTemplateVersions).where(eq(certificateTemplateVersions.id, fresh.id));
      await cleanupUnreferencedFile(tx, fresh.backgroundFileId);
      await tx.update(certificateTemplates).set({ updatedAt: new Date() }).where(eq(certificateTemplates.id, tpl.id));
      return { result: fresh.id, entityId: tpl.id, detail: { versionId: fresh.id, versionNumber: fresh.versionNumber } };
    });
    refresh();
    return succeeded(`Discarded Draft v${fresh.versionNumber}.`, { entityId: tpl.id });
  });
}

// ---------------------------------------------------------------------------
// Gated student-directory prefill (requires manage_certificates + manage_students)
// ---------------------------------------------------------------------------

export interface CertificateStudentChoice {
  id: number;
  studentCode: string;
  fullName: string;
  batchLabel: string | null;
  department: string | null;
  courses: string[];
}

export async function searchCertificateStudentsAction(raw: { query: string }): Promise<ActionResult & { students?: CertificateStudentChoice[] }> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!canManageAnyCerts(certDepartments(actor)) || !canPickCertStudents(actor)) {
    return forbidden("Searching the student directory requires student-directory permission.");
  }

  const query = String(raw?.query ?? "").trim().slice(0, 120);
  if (!query) return { ...succeeded("Enter a student name or ID."), students: [] };
  const literal = query.replace(/[\\%_]/g, "\\$&");

  // Explicitly select only non-private identity fields — never phone or legacy notes (STU-01A D-1).
  const rows = await db.select({
    id: students.id,
    studentCode: students.studentCode,
    fullName: students.fullName,
    homeDepartmentLabel: students.homeDepartmentLabel,
    departmentCode: departments.code,
    batchStream: batches.stream,
    batchLabel: batches.label,
  })
    .from(students)
    .leftJoin(batches, eq(batches.id, students.homeBatchId))
    .leftJoin(departments, eq(departments.id, students.homeDepartmentId))
    .where(and(
      eq(students.status, "active"),
      or(ilike(students.fullName, `%${literal}%`), ilike(students.studentCode, `%${literal}%`)),
    ))
    .orderBy(asc(students.fullName), asc(students.studentCode))
    .limit(15);

  if (!rows.length) return { ...succeeded("No matching active students."), students: [] };

  const [activeTerm] = await db.select({ id: academicTerms.id }).from(academicTerms).where(eq(academicTerms.status, "active")).limit(1);
  const courseMap = new Map<number, string[]>();
  if (activeTerm) {
    const enrolled = await db.select({
      studentId: courseEnrollments.studentId,
      code: courses.code,
      title: courses.title,
    })
      .from(courseEnrollments)
      .innerJoin(teachingGroups, and(eq(teachingGroups.id, courseEnrollments.teachingGroupId), eq(teachingGroups.termId, courseEnrollments.termId)))
      .innerJoin(courses, eq(courses.id, teachingGroups.courseId))
      .where(and(
        eq(courseEnrollments.termId, activeTerm.id),
        eq(courseEnrollments.status, "active"),
        inArray(courseEnrollments.studentId, rows.map((r) => r.id)),
      ))
      .orderBy(asc(courses.code));

    for (const e of enrolled) {
      const list = courseMap.get(e.studentId) ?? [];
      list.push(`${e.code} · ${e.title}`);
      courseMap.set(e.studentId, list);
    }
  }

  return {
    ...succeeded(`Found ${rows.length} ${rows.length === 1 ? "student" : "students"}.`),
    students: rows.map((r) => ({
      id: r.id,
      studentCode: r.studentCode,
      fullName: r.fullName,
      batchLabel: r.batchLabel ? `${r.batchStream === "HSC" ? "HSC" : "DIP"}-${r.batchLabel}` : null,
      department: r.departmentCode ?? r.homeDepartmentLabel ?? null,
      courses: courseMap.get(r.id) ?? [],
    })),
  };
}

// ---------------------------------------------------------------------------
// Issue, Reprint, Void & Register search (D-5, D-6, D-7)
// ---------------------------------------------------------------------------

export async function issueCertificateAction(raw: {
  templateId: number;
  expectedVersionId: number;
  recipientName: string;
  recipientCode?: string | null;
  studentId?: number | null;
  termId?: number | null;
  issueDate: string;
  values: Record<string, string | undefined>;
  replacesCertificateId?: number | null;
}): Promise<ActionResult & { serialNumber?: string }> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.templateId) || !validId(raw?.expectedVersionId)) {
    return invalid("Choose an active certificate template.");
  }

  const studentId = raw.studentId == null ? null : positiveId(raw.studentId);
  if (raw.studentId != null && !studentId) return invalid("Invalid student reference.");
  if (studentId != null && !canPickCertStudents(actor)) {
    return forbidden("Linking a portal student record requires student-directory permission.");
  }

  const termId = raw.termId == null ? null : positiveId(raw.termId);
  const replacesId = raw.replacesCertificateId == null ? null : positiveId(raw.replacesCertificateId);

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
      return stale(`"${tpl.name}" was updated to v${activeVer.versionNumber} while you were preparing this certificate. Reload to review v${activeVer.versionNumber} before issuing.`);
    }

    const layout = activeVer.layout as CertificateLayout;
    const checked = validateIssueInput({
      layout,
      recipientName: String(raw.recipientName ?? ""),
      recipientCode: raw.recipientCode ?? null,
      issueDate: String(raw.issueDate ?? ""),
      values: raw.values ?? {},
    });
    if (!checked.ok) {
      return invalid("Check the highlighted fields; no certificate or serial number was created.", checked.errors);
    }

    if (studentId != null) {
      const [stu] = await db.select({ id: students.id }).from(students).where(eq(students.id, studentId)).limit(1);
      if (!stu) return invalid("The selected student record no longer exists.");
    }
    if (termId != null) {
      const [term] = await db.select({ id: academicTerms.id }).from(academicTerms).where(eq(academicTerms.id, termId)).limit(1);
      if (!term) return invalid("Choose a valid academic term.");
    }
    if (replacesId != null) {
      const [oldCert] = await db.select({ id: issuedCertificates.id, departmentId: issuedCertificates.departmentId, status: issuedCertificates.status })
        .from(issuedCertificates).where(eq(issuedCertificates.id, replacesId)).limit(1);
      if (!oldCert || oldCert.departmentId !== tpl.departmentId) return forbidden("Cannot link to a certificate outside this department.");
      if (oldCert.status !== "voided") return conflict("Not voided", "Only a voided certificate can be reissued as a replacement.");
    }

    const { resolved } = checked;
    const issued = await auditedChange("certificate.issue", "issued_certificate", async (tx) => {
      const seq = await allocateNextSerialSequence(tx, tpl.departmentId, tpl.serialPrefix, resolved.issueYear);
      const serialNumber = formatSerialNumber(tpl.serialPrefix, resolved.issueYear, seq);
      const frozenValues: Record<string, string> = { ...resolved.fieldValues, serial_number: serialNumber };

      const [row] = await tx.insert(issuedCertificates).values({
        departmentId: tpl.departmentId,
        templateId: tpl.id,
        templateVersionId: activeVer.id,
        serialNumber,
        recipientName: resolved.recipientName,
        recipientCode: resolved.recipientCode,
        studentId,
        termId,
        issueDate: resolved.issueDate,
        fieldValues: frozenValues,
        status: "issued",
        issuedByUserId: actor.id,
        replacesCertificateId: replacesId,
      }).returning({ id: issuedCertificates.id });

      return {
        result: { id: row.id, serialNumber },
        entityId: row.id,
        detail: {
          serialNumber,
          departmentId: tpl.departmentId,
          templateId: tpl.id,
          templateVersionId: activeVer.id,
          versionNumber: activeVer.versionNumber,
          issueDate: resolved.issueDate,
          studentId,
          termId,
          replacesCertificateId: replacesId,
        },
      };
    });

    refresh();
    return {
      ...succeeded(`Issued certificate ${issued.serialNumber}.`, { entityId: issued.id }),
      serialNumber: issued.serialNumber,
    };
  });
}

export async function recordReprintAction(raw: { certificateId: number; note?: string | null }): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.certificateId)) return stale("That certificate does not exist.", "missing");

  const note = validateShortNote(raw.note, 0, 300);
  if (!note.ok) return invalid(note.message, { note: [note.message] });

  return inTransaction(async () => {
    const [cert] = await db.select().from(issuedCertificates)
      .where(eq(issuedCertificates.id, raw.certificateId)).for("update");
    if (!cert || !canManageCertsIn(certDepartments(actor), cert.departmentId)) return forbidden();
    if (cert.status === "voided") {
      return conflict("Certificate voided", "Voided certificates cannot be reprinted. Use Reissue as new to issue a replacement.");
    }

    await auditedChange("certificate.reprint", "issued_certificate", async (tx) => {
      const [rep] = await tx.insert(certificateReprints).values({
        certificateId: cert.id,
        reprintedByUserId: actor.id,
        note: note.value,
      }).returning({ id: certificateReprints.id });
      return {
        result: rep.id,
        entityId: cert.id,
        detail: { reprintId: rep.id, serialNumber: cert.serialNumber, note: note.value },
      };
    });

    refresh();
    return succeeded(`Reprint recorded for ${cert.serialNumber}.`, { entityId: cert.id });
  });
}

export async function voidCertificateAction(raw: { certificateId: number; reason: string; confirmed: boolean }): Promise<ActionResult> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  if (!validId(raw?.certificateId)) return stale("That certificate does not exist.", "missing");
  if (!raw.confirmed) return invalid("Confirm before voiding this certificate.");

  const reason = validateShortNote(raw.reason, 3, 300);
  if (!reason.ok || !reason.value) return invalid("Enter a void reason (3–300 characters).", { reason: ["Enter 3–300 characters."] });

  return inTransaction(async () => {
    const [cert] = await db.select().from(issuedCertificates)
      .where(eq(issuedCertificates.id, raw.certificateId)).for("update");
    if (!cert || !canManageCertsIn(certDepartments(actor), cert.departmentId)) return forbidden();
    if (cert.status === "voided") return stale("This certificate is already voided.");

    await auditedChange("certificate.void", "issued_certificate", async (tx) => {
      await tx.update(issuedCertificates).set({
        status: "voided",
        voidedByUserId: actor.id,
        voidedAt: new Date(),
        voidReason: reason.value,
      }).where(eq(issuedCertificates.id, cert.id));
      return {
        result: cert.id,
        entityId: cert.id,
        before: { status: "issued" },
        after: { status: "voided" },
        detail: { serialNumber: cert.serialNumber, voidReason: reason.value },
      };
    });

    refresh();
    return succeeded(`Voided ${cert.serialNumber}. Its serial number is permanently retired.`, { entityId: cert.id });
  });
}

export async function searchRegisterAction(raw: {
  query?: string;
  templateId?: string | number | null;
  bulkRunId?: string | number | null;
  category?: string | null;
  status?: string | null;
  fromDate?: string | null;
  toDate?: string | null;
  page?: number;
}): Promise<ActionResult & { rows?: IssuedCertificateSummary[]; total?: number; more?: boolean; page?: number }> {
  const actor = await signedIn();
  if (isResult(actor)) return actor;
  const depts = certDepartments(actor);
  if (!canManageAnyCerts(depts)) return forbidden();

  const filter: RegisterFilter = {
    query: String(raw?.query ?? ""),
    templateId: positiveId(raw?.templateId),
    bulkRunId: positiveId(raw?.bulkRunId),
    category: raw?.category && ["participation", "completion", "appreciation", "achievement", "academic", "other"].includes(raw.category)
      ? (raw.category as CertCategory)
      : null,
    status: raw?.status === "issued" || raw?.status === "voided" ? raw.status : "all",
    fromDate: raw?.fromDate || null,
    toDate: raw?.toDate || null,
    page: typeof raw?.page === "number" && raw.page >= 1 ? raw.page : 1,
    pageSize: 25,
  };
  const result = await searchIssuedCertificates(depts, filter);
  return { ...succeeded("Issue register updated."), ...result };
}
