"use server";

/**
 * SET-01C (#14) — Audited Server Actions for the Institutional Decision Register
 * and Settings change history (D-4, D-6).
 * Decision mutations require `manage_policy`; reading history requires `view_internal_portal`.
 */
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, inDatabaseTransaction } from "@/db";
import { academicTerms, institutionalDecisions } from "@/db/schema";
import { actionActor } from "./auth/action-guard";
import { auditedChange } from "./auth/audit";
import { conflicted, invalid, stale, succeeded, type ActionResult } from "./action-result";
import { isUniqueViolation } from "./db-errors";
import {
  DECISION_MODULES,
  decisionHasChanges,
  validateArchiveDecision,
  validateDecisionCreate,
  validateDecisionUpdate,
  type DecisionCreateInput,
  type DecisionModule,
  type DecisionStatus,
  type DecisionUpdateInput,
} from "./decision-register";
import { lockDecisionRow } from "./decision-register-store";
import { loadSettingsAuditHistory, type SettingsAuditEntry } from "./institution-store";

const refresh = () => revalidatePath("/settings");
const DECISION_STALE = "This decision was updated by someone else. Refresh the page to review the latest record before saving.";
const allowedModules = new Set<string>(DECISION_MODULES);

const inTransaction = <T>(work: () => Promise<T>) => db.transaction((tx) => inDatabaseTransaction(tx, work));

export async function createDecisionAction(input: DecisionCreateInput): Promise<ActionResult> {
  const actor = await actionActor("manage_policy");
  if ("ok" in actor) return actor;

  const parsed = validateDecisionCreate(input ?? ({} as DecisionCreateInput));
  if (!parsed.ok) {
    return invalid(parsed.errors.form?.[0] ?? "Check the highlighted decision fields.", parsed.errors);
  }
  const next = parsed.value;

  try {
    const outcome = await inTransaction(async () => {
      if (next.effectiveTermId != null) {
        const [term] = await db.select({ id: academicTerms.id }).from(academicTerms).where(eq(academicTerms.id, next.effectiveTermId)).limit(1);
        if (!term) return invalid("The selected effective term does not exist.", { effectiveTermId: ["Choose a valid academic term."] });
      }
      const [existing] = await db.select({ id: institutionalDecisions.id }).from(institutionalDecisions).where(eq(institutionalDecisions.code, next.code)).limit(1);
      if (existing) {
        return conflicted(`A decision with code ${next.code} already exists.`, [{
          severity: "blocker",
          title: "Duplicate decision code",
          detail: `Code ${next.code} is already registered.`,
        }]);
      }

      const now = new Date();
      const decided = next.status === "decided";
      const id = await auditedChange("institutional_decision.create", "institutional_decision", async (auditTx) => {
        const [row] = await auditTx.insert(institutionalDecisions).values({
          code: next.code,
          category: next.category,
          title: next.title,
          status: next.status,
          ownerName: next.ownerName,
          currentAssumption: next.currentAssumption,
          evidence: next.evidence,
          decisionText: next.decisionText,
          effectiveTermId: next.effectiveTermId,
          affectedModules: next.affectedModules,
          decidedByUserId: decided ? actor.id : null,
          decidedAt: decided ? now : null,
          sortOrder: next.category === "blocking" ? 50 : 150,
          revision: 1,
          createdByUserId: actor.id,
          createdAt: now,
          updatedByUserId: actor.id,
          updatedAt: now,
        }).returning();
        return { result: row.id, entityId: row.id, after: row };
      }, actor);

      return succeeded(`Decision ${next.code} added to the register.`, { entityId: id });
    });

    if (outcome.ok) refresh();
    return outcome;
  } catch (error) {
    if (isUniqueViolation(error)) {
      return conflicted(`A decision with code ${next.code} already exists.`, [{
        severity: "blocker",
        title: "Duplicate decision code",
        detail: `Code ${next.code} is already registered.`,
      }]);
    }
    throw error;
  }
}

