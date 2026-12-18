/**
 * SET-01C (#14) — Database reads for the Actionable Institutional Decision Register (D-4).
 */
import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { databaseReadBatch, db } from "@/db";
import { academicTerms, institutionalDecisions, portalUsers } from "@/db/schema";
import {
  DECISION_MODULES,
  type DecisionCategory,
  type DecisionModule,
  type DecisionRowView,
  type DecisionStatus,
} from "./decision-register";

type Reader = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export const DECISION_LOCK = 61038;

export async function lockDecisionRow(id: number, reader: Reader = db) {
  await reader.execute(sql`select pg_advisory_xact_lock(${DECISION_LOCK}::integer, ${id}::integer)`);
}

const allowedModules = new Set<string>(DECISION_MODULES);

export async function loadDecisionRegister(reader: Reader = db): Promise<DecisionRowView[]> {
  const rows = await reader.select().from(institutionalDecisions)
    .orderBy(asc(institutionalDecisions.sortOrder), asc(institutionalDecisions.code), asc(institutionalDecisions.id));

  const userIds = [...new Set(rows.flatMap((r) => [r.decidedByUserId, r.archivedByUserId, r.updatedByUserId]).filter((id): id is number => id != null))];
  const termIds = [...new Set(rows.map((r) => r.effectiveTermId).filter((id): id is number => id != null))];

  const [users, terms] = await databaseReadBatch([
    () => userIds.length
      ? reader.select({ id: portalUsers.id, name: portalUsers.displayName }).from(portalUsers).where(inArray(portalUsers.id, userIds))
      : Promise.resolve([]),
    () => termIds.length
      ? reader.select({ id: academicTerms.id, name: academicTerms.name }).from(academicTerms).where(inArray(academicTerms.id, termIds))
      : Promise.resolve([]),
  ]);

  const userName = (id: number | null) => (id == null ? null : users.find((u) => u.id === id)?.name ?? "Unknown user");
  const termName = (id: number | null) => (id == null ? null : terms.find((t) => t.id === id)?.name ?? null);

  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    category: row.category as DecisionCategory,
    title: row.title,
    status: row.status as DecisionStatus,
    ownerName: row.ownerName,
    currentAssumption: row.currentAssumption,
    evidence: row.evidence,
    decisionText: row.decisionText,
    effectiveTermId: row.effectiveTermId,
    effectiveTermName: termName(row.effectiveTermId),
    affectedModules: (row.affectedModules ?? []).filter((m): m is DecisionModule => allowedModules.has(m)),
    decidedByName: userName(row.decidedByUserId),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    sortOrder: row.sortOrder,
    revision: row.revision,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    archivedByName: userName(row.archivedByUserId),
    updatedAt: row.updatedAt.toISOString(),
    updatedByName: userName(row.updatedByUserId),
  }));
}

export async function loadDecisionTermOptions(reader: Reader = db): Promise<Array<{ id: number; name: string; status: string }>> {
  return reader.select({
    id: academicTerms.id,
    name: academicTerms.name,
    status: academicTerms.status,
  }).from(academicTerms).orderBy(desc(academicTerms.startDate), desc(academicTerms.id));
}

export async function loadDecisionRowById(id: number, reader: Reader = db) {
  const [row] = await reader.select().from(institutionalDecisions).where(eq(institutionalDecisions.id, id)).limit(1);
  return row ?? null;
}
