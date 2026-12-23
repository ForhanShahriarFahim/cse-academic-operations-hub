/**
 * CERT-01A pure, database-free rules (D-1–D-8).
 *
 * Covers image byte sniffing and PNG/JPEG dimension parsing, page geometry,
 * curated Latin + Bangla font catalog, deterministic English/Bangla date
 * formatting, serial numbers, layout validation, field resolution and CSV export.
 * Shared by the designer, live preview, server actions and A4/Letter print so
 * screen, print and register outputs never diverge.
 */
import { safeCsv } from "./csv-safe";

/** DEP-01A D-5: 4 MB, below the 4.5 MB request limit of the planned host. Backgrounds stored under the earlier 5 MB limit stay valid. */
export const CERT_BG_MAX_BYTES = 4 * 1024 * 1024;
export const CERT_BG_MAX_LABEL = "4 MB";
export const CERT_BG_MAX_PX = 6000;
export const CERT_BG_LOW_DPI_PX = 1000;

export const CERT_SIG_MAX_BYTES = 500 * 1024; // 500 KB (D-4)
export const CERT_SIG_MAX_PX = 2000;

export const CERT_MAX_FIELDS = 30;
export const CERT_MAX_OVERLAYS = 4;
export const CERT_FILE_NAME_MAX = 120;

export const CERT_IMAGE_TYPES = ["image/png", "image/jpeg"] as const;
export type CertImageType = (typeof CERT_IMAGE_TYPES)[number];
export const CERT_IMAGE_ACCEPT = ".png,.jpg,.jpeg,image/png,image/jpeg";
export const CERT_IMAGE_LABELS: Record<CertImageType, string> = { "image/png": "PNG", "image/jpeg": "JPEG" };
const IMAGE_EXT: Record<CertImageType, string> = { "image/png": "png", "image/jpeg": "jpg" };

export const CERT_FILE_KINDS = ["background", "signature"] as const;
export type CertFileKind = (typeof CERT_FILE_KINDS)[number];

export const CERT_CATEGORIES = ["participation", "completion", "appreciation", "achievement", "academic", "other"] as const;
export type CertCategory = (typeof CERT_CATEGORIES)[number];
export const CERT_CATEGORY_LABELS: Record<CertCategory, string> = {
  participation: "Participation",
  completion: "Completion",
  appreciation: "Appreciation",
  achievement: "Achievement",
  academic: "Academic",
  other: "Other",
};

export const CERT_PAGE_SIZES = ["a4", "letter"] as const;
export type CertPageSize = (typeof CERT_PAGE_SIZES)[number];
export const CERT_ORIENTATIONS = ["landscape", "portrait"] as const;
export type CertOrientation = (typeof CERT_ORIENTATIONS)[number];

export interface PageGeometry {
  pageSize: CertPageSize;
  orientation: CertOrientation;
  widthMm: number;
  heightMm: number;
  widthPt: number;
  heightPt: number;
  label: string;
  cssPageName: string;
}

const PT_PER_MM = 72 / 25.4;

export function pageGeometry(pageSize: CertPageSize, orientation: CertOrientation): PageGeometry {
  const [shortMm, longMm, sizeLabel] = pageSize === "letter" ? [215.9, 279.4, "Letter"] : [210, 297, "A4"];
  const landscape = orientation === "landscape";
  const widthMm = landscape ? longMm : shortMm;
  const heightMm = landscape ? shortMm : longMm;
  return {
    pageSize,
    orientation,
    widthMm,
    heightMm,
    widthPt: Number((widthMm * PT_PER_MM).toFixed(2)),
    heightPt: Number((heightMm * PT_PER_MM).toFixed(2)),
    label: `${sizeLabel} ${orientation}`,
    cssPageName: `cert-${pageSize}-${orientation}`,
  };
}

export const CERT_FONT_IDS = ["source-serif", "fraunces", "inter", "mono", "noto-serif-bn", "noto-sans-bn"] as const;
export type CertFontId = (typeof CERT_FONT_IDS)[number];

export interface CertFontOption {
  id: CertFontId;
  label: string;
  script: "latin" | "bangla";
  cssFamily: string;
}

export const CERT_FONTS: Record<CertFontId, CertFontOption> = {
  "source-serif": { id: "source-serif", label: "Classic Serif (Source Serif 4)", script: "latin", cssFamily: '"Source Serif 4", Georgia, "Times New Roman", serif' },
  fraunces: { id: "fraunces", label: "Editorial Display (Fraunces)", script: "latin", cssFamily: '"Fraunces", Georgia, "Times New Roman", serif' },
  inter: { id: "inter", label: "Clean Sans (Inter)", script: "latin", cssFamily: '"Inter", Arial, sans-serif' },
  mono: { id: "mono", label: "Monospace (IBM Plex Mono)", script: "latin", cssFamily: '"IBM Plex Mono", "Courier New", monospace' },
  "noto-serif-bn": { id: "noto-serif-bn", label: "Bangla Serif (Noto Serif Bengali)", script: "bangla", cssFamily: '"Noto Serif Bengali", "Nikosh", "SolaimanLipi", "Nirmala UI", Georgia, serif' },
  "noto-sans-bn": { id: "noto-sans-bn", label: "Bangla Sans (Noto Sans Bengali)", script: "bangla", cssFamily: '"Noto Sans Bengali", "Kalpurush", "Nirmala UI", sans-serif' },
};

