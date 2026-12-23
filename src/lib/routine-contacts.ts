/**
 * CON-01: the people printed on the last page of the official routine. Pure rules, no database.
 * A class representative belongs to one batch of the term; query contacts are printed in their own order.
 */
import { PHONE_PATTERN } from "./teacher-records";

type Stream = "HSC" | "DIPLOMA";
export interface ContactBatch { id: number; stream: Stream; label: string }
export interface RepresentativeRow { batchId: number; fullName: string; phone: string; publishPhone: boolean }
export interface QueryContactRow { id: number | null; fullName: string; designation: string; phone: string; publishPhone: boolean }
export interface ContactRows { representatives: RepresentativeRow[]; contacts: QueryContactRow[] }

export const CONTACT_NAME_LIMIT = 120, CONTACT_LIMIT = 12;
export const fieldKey = (list: "representative" | "contact", key: number, field: "fullName" | "designation" | "phone") => `${list}-${key}-${field}`;

/** HSC first, then the oldest batch first, as on the printed page. */
export function byPrintOrder(a: ContactBatch, b: ContactBatch): number {
  return (a.stream === b.stream ? 0 : a.stream === "HSC" ? -1 : 1) || a.label.localeCompare(b.label, "en", { numeric: true }) || a.id - b.id;
}

/** One line for each batch of the term, also without an entry; nobody for a batch that is not in the term (D-5). */
export function representativesOfTerm<R extends { batchId: number; fullName: string | null; phone: string | null; publishPhone: boolean; isActive: boolean }>(batches: readonly ContactBatch[], rows: readonly R[]) {
  const byBatch = new Map(rows.filter((row) => row.isActive).map((row) => [row.batchId, row]));
  return [...batches].sort(byPrintOrder).map((batch, sortOrder) => {
    const row = byBatch.get(batch.id);
    return { batchId: batch.id, stream: batch.stream, batchLabel: batch.label, fullName: row?.fullName?.trim() || null, phone: row?.phone ?? null, publishPhone: row?.publishPhone ?? false, isActive: true, sortOrder };
  });
}

/** A different name is a different person, so the agreement to print the mobile does not carry over (D-3). */
export function renamed<T extends { fullName: string; publishPhone: boolean }>(row: T, fullName: string): T {
  return { ...row, fullName, publishPhone: fullName.trim() === row.fullName.trim() && row.publishPhone };
}

const emptyRepresentative = (row: RepresentativeRow) => !row.fullName.trim() && !row.phone.trim();
/** Fills only rows without a name and mobile, and the query contacts only when there are none. */
export function fillFrom(rows: ContactRows, earlier: ContactRows): ContactRows {
  const byBatch = new Map(earlier.representatives.map((row) => [row.batchId, row]));
  return {
    representatives: rows.representatives.map((row) => emptyRepresentative(row) ? byBatch.get(row.batchId) ?? row : row),
    contacts: rows.contacts.some((row) => row.fullName.trim() || row.designation.trim() || row.phone.trim()) ? rows.contacts : earlier.contacts.map((row) => ({ ...row, id: null })),
  };
}

const text = (value: unknown) => typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
const identifier = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** The submitted rows, or what is wrong beside each field. `null` means that this was not sent by the page. */
export function parseContacts(input: unknown): { rows: ContactRows } | { errors: Record<string, string[]> } | null {
  if (!record(input) || !Array.isArray(input.representatives) || !Array.isArray(input.contacts)) return null;
  if (![...input.representatives, ...input.contacts].every(record)) return null;
  const errors: Record<string, string[]> = {};
  const fail = (key: string, message: string) => { (errors[key] ??= []).push(message); };
  const checkName = (key: string, value: string) => { if (value.length > CONTACT_NAME_LIMIT) fail(key, `Keep this to ${CONTACT_NAME_LIMIT} characters.`); };
  const checkPhone = (key: string, value: string) => { if (value && !PHONE_PATTERN.test(value)) fail(key, "Use digits, spaces, + and - only, up to 30 characters."); };

  const representatives: RepresentativeRow[] = [];
  for (const row of input.representatives as Record<string, unknown>[]) {
    if (!identifier(row.batchId) || representatives.some((other) => other.batchId === row.batchId)) return null;
    const batchId = row.batchId, fullName = text(row.fullName), phone = text(row.phone);
    checkName(fieldKey("representative", batchId, "fullName"), fullName); checkPhone(fieldKey("representative", batchId, "phone"), phone);
    if (phone && !fullName) fail(fieldKey("representative", batchId, "fullName"), "Enter the name for this mobile, or clear the mobile.");
    representatives.push({ batchId, fullName, phone, publishPhone: row.publishPhone === true && !!phone });
  }
  const contacts: QueryContactRow[] = [];
  for (const [index, row] of (input.contacts as Record<string, unknown>[]).entries()) {
    if (row.id !== null && (!identifier(row.id) || contacts.some((other) => other.id === row.id))) return null;
    const fullName = text(row.fullName), designation = text(row.designation), phone = text(row.phone);
    for (const [field, value, label] of [["fullName", fullName, "name"], ["designation", designation, "role"], ["phone", phone, "mobile"]] as const) {
      if (!value) fail(fieldKey("contact", index, field), `Enter the ${label}, or remove this contact.`);
    }
    checkName(fieldKey("contact", index, "fullName"), fullName); checkName(fieldKey("contact", index, "designation"), designation); checkPhone(fieldKey("contact", index, "phone"), phone);
    contacts.push({ id: row.id as number | null, fullName, designation, phone, publishPhone: row.publishPhone === true });
  }
  if (contacts.length > CONTACT_LIMIT) return null;
  return Object.keys(errors).length ? { errors } : { rows: { representatives, contacts } };
}

/** What the history keeps of an entry: never the number (D-6). */
export function withoutNumber<T extends { phone: string }>(row: T): Omit<T, "phone"> {
  const { phone: _phone, ...kept } = row;
  return kept;
}
