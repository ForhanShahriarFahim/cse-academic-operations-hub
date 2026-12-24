/**
 * SET-01C (#14) — Pure, database-free rules for Institution Profile, logo image
 * validation, printed header projection, and frozen publication headers (D-1–D-3).
 */
import { INSTITUTION } from "./constants";
import {
  CERT_IMAGE_LABELS,
  cleanCertFileName,
  formatCertBytes,
  parseImageDimensions,
  sniffCertImageType,
  type CertImageType,
} from "./certificates";

export const INSTITUTION_LOGO_MAX_BYTES = 500 * 1024; // 500 KB (D-2)
export const INSTITUTION_LOGO_MIN_PX = 16;
export const INSTITUTION_LOGO_MAX_PX = 2000;
export const INSTITUTION_LOGO_ACCEPT = ".png,.jpg,.jpeg,image/png,image/jpeg";
export const INSTITUTION_REASON_MAX = 500;

export interface InstitutionLogoMeta {
  id: number;
  fileName: string;
  contentType: CertImageType;
  byteSize: number;
  widthPx: number;
  heightPx: number;
  sha256: string;
  uploadedAt: string;
  uploadedByName: string | null;
}

/** Shared header contract consumed by portal chrome and all printed/official views. */
export interface InstitutionHeader {
  universityName: string;
  departmentName: string;
  departmentShortName: string;
  programmeName: string;
  campusLocation: string | null;
  acronym: string | null;
  acronymConfirmed: boolean;
  portalTitle: string;
  timeZone: string;
  logoAssetId: number | null;
  logoUrl: string | null;
}

/** Minimal immutable institution branding frozen inside schemaVersion 6 published snapshots. */
export interface PublishedInstitutionHeader {
  universityName: string;
  departmentName: string;
  departmentShortName: string;
  programmeName: string;
  campusLocation: string | null;
  logoAssetId: number | null;
}

export interface InstitutionProfileRecord extends InstitutionHeader {
  revision: number;
  updatedAt: string;
  updatedByName: string | null;
  activeLogo: InstitutionLogoMeta | null;
}

export const institutionLogoUrl = (assetId: number | null | undefined): string | null =>
  typeof assetId === "number" && Number.isSafeInteger(assetId) && assetId > 0
    ? `/api/institution/logo/${assetId}`
    : null;

/** Baseline header matching the original repository constants (used for legacy v3–v6 snapshots). */
export const DEFAULT_INSTITUTION_HEADER: InstitutionHeader = {
  universityName: INSTITUTION.universityName,
  departmentName: INSTITUTION.departmentName,
  departmentShortName: "Department of CSE",
  programmeName: INSTITUTION.programme,
  campusLocation: "Bogura",
  acronym: "PUST",
  acronymConfirmed: false,
  portalTitle: "Pundra Academic Operations",
  timeZone: INSTITUTION.timeZone,
  logoAssetId: null,
  logoUrl: null,
};

export const DEFAULT_PUBLISHED_INSTITUTION_HEADER: PublishedInstitutionHeader = {
  universityName: DEFAULT_INSTITUTION_HEADER.universityName,
  departmentName: DEFAULT_INSTITUTION_HEADER.departmentName,
  departmentShortName: DEFAULT_INSTITUTION_HEADER.departmentShortName,
  programmeName: DEFAULT_INSTITUTION_HEADER.programmeName,
  campusLocation: DEFAULT_INSTITUTION_HEADER.campusLocation,
  logoAssetId: null,
};

export function toPublishedInstitutionHeader(header: Pick<
  InstitutionHeader,
  "universityName" | "departmentName" | "departmentShortName" | "programmeName" | "campusLocation" | "logoAssetId"
>): PublishedInstitutionHeader {
  return {
    universityName: header.universityName,
    departmentName: header.departmentName,
    departmentShortName: header.departmentShortName,
    programmeName: header.programmeName,
    campusLocation: header.campusLocation,
    logoAssetId: header.logoAssetId,
  };
}

export function fromPublishedInstitutionHeader(
  published: PublishedInstitutionHeader | null | undefined,
): InstitutionHeader {
  if (!published) return DEFAULT_INSTITUTION_HEADER;
  return {
    ...DEFAULT_INSTITUTION_HEADER,
    universityName: published.universityName,
    departmentName: published.departmentName,
    departmentShortName: published.departmentShortName,
    programmeName: published.programmeName,
    campusLocation: published.campusLocation,
    logoAssetId: published.logoAssetId,
    logoUrl: institutionLogoUrl(published.logoAssetId),
  };
}

