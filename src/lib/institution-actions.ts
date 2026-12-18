"use server";

/**
 * SET-01C (#14) — Audited Server Actions for Institution Profile & Logo (D-1, D-2, D-6).
 * Strictly requires global `manage_institution_profile` (`system_administrator`, departmentId == null).
 */
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, inDatabaseTransaction } from "@/db";
import { institutionLogoAssets, institutionProfile } from "@/db/schema";
import { actionActor } from "./auth/action-guard";
import { auditedChange } from "./auth/audit";
import { invalid, stale, succeeded, type ActionResult } from "./action-result";
import {
  checkInstitutionLogo,
  parseExpectedRevision,
  parseOptionalReason,
  profileHasChanges,
  validateInstitutionProfileInput,
  type InstitutionProfileInput,
} from "./institution-profile";
import { lockInstitutionProfile } from "./institution-store";

const refresh = () => revalidatePath("/", "layout");
const PROFILE_STALE = "The institution profile was updated by someone else. Refresh to review the latest values before saving.";
const sha256Hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const inTransaction = <T>(work: () => Promise<T>) => db.transaction((tx) => inDatabaseTransaction(tx, work));

export async function updateInstitutionProfileAction(input: InstitutionProfileInput): Promise<ActionResult> {
  const actor = await actionActor("manage_institution_profile");
  if ("ok" in actor) return actor;

  const parsed = validateInstitutionProfileInput(input ?? ({} as InstitutionProfileInput));
  if (!parsed.ok) {
    return invalid(parsed.errors.form?.[0] ?? "Check the highlighted institution profile fields.", parsed.errors);
  }
  const next = parsed.value;

  const outcome = await inTransaction(async () => {
    await lockInstitutionProfile();
    const [current] = await db.select().from(institutionProfile).where(eq(institutionProfile.id, 1)).for("update");
    if (!current) return stale("Institution profile is unavailable. Apply migrations and refresh.", "missing");
    if (current.revision !== next.expectedRevision) return stale(PROFILE_STALE);

    if (!profileHasChanges({
      universityName: current.universityName,
      departmentName: current.departmentName,
      departmentShortName: current.departmentShortName,
      programmeName: current.programmeName,
      campusLocation: current.campusLocation,
      acronym: current.acronym,
      acronymConfirmed: current.acronymConfirmed,
      portalTitle: current.portalTitle,
    }, next)) {
      return succeeded("No changes to save.", { entityId: 1 });
    }

    const before = {
      universityName: current.universityName,
      departmentName: current.departmentName,
      departmentShortName: current.departmentShortName,
      programmeName: current.programmeName,
      campusLocation: current.campusLocation,
      acronym: current.acronym,
      acronymConfirmed: current.acronymConfirmed,
      portalTitle: current.portalTitle,
      revision: current.revision,
    };

    const changedFields = (Object.keys(before) as Array<keyof typeof before>).filter((k) => {
      if (k === "revision") return false;
      return before[k] !== next[k];
    });

    const newRevision = current.revision + 1;
    await auditedChange("institution_profile.update", "institution_profile", async (auditTx) => {
      const [updated] = await auditTx.update(institutionProfile).set({
        universityName: next.universityName,
        departmentName: next.departmentName,
        departmentShortName: next.departmentShortName,
        programmeName: next.programmeName,
        campusLocation: next.campusLocation,
        acronym: next.acronym,
        acronymConfirmed: next.acronymConfirmed,
        portalTitle: next.portalTitle,
        revision: newRevision,
        updatedByUserId: actor.id,
        updatedAt: new Date(),
      }).where(eq(institutionProfile.id, 1)).returning();
      return {
        result: updated.revision,
        entityId: 1,
        before,
        after: {
          universityName: updated.universityName,
          departmentName: updated.departmentName,
          departmentShortName: updated.departmentShortName,
          programmeName: updated.programmeName,
          campusLocation: updated.campusLocation,
          acronym: updated.acronym,
          acronymConfirmed: updated.acronymConfirmed,
          portalTitle: updated.portalTitle,
          revision: updated.revision,
        },
        detail: { changedFields, reason: next.changeReason },
      };
    }, actor);

    return succeeded("Institution profile saved. Working drafts and live headers now use the updated details.", { entityId: 1 });
  });

  if (outcome.ok) refresh();
  return outcome;
}