export const CERT_COLOR_SWATCHES = [
  { hex: "#101d16", label: "Ink" },
  { hex: "#134228", label: "Pine" },
  { hex: "#7a5212", label: "Gold" },
  { hex: "#333333", label: "Charcoal" },
  { hex: "#ffffff", label: "White" },
] as const;

export const CERT_ALIGNS = ["left", "center", "right"] as const;
export type CertAlign = (typeof CERT_ALIGNS)[number];
export const CERT_WEIGHTS = [400, 600, 700] as const;
export type CertWeight = (typeof CERT_WEIGHTS)[number];

export const CERT_DATE_FORMATS = ["long_en", "short_en", "dmy_slash", "long_bn"] as const;
export type CertDateFormat = (typeof CERT_DATE_FORMATS)[number];
export const CERT_DATE_FORMAT_LABELS: Record<CertDateFormat, string> = {
  long_en: "10 December 2026",
  short_en: "10 Dec 2026",
  dmy_slash: "10/12/2026",
  long_bn: "১০ ডিসেম্বর ২০২৬ (Bangla)",
};

export const CERT_STANDARD_KEYS = [
  "recipient_name",
  "student_code",
  "batch",
  "course",
  "grade_award",
  "event_reason",
  "term",
  "issue_date",
  "serial_number",
  "institution_name",
  "department_name",
] as const;
export type CertStandardKey = (typeof CERT_STANDARD_KEYS)[number];

export interface StandardFieldMeta {
  key: CertStandardKey;
  label: string;
  sampleEn: string;
  sampleBn: string;
  autoAssigned?: boolean;
  alwaysRequired?: boolean;
}

export const CERT_STANDARD_FIELDS: Record<CertStandardKey, StandardFieldMeta> = {
  recipient_name: { key: "recipient_name", label: "Recipient name", sampleEn: "Tanvir Ahmed", sampleBn: "তানভীর আহমেদ", alwaysRequired: true },
  student_code: { key: "student_code", label: "Student ID", sampleEn: "221014018", sampleBn: "২২১০১৪০১৮" },
  batch: { key: "batch", label: "Batch", sampleEn: "HSC-22B", sampleBn: "ব্যাচ ২২-বি" },
  course: { key: "course", label: "Course", sampleEn: "CSE-3101 · Database Systems", sampleBn: "সিএসই-৩১০১ · ডাটাবেস সিস্টেমস" },
  grade_award: { key: "grade_award", label: "Grade / Award", sampleEn: "First Place", sampleBn: "প্রথম স্থান" },
  event_reason: { key: "event_reason", label: "Event / Reason", sampleEn: "Embedded Systems & IoT Workshop 2026", sampleBn: "আন্তঃবিভাগ প্রোগ্রামিং প্রতিযোগিতা ২০২৬" },
  term: { key: "term", label: "Academic term", sampleEn: "Summer 2026", sampleBn: "সামার ২০২৬" },
  issue_date: { key: "issue_date", label: "Issue date", sampleEn: "10 December 2026", sampleBn: "১০ ডিসেম্বর ২০২৬" },
  serial_number: { key: "serial_number", label: "Serial number", sampleEn: "CSE-CERT-2026-0001", sampleBn: "CSE-CERT-2026-0001", autoAssigned: true },
  institution_name: { key: "institution_name", label: "Institution name", sampleEn: "Pundra University of Science & Technology", sampleBn: "পুণ্ড্র ইউনিভার্সিটি অব সায়েন্স অ্যান্ড টেকনোলজি" },
  department_name: { key: "department_name", label: "Department name", sampleEn: "Department of Computer Science & Engineering", sampleBn: "কম্পিউটার সায়েন্স অ্যান্ড ইঞ্জিনিয়ারিং বিভাগ" },
};

const EN_MONTHS_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;
const EN_MONTHS_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;
const BN_MONTHS = [
  "জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন",
  "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর",
] as const;
const BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"] as const;

export function toBanglaDigits(value: string | number): string {
  return String(value).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)]);
}

/** Parse and validate a real civil ISO date (YYYY-MM-DD, year 2000–2100). */
export function parseIsoDate(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return { year, month, day };
}

