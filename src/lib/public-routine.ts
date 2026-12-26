import { and, desc, eq, sql } from "drizzle-orm";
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

export interface PublicRoutineData {
  source: RoutineSource;
  metadata: PublicationRoutineMetadata;
  institution: InstitutionHeader;
}

const MAX_CACHE_ENTRIES = 4;

interface PublicRoutineCacheState {
  entries: Map<string, PublicRoutineData | null>;
  hits: number;
  misses: number;
}

const globalForPublicRoutine = globalThis as typeof globalThis & {
  __pundraPublicRoutineCache?: PublicRoutineCacheState;
};

function cacheState(): PublicRoutineCacheState {
  if (!globalForPublicRoutine.__pundraPublicRoutineCache) {
    globalForPublicRoutine.__pundraPublicRoutineCache = {
      entries: new Map(),
      hits: 0,
      misses: 0,
    };
  }
  return globalForPublicRoutine.__pundraPublicRoutineCache;
}

/** Read-only cache counters for verification tests (WEB-POLISH-01 D-4). */
export function publicRoutineCacheStats(): { hits: number; misses: number; size: number } {
  const state = cacheState();
  return { hits: state.hits, misses: state.misses, size: state.entries.size };
}

/** Reset the in-memory public routine snapshot cache (used by tests). */
export function clearPublicRoutineCache(): void {
  const state = cacheState();
  state.entries.clear();
  state.hits = 0;
  state.misses = 0;
}

function deepFreeze<T>(value: T): T {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value as Record<string, unknown>)) {
    deepFreeze(child);
  }
  return value;
}

function storeCached(key: string, value: PublicRoutineData | null): void {
  const { entries } = cacheState();
  if (entries.has(key)) entries.delete(key);
  entries.set(key, value);
  while (entries.size > MAX_CACHE_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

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
//
// WEB-POLISH-01 D-4 (DEP-01C F-14): every request verifies the active term and
// fetches only the lightweight published version header (~150 bytes, including
// a server-computed md5 of the snapshot JSON) before reading the ~236 KB
// snapshot column. Warm hits return the frozen parsed snapshot with 0 s staleness.
export async function getPublicRoutineData(): Promise<PublicRoutineData | null> {
  const { state, generation } = await readTermContext();
  if (state.kind === "ambiguous") throw new ActiveTermUnavailable(state.kind);
  if (state.kind === "none") return null;
  const term = state.term;
  const [meta] = await db.select({
    id: scheduleVersions.id,
    versionNumber: scheduleVersions.versionNumber,
    publishedAt: scheduleVersions.publishedAt,
    snapshotHash: sql<string>`md5(${scheduleVersions.snapshot}::text)`,
  })
    .from(scheduleVersions)
    .where(and(eq(scheduleVersions.termId, term.id), eq(scheduleVersions.state, "published")))
    .orderBy(desc(scheduleVersions.versionNumber))
    .limit(1);
  await assertTermContext({ activeTermId: term.id, generation });
  if (!meta) return null;

  const key = `${term.id}:${meta.id}:${meta.versionNumber}:${meta.publishedAt?.toISOString() ?? ""}:${meta.snapshotHash}`;
  const cache = cacheState();
  if (cache.entries.has(key)) {
    const cached = cache.entries.get(key) ?? null;
    // Refresh recency for LRU eviction.
    cache.entries.delete(key);
    cache.entries.set(key, cached);
    cache.hits += 1;
    return cached;
  }

  cache.misses += 1;
  const [version] = await db.select({
    snapshot: scheduleVersions.snapshot,
    publishedAt: scheduleVersions.publishedAt,
    versionNumber: scheduleVersions.versionNumber,
    snapshotHash: sql<string>`md5(${scheduleVersions.snapshot}::text)`,
  })
    .from(scheduleVersions)
    .where(and(
      eq(scheduleVersions.id, meta.id),
      eq(scheduleVersions.termId, term.id),
      eq(scheduleVersions.state, "published"),
    ))
    .limit(1);
  await assertTermContext({ activeTermId: term.id, generation });
  if (!version || !isPublishedSnapshot(version.snapshot)) {
    if (version && version.snapshotHash === meta.snapshotHash) storeCached(key, null);
    return null;
  }
  const snapshot = version.snapshot.schemaVersion >= 5
    ? frozenPublication(version.snapshot, term.id, version.versionNumber)
    : version.snapshot;
  if (!snapshot) {
    if (version.snapshotHash === meta.snapshotHash) storeCached(key, null);
    return null;
  }
  // Schema 6 carries an explicit, strictly validated D-02 publicContacts projection;
  // legacy snapshots (v3-v5) stay unconditionally redacted (D-3).
  const metadata = snapshot.schemaVersion === 6 ? snapshot.metadata : publicMetadata(snapshot.metadata);
  const institution = fromPublishedInstitutionHeader(snapshot.schemaVersion === 6 ? snapshot.institutionHeader : undefined);
  const result = deepFreeze<PublicRoutineData>({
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
  });
  const finalKey = `${term.id}:${meta.id}:${version.versionNumber}:${version.publishedAt?.toISOString() ?? ""}:${version.snapshotHash}`;
  storeCached(finalKey, result);
  return result;
}