export async function uploadInstitutionLogoAction(formData: FormData): Promise<ActionResult> {
  const actor = await actionActor("manage_institution_profile");
  if ("ok" in actor) return actor;
  if (!(formData instanceof FormData)) return invalid("Submit a valid logo upload form.");

  const expectedRevision = parseExpectedRevision(formData.get("expectedRevision"));
  if (expectedRevision == null) return invalid("Refresh the page and try again (missing profile revision).");

  const reason = parseOptionalReason(formData.get("reason"));
  if (!reason.ok) return invalid(reason.message, { reason: [reason.message] });

  const file = formData.get("logo");
  if (!(file instanceof File)) return invalid("Choose a PNG or JPEG logo image.", { logo: ["Choose a PNG or JPEG image file."] });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const checked = checkInstitutionLogo(file.name, bytes);
  if (!checked.ok) return invalid(checked.message, { logo: [checked.message] });

  const { image } = checked;
  const sha256 = sha256Hex(image.bytes);

  const outcome = await inTransaction(async () => {
    await lockInstitutionProfile();
    const [current] = await db.select().from(institutionProfile).where(eq(institutionProfile.id, 1)).for("update");
    if (!current) return stale("Institution profile is unavailable. Apply migrations and refresh.", "missing");
    if (current.revision !== expectedRevision) return stale(PROFILE_STALE);

    const newRevision = current.revision + 1;
    const now = new Date();

    const assetId = await auditedChange("institution_profile.logo_upload", "institution_profile", async (auditTx) => {
      if (current.logoFileId != null) {
        await auditTx.update(institutionLogoAssets)
          .set({ retiredByUserId: actor.id, retiredAt: now })
          .where(eq(institutionLogoAssets.id, current.logoFileId));
      }
      const [inserted] = await auditTx.insert(institutionLogoAssets).values({
        fileName: image.fileName,
        contentType: image.contentType,
        byteSize: image.bytes.byteLength,
        widthPx: image.widthPx,
        heightPx: image.heightPx,
        sha256,
        content: image.bytes,
        uploadedByUserId: actor.id,
        uploadedAt: now,
      }).returning({
        id: institutionLogoAssets.id,
        fileName: institutionLogoAssets.fileName,
        contentType: institutionLogoAssets.contentType,
        byteSize: institutionLogoAssets.byteSize,
        widthPx: institutionLogoAssets.widthPx,
        heightPx: institutionLogoAssets.heightPx,
        sha256: institutionLogoAssets.sha256,
      });

      await auditTx.update(institutionProfile).set({
        logoFileId: inserted.id,
        revision: newRevision,
        updatedByUserId: actor.id,
        updatedAt: now,
      }).where(eq(institutionProfile.id, 1));

      return {
        result: inserted.id,
        entityId: 1,
        before: { logoFileId: current.logoFileId, revision: current.revision },
        after: { ...inserted, logoFileId: inserted.id, revision: newRevision },
        detail: { reason: reason.value, previousLogoFileId: current.logoFileId },
      };
    }, actor);

    return succeeded("Institution logo updated. Previously published routines keep their archived header.", { entityId: assetId });
  });

  if (outcome.ok) refresh();
  return outcome;
}

export async function removeInstitutionLogoAction(input: {
  expectedRevision: unknown;
  reason?: unknown;
}): Promise<ActionResult> {
  const actor = await actionActor("manage_institution_profile");
  if ("ok" in actor) return actor;

  const expectedRevision = parseExpectedRevision(input?.expectedRevision);
  if (expectedRevision == null) return invalid("Refresh the page and try again (missing profile revision).");

  const reason = parseOptionalReason(input?.reason);
  if (!reason.ok) return invalid(reason.message, { reason: [reason.message] });

  const outcome = await inTransaction(async () => {
    await lockInstitutionProfile();
    const [current] = await db.select().from(institutionProfile).where(eq(institutionProfile.id, 1)).for("update");
    if (!current) return stale("Institution profile is unavailable. Apply migrations and refresh.", "missing");
    if (current.revision !== expectedRevision) return stale(PROFILE_STALE);
    if (current.logoFileId == null) return succeeded("No active institution logo to remove.", { entityId: 1 });

    const newRevision = current.revision + 1;
    const now = new Date();

    await auditedChange("institution_profile.logo_remove", "institution_profile", async (auditTx) => {
      await auditTx.update(institutionLogoAssets)
        .set({ retiredByUserId: actor.id, retiredAt: now })
        .where(eq(institutionLogoAssets.id, current.logoFileId!));

      await auditTx.update(institutionProfile).set({
        logoFileId: null,
        revision: newRevision,
        updatedByUserId: actor.id,
        updatedAt: now,
      }).where(eq(institutionProfile.id, 1));

      return {
        result: 1,
        entityId: 1,
        before: { logoFileId: current.logoFileId, revision: current.revision },
        after: { logoFileId: null, revision: newRevision },
        detail: { reason: reason.value, retiredLogoFileId: current.logoFileId },
      };
    }, actor);

    return succeeded("Active institution logo removed. Historical published routines keep their archived emblem.", { entityId: 1 });
  });

  if (outcome.ok) refresh();
  return outcome;
}
