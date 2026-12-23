import { createHash } from "node:crypto";
import { and, count, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { db, databaseReadBatch } from "@/db";
import { academicTerms, academicPolicies, meetings, teachingGroups, batches, batchTermPlacements, periodPatterns, dayPlans, scheduleVersions, termRollovers } from "@/db/schema";
import { authorize } from "./auth";
import { readTermContext } from "./term-context";
import { eligibleCohort } from "./rollover";
import { validateStartingPolicy, validateTermFields } from "./term-records";
import { isPublishedSnapshot } from "./public-routine";
import { TERM_PROTECTED_TABLES } from "./term-protection";

// Setup-only policy/grid/windows and audit do not freeze draft identity. All
// other direct term FKs protect both direct and indirect business descendants.
export async function termProtectedUse(termId: number) {
  const counts = await databaseReadBatch(TERM_PROTECTED_TABLES.map(table => async () => {
    const result = await db.execute<{ count: number }>(sql`select count(*)::int as count from ${sql.identifier(table)} where term_id = ${termId}`);
    return { table, count: Number(result.rows[0]?.count ?? 0) };
  }));
  return counts.filter(item => item.count > 0);
}
export async function getTermSummary(termId: number) {
  if (!Number.isSafeInteger(termId) || termId < 1) return null;
  const [term] = await db.select().from(academicTerms).where(eq(academicTerms.id, termId)).limit(1);
  if (!term) return null;
  const [policies, uses, classes, placements, patterns, plans, versions] = await databaseReadBatch([
    () => db.select().from(academicPolicies).where(eq(academicPolicies.termId, termId)).limit(1),
    () => termProtectedUse(termId),
    () => db.select({ count: count() }).from(meetings).innerJoin(teachingGroups, eq(meetings.teachingGroupId, teachingGroups.id)).where(eq(teachingGroups.termId, termId)),
    () => db.select({ count: count() }).from(batchTermPlacements).where(eq(batchTermPlacements.termId, termId)),
    () => db.select({ count: count() }).from(periodPatterns).where(eq(periodPatterns.termId, termId)),
    () => db.select({ count: count() }).from(dayPlans).where(eq(dayPlans.termId, termId)),
    () => db.select({ id: scheduleVersions.id, versionNumber: scheduleVersions.versionNumber, state: scheduleVersions.state, publishedAt: scheduleVersions.publishedAt, snapshot: scheduleVersions.snapshot })
      .from(scheduleVersions).where(eq(scheduleVersions.termId, termId)).orderBy(desc(scheduleVersions.versionNumber))
  ]);
  const policy = policies[0] ?? null;
  const ready = validateTermFields(term).ok && policy != null && validateStartingPolicy(policy).ok;
  return { term, policy, uses, editable: term.status === "draft" && !uses.length, ready,
    counts: { classes: classes[0].count, placements: placements[0].count, patterns: patterns[0].count, dayPlans: plans[0].count },
    versions: versions.map(({snapshot,...version}) => ({ ...version, available: isPublishedSnapshot(snapshot), publishedAt: version.publishedAt?.toISOString() ?? null })),
  };
}
export async function getTermDirectory() {
  await authorize("view_internal_portal");
  const terms = await db.select().from(academicTerms).orderBy(desc(academicTerms.academicYear), desc(academicTerms.startDate), desc(academicTerms.id));
  return terms;
}
export async function getTermWorkspace(termId: number) {
  await authorize("view_internal_portal");
  return getTermSummary(termId);
}
/**
 * TERM-01: the earlier term whose batches can still be moved up into this unused draft, or null.
 * Preparation is refused once a term is active, so activating without it cannot be repaired.
 */
export async function unpreparedSource(target: NonNullable<Awaited<ReturnType<typeof getTermSummary>>>) {
  if (!target.editable) return null;
  const [receipt] = await db.select({ id: termRollovers.id }).from(termRollovers).where(eq(termRollovers.targetTermId, target.term.id)).limit(1);
  if (receipt) return null;
  const rows = await db.select({ id: academicTerms.id, name: academicTerms.name, termStatus: academicTerms.status, batch: batches, semester: batchTermPlacements.semester })
    .from(batchTermPlacements).innerJoin(academicTerms, eq(academicTerms.id, batchTermPlacements.termId)).innerJoin(batches, eq(batches.id, batchTermPlacements.batchId))
    .where(and(inArray(academicTerms.status, ["active", "completed"]), lt(academicTerms.startDate, target.term.startDate)))
    .orderBy(desc(academicTerms.startDate), desc(academicTerms.id));
  const usable = rows.filter(row => eligibleCohort({ ...row.batch, semester: row.semester, studentCount: null, confidence: "unknown" }));
  const source = usable.find(row => row.termStatus === "active") ?? usable[0];
  return source ? { id: source.id, name: source.name, batches: usable.filter(row => row.id === source.id).length } : null;
}
export async function activationEvidence(termId: number) {
  const context = await readTermContext();
  const target = await getTermSummary(termId);
  if (!target) return null;
  const active = context.state.kind === "one" ? await getTermSummary(context.state.term.id) : null;
  const unprepared = await unpreparedSource(target);
  const evidence = { generation: context.generation, unprepared, activeState: context.state.kind, activeId: active?.term.id ?? null,
    active: active && { term: active.term, counts: active.counts, versions: active.versions },
    target: { term: target.term, policy: target.policy, counts: target.counts, versions: target.versions, uses: target.uses },
  };
  return { target, active, context, unprepared, fingerprint: createHash("sha256").update(JSON.stringify(evidence)).digest("hex") };
}
export async function hasIdentityDuplicate(name: string, academicYear: number, excludeId?: number) {
  const rows = await db.select({ id: academicTerms.id, name: academicTerms.name }).from(academicTerms).where(and(eq(academicTerms.academicYear, academicYear)));
  const key = name.trim().replace(/\s+/g, " ").toLowerCase();
  return rows.some(row => row.id !== excludeId && row.name.trim().replace(/\s+/g, " ").toLowerCase() === key);
}
