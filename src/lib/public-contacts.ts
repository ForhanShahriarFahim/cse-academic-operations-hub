/**
 * AUTH-01A (D-1, D-2, D-3): pure, database-free D-02 source-bounded public
 * contact projection for immutable routine publications.
 *
 * Enforces the exact allowlist from docs/decisions/INSTITUTIONAL_DECISIONS.md#d-02--public-contact-scope:
 * - Named teachers scheduled in this publication (no unresolved codes, no UT/vacancy
 *   placeholders, no inactive/unscheduled directory rows, no internal notes/load/ids).
 * - Active class representatives for batches present in this publication (strictly
 *   from class_representatives, never from the student directory).
 * - Department query contacts (purpose = "routine_query"; role/mobile only, no email).
 * - Explicit opt-outs and enabled=false redaction; frozen immutably in schemaVersion 6.
 */

export const PUBLIC_CONTACTS_POLICY_VERSION = "d-02-v1" as const;

export interface PublicTeacherContact {
  shortCode: string;
  fullName: string;
  designation: string | null;
  phone: string | null;
  email: string | null;
}

export interface PublicRepresentativeContact {
  stream: "HSC" | "DIPLOMA";
  batchLabel: string;
  fullName: string | null;
  phone: string | null;
  sortOrder: number;
}

export interface PublicQueryContact {
  fullName: string;
  designation: string;
  phone: string | null;
  sortOrder: number;
}

export interface PublicContactsProjection {
  policyVersion: typeof PUBLIC_CONTACTS_POLICY_VERSION;
  enabled: boolean;
  sourceLabel: string | null;
  teachers: PublicTeacherContact[];
  vacancyCodes: string[];
  classRepresentatives: PublicRepresentativeContact[];
  queryContacts: PublicQueryContact[];
}

export interface PublicContactsSummary {
  enabled: boolean;
  teacherCount: number;
  teachersWithPhone: number;
  teachersWithEmail: number;
  teachersOmittedPhone: number;
  teachersOmittedEmail: number;
  teachersOptedOutPhone: number;
  teachersOptedOutEmail: number;
  vacancyCodes: string[];
  excludedUnresolvedCount: number;
  excludedUnscheduledCount: number;
  representativeCount: number;
  unlistedRepresentativeCount: number;
  /** Batches that print "Not listed" (CON-01 D-4). */
  unlistedBatches: string[];
  representativesOptedOutPhone: number;
  queryContactCount: number;
  queryContactsOptedOutPhone: number;
}

export interface ProjectPublicContactsInput {
  enabled: boolean;
  sourceLabel?: string | null;
  scheduledTeacherCodes: Iterable<string>;
  publishedBatches: ReadonlyArray<{ stream: "HSC" | "DIPLOMA"; label: string }>;
  teachers: ReadonlyArray<{
    shortCode: string;
    fullName: string;
    designation: string | null;
    phone: string | null;
    email: string | null;
    status: string;
    publishPhone?: boolean;
    publishEmail?: boolean;
  }>;
  classRepresentatives: ReadonlyArray<{
    stream: "HSC" | "DIPLOMA";
    batchLabel: string;
    fullName: string | null;
    phone: string | null;
    sortOrder: number;
    isActive?: boolean;
    publishPhone?: boolean;
  }>;
  queryContacts: ReadonlyArray<{
    fullName: string;
    designation: string;
    phone: string | null;
    sortOrder: number;
    purpose?: string;
    publishPhone?: boolean;
  }>;
}

function cleanText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isPlaceholderStatus(status: string): boolean {
  return status === "unresolved" || status === "vacancy";
}

/**
 * Projects strictly allowlisted D-02 public contacts for a publication snapshot.
 * Never returns extra fields from input objects.
 */