export async function updateDecisionAction(input: DecisionUpdateInput): Promise<ActionResult> {
  const actor = await actionActor("manage_policy");
  if ("ok" in actor) return actor;

  const idNum = typeof input?.id === "number" ? input.id : Number(input?.id);
  if (!Number.isSafeInteger(idNum) || idNum < 1) {
    return invalid("Decision identifier is invalid.");
  }

  const outcome = await inTransaction(async () => {
    await lockDecisionRow(idNum);
    const [current] = await db.select().from(institutionalDecisions).where(eq(institutionalDecisions.id, idNum)).for("update");
    if (!current) return stale("This decision could not be found. Refresh the page.", "missing");

    const parsed = validateDecisionUpdate(input, current.status as DecisionStatus);
    if (!parsed.ok) {
      return invalid(parsed.errors.form?.[0] ?? "Check the highlighted decision fields.", parsed.errors);
    }
    const next = parsed.value;

    if (current.revision !== next.expectedRevision) return stale(DECISION_STALE);
    if (current.archivedAt != null) {
      return conflicted("Archived decisions cannot be edited. Reactivate the item first.", [{
        severity: "blocker",
        title: "Decision is archived",
        detail: `${current.code} is archived.`,
      }]);
    }

    if (next.effectiveTermId != null) {
      const [term] = await db.select({ id: academicTerms.id }).from(academicTerms).where(eq(academicTerms.id, next.effectiveTermId)).limit(1);
      if (!term) return invalid("The selected effective term does not exist.", { effectiveTermId: ["Choose a valid academic term."] });
    }

    const currentMods = (current.affectedModules ?? []).filter((m): m is DecisionModule => allowedModules.has(m));
    if (!decisionHasChanges({
      category: current.category as "blocking" | "operational",
      title: current.title,
      status: current.status as DecisionStatus,
      ownerName: current.ownerName,
      currentAssumption: current.currentAssumption,
      evidence: current.evidence,
      decisionText: current.decisionText,
      effectiveTermId: current.effectiveTermId,
      affectedModules: currentMods,
    }, next)) {
      return succeeded("No changes to save.", { entityId: current.id });
    }

    const now = new Date();
    const becomingDecided = current.status !== "decided" && next.status === "decided";
    const reopening = current.status === "decided" && next.status !== "decided";
    const actionName = becomingDecided
      ? "institutional_decision.decide"
      : reopening
        ? "institutional_decision.reopen"
        : "institutional_decision.update";

    const decidedByUserId = becomingDecided ? actor.id : reopening ? null : current.decidedByUserId;
    const decidedAt = becomingDecided ? now : reopening ? null : current.decidedAt;
    const newRevision = current.revision + 1;

    await auditedChange(actionName, "institutional_decision", async (auditTx) => {
      const [after] = await auditTx.update(institutionalDecisions).set({
        category: next.category,
        title: next.title,
        status: next.status,
        ownerName: next.ownerName,
        currentAssumption: next.currentAssumption,
        evidence: next.evidence,
        decisionText: next.decisionText,
        effectiveTermId: next.effectiveTermId,
        affectedModules: next.affectedModules,
        decidedByUserId,
        decidedAt,
        revision: newRevision,
        updatedByUserId: actor.id,
        updatedAt: now,
      }).where(eq(institutionalDecisions.id, current.id)).returning();

      return {
        result: after.id,
        entityId: after.id,
        before: current,
        after,
        detail: { code: current.code, previousStatus: current.status, nextStatus: next.status, reason: next.changeReason },
      };
    }, actor);

    const msg = becomingDecided
      ? `${current.code} marked Decided.`
      : reopening
        ? `${current.code} reopened and audit reason recorded.`
        : `${current.code} saved.`;
    return succeeded(msg, { entityId: current.id });
  });

  if (outcome.ok) refresh();
  return outcome;
}

export async function setDecisionArchiveAction(input: {
  id: unknown;
  archive: unknown;
  reason?: unknown;
  expectedRevision: unknown;
}): Promise<ActionResult> {
  const actor = await actionActor("manage_policy");
  if ("ok" in actor) return actor;

  const parsed = validateArchiveDecision(input ?? ({} as { id: unknown; archive: unknown; expectedRevision: unknown }));
  if (!parsed.ok) {
    return invalid(parsed.errors.reason?.[0] ?? parsed.errors.form?.[0] ?? "Check the archive request.", parsed.errors);
  }
  const { id, archive, reason, expectedRevision } = parsed.value;

  const outcome = await inTransaction(async () => {
    await lockDecisionRow(id);
    const [current] = await db.select().from(institutionalDecisions).where(eq(institutionalDecisions.id, id)).for("update");
    if (!current) return stale("This decision could not be found. Refresh the page.", "missing");
    if (current.revision !== expectedRevision) return stale(DECISION_STALE);

    const isArchived = current.archivedAt != null;
    if (isArchived === archive) {
      return succeeded(archive ? `${current.code} is already archived.` : `${current.code} is already active.`, { entityId: current.id });
    }

    const now = new Date();
    const newRevision = current.revision + 1;

    await auditedChange(
      archive ? "institutional_decision.archive" : "institutional_decision.reactivate",
      "institutional_decision",
      async (auditTx) => {
        const [after] = await auditTx.update(institutionalDecisions).set({
          archivedAt: archive ? now : null,
          archivedByUserId: archive ? actor.id : null,
          revision: newRevision,
          updatedByUserId: actor.id,
          updatedAt: now,
        }).where(eq(institutionalDecisions.id, current.id)).returning();

        return {
          result: after.id,
          entityId: after.id,
          before: { code: current.code, archivedAt: current.archivedAt, revision: current.revision },
          after: { code: after.code, archivedAt: after.archivedAt, revision: after.revision },
          detail: { code: current.code, reason },
        };
      },
      actor,
    );

    return succeeded(archive ? `${current.code} archived.` : `${current.code} reactivated.`, { entityId: current.id });
  });

  if (outcome.ok) refresh();
  return outcome;
}

export async function loadSettingsHistoryAction(input: {
  entity: "institution_profile" | "institutional_decision";
  entityId?: number | null;
}): Promise<ActionResult & { entries?: SettingsAuditEntry[] }> {
  const actor = await actionActor("view_internal_portal");
  if ("ok" in actor) return actor;
  if (input?.entity !== "institution_profile" && input?.entity !== "institutional_decision") {
    return invalid("Invalid history target.");
  }
  const entityId = input.entity === "institutional_decision" && input.entityId != null
    ? (Number.isSafeInteger(input.entityId) && input.entityId > 0 ? input.entityId : null)
    : null;
  if (input.entity === "institutional_decision" && input.entityId != null && entityId == null) {
    return invalid("Invalid decision identifier.");
  }
  const entries = await loadSettingsAuditHistory(input.entity, entityId);
  return { ...succeeded("History loaded."), entries };
}