/** Deterministic, locale-independent date formatting in English or Bangla. */
export function formatCertificateDate(iso: string, format: CertDateFormat = "long_en"): string {
  const parts = parseIsoDate(iso);
  if (!parts) return iso;
  const { year, month, day } = parts;
  if (format === "short_en") return `${day} ${EN_MONTHS_SHORT[month - 1]} ${year}`;
  if (format === "dmy_slash") return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`;
  if (format === "long_bn") return `${toBanglaDigits(day)} ${BN_MONTHS[month - 1]} ${toBanglaDigits(year)}`;
  return `${day} ${EN_MONTHS_LONG[month - 1]} ${year}`;
}

// ---------------------------------------------------------------------------
// Image validation: magic bytes + pure-TS PNG/JPEG dimension parser (D-2, D-4)
// ---------------------------------------------------------------------------

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;
const startsWith = (bytes: Uint8Array, prefix: readonly number[]) =>
  bytes.length >= prefix.length && prefix.every((b, i) => bytes[i] === b);

/** Identify PNG or JPEG strictly by magic bytes; never trusts file name or MIME type. */
export function sniffCertImageType(bytes: Uint8Array): CertImageType | null {
  if (startsWith(bytes, PNG_MAGIC)) return "image/png";
  if (startsWith(bytes, JPEG_MAGIC)) return "image/jpeg";
  return null;
}

function parsePngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  // Chunk 1 must be IHDR (bytes 12..15 = 'I','H','D','R').
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  if (!width || !height) return null;
  return { width, height };
}

function parseJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) return null;
    const marker = bytes[offset++];
    // Standalone markers without length: SOI, TEM, RST0..RST7
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    // EOI or SOS (image payload follows)
    if (marker === 0xd9 || marker === 0xda) return null;
    if (offset + 2 > bytes.length) return null;
    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) return null;
    // Start of Frame markers (exclude DHT=0xC4, JPG=0xC8, DAC=0xCC)
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (segmentLength < 7 || offset + 7 > bytes.length) return null;
      const height = view.getUint16(offset + 3, false);
      const width = view.getUint16(offset + 5, false);
      if (!width || !height) return null;
      return { width, height };
    }
    offset += segmentLength;
  }
  return null;
}

export function parseImageDimensions(bytes: Uint8Array, type: CertImageType): { width: number; height: number } | null {
  return type === "image/png" ? parsePngDimensions(bytes) : parseJpegDimensions(bytes);
}

export function cleanCertFileName(name: string, type: CertImageType): string {
  const base = (name.split(/[\\/]/).pop() ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  if (!base) return `certificate.${IMAGE_EXT[type]}`;
  if (base.length <= CERT_FILE_NAME_MAX) return base;
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 && base.length - dot <= 6 ? base.slice(dot) : "";
  return `${base.slice(0, CERT_FILE_NAME_MAX - ext.length).trimEnd()}${ext}`;
}

export const formatCertBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`;

export interface CheckedCertImage {
  fileName: string;
  contentType: CertImageType;
  bytes: Uint8Array;
  widthPx: number;
  heightPx: number;
  suggestedOrientation: CertOrientation;
  lowResolutionWarning: boolean;
}

export type CertImageCheck = { ok: true; image: CheckedCertImage } | { ok: false; message: string };

/** Why an image is too large, from its size alone; null when it is not. The form asks before sending, the server always. */
export function certImageSizeRefusal(file: { name: string; size: number }, kind: CertFileKind): string | null {
  if (file.size <= (kind === "background" ? CERT_BG_MAX_BYTES : CERT_SIG_MAX_BYTES)) return null;
  const [what, limit] = kind === "background" ? ["Backgrounds", CERT_BG_MAX_LABEL] : ["Signature images", "500 KB"];
  return `${file.name || "The file"} is ${formatCertBytes(file.size)}. ${what} can be up to ${limit}.`;
}

/** Validate an uploaded background or signature image by content bytes, byte cap and parsed dimensions. */
export function checkCertificateImage(name: string, bytes: Uint8Array, kind: CertFileKind): CertImageCheck {
  const shown = name.split(/[\\/]/).pop()?.trim() || "The file";
  const maxPx = kind === "background" ? CERT_BG_MAX_PX : CERT_SIG_MAX_PX;
  if (!bytes.length) return { ok: false, message: `${shown} is empty.` };
  const tooLarge = certImageSizeRefusal({ name: shown, size: bytes.length }, kind);
  if (tooLarge) return { ok: false, message: tooLarge };
  const contentType = sniffCertImageType(bytes);
  if (!contentType) {
    return { ok: false, message: `${shown} is not a PNG or JPEG image. Export your artwork as PNG or JPEG and try again.` };
  }
  const dims = parseImageDimensions(bytes, contentType);
  if (!dims) return { ok: false, message: `${shown} could not be read as a valid ${CERT_IMAGE_LABELS[contentType]} image.` };
  if (dims.width > maxPx || dims.height > maxPx) {
    return { ok: false, message: `${shown} is ${dims.width} × ${dims.height} px. Maximum size is ${maxPx} × ${maxPx} px.` };
  }
  return {
    ok: true,
    image: {
      fileName: cleanCertFileName(name, contentType),
      contentType,
      bytes,
      widthPx: dims.width,
      heightPx: dims.height,
      suggestedOrientation: dims.width >= dims.height ? "landscape" : "portrait",
      lowResolutionWarning: kind === "background" && Math.min(dims.width, dims.height) < CERT_BG_LOW_DPI_PX,
    },
  };
}

export function backgroundNotices(widthPx: number, heightPx: number, orientation: CertOrientation): string[] {
  const notices: string[] = [];
  if (Math.min(widthPx, heightPx) < CERT_BG_LOW_DPI_PX) {
    notices.push(`This background is ${widthPx} × ${heightPx} px; at least 2480 × 1754 px (300 DPI) is recommended for crisp printing.`);
  }
  const imageLandscape = widthPx >= heightPx;
  if (imageLandscape !== (orientation === "landscape")) {
    notices.push(`This background is ${imageLandscape ? "wider than tall" : "taller than wide"}, while the page is set to ${orientation}.`);
  }
  return notices;
}

// ---------------------------------------------------------------------------
// Template, serial, layout & field validation
// ---------------------------------------------------------------------------

const hasControlChars = (s: string) => /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s);
const SERIAL_PREFIX_RE = /^[A-Z0-9][A-Z0-9-]{1,19}$/;
const CUSTOM_KEY_RE = /^[a-z][a-z0-9_]{1,39}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function normalizeSerialPrefix(raw: string): string {
  return raw.trim().toUpperCase();
}