export function projectPublicContacts(input: ProjectPublicContactsInput): PublicContactsProjection {
  const scheduled = new Set<string>();
  for (const raw of input.scheduledTeacherCodes) {
    const code = cleanText(raw);
    if (code) scheduled.add(code);
  }
  const batchKeys = new Set(input.publishedBatches.map((b) => `${b.stream}|${b.label}`));

  const vacancySet = new Set<string>();
  const teachers: PublicTeacherContact[] = [];
  const seenTeachers = new Set<string>();

  for (const teacher of input.teachers) {
    const shortCode = cleanText(teacher.shortCode);
    if (!shortCode || !scheduled.has(shortCode) || seenTeachers.has(shortCode)) continue;
    seenTeachers.add(shortCode);
    if (teacher.status === "vacancy") {
      vacancySet.add(shortCode);
      continue;
    }
    if (teacher.status === "unresolved") continue;
    const allowPhone = input.enabled && teacher.publishPhone !== false;
    const allowEmail = input.enabled && teacher.publishEmail !== false;
    teachers.push({
      shortCode,
      fullName: cleanText(teacher.fullName) ?? shortCode,
      designation: cleanText(teacher.designation),
      phone: allowPhone ? cleanText(teacher.phone) : null,
      email: allowEmail ? cleanText(teacher.email) : null,
    });
  }
  teachers.sort((a, b) => a.shortCode.localeCompare(b.shortCode));
  const vacancyCodes = [...vacancySet].sort((a, b) => a.localeCompare(b));

  const classRepresentatives: PublicRepresentativeContact[] = [];
  const seenReps = new Set<string>();
  for (const rep of input.classRepresentatives) {
    if (rep.isActive === false) continue;
    const key = `${rep.stream}|${rep.batchLabel}`;
    if (!batchKeys.has(key) || seenReps.has(key)) continue;
    seenReps.add(key);
    const fullName = cleanText(rep.fullName);
    const allowPhone = input.enabled && fullName !== null && rep.publishPhone !== false;
    classRepresentatives.push({
      stream: rep.stream,
      batchLabel: rep.batchLabel,
      fullName,
      phone: allowPhone ? cleanText(rep.phone) : null,
      sortOrder: rep.sortOrder,
    });
  }
  classRepresentatives.sort((a, b) => a.sortOrder - b.sortOrder || a.stream.localeCompare(b.stream) || a.batchLabel.localeCompare(b.batchLabel));

  const queryContacts: PublicQueryContact[] = [];
  for (const contact of input.queryContacts) {
    if (contact.purpose != null && contact.purpose !== "routine_query") continue;
    const fullName = cleanText(contact.fullName);
    const designation = cleanText(contact.designation);
    if (!fullName || !designation) continue;
    const allowPhone = input.enabled && contact.publishPhone !== false;
    queryContacts.push({
      fullName,
      designation,
      phone: allowPhone ? cleanText(contact.phone) : null,
      sortOrder: contact.sortOrder,
    });
  }
  queryContacts.sort((a, b) => a.sortOrder - b.sortOrder || a.fullName.localeCompare(b.fullName));

  return {
    policyVersion: PUBLIC_CONTACTS_POLICY_VERSION,
    enabled: Boolean(input.enabled),
    sourceLabel: cleanText(input.sourceLabel),
    teachers,
    vacancyCodes,
    classRepresentatives,
    queryContacts,
  };
}

/** Summarizes what a D-02 projection includes and omits for coordinator/approver review. */
export function summarizePublicContacts(input: ProjectPublicContactsInput): PublicContactsSummary {
  const projection = projectPublicContacts(input);
  const scheduled = new Set<string>();
  for (const raw of input.scheduledTeacherCodes) {
    const code = cleanText(raw);
    if (code) scheduled.add(code);
  }
  const batchKeys = new Set(input.publishedBatches.map((b) => `${b.stream}|${b.label}`));

  let excludedUnresolvedCount = 0;
  let excludedUnscheduledCount = 0;
  let teachersOptedOutPhone = 0;
  let teachersOptedOutEmail = 0;
  for (const teacher of input.teachers) {
    const code = cleanText(teacher.shortCode);
    if (!code || !scheduled.has(code)) {
      if (!isPlaceholderStatus(teacher.status)) excludedUnscheduledCount += 1;
      continue;
    }
    if (teacher.status === "unresolved") {
      excludedUnresolvedCount += 1;
      continue;
    }
    if (teacher.status === "vacancy") continue;
    if (teacher.publishPhone === false && cleanText(teacher.phone)) teachersOptedOutPhone += 1;
    if (teacher.publishEmail === false && cleanText(teacher.email)) teachersOptedOutEmail += 1;
  }

  let representativesOptedOutPhone = 0;
  for (const rep of input.classRepresentatives) {
    if (rep.isActive === false) continue;
    if (!batchKeys.has(`${rep.stream}|${rep.batchLabel}`)) continue;
    if (cleanText(rep.fullName) && rep.publishPhone === false && cleanText(rep.phone)) {
      representativesOptedOutPhone += 1;
    }
  }

  let queryContactsOptedOutPhone = 0;
  for (const contact of input.queryContacts) {
    if (contact.purpose != null && contact.purpose !== "routine_query") continue;
    if (contact.publishPhone === false && cleanText(contact.phone)) queryContactsOptedOutPhone += 1;
  }

  const unlisted = projection.classRepresentatives.filter((r) => r.fullName === null);
  const teachersWithPhone = projection.teachers.filter((t) => t.phone !== null).length;
  const teachersWithEmail = projection.teachers.filter((t) => t.email !== null).length;

  return {
    enabled: projection.enabled,
    teacherCount: projection.teachers.length,
    teachersWithPhone,
    teachersWithEmail,
    teachersOmittedPhone: projection.teachers.length - teachersWithPhone,
    teachersOmittedEmail: projection.teachers.length - teachersWithEmail,
    teachersOptedOutPhone,
    teachersOptedOutEmail,
    vacancyCodes: projection.vacancyCodes,
    excludedUnresolvedCount,
    excludedUnscheduledCount,
    representativeCount: projection.classRepresentatives.length,
    unlistedRepresentativeCount: unlisted.length,
    unlistedBatches: unlisted.map((r) => `${r.stream === "HSC" ? "HSC" : "Diploma"}-${r.batchLabel}`),
    representativesOptedOutPhone,
    queryContactCount: projection.queryContacts.length,
    queryContactsOptedOutPhone,
  };
}

