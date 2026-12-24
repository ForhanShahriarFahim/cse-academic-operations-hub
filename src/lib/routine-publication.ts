/**
 * Routine publication core (BUG-25, GOV-01A). Server-only and deliberately not a
 * Server Action module: the only caller that publishes is the reviewed
 * publication action, which passes an approved, unchanged request.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditEvents, scheduleVersions } from "@/db/schema";
import type { PortalData } from "./data";
import { analyzeSchedule, type Issue } from "./conflicts";
import { buildSnapshot, type PublicationSnapshotV3 } from "./serialize";
import { stale, type ActionResult } from "./action-result";
import { isUniqueViolation } from "./db-errors";
import { roomAssignmentGuard } from "./room-transaction";
import { checkPublicationMaintenance } from "./room-publication-maintenance";
import { contentFingerprint } from "./publication-fingerprint";
import { compareRoutines, digestOf, type RequestDigest, type RoutineComparison } from "./publication-review";
import { batchesOfTerm, gridOfTerm } from "./routine-projection";
import { projectPublicContacts, summarizePublicContacts, type ProjectPublicContactsInput, type PublicContactsSummary } from "./public-contacts";
import { toPublishedInstitutionHeader } from "./institution-profile";
import type { Actor } from "./auth/policy";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** First key of the per-term publication advisory lock (BUG-25); the second key is the term id. */
const PUBLICATION_LOCK = 61025;
const publishedAtText = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
export const PUBLICATION_PAGE_STALE = "The version list on this page is out of date. Nothing was published. Refresh the page, review the current version, then publish again if a new version is still needed.";

/**
 * Serializes publication work of one term. Lock order: term context (held by the
 * caller) -> this lock -> room rows. Taken before any draft read, so a waiting
 * caller sees the winner's committed rows. Released when the transaction ends.
 */
export async function lockPublication(termId: number) {
  await db.execute(sql`select pg_advisory_xact_lock(${PUBLICATION_LOCK}::integer, ${termId}::integer)`);
}

export interface Candidate {
  snapshot: PublicationSnapshotV3;
  fingerprint: string;
  issues: Issue[];
  blockers: Issue[];
  comparison: RoutineComparison;
  digest: RequestDigest;
  publicContactsSummary: PublicContactsSummary;
}

export function publicContactsInputFrom(data: PortalData, includePublicContacts: boolean): ProjectPublicContactsInput {
  return {
    enabled: includePublicContacts,
    sourceLabel: data.term.name,
    scheduledTeacherCodes: data.meetings.flatMap((m) => m.teachers.map((t) => t.shortCode)),
    publishedBatches: batchesOfTerm(data),
    teachers: data.teachers.map((t) => ({
      shortCode: t.shortCode,
      fullName: t.fullName,
      designation: t.designation,
      phone: t.phone,
      email: t.email,
      status: t.status,
      publishPhone: t.publishPhone,
      publishEmail: t.publishEmail,
    })),
    classRepresentatives: data.classRepresentatives.map((r) => ({
      stream: r.stream,
      batchLabel: r.batchLabel,
      fullName: r.fullName,
      phone: r.phone,
      sortOrder: r.sortOrder,
      isActive: r.isActive,
      publishPhone: r.publishPhone,
    })),
    queryContacts: data.queryContacts.map((q) => ({
      fullName: q.fullName,
      designation: q.designation,
      phone: q.phone || null,
      sortOrder: q.sortOrder,
      purpose: q.purpose,
      publishPhone: q.publishPhone,
    })),
  };
}

/** What publishing the working draft now would contain, compared with the published version. */
export function candidateFrom(data: PortalData, versionNumber = 0, includePublicContacts = true): Candidate {
  const issues = analyzeSchedule({
    meetings: data.meetings, externals: data.externals, breaks: data.breaks,
    grid: data.timeGrid, maintenance: data.maintenance, windows: data.windows,
  });
  const contactsInput = publicContactsInputFrom(data, includePublicContacts);
  const publicContacts = projectPublicContacts(contactsInput);
  const publicContactsSummary = summarizePublicContacts(contactsInput);
  const snapshot = buildSnapshot({
    meetings: data.meetings,
    term: { id: data.term.id, name: data.term.name, academicYear: data.term.academicYear, effectiveFrom: data.term.effectiveFrom },
    versionNumber,
    batches: batchesOfTerm(data),
    breaks: data.breaks,
    externals: data.externals,
    issues,
    metadata: data.publicationMetadata,
    timeGrid: gridOfTerm(data),
    publicContacts,
    institutionHeader: toPublishedInstitutionHeader(data.institution),
  });
  const published = data.publishedSnapshot ? { versionNumber: data.publishedSnapshot.versionNumber, meetings: data.publishedSnapshot.meetings } : null;
  const comparison = compareRoutines(published, data.meetings);
  const blockers = issues.filter((issue) => issue.severity === "blocker");
  return {
    snapshot,
    fingerprint: contentFingerprint(snapshot),
    issues,
    blockers,
    comparison,
    digest: digestOf(data.meetings.length, issues.length - blockers.length, comparison),
    publicContactsSummary,
  };
}

