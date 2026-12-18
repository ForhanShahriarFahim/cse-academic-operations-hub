import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { scheduleVersions } from "@/db/schema";
import { readTermContext, assertTermContext } from "./term-context";
import { ActiveTermUnavailable } from "./term-state";
import type { RoutineSource } from "./routine-projection";
import type { PublicationSnapshotV3, PublicationRoutineMetadata } from "./serialize";
import { validatePublicContacts } from "./public-contacts";
import {
  fromPublishedInstitutionHeader,
  validatePublishedInstitutionHeader,
  type InstitutionHeader,
} from "./institution-profile";
import { isTimeGrid } from "./time-grid";
import { legacyTimeGrid } from "./time-grid-legacy";
import { frozenPublication } from "./term-publication";

export function isPublishedSnapshot(value: unknown): value is PublicationSnapshotV3 {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (item.schemaVersion === 3
    || ((item.schemaVersion === 4 || item.schemaVersion === 5) && isTimeGrid(item.timeGrid))
    || (item.schemaVersion === 6
      && isTimeGrid(item.timeGrid)
      && validatePublicContacts(item.publicContacts) !== null
      && (item.institutionHeader === undefined || validatePublishedInstitutionHeader(item.institutionHeader) !== null)))
    && typeof item.generatedAt === "string"
    && typeof item.versionNumber === "number" && Array.isArray(item.meetings)
    && Array.isArray(item.batches) && Array.isArray(item.breaks)
    && Array.isArray(item.externalCommitments) && Array.isArray(item.issues)
    && item.metadata != null && typeof item.metadata === "object";
}

export function publicMetadata(metadata: PublicationRoutineMetadata): PublicationRoutineMetadata {
  return {
    ...metadata,
    teachers: metadata.teachers.map((teacher) => ({ ...teacher, phone: null, email: null })),
    classRepresentatives: metadata.classRepresentatives.map((representative) => ({ ...representative, phone: null })),
    queryContacts: metadata.queryContacts.map((contact) => ({ ...contact, phone: "", email: null })),
    sourceReconciliations: [],
    contactsRedacted: true,
  };
}

// No draft loader is reachable through this function. Public output is derived
// exclusively from the effective immutable publication row.
export async function getPublicRoutineData(): Promise<{
  source: RoutineSource;
  metadata: PublicationRoutineMetadata;
  institution: InstitutionHeader;
} | null> {
  const { state, generation } = await readTermContext();
  if (state.kind === "ambiguous") throw new ActiveTermUnavailable(state.kind);
  if (state.kind === "none") return null;
  const term = state.term;
  const [version] = await db.select({ snapshot: scheduleVersions.snapshot, publishedAt: scheduleVersions.publishedAt, versionNumber: scheduleVersions.versionNumber })
    .from(scheduleVersions).where(and(eq(scheduleVersions.termId, term.id), eq(scheduleVersions.state, "published")))
    .orderBy(desc(scheduleVersions.versionNumber)).limit(1);
  await assertTermContext({ activeTermId: term.id, generation });
  if (!version || !isPublishedSnapshot(version.snapshot)) return null;
  const snapshot = version.snapshot.schemaVersion >= 5 ? frozenPublication(version.snapshot, term.id, version.versionNumber) : version.snapshot;
  if (!snapshot) return null;
  // Schema 6 carries an explicit, strictly validated D-02 publicContacts projection;
  // legacy snapshots (v3-v5) stay unconditionally redacted (D-3).
  const metadata = snapshot.schemaVersion === 6 ? snapshot.metadata : publicMetadata(snapshot.metadata);
  const institution = fromPublishedInstitutionHeader(snapshot.schemaVersion === 6 ? snapshot.institutionHeader : undefined);
  return {
    source: {
      kind: "published",
      termName: snapshot.term.name,
      effectiveFrom: snapshot.term.effectiveFrom,
      generatedAt: snapshot.generatedAt,
      versionNumber: snapshot.versionNumber,
      publishedAt: version.publishedAt?.toISOString() ?? null,
      legacyContext: false,
      meetings: snapshot.meetings,
      batches: snapshot.batches,
      breaks: snapshot.breaks,
      timeGrid: snapshot.timeGrid ?? legacyTimeGrid(snapshot.breaks),
      externals: snapshot.externalCommitments,
      issues: snapshot.issues,
    },
    metadata,
    institution,
  };
}