export function normalizeCustomKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

export function formatSerialNumber(prefix: string, issueYear: number, sequence: number): string {
  const cleanPrefix = normalizeSerialPrefix(prefix);
  if (!SERIAL_PREFIX_RE.test(cleanPrefix)) throw new Error("Invalid serial prefix");
  if (!Number.isSafeInteger(issueYear) || issueYear < 2000 || issueYear > 2100) throw new Error("Invalid issue year");
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > 99_999_999) throw new Error("Invalid serial sequence");
  return `${cleanPrefix}-${issueYear}-${String(sequence).padStart(4, "0")}`;
}

export interface TemplateDetailsInput {
  name: string;
  category: string;
  serialPrefix: string;
  description?: string | null;
}

export interface ValidTemplateDetails {
  name: string;
  category: CertCategory;
  serialPrefix: string;
  description: string | null;
}

export function validateTemplateDetails(input: TemplateDetailsInput): { values: ValidTemplateDetails; errors: null } | { values: null; errors: Record<string, string[]> } {
  const errors: Record<string, string[]> = {};
  const name = input.name.trim();
  if (name.length < 2 || name.length > 120 || hasControlChars(name)) {
    errors.name = ["Enter a template name between 2 and 120 characters."];
  }
  const category = input.category.trim();
  if (!(CERT_CATEGORIES as readonly string[]).includes(category)) {
    errors.category = ["Choose a certificate category."];
  }
  const serialPrefix = normalizeSerialPrefix(input.serialPrefix);
  if (!SERIAL_PREFIX_RE.test(serialPrefix)) {
    errors.serialPrefix = ["Use 2–20 uppercase letters, digits or hyphens, starting with a letter or digit (for example CSE-CERT)."];
  }
  const descRaw = (input.description ?? "").trim();
  if (descRaw.length > 500 || hasControlChars(descRaw)) {
    errors.description = ["Description can be at most 500 characters."];
  }
  if (Object.keys(errors).length) return { values: null, errors };
  return {
    values: { name, category: category as CertCategory, serialPrefix, description: descRaw || null },
    errors: null,
  };
}

export function validateImageLabel(raw: string): string | null {
  const label = raw.trim();
  if (label.length < 2 || label.length > 120 || hasControlChars(label)) return null;
  return label;
}

export function validateShortNote(raw: string | null | undefined, min = 0, max = 300): { ok: true; value: string | null } | { ok: false; message: string } {
  const value = (raw ?? "").trim();
  if (!value) {
    if (min > 0) return { ok: false, message: `Enter at least ${min} characters.` };
    return { ok: true, value: null };
  }
  if (value.length < min || value.length > max || hasControlChars(value)) {
    return { ok: false, message: `Use between ${Math.max(1, min)} and ${max} characters.` };
  }
  return { ok: true, value };
}

// ---------------------------------------------------------------------------
// Layout schema: text fields + signature/seal image overlays
// ---------------------------------------------------------------------------

export type CertFieldKind = "fixed" | "standard" | "custom";

export interface CertificateField {
  id: string;
  kind: CertFieldKind;
  /** For standard fields: CertStandardKey; for custom fields: normalized slug; for fixed fields: "". */
  key: string;
  /** Human label shown in the designer and issue form. */
  label: string;
  /** Literal text for fixed fields; optional default value for custom fields. */
  text: string;
  /** Preview text override for data-bound fields. */
  sampleText: string;
  required: boolean;
  dateFormat?: CertDateFormat;
  /** Percentage coordinates relative to the physical page (2 decimal places). */
  x: number;
  y: number;
  width: number;
  fontFamily: CertFontId;
  fontSizePt: number;
  fontWeight: CertWeight;
  italic: boolean;
  uppercase: boolean;
  color: string;
  align: CertAlign;
  lineHeight: number;
}

