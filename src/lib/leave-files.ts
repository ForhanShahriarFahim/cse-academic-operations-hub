/**
 * LEAVE-01B attachment rules (D-1–D-3). Database-free: the server checks every
 * file here before the write transaction, and rechecks the count and status
 * inside it.
 */
import { LEAVE_STATUS_LABELS, canManageFor, isOwn, isParty, type LeaveActor, type LeaveAudience, type LeaveRequest } from "./leave";

/** D-1: 2 MB each, 3 per application. */
export const ATTACH_MAX_BYTES = 2 * 1024 * 1024;
/** DEP-01A D-5: 4 MB in one submission, below the 4.5 MB request limit of the planned host. The rest can be added afterwards. */
export const ATTACH_MAX_TOTAL_BYTES = 4 * 1024 * 1024;
export const ATTACH_MAX_FILES = 3;
export const ATTACH_NAME_MAX = 120;
export const ATTACH_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export type AttachType = typeof ATTACH_TYPES[number];
export const ATTACH_LABELS: Record<AttachType, string> = { "application/pdf": "PDF", "image/jpeg": "JPEG", "image/png": "PNG" };
const EXTENSIONS: Record<AttachType, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };
export const ATTACH_ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";
export const ATTACH_HINT = `Up to ${ATTACH_MAX_FILES} files: PDF, JPEG or PNG, 2 MB each and 4 MB at a time.`;

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const startsWith = (bytes: Uint8Array, prefix: readonly number[]) => bytes.length >= prefix.length && prefix.every((b, i) => bytes[i] === b);

/** The type identified by the file's first bytes, never by its name or the browser's type. */
export function sniffType(bytes: Uint8Array): AttachType | null {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf"; // %PDF-
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, PNG)) return "image/png";
  return null;
}

/** The base name without folders or control characters, at most 120 characters, keeping the extension. */
export function cleanFileName(name: string, type: AttachType): string {
  const base = (name.split(/[\\/]/).pop() ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  if (!base) return `attachment.${EXTENSIONS[type]}`;
  if (base.length <= ATTACH_NAME_MAX) return base;
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 && base.length - dot <= 6 ? base.slice(dot) : "";
  return `${base.slice(0, ATTACH_NAME_MAX - ext.length).trimEnd()}${ext}`;
}

export const formatBytes = (n: number) => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`;

/** Why these files cannot be sent together, from their count and sizes alone; null when they can. The form asks before sending, the server always. */
export function submissionRefusal(files: readonly { name: string; size: number }[]): string | null {
  if (files.length > ATTACH_MAX_FILES) return `Choose at most ${ATTACH_MAX_FILES} files.`;
  const large = files.find((file) => file.size > ATTACH_MAX_BYTES);
  if (large) return `${large.name || "The file"} is ${formatBytes(large.size)}. Files can be up to 2 MB.`;
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > ATTACH_MAX_TOTAL_BYTES) return `These files are ${formatBytes(total)} together. Send up to 4 MB at a time and add the rest afterwards.`;
  return null;
}

export interface CheckedFile { name: string; type: AttachType; bytes: Uint8Array }
export type FileCheck = { ok: true; file: CheckedFile } | { ok: false; message: string };

/** One uploaded file: not empty, at most 2 MB, and a PDF, JPEG or PNG by content (AC-01). */
export function checkFile(name: string, bytes: Uint8Array): FileCheck {
  const shown = name.split(/[\\/]/).pop()?.trim() || "The file";
  if (!bytes.length) return { ok: false, message: `${shown} is empty.` };
  if (bytes.length > ATTACH_MAX_BYTES) return { ok: false, message: `${shown} is ${formatBytes(bytes.length)}. Files can be up to 2 MB.` };
  const type = sniffType(bytes);
  if (!type) return { ok: false, message: `${shown} is not a PDF, JPEG or PNG.` };
  return { ok: true, file: { name: cleanFileName(name, type), type, bytes } };
}

export interface LeaveAttachment {
  id: number; requestId: number; fileName: string; contentType: AttachType; byteSize: number; sha256: string;
  uploadedByUserId: number; uploadedAt: string; removedByUserId: number | null; removedAt: string | null;
}
export const kept = (a: Pick<LeaveAttachment, "removedAt">) => a.removedAt == null;

/** D-3: attachments and their names follow the reason — the full audience only. */
export const seesAttachments = (audience: LeaveAudience) => audience === "full";

/** Who may add (D-2): the applicant, the recorder, or a leave manager of the department. Approvers only read. */
export const mayAttach = (actor: LeaveActor, r: LeaveRequest) => isParty(actor, r) || canManageFor(actor, r.departmentId);

/** Why files cannot be added now; null when allowed. Rechecked inside the leave lock. */
export function attachRefusal(actor: LeaveActor, r: LeaveRequest, keptCount: number, adding: number): string | null {
  if (!mayAttach(actor, r)) return "Only the applicant, whoever recorded it, or a leave manager can add files.";
  if (r.status !== "pending" && r.status !== "approved") return `This application is ${LEAVE_STATUS_LABELS[r.status].toLowerCase()}; files cannot be added.`;
  if (adding < 1) return "Choose a file.";
  if (keptCount + adding > ATTACH_MAX_FILES) {
    const left = Math.max(ATTACH_MAX_FILES - keptCount, 0);
    return left ? `Only ${left} more ${left === 1 ? "file" : "files"} can be added (${ATTACH_MAX_FILES} at most).` : `This application already has ${ATTACH_MAX_FILES} files.`;
  }
  return null;
}

/** D-2: removed only while pending, by its uploader or the applicant. After a decision files stay as evidence. */
export function detachRefusal(actor: LeaveActor, r: LeaveRequest, a: Pick<LeaveAttachment, "uploadedByUserId" | "removedAt">): string | null {
  if (!kept(a)) return "This file was already removed.";
  if (r.status !== "pending") return "After a decision, files stay as evidence and cannot be removed.";
  if (a.uploadedByUserId !== actor.userId && !isOwn(actor, r) && r.applicantUserId !== actor.userId) return "Only whoever added the file or the applicant can remove it.";
  return null;
}