/** Explicit human-readable footnote when vacancy placeholder codes appear in the routine. */
export function vacancyPlaceholderNote(vacancyCodes: readonly string[]): string | null {
  if (vacancyCodes.length === 0) return null;
  if (vacancyCodes.length === 1 && vacancyCodes[0] === "UT") {
    return "UT = Upcoming Teacher (unassigned placeholder; contact the department coordinators below).";
  }
  return `${vacancyCodes.join(", ")} = Upcoming teacher placeholder (unassigned; contact the department coordinators below).`;
}

export const REDACTED_CONTACTS_NOTE = "Contact details are not included in this published version.";

/**
 * Strict runtime allowlist validator and projector for stored `publicContacts` JSON.
 * Never returns raw stored JSON keys outside the D-02 schema.
 */
export function validatePublicContacts(value: unknown): PublicContactsProjection | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.policyVersion !== PUBLIC_CONTACTS_POLICY_VERSION) return null;
  if (typeof raw.enabled !== "boolean") return null;
  if (raw.sourceLabel !== null && typeof raw.sourceLabel !== "string") return null;
  if (!Array.isArray(raw.teachers) || !Array.isArray(raw.vacancyCodes) || !Array.isArray(raw.classRepresentatives) || !Array.isArray(raw.queryContacts)) {
    return null;
  }

  const enabled = raw.enabled;
  const teachers: PublicTeacherContact[] = [];
  for (const item of raw.teachers) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    if (typeof row.shortCode !== "string" || typeof row.fullName !== "string") return null;
    if (row.designation !== null && typeof row.designation !== "string") return null;
    if (row.phone !== null && typeof row.phone !== "string") return null;
    if (row.email !== null && typeof row.email !== "string") return null;
    teachers.push({
      shortCode: row.shortCode,
      fullName: row.fullName,
      designation: row.designation,
      phone: enabled ? cleanText(row.phone) : null,
      email: enabled ? cleanText(row.email) : null,
    });
  }

  const vacancyCodes: string[] = [];
  for (const code of raw.vacancyCodes) {
    if (typeof code !== "string" || !code.trim()) return null;
    vacancyCodes.push(code.trim());
  }

  const classRepresentatives: PublicRepresentativeContact[] = [];
  for (const item of raw.classRepresentatives) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    if (row.stream !== "HSC" && row.stream !== "DIPLOMA") return null;
    if (typeof row.batchLabel !== "string") return null;
    if (row.fullName !== null && typeof row.fullName !== "string") return null;
    if (row.phone !== null && typeof row.phone !== "string") return null;
    if (typeof row.sortOrder !== "number" || !Number.isFinite(row.sortOrder)) return null;
    const fullName = cleanText(row.fullName);
    classRepresentatives.push({
      stream: row.stream,
      batchLabel: row.batchLabel,
      fullName,
      phone: enabled && fullName !== null ? cleanText(row.phone) : null,
      sortOrder: row.sortOrder,
    });
  }

  const queryContacts: PublicQueryContact[] = [];
  for (const item of raw.queryContacts) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    if (typeof row.fullName !== "string" || typeof row.designation !== "string") return null;
    if (row.phone !== null && typeof row.phone !== "string") return null;
    if (typeof row.sortOrder !== "number" || !Number.isFinite(row.sortOrder)) return null;
    queryContacts.push({
      fullName: row.fullName,
      designation: row.designation,
      phone: enabled ? cleanText(row.phone) : null,
      sortOrder: row.sortOrder,
    });
  }

  return {
    policyVersion: PUBLIC_CONTACTS_POLICY_VERSION,
    enabled,
    sourceLabel: cleanText(raw.sourceLabel),
    teachers,
    vacancyCodes,
    classRepresentatives,
    queryContacts,
  };
}