export interface CertificateOverlay {
  id: string;
  fileId: number;
  label: string;
  x: number;
  y: number;
  /** Width as percentage of physical page width (3–50%). Height follows natural aspect ratio. */
  width: number;
}

export interface CertificateLayout {
  schemaVersion: 1;
  fields: CertificateField[];
  overlays: CertificateOverlay[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const roundHalf = (n: number) => Math.round(n * 2) / 2;

export function defaultStarterLayout(): CertificateLayout {
  return {
    schemaVersion: 1,
    fields: [
      {
        id: "f-heading",
        kind: "fixed",
        key: "",
        label: "Heading",
        text: "Certificate of Participation",
        sampleText: "",
        required: false,
        x: 15,
        y: 22,
        width: 70,
        fontFamily: "fraunces",
        fontSizePt: 22,
        fontWeight: 700,
        italic: false,
        uppercase: false,
        color: "#134228",
        align: "center",
        lineHeight: 1.2,
      },
      {
        id: "f-recipient",
        kind: "standard",
        key: "recipient_name",
        label: "Recipient name",
        text: "",
        sampleText: "",
        required: true,
        x: 14,
        y: 39,
        width: 72,
        fontFamily: "source-serif",
        fontSizePt: 30,
        fontWeight: 700,
        italic: false,
        uppercase: false,
        color: "#101d16",
        align: "center",
        lineHeight: 1.2,
      },
      {
        id: "f-event",
        kind: "standard",
        key: "event_reason",
        label: "Event / Reason",
        text: "",
        sampleText: "",
        required: true,
        x: 14,
        y: 55,
        width: 72,
        fontFamily: "inter",
        fontSizePt: 14,
        fontWeight: 400,
        italic: false,
        uppercase: false,
        color: "#333333",
        align: "center",
        lineHeight: 1.35,
      },
      {
        id: "f-serial",
        kind: "standard",
        key: "serial_number",
        label: "Serial number",
        text: "",
        sampleText: "",
        required: false,
        x: 8,
        y: 86,
        width: 36,
        fontFamily: "mono",
        fontSizePt: 10,
        fontWeight: 400,
        italic: false,
        uppercase: false,
        color: "#333333",
        align: "left",
        lineHeight: 1.2,
      },
      {
        id: "f-date",
        kind: "standard",
        key: "issue_date",
        label: "Issue date",
        text: "",
        sampleText: "",
        required: true,
        dateFormat: "long_en",
        x: 56,
        y: 86,
        width: 36,
        fontFamily: "inter",
        fontSizePt: 11,
        fontWeight: 600,
        italic: false,
        uppercase: false,
        color: "#333333",
        align: "right",
        lineHeight: 1.2,
      },
    ],
    overlays: [],
  };
}

export function validateLayout(
  raw: unknown,
  allowedSignatureIds?: ReadonlySet<number>,
): { ok: true; layout: CertificateLayout } | { ok: false; message: string } {
  if (!raw || typeof raw !== "object") return { ok: false, message: "Layout data is missing." };
  const obj = raw as { schemaVersion?: unknown; fields?: unknown; overlays?: unknown };
  if (obj.schemaVersion !== 1 || !Array.isArray(obj.fields) || !Array.isArray(obj.overlays)) {
    return { ok: false, message: "Layout format is not valid." };
  }
  if (obj.fields.length > CERT_MAX_FIELDS) {
    return { ok: false, message: `A template version can have at most ${CERT_MAX_FIELDS} text fields.` };
  }
  if (obj.overlays.length > CERT_MAX_OVERLAYS) {
    return { ok: false, message: `A template version can have at most ${CERT_MAX_OVERLAYS} signature overlays.` };
  }

  const seenIds = new Set<string>();
  const customKeys = new Set<string>();
  const fields: CertificateField[] = [];

  for (let i = 0; i < obj.fields.length; i++) {
    const item = obj.fields[i] as Partial<CertificateField> | null;
    if (!item || typeof item !== "object") return { ok: false, message: `Field #${i + 1} is malformed.` };
    const id = String(item.id ?? "").trim();
    if (!id || id.length > 48 || !/^[A-Za-z0-9_-]+$/.test(id) || seenIds.has(id)) {
      return { ok: false, message: `Field #${i + 1} has an invalid or duplicate ID.` };
    }
    seenIds.add(id);

    const kind = item.kind;
    if (kind !== "fixed" && kind !== "standard" && kind !== "custom") {
      return { ok: false, message: `Field #${i + 1} has an invalid kind.` };
    }

    let key = "";
    let label = String(item.label ?? "").trim();
    let text = String(item.text ?? "").trim();
    const sampleText = String(item.sampleText ?? "").trim();
    if (sampleText.length > 160 || hasControlChars(sampleText)) {
      return { ok: false, message: `Sample text for "${label || id}" is too long or invalid.` };
    }

    let dateFormat: CertDateFormat | undefined;
    let required = Boolean(item.required);

    if (kind === "fixed") {
      if (!label) label = "Fixed text";
      if (label.length > 60 || hasControlChars(label)) return { ok: false, message: `Label for field #${i + 1} must be 1–60 characters.` };
      if (text.length < 1 || text.length > 300 || hasControlChars(text)) {
        return { ok: false, message: `Fixed text "${label}" must be 1–300 characters.` };
      }
      required = false;
    } else if (kind === "standard") {
      const k = String(item.key ?? "").trim();
      if (!(CERT_STANDARD_KEYS as readonly string[]).includes(k)) {
        return { ok: false, message: `Field #${i + 1} references an unknown standard field.` };
      }
      key = k;
      const meta = CERT_STANDARD_FIELDS[k as CertStandardKey];
      label = label && label.length <= 60 && !hasControlChars(label) ? label : meta.label;
      text = "";
      if (k === "recipient_name") required = true;
      if (k === "serial_number") required = false;
      if (k === "issue_date") {
        const fmt = String(item.dateFormat ?? "long_en");
        if (!(CERT_DATE_FORMATS as readonly string[]).includes(fmt)) {
          return { ok: false, message: `Choose a valid date format for "${label}".` };
        }
        dateFormat = fmt as CertDateFormat;
      }
    } else {
      key = normalizeCustomKey(String(item.key ?? ""));
      if (!CUSTOM_KEY_RE.test(key) || (CERT_STANDARD_KEYS as readonly string[]).includes(key)) {
        return { ok: false, message: `Custom field key "${item.key ?? ""}" must be 2–40 lowercase letters, digits or underscores and not a standard field name.` };
      }
      if (customKeys.has(key)) {
        return { ok: false, message: `Custom field key "${key}" is used more than once.` };
      }
      customKeys.add(key);
      if (label.length < 1 || label.length > 60 || hasControlChars(label)) {
        return { ok: false, message: `Custom field "${key}" needs a label of 1–60 characters.` };
      }
      if (text.length > 200 || hasControlChars(text)) {
        return { ok: false, message: `Default value for "${label}" can be at most 200 characters.` };
      }
    }

    const x = Number(item.x), y = Number(item.y), width = Number(item.width);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width)
      || x < 0 || x > 95 || y < 0 || y > 95 || width < 5 || width > 100 || round2(x + width) > 100) {
      return { ok: false, message: `Position and width of "${label}" must stay within the page (x + width <= 100%).` };
    }

    const fontFamily = String(item.fontFamily ?? "");
    if (!(CERT_FONT_IDS as readonly string[]).includes(fontFamily)) {
      return { ok: false, message: `Choose a supported font for "${label}".` };
    }
    const fontSizePt = Number(item.fontSizePt);
    if (!Number.isFinite(fontSizePt) || fontSizePt < 6 || fontSizePt > 72) {
      return { ok: false, message: `Font size for "${label}" must be between 6 and 72 pt.` };
    }
    const fontWeight = Number(item.fontWeight);
    if (!(CERT_WEIGHTS as readonly number[]).includes(fontWeight)) {
      return { ok: false, message: `Font weight for "${label}" must be 400, 600 or 700.` };
    }
    const color = String(item.color ?? "").trim();
    if (!HEX_COLOR_RE.test(color)) {
      return { ok: false, message: `Color for "${label}" must be a #RRGGBB hex value.` };
    }
    const align = String(item.align ?? "");
    if (!(CERT_ALIGNS as readonly string[]).includes(align)) {
      return { ok: false, message: `Alignment for "${label}" must be left, center or right.` };
    }
    const lineHeight = Number(item.lineHeight ?? 1.25);
    if (!Number.isFinite(lineHeight) || lineHeight < 1 || lineHeight > 1.8) {
      return { ok: false, message: `Line height for "${label}" must be between 1.0 and 1.8.` };
    }

    fields.push({
      id,
      kind,
      key,
      label,
      text,
      sampleText,
      required,
      ...(dateFormat ? { dateFormat } : {}),
      x: round2(x),
      y: round2(y),
      width: round2(width),
      fontFamily: fontFamily as CertFontId,
      fontSizePt: roundHalf(fontSizePt),
      fontWeight: fontWeight as CertWeight,
      italic: Boolean(item.italic),
      uppercase: Boolean(item.uppercase),
      color: color.toLowerCase(),
      align: align as CertAlign,
      lineHeight: round2(lineHeight),
    });
  }