/** Strict runtime validator for snapshot `institutionHeader` projection (zero raw passthrough). */
export function validatePublishedInstitutionHeader(value: unknown): PublishedInstitutionHeader | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  const reqStr = (v: unknown, max: number) =>
    typeof v === "string" && v.trim().length >= 2 && v.length <= max && !hasControlChars(v);
  const optStr = (v: unknown, max: number) =>
    v === null || (typeof v === "string" && v.trim().length >= 1 && v.length <= max && !hasControlChars(v));
  const optId = (v: unknown) =>
    v === null || (typeof v === "number" && Number.isSafeInteger(v) && v >= 1);

  if (
    !reqStr(obj.universityName, 160)
    || !reqStr(obj.departmentName, 160)
    || !reqStr(obj.departmentShortName, 80)
    || !reqStr(obj.programmeName, 120)
    || !optStr(obj.campusLocation, 80)
    || !optId(obj.logoAssetId)
  ) {
    return null;
  }
  return {
    universityName: (obj.universityName as string).trim(),
    departmentName: (obj.departmentName as string).trim(),
    departmentShortName: (obj.departmentShortName as string).trim(),
    programmeName: (obj.programmeName as string).trim(),
    campusLocation: obj.campusLocation == null ? null : (obj.campusLocation as string).trim(),
    logoAssetId: obj.logoAssetId as number | null,
  };
}

/** Format "University, Location." for TCH-02 individual routine header, or plain university when location is absent. */
export function universityWithLocation(header: Pick<InstitutionHeader, "universityName" | "campusLocation">): string {
  const loc = header.campusLocation?.trim();
  if (!loc) return header.universityName;
  const cleanLoc = loc.replace(/\.+$/, "");
  return `${header.universityName}, ${cleanLoc}.`;
}

/** Display string for acronym in Settings (marks unconfirmed acronyms explicitly as provisional). */
export function acronymDisplay(header: Pick<InstitutionHeader, "acronym" | "acronymConfirmed">): string {
  if (!header.acronym) return "Not set";
  return header.acronymConfirmed ? header.acronym : `${header.acronym} (provisional)`;
}

const hasControlChars = (s: string) => /[\u0000-\u001f\u007f]/.test(s);
const ACRONYM_RE = /^[A-Za-z0-9.&() -]+$/;

export interface InstitutionProfileInput {
  universityName: unknown;
  departmentName: unknown;
  departmentShortName: unknown;
  programmeName: unknown;
  campusLocation?: unknown;
  acronym?: unknown;
  acronymConfirmed?: unknown;
  portalTitle: unknown;
  changeReason?: unknown;
  expectedRevision?: unknown;
}

export interface ValidInstitutionProfileInput {
  universityName: string;
  departmentName: string;
  departmentShortName: string;
  programmeName: string;
  campusLocation: string | null;
  acronym: string | null;
  acronymConfirmed: boolean;
  portalTitle: string;
  changeReason: string | null;
  expectedRevision: number;
}

export type InstitutionProfileValidation =
  | { ok: true; value: ValidInstitutionProfileInput }
  | { ok: false; errors: Record<string, string[]> };

function trimField(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
}

export function parseExpectedRevision(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 1) return raw;
  if (typeof raw === "string" && /^[1-9]\d{0,9}$/.test(raw.trim())) return Number(raw.trim());
  return null;
}

export function parseOptionalReason(raw: unknown): { ok: true; value: string | null } | { ok: false; message: string } {
  if (raw == null || raw === "") return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, message: "Enter a plain-text note." };
  const cleaned = raw.trim().replace(/\r\n?/g, "\n");
  if (!cleaned) return { ok: true, value: null };
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(cleaned)) {
    return { ok: false, message: "Note contains unsupported control characters." };
  }
  if (cleaned.length > INSTITUTION_REASON_MAX) {
    return { ok: false, message: `Keep the note to ${INSTITUTION_REASON_MAX} characters or fewer.` };
  }
  return { ok: true, value: cleaned };
}