export const blockedMessage = (count: number) => `Publication blocked — ${count} blocking issue(s) must be resolved first.`;

export async function latestVersion(termId: number) {
  const [latest] = await db.select().from(scheduleVersions)
    .where(eq(scheduleVersions.termId, termId))
    .orderBy(desc(scheduleVersions.versionNumber), desc(scheduleVersions.id)).limit(1);
  return latest ?? null;
}

/**
 * `expectedLatestVersionId` is the highest-numbered version the page showed
 * (null when it showed none). It is untrusted input: anything but the current
 * latest version, including a missing value, publishes nothing.
 */
export function latestVersionStale(latest: Awaited<ReturnType<typeof latestVersion>>, expectedLatestVersionId: unknown): ActionResult | null {
  const expected = expectedLatestVersionId === null || (typeof expectedLatestVersionId === "number" && Number.isSafeInteger(expectedLatestVersionId) && expectedLatestVersionId > 0)
    ? expectedLatestVersionId : undefined;
  if (expected !== undefined && (latest?.id ?? null) === expected) return null;
  return stale(expected !== undefined && latest?.state === "published" && latest.publishedAt
    ? `Version ${latest.versionNumber} was published by ${latest.publishedBy ?? "another approver"} on ${publishedAtText.format(latest.publishedAt)} while this page was open. Nothing was published. Review the current version, then publish again if a new version is still needed.`
    : PUBLICATION_PAGE_STALE);
}

/**
 * Cut the next version from `data` in one transaction: supersede the published
 * version, insert the new one, write the `publish` audit event and run `link`
 * (the request update) with the new version. The caller holds the term context
 * and the publication lock and has checked blockers and the request.
 */
export async function cutVersion(input: {
  actor: Actor; data: PortalData; candidate: Candidate; latest: Awaited<ReturnType<typeof latestVersion>>;
  changeSummary: string; requestId: number;
  link: (tx: Transaction, versionId: number) => Promise<void>;
}): Promise<{ versionNumber: number } | ActionResult> {
  const { actor, data, candidate, latest } = input;
  const nextVersion = (latest?.versionNumber ?? 0) + 1;
  const snapshot = { ...candidate.snapshot, versionNumber: nextVersion, generatedAt: new Date().toISOString() };
  let failure: ActionResult | null;
  try {
    failure = await roomAssignmentGuard(async () => { await db.transaction(async (tx) => {
      const maintenanceCheck = await checkPublicationMaintenance(tx, data);
      await tx.update(scheduleVersions)
        .set({ state: "superseded", effectiveTo: data.term.effectiveFrom })
        .where(and(eq(scheduleVersions.termId, data.term.id), eq(scheduleVersions.state, "published")));
      const [v] = await tx.insert(scheduleVersions).values({
        termId: data.term.id,
        versionNumber: nextVersion,
        state: "published",
        effectiveFrom: data.term.effectiveFrom,
        publishedAt: new Date(),
        publishedBy: actor.displayName,
        changeSummary: input.changeSummary,
        snapshot,
      }).returning();
      await input.link(tx, v.id);
      await tx.insert(auditEvents).values({
        actor: actor.displayName,
        actorUserId: actor.id,
        actorDisplayName: actor.displayName,
        actorKind: "user",
        action: "publish",
        entity: "schedule_version",
        entityId: v.id,
        before: latest ? { versionNumber: latest.versionNumber, state: latest.state } : null,
        after: { versionNumber: nextVersion, state: "published", meetingCount: data.meetings.length },
        detail: { version: nextVersion, warnings: candidate.issues.length, maintenanceCheck, requestId: input.requestId, fingerprint: candidate.fingerprint },
      });
    }); });
  } catch (error) {
    // Backstop: a version row written outside the lock. The transaction is
    // rolled back, so the supersede, request and audit rows are not kept.
    if (isUniqueViolation(error)) return stale("Another version was saved for this routine at the same moment. Nothing was published. Refresh the page, review the current version, then publish again if a new version is still needed.");
    throw error;
  }
  return failure ?? { versionNumber: nextVersion };
}