  const overlays: CertificateOverlay[] = [];
  for (let i = 0; i < obj.overlays.length; i++) {
    const item = obj.overlays[i] as Partial<CertificateOverlay> | null;
    if (!item || typeof item !== "object") return { ok: false, message: `Signature overlay #${i + 1} is malformed.` };
    const id = String(item.id ?? "").trim();
    if (!id || id.length > 48 || !/^[A-Za-z0-9_-]+$/.test(id) || seenIds.has(id)) {
      return { ok: false, message: `Signature overlay #${i + 1} has an invalid or duplicate ID.` };
    }
    seenIds.add(id);

    const fileId = Number(item.fileId);
    if (!Number.isSafeInteger(fileId) || fileId < 1) {
      return { ok: false, message: `Signature overlay #${i + 1} must reference a signature image.` };
    }
    if (allowedSignatureIds && !allowedSignatureIds.has(fileId)) {
      return { ok: false, message: `Signature overlay #${i + 1} references a signature image that is not available in this department.` };
    }
    const label = String(item.label ?? "").trim();
    if (label.length < 1 || label.length > 120 || hasControlChars(label)) {
      return { ok: false, message: `Signature overlay #${i + 1} needs a label of 1–120 characters.` };
    }
    const x = Number(item.x), y = Number(item.y), width = Number(item.width);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width)
      || x < 0 || x > 95 || y < 0 || y > 95 || width < 3 || width > 50 || round2(x + width) > 100) {
      return { ok: false, message: `Position and width of signature "${label}" must stay within the page (width 3–50%, x + width <= 100%).` };
    }
    overlays.push({ id, fileId, label, x: round2(x), y: round2(y), width: round2(width) });
  }

  return { ok: true, layout: { schemaVersion: 1, fields, overlays } };
}