export function validateInstitutionProfileInput(input: InstitutionProfileInput): InstitutionProfileValidation {
  const errors: Record<string, string[]> = {};
  const add = (field: string, msg: string) => { (errors[field] ??= []).push(msg); };

  const expectedRevision = parseExpectedRevision(input.expectedRevision);
  if (expectedRevision == null) add("form", "Refresh the page and try again (missing profile revision).");

  const checkRequired = (field: string, raw: unknown, label: string, min: number, max: number): string => {
    if (typeof raw !== "string") { add(field, `Enter ${label.toLowerCase()}.`); return ""; }
    const val = raw.trim().replace(/\s+/g, " ");
    if (val.length < min) add(field, `${label} must be at least ${min} characters.`);
    else if (val.length > max) add(field, `${label} must be ${max} characters or fewer.`);
    else if (hasControlChars(val)) add(field, `${label} contains unsupported characters.`);
    return val;
  };

  const universityName = checkRequired("universityName", input.universityName, "University name", 2, 160);
  const departmentName = checkRequired("departmentName", input.departmentName, "Department name", 2, 160);
  const departmentShortName = checkRequired("departmentShortName", input.departmentShortName, "Short department name", 2, 80);
  const programmeName = checkRequired("programmeName", input.programmeName, "Programme name", 2, 120);
  const portalTitle = checkRequired("portalTitle", input.portalTitle, "Portal title", 2, 100);

  let campusLocation: string | null = null;
  if (input.campusLocation != null && input.campusLocation !== "") {
    if (typeof input.campusLocation !== "string") add("campusLocation", "Campus location must be plain text.");
    else {
      const loc = trimField(input.campusLocation);
      if (loc.length > 80) add("campusLocation", "Campus location must be 80 characters or fewer.");
      else if (hasControlChars(loc)) add("campusLocation", "Campus location contains unsupported characters.");
      else campusLocation = loc || null;
    }
  }

  let acronym: string | null = null;
  if (input.acronym != null && input.acronym !== "") {
    if (typeof input.acronym !== "string") add("acronym", "Acronym must be plain text.");
    else {
      const val = trimField(input.acronym);
      if (val.length > 24) add("acronym", "Acronym must be 24 characters or fewer.");
      else if (val && !ACRONYM_RE.test(val)) add("acronym", "Use letters, digits, spaces, dots, ampersands, hyphens or parentheses for the acronym.");
      else acronym = val || null;
    }
  }

  const rawConfirmed = input.acronymConfirmed;
  const requestedConfirmed = rawConfirmed === true || rawConfirmed === "true" || rawConfirmed === "on" || rawConfirmed === "1";
  const acronymConfirmed = acronym ? requestedConfirmed : false;

  const reason = parseOptionalReason(input.changeReason);
  if (!reason.ok) add("changeReason", reason.message);

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      universityName,
      departmentName,
      departmentShortName,
      programmeName,
      campusLocation,
      acronym,
      acronymConfirmed,
      portalTitle,
      changeReason: reason.ok ? reason.value : null,
      expectedRevision: expectedRevision!,
    },
  };
}

export function profileHasChanges(
  current: Pick<
    InstitutionHeader,
    "universityName" | "departmentName" | "departmentShortName" | "programmeName" | "campusLocation" | "acronym" | "acronymConfirmed" | "portalTitle"
  >,
  next: ValidInstitutionProfileInput,
): boolean {
  return current.universityName !== next.universityName
    || current.departmentName !== next.departmentName
    || current.departmentShortName !== next.departmentShortName
    || current.programmeName !== next.programmeName
    || (current.campusLocation ?? null) !== next.campusLocation
    || (current.acronym ?? null) !== next.acronym
    || current.acronymConfirmed !== next.acronymConfirmed
    || current.portalTitle !== next.portalTitle;
}

export interface CheckedInstitutionLogo {
  fileName: string;
  contentType: CertImageType;
  bytes: Uint8Array;
  widthPx: number;
  heightPx: number;
}

export type InstitutionLogoCheck =
  | { ok: true; image: CheckedInstitutionLogo }
  | { ok: false; message: string };

/** Why a logo is too large, from its size alone; the form asks before sending, the server always. */
export const institutionLogoSizeRefusal = (file: { name: string; size: number }): string | null => file.size > INSTITUTION_LOGO_MAX_BYTES
  ? `${file.name || "The file"} is ${formatCertBytes(file.size)}. Institution logos can be up to 500 KB.` : null;

/** Strictly validate PNG/JPEG logo upload by magic bytes, 500 KB cap, and 16..2000 px dimensions (D-2). */
export function checkInstitutionLogo(name: string, bytes: Uint8Array): InstitutionLogoCheck {
  const shown = name.split(/[\\/]/).pop()?.trim() || "The logo file";
  if (!bytes.length) return { ok: false, message: `${shown} is empty.` };
  if (bytes.length > INSTITUTION_LOGO_MAX_BYTES) {
    return { ok: false, message: `${shown} is ${formatCertBytes(bytes.length)}. Institution logos can be up to 500 KB.` };
  }
  const contentType = sniffCertImageType(bytes);
  if (!contentType) {
    return { ok: false, message: `${shown} is not a PNG or JPEG image. SVG and other formats are not accepted.` };
  }
  const dims = parseImageDimensions(bytes, contentType);
  if (!dims) return { ok: false, message: `${shown} could not be read as a valid ${CERT_IMAGE_LABELS[contentType]} image.` };
  if (dims.width < INSTITUTION_LOGO_MIN_PX || dims.height < INSTITUTION_LOGO_MIN_PX) {
    return { ok: false, message: `${shown} is ${dims.width} × ${dims.height} px. Minimum logo size is ${INSTITUTION_LOGO_MIN_PX} × ${INSTITUTION_LOGO_MIN_PX} px.` };
  }
  if (dims.width > INSTITUTION_LOGO_MAX_PX || dims.height > INSTITUTION_LOGO_MAX_PX) {
    return { ok: false, message: `${shown} is ${dims.width} × ${dims.height} px. Maximum logo size is ${INSTITUTION_LOGO_MAX_PX} × ${INSTITUTION_LOGO_MAX_PX} px.` };
  }
  return {
    ok: true,
    image: {
      fileName: cleanCertFileName(name || `institution-logo.${contentType === "image/png" ? "png" : "jpg"}`, contentType),
      contentType,
      bytes,
      widthPx: dims.width,
      heightPx: dims.height,
    },
  };
}