/** Non-blocking warnings shown before activating a template version; activation still requires >= 1 field. */
export function activationWarnings(layout: CertificateLayout): string[] {
  const warnings: string[] = [];
  if (!layout.fields.some((f) => f.kind === "standard" && f.key === "recipient_name")) {
    warnings.push("Recipient name is not placed on this certificate.");
  }
  if (!layout.fields.some((f) => f.kind === "standard" && f.key === "serial_number")) {
    warnings.push("Serial number is not placed on this certificate (it will still be recorded in the issue register).");
  }
  return warnings;
}

/** Distinct editable data fields required/offered by a template layout on the Issue form. */
export interface IssueFieldSpec {
  key: string;
  label: string;
  kind: "standard" | "custom";
  required: boolean;
  defaultValue: string;
}

export function issueFormFields(layout: CertificateLayout): IssueFieldSpec[] {
  const map = new Map<string, IssueFieldSpec>();
  for (const field of layout.fields) {
    if (field.kind === "fixed") continue;
    if (field.kind === "standard" && (field.key === "serial_number" || field.key === "issue_date" || field.key === "recipient_name" || field.key === "student_code")) {
      continue; // Handled by top-level Issue form controls
    }
    const existing = map.get(field.key);
    if (existing) {
      if (field.required) existing.required = true;
    } else {
      map.set(field.key, {
        key: field.key,
        label: field.label,
        kind: field.kind,
        required: field.required,
        defaultValue: field.kind === "custom" ? field.text : "",
      });
    }
  }
  return [...map.values()];
}

/** SET-01C AC-07: the starting value of a field; the two institution fields come from the current profile. */
export function issueFieldDefault(field: Pick<IssueFieldSpec, "key" | "defaultValue">, institution?: { universityName: string; departmentName: string }): string {
  const profile = field.key === "institution_name" ? institution?.universityName : field.key === "department_name" ? institution?.departmentName : undefined;
  return field.defaultValue || profile || "";
}

/**
 * Batch and course after picking a student. Values that came from the previous pick (`picked`) are
 * replaced or cleared, so one student's details never stay on another's certificate; typed text stays.
 * Picking the same student again (`sameStudent`) keeps the course already there.
 */
export function pickStudentFields(values: Record<string, string>, picked: Record<string, string>, student: { batchLabel: string | null; courses: string[] }, sameStudent = false) {
  const next = { ...values };
  if (!sameStudent) for (const [key, value] of Object.entries(picked)) if (next[key] === value) next[key] = "";
  const filled: Record<string, string> = {};
  if (student.batchLabel) filled.batch = student.batchLabel;
  if (student.courses[0] && !next.course) filled.course = student.courses[0];
  return { values: { ...next, ...filled }, picked: sameStudent ? { ...picked, ...filled } : filled };
}

export interface IssueValidationInput {
  layout: CertificateLayout;
  recipientName: string;
  recipientCode?: string | null;
  issueDate: string;
  values: Record<string, string | undefined>;
}

export interface ResolvedIssueInput {
  recipientName: string;
  recipientCode: string | null;
  issueDate: string;
  issueYear: number;
  fieldValues: Record<string, string>;
}

/** Validate recipient and template field values before issuing a certificate. */
export function validateIssueInput(
  input: IssueValidationInput,
): { ok: true; resolved: ResolvedIssueInput } | { ok: false; errors: Record<string, string[]> } {
  const errors: Record<string, string[]> = {};
  const recipientName = input.recipientName.trim();
  if (recipientName.length < 1 || recipientName.length > 160 || hasControlChars(recipientName)) {
    errors.recipientName = ["Enter the recipient's name (1–160 characters)."];
  }
  const recipientCodeRaw = (input.recipientCode ?? "").trim();
  if (recipientCodeRaw.length > 64 || hasControlChars(recipientCodeRaw)) {
    errors.recipientCode = ["Student ID can be at most 64 characters."];
  }
  const recipientCode = recipientCodeRaw || null;

  const parsedDate = parseIsoDate(input.issueDate);
  if (!parsedDate) {
    errors.issueDate = ["Choose a valid issue date (YYYY-MM-DD)."];
  }

  const fieldValues: Record<string, string> = {
    recipient_name: recipientName,
    ...(recipientCode ? { student_code: recipientCode } : {}),
    issue_date: input.issueDate.trim(),
  };

  // If template placed student_code as required, enforce it.
  const studentCodeRequired = input.layout.fields.some((f) => f.kind === "standard" && f.key === "student_code" && f.required);
  if (studentCodeRequired && !recipientCode) {
    errors.recipientCode = ["This template requires a Student ID."];
  }

  for (const spec of issueFormFields(input.layout)) {
    const raw = (input.values[spec.key] ?? "").trim();
    if (spec.required && !raw) {
      errors[`field_${spec.key}`] = [`Enter ${spec.label}.`];
    } else if (raw.length > 300 || hasControlChars(raw)) {
      errors[`field_${spec.key}`] = [`${spec.label} can be at most 300 characters.`];
    } else if (raw) {
      fieldValues[spec.key] = raw;
    }
  }

  if (Object.keys(errors).length || !parsedDate) return { ok: false, errors };
  return {
    ok: true,
    resolved: {
      recipientName,
      recipientCode,
      issueDate: input.issueDate.trim(),
      issueYear: parsedDate.year,
      fieldValues,
    },
  };
}

/**
 * Single projection resolving one field's printed text for the designer,
 * live preview, detail card and A4/Letter print.
 */
export function resolveFieldDisplayText(
  field: CertificateField,
  values?: Readonly<Record<string, string | undefined>>,
  options?: { sampleMode?: "en" | "bn"; serialPreview?: string; sampleDateIso?: string },
): string {
  if (field.kind === "fixed") return field.text;
  const sampleMode = options?.sampleMode ?? "en";
  if (values) {
    if (field.key === "serial_number") {
      return values.serial_number || options?.serialPreview || "CSE-CERT-2026-####";
    }
    if (field.key === "issue_date") {
      const iso = values.issue_date;
      return iso ? formatCertificateDate(iso, field.dateFormat ?? "long_en") : "";
    }
    return values[field.key] ?? "";
  }
  // Sample preview mode in the designer
  if (field.sampleText) return field.sampleText;
  if (field.kind === "standard") {
    const key = field.key as CertStandardKey;
    if (key === "serial_number") return options?.serialPreview ?? CERT_STANDARD_FIELDS.serial_number.sampleEn;
    if (key === "issue_date") {
      const iso = options?.sampleDateIso ?? "2026-12-10";
      return formatCertificateDate(iso, field.dateFormat ?? (sampleMode === "bn" ? "long_bn" : "long_en"));
    }
    return sampleMode === "bn" ? CERT_STANDARD_FIELDS[key].sampleBn : CERT_STANDARD_FIELDS[key].sampleEn;
  }
  return field.text || `[${field.label}]`;
}

// ---------------------------------------------------------------------------
// Issue register CSV export (UTF-8 BOM + formula-injection safe)
// ---------------------------------------------------------------------------

export interface CertificateRegisterCsvRow {
  serialNumber: string;
  status: "issued" | "voided";
  templateName: string;
  versionNumber: number;
  category: CertCategory;
  recipientName: string;
  recipientCode: string | null;
  issueDate: string;
  issuedByName: string;
  issuedAtDhaka: string;
  reprintCount: number;
  voidReason: string | null;
  replacesSerial: string | null;
}

export const CERTIFICATE_REGISTER_CSV_HEADINGS = [
  "Serial Number",
  "Status",
  "Template",
  "Version",
  "Category",
  "Recipient Name",
  "Student ID",
  "Issue Date",
  "Issued By",
  "Issued At (Dhaka)",
  "Reprints",
  "Void Reason",
  "Replaces Serial",
] as const;

export function certificateRegisterCsv(rows: readonly CertificateRegisterCsvRow[]): string {
  return safeCsv([
    CERTIFICATE_REGISTER_CSV_HEADINGS,
    ...rows.map((r) => [
      r.serialNumber,
      r.status === "voided" ? "Voided" : "Issued",
      r.templateName,
      `v${r.versionNumber}`,
      CERT_CATEGORY_LABELS[r.category],
      r.recipientName,
      r.recipientCode ?? "",
      r.issueDate,
      r.issuedByName,
      r.issuedAtDhaka,
      r.reprintCount,
      r.voidReason ?? "",
      r.replacesSerial ?? "",
    ]),
  ]);
}
