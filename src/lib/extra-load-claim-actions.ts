"use server";

/**
 * GOV-01B — submit, withdraw, review (approve/reject/revoke) extra-load claims
 * and manage Accounts payment batches (spec D-1–D-6).
 *
 * Lock ordering (deadlock-free across the portal):
 *   termContext → lockTermPolicy(termId, "share") → lockExtraLoad(termId)
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, inDatabaseTransaction } from "@/db";
import {
  academicTerms,
  classChanges,
  extraLoadClaimItems,
  extraLoadClaims,
  extraLoadClasses,
  extraLoadManualSummaries,
  extraLoadPaymentBatches,
} from "@/db/schema";
import { withActiveTermContext } from "./active-term";
import { auditedChange } from "./auth/audit";
import { actionActor } from "./auth/action-guard";
import { requireActor } from "./auth";
import { conflicted, denied, invalid, stale, succeeded, type ActionResult } from "./action-result";
import type { TermWriteContext } from "./term-context-value";
import { getActiveTerm, getPortalData } from "./data";
import {
  batchPaymentFingerprint,
  canRevokeClaim,
  canReviewClaim,
  canSettleClaims,
  canWithdrawClaim,
  claimContentFingerprint,
  NOTE_LIMIT,
  parseBatchTitle,
  parseOptionalNote,
  parsePaymentMethod,
  parsePaymentReference,
  parseRequiredNote,
  validatePaidDate,
} from "./extra-load-claims";
import { loadClaimDetail, lockExtraLoad } from "./extra-load-claim-store";
import { loadTermPolicy, lockTermPolicy, recordedDate } from "./policy-store";
import { formatTaka, fromPaisa, manualAmount, rateTrace, toPaisa, versionOn, versionsUsed } from "./policy-versions";
import { dhakaToday } from "./room-lifecycle";
import { allocationTotals } from "./workload";

const refresh = () => revalidatePath("/", "layout");

function uniquePositiveIds(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null;
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    if (typeof item !== "number" || !Number.isSafeInteger(item) || item < 1) return null;
    if (!seen.has(item)) {
      seen.add(item);
      ids.push(item);
    }
  }
  return ids;
}

const positiveInt = (raw: unknown): number | null =>
  typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 1 ? raw : null;

async function nextClaimNumber(termId: number): Promise<number> {
  const [row] = await db
    .select({ max: sql<number>`coalesce(max(${extraLoadClaims.claimNumber}), 0)`.mapWith(Number) })
    .from(extraLoadClaims)
    .where(eq(extraLoadClaims.termId, termId));
  return (row?.max ?? 0) + 1;
}

async function nextBatchNumber(termId: number): Promise<number> {
  const [row] = await db
    .select({ max: sql<number>`coalesce(max(${extraLoadPaymentBatches.batchNumber}), 0)`.mapWith(Number) })
    .from(extraLoadPaymentBatches)
    .where(eq(extraLoadPaymentBatches.termId, termId));
  return (row?.max ?? 0) + 1;
}

// ---------------------------------------------------------------------------
// Submit recorded claim (Teacher / System Administrator)
// ---------------------------------------------------------------------------

export async function submitRecordedClaimAction(
  input: { teacherId: number; classIds: number[]; note?: string | null },
  context?: TermWriteContext,
): Promise<ActionResult> {
  return withActiveTermContext(() => submitRecordedClaimInTerm(input), context, "share");
}

async function submitRecordedClaimInTerm(input: { teacherId: number; classIds: number[]; note?: string | null }): Promise<ActionResult> {
  const teacherId = positiveInt(input?.teacherId);
  const classIds = uniquePositiveIds(input?.classIds);
  if (!teacherId) return invalid("Select a valid teacher.");
  const actor = await actionActor("submit_extra_load", { kind: "teacher", teacherId });
  if ("ok" in actor) return actor;
  if (!classIds || classIds.length === 0) return invalid("Select at least one unclaimed extra class to submit.");
  const note = parseOptionalNote(input?.note);
  if (note === undefined) return invalid(`Keep the submission note to ${NOTE_LIMIT} characters or fewer.`, { note: [`Keep the note to ${NOTE_LIMIT} characters or fewer.`] });

  const term = await getActiveTerm();
  await lockTermPolicy(term.id, "share");
  await lockExtraLoad(term.id);

  const policy = await loadTermPolicy(term.id);
  if (!policy?.timeline) {
    const message = "This term has no approved payment policy yet. Claims cannot be submitted until a baseline policy is approved on Settings.";
    return conflicted(message, [{ severity: "blocker", title: "Policy required", detail: message }]);
  }

  const classRows = await db
    .select()
    .from(extraLoadClasses)
    .where(and(eq(extraLoadClasses.termId, term.id), eq(extraLoadClasses.teacherId, teacherId), inArray(extraLoadClasses.id, classIds)))
    .orderBy(asc(extraLoadClasses.classDate), asc(extraLoadClasses.startMinutes), asc(extraLoadClasses.id));
  if (classRows.length !== classIds.length) {
    return stale("One or more selected classes are missing or no longer belong to this teacher in the active term. Refresh and try again.");
  }

  const alreadyClaimed = await db
    .select({ classId: extraLoadClaimItems.extraLoadClassId, claimNumber: extraLoadClaims.claimNumber })
    .from(extraLoadClaimItems)
    .innerJoin(extraLoadClaims, eq(extraLoadClaims.id, extraLoadClaimItems.claimId))
    .where(and(inArray(extraLoadClaimItems.extraLoadClassId, classIds), eq(extraLoadClaimItems.isActive, true)));
  if (alreadyClaimed.length) {
    const nums = [...new Set(alreadyClaimed.map((r) => `#${r.claimNumber}`))].join(", ");
    const message = `One or more selected classes are already in an active claim (${nums}). Refresh to see current claim status.`;
    return conflicted(message, [{ severity: "blocker", title: "Already claimed", detail: message }]);
  }

  const data = await getPortalData();
  const teacher = data.teachers.find((t) => t.id === teacherId);
  if (!teacher) return stale("Teacher record not found.", "missing");
  const workloadUnits = allocationTotals(data.allocations).get(teacherId)?.workloadUnits ?? 0;
  const hasUnverifiedExternal = data.externals.some((e) => e.teacherId === teacherId && e.verificationStatus === "pending");

  const linkedIds = [...new Set(classRows.flatMap((r) => (r.classChangeId == null ? [] : [r.classChangeId])))];
  const changeKinds = new Map(
    linkedIds.length
      ? (await db.select({ id: classChanges.id, kind: classChanges.kind }).from(classChanges).where(inArray(classChanges.id, linkedIds)))
          .map((r) => [r.id, r.kind === "makeup" ? ("Make-up" as const) : ("Substitute" as const)])
      : [],
  );

  const pricedItems = classRows.map((row) => {
    const v = versionOn(policy.timeline!, row.classDate);
    return {
      extraLoadClassId: row.id,
      classDate: row.classDate,
      startMinutes: row.startMinutes,
      endMinutes: row.endMinutes,
      courseCodeSnapshot: row.courseCodeSnapshot,
      courseTitleSnapshot: row.courseTitleSnapshot,
      batchLabelSnapshot: row.batchLabelSnapshot,
      classChangeId: row.classChangeId,
      changeKind: row.classChangeId == null ? null : (changeKinds.get(row.classChangeId) ?? null),
      notes: row.notes,
      rate: v.figures.extraClassRate,
      policyVersion: v.version,
    };
  });
  const totalAmount = fromPaisa(pricedItems.reduce((sum, item) => sum + toPaisa(item.rate), 0));
  const dates = pricedItems.map((i) => i.classDate).sort();
  const periodFrom = dates[0]!;
  const periodTo = dates.at(-1)!;
  const used = versionsUsed(policy.timeline, pricedItems.map((i) => i.policyVersion));
  const policyVersionSummary = rateTrace(used) || "Version 1";
  const contentFingerprint = claimContentFingerprint({
    termId: term.id,
    sourceKind: "recorded",
    teacherId,
    totalAmount,
    items: pricedItems.map((i) => ({
      extraLoadClassId: i.extraLoadClassId,
      classDate: i.classDate,
      startMinutes: i.startMinutes,
      endMinutes: i.endMinutes,
      courseCode: i.courseCodeSnapshot,
      batchLabel: i.batchLabelSnapshot,
      classChangeId: i.classChangeId,
      rate: i.rate,
      policyVersion: i.policyVersion,
    })),
  });

  const claimNumber = await nextClaimNumber(term.id);
  const created = await auditedChange("extra_load_claim.submit", "extra_load_claim", async (tx) => {
    const [claim] = await tx
      .insert(extraLoadClaims)
      .values({
        termId: term.id,
        claimNumber,
        sourceKind: "recorded",
        teacherId,
        manualSummaryId: null,
        isActive: true,
        teacherNameSnapshot: teacher.fullName.trim(),
        teacherCodeSnapshot: teacher.shortCode,
        teacherDesignationSnapshot: teacher.designation,
        periodFrom,
        periodTo,
        classCount: pricedItems.length,
        totalAmount: totalAmount.toFixed(2),
        policyVersionSummary,
        workloadUnitsSnapshot: workloadUnits.toFixed(2),
        hasUnverifiedExternal,
        contentFingerprint,
        status: "submitted",
        submittedByUserId: actor.id,
        submissionNote: note,
      })
      .returning();

    await tx.insert(extraLoadClaimItems).values(
      pricedItems.map((item) => ({
        claimId: claim.id,
        extraLoadClassId: item.extraLoadClassId,
        isActive: true,
        classDate: item.classDate,
        startMinutes: item.startMinutes,
        endMinutes: item.endMinutes,
        courseCodeSnapshot: item.courseCodeSnapshot,
        courseTitleSnapshot: item.courseTitleSnapshot,
        batchLabelSnapshot: item.batchLabelSnapshot,
        classChangeId: item.classChangeId,
        changeKind: item.changeKind,
        notes: item.notes,
        rate: item.rate.toFixed(2),
        policyVersion: item.policyVersion,
      })),
    );
    return {
      result: claim,
      entityId: claim.id,
      after: claim,
      detail: { termId: term.id, claimNumber, sourceKind: "recorded", teacherId, classIds, totalAmount, note, fingerprint: contentFingerprint },
    };
  });

  refresh();
  return succeeded(`Claim #${created.claimNumber} submitted for review (${pricedItems.length} ${pricedItems.length === 1 ? "class" : "classes"} · ৳${formatTaka(totalAmount)}).`, {
    entityId: created.id,
  });
}

// ---------------------------------------------------------------------------
// Submit manual top-sheet claim (D-4)
// ---------------------------------------------------------------------------

export async function submitManualClaimAction(
  input: { manualSummaryId: number; note?: string | null },
  context?: TermWriteContext,
): Promise<ActionResult> {
  return withActiveTermContext(() => submitManualClaimInTerm(input), context, "share");
}

async function submitManualClaimInTerm(input: { manualSummaryId: number; note?: string | null }): Promise<ActionResult> {
  const actor = await actionActor("review_extra_load");
  if ("ok" in actor) return actor;
  const manualSummaryId = positiveInt(input?.manualSummaryId);
  if (!manualSummaryId) return invalid("Select a valid manual entry.");
  const note = parseOptionalNote(input?.note);
  if (note === undefined) return invalid(`Keep the submission note to ${NOTE_LIMIT} characters or fewer.`, { note: [`Keep the note to ${NOTE_LIMIT} characters or fewer.`] });

  const term = await getActiveTerm();
  await lockTermPolicy(term.id, "share");
  await lockExtraLoad(term.id);

  const [manual] = await db
    .select()
    .from(extraLoadManualSummaries)
    .where(and(eq(extraLoadManualSummaries.id, manualSummaryId), eq(extraLoadManualSummaries.termId, term.id)))
    .limit(1);
  if (!manual) return stale("That manual entry is not part of the active term. Refresh the page.", "missing");
  if (manual.classCount < 1) return invalid("Manual entries must have at least 1 class to submit as a claim.");

  const [existing] = await db
    .select({ claimNumber: extraLoadClaims.claimNumber })
    .from(extraLoadClaims)
    .where(and(eq(extraLoadClaims.manualSummaryId, manualSummaryId), eq(extraLoadClaims.isActive, true)))
    .limit(1);
  if (existing) {
    const message = `This manual entry is already in active Claim #${existing.claimNumber}.`;
    return conflicted(message, [{ severity: "blocker", title: "Already claimed", detail: message }]);
  }

  const policy = await loadTermPolicy(term.id);
  const rateOverride = manual.rateOverride == null ? null : Number(manual.rateOverride);
  const amountOverride = manual.amountOverride == null ? null : Number(manual.amountOverride);
  // GOV-01B: no baseline, no claim. Approval compares with the policy, so such a claim could never be approved.
  if (!policy?.timeline) {
    const message = "This term has no approved payment policy yet. Claims cannot be submitted until a baseline policy is approved on Settings.";
    return conflicted(message, [{ severity: "blocker", title: "Policy required", detail: message }]);
  }
  const priced = manualAmount(policy.timeline, { recordedDate: recordedDate(manual.createdAt), classCount: manual.classCount, rateOverride, amountOverride });

  const used = priced.policyVersion != null ? versionsUsed(policy.timeline, [priced.policyVersion]) : [];
  const policyVersionSummary = used.length
    ? rateTrace(used)
    : amountOverride != null
      ? "Manual amount override"
      : `Manual rate override (Tk ${formatTaka(rateOverride ?? 0)})`;

  const contentFingerprint = claimContentFingerprint({
    termId: term.id,
    sourceKind: "manual",
    manualSummaryId: manual.id,
    teacherName: manual.teacherName.trim(),
    classCount: manual.classCount,
    rate: priced.rate,
    policyVersion: priced.policyVersion,
    totalAmount: priced.amount,
  });

  const claimNumber = await nextClaimNumber(term.id);
  const created = await auditedChange("extra_load_claim.submit", "extra_load_claim", async (tx) => {
    const [claim] = await tx
      .insert(extraLoadClaims)
      .values({
        termId: term.id,
        claimNumber,
        sourceKind: "manual",
        teacherId: null,
        manualSummaryId: manual.id,
        isActive: true,
        teacherNameSnapshot: manual.teacherName.trim(),
        teacherCodeSnapshot: null,
        teacherDesignationSnapshot: "External / manual sheet",
        periodFrom: null,
        periodTo: null,
        classCount: manual.classCount,
        totalAmount: priced.amount.toFixed(2),
        policyVersionSummary,
        workloadUnitsSnapshot: null,
        hasUnverifiedExternal: false,
        contentFingerprint,
        status: "submitted",
        submittedByUserId: actor.id,
        submissionNote: note,
      })
      .returning();
    return {
      result: claim,
      entityId: claim.id,
      after: claim,
      detail: { termId: term.id, claimNumber, sourceKind: "manual", manualSummaryId: manual.id, totalAmount: priced.amount, note, fingerprint: contentFingerprint },
    };
  });

  refresh();
  return succeeded(`Manual Claim #${created.claimNumber} submitted for second-person review (৳${formatTaka(priced.amount)}).`, {
    entityId: created.id,
  });
}

// ---------------------------------------------------------------------------
// Withdraw submitted claim
// ---------------------------------------------------------------------------

export async function withdrawClaimAction(
  claimId: number,
  note?: string | null,
  context?: TermWriteContext,
): Promise<ActionResult> {
  return withActiveTermContext(() => withdrawClaimInTerm(claimId, note), context, "share");
}

async function withdrawClaimInTerm(claimIdRaw: number, noteRaw?: string | null): Promise<ActionResult> {
  const claimId = positiveInt(claimIdRaw);
  if (!claimId) return invalid("Select a valid claim.");
  const actor = await requireActor();
  const note = parseOptionalNote(noteRaw);
  if (note === undefined) return invalid(`Keep the note to ${NOTE_LIMIT} characters or fewer.`, { note: [`Keep the note to ${NOTE_LIMIT} characters or fewer.`] });

  const term = await getActiveTerm();
  await lockExtraLoad(term.id);

  const [claim] = await db
    .select()
    .from(extraLoadClaims)
    .where(and(eq(extraLoadClaims.id, claimId), eq(extraLoadClaims.termId, term.id)))
    .limit(1);
  if (!claim) return stale("That claim is not part of the active term. Refresh the page.", "missing");

  const verdict = canWithdrawClaim(
    { status: claim.status as never, submittedByUserId: claim.submittedByUserId, teacherId: claim.teacherId, paymentBatchId: claim.paymentBatchId },
    { id: actor.id, teacherId: actor.teacherId },
  );
  if (!verdict.ok) return verdict.code === "permission" ? denied(verdict.reason, "forbidden") : stale(verdict.reason);

  await auditedChange("extra_load_claim.withdraw", "extra_load_claim", async (tx) => {
    const [after] = await tx
      .update(extraLoadClaims)
      .set({
        status: "withdrawn",
        isActive: false,
        closedByUserId: actor.id,
        closedAt: new Date(),
        closeNote: note,
        revision: sql`${extraLoadClaims.revision} + 1`,
      })
      .where(and(eq(extraLoadClaims.id, claim.id), eq(extraLoadClaims.status, "submitted")))
      .returning();
    if (!after) throw new Error("Claim state changed under the extra-load lock.");
    await tx
      .update(extraLoadClaimItems)
      .set({ isActive: false })
      .where(and(eq(extraLoadClaimItems.claimId, claim.id), eq(extraLoadClaimItems.isActive, true)));
    return {
      result: null,
      entityId: claim.id,
      before: { status: claim.status },
      after,
      detail: { termId: term.id, claimNumber: claim.claimNumber, note },
    };
  });

  refresh();
  return succeeded(`Claim #${claim.claimNumber} withdrawn. Its classes are unclaimed again and ready to edit or resubmit.`, { entityId: claim.id });
}

// ---------------------------------------------------------------------------
// Decide claim: approve, reject, or revoke unpaid approval (D-2, D-3)
// ---------------------------------------------------------------------------

export interface ClaimDecisionInput {
  command: "approve" | "reject" | "revoke";
  note?: string | null;
  expectedRevision: number;
  contentFingerprint?: string;
}

export async function decideClaimAction(
  claimId: number,
  decision: ClaimDecisionInput,
  context?: TermWriteContext,
): Promise<ActionResult> {
  return withActiveTermContext(() => decideClaimInTerm(claimId, decision), context, "share");
}

async function decideClaimInTerm(claimIdRaw: number, decision: ClaimDecisionInput): Promise<ActionResult> {
  const actor = await actionActor("review_extra_load");
  if ("ok" in actor) return actor;
  const claimId = positiveInt(claimIdRaw);
  const command = decision?.command;
  const expectedRevision = positiveInt(decision?.expectedRevision);
  if (!claimId || !expectedRevision || !["approve", "reject", "revoke"].includes(command)) {
    return invalid("Claim decision request is invalid.");
  }

  const requiresNote = command === "reject" || command === "revoke";
  const note = requiresNote ? parseRequiredNote(decision.note) : parseOptionalNote(decision.note);
  if (note === undefined) {
    const message = command === "reject"
      ? `Enter a reason of 1–${NOTE_LIMIT} characters explaining why this claim is rejected.`
      : command === "revoke"
        ? `Enter a reason of 1–${NOTE_LIMIT} characters explaining why approval is being revoked.`
        : `Keep the review note to ${NOTE_LIMIT} characters or fewer.`;
    return invalid(message, { note: [message] });
  }

  const term = await getActiveTerm();
  await lockTermPolicy(term.id, "share");
  await lockExtraLoad(term.id);

  const detail = await loadClaimDetail(claimId);
  if (!detail || detail.termId !== term.id) return stale("That claim is not part of the active term. Refresh the page.", "missing");
  if (detail.revision !== expectedRevision) return stale("This claim changed while the page was open. Refresh before deciding.");

  const subject = {
    status: detail.status,
    submittedByUserId: detail.submittedByUserId,
    teacherId: detail.teacherId,
    paymentBatchId: detail.paymentBatchId,
  };
  const guardRef = { id: actor.id, teacherId: actor.teacherId, canReview: true, canRecordPayments: false };
  const verdict = command === "revoke" ? canRevokeClaim(subject, guardRef) : canReviewClaim(subject, guardRef);
  if (!verdict.ok) return verdict.code === "permission" ? denied(verdict.reason, "forbidden") : stale(verdict.reason);

  if (command === "approve") {
    if (decision.contentFingerprint !== detail.contentFingerprint) {
      return stale("The claim snapshot changed while the page was open. Refresh to review the current figures.");
    }
    if (detail.policyDrift?.drifted) {
      return stale(
        `Payment policy changed since Claim #${detail.claimNumber} was submitted (submitted ৳${formatTaka(detail.policyDrift.submittedTotal)} vs current policy ৳${formatTaka(detail.policyDrift.liveTotal)}). Reject it with a note or ask the submitter to withdraw and resubmit at the updated rate.`,
      );
    }
  }

  const now = new Date();
  if (command === "approve") {
    await auditedChange("extra_load_claim.approve", "extra_load_claim", async (tx) => {
      const [after] = await tx
        .update(extraLoadClaims)
        .set({
          status: "approved",
          reviewedByUserId: actor.id,
          reviewedAt: now,
          reviewNote: note,
          approvedAt: now,
          approvedFingerprint: detail.contentFingerprint,
          revision: sql`${extraLoadClaims.revision} + 1`,
        })
        .where(and(eq(extraLoadClaims.id, detail.id), eq(extraLoadClaims.status, "submitted"), eq(extraLoadClaims.revision, expectedRevision)))
        .returning();
      if (!after) throw new Error("Claim state changed under the extra-load lock.");
      return {
        result: null,
        entityId: detail.id,
        before: { status: detail.status },
        after,
        detail: { termId: term.id, claimNumber: detail.claimNumber, totalAmount: detail.totalAmount, note, fingerprint: detail.contentFingerprint },
      };
    });
    refresh();
    return succeeded(`Claim #${detail.claimNumber} approved (৳${formatTaka(detail.totalAmount)} frozen). Accounts can now include it in a payment batch.`, { entityId: detail.id });
  }

  if (command === "reject") {
    await auditedChange("extra_load_claim.reject", "extra_load_claim", async (tx) => {
      const [after] = await tx
        .update(extraLoadClaims)
        .set({
          status: "rejected",
          isActive: false,
          reviewedByUserId: actor.id,
          reviewedAt: now,
          reviewNote: note!,
          revision: sql`${extraLoadClaims.revision} + 1`,
        })
        .where(and(eq(extraLoadClaims.id, detail.id), eq(extraLoadClaims.status, "submitted"), eq(extraLoadClaims.revision, expectedRevision)))
        .returning();
      if (!after) throw new Error("Claim state changed under the extra-load lock.");
      await tx
        .update(extraLoadClaimItems)
        .set({ isActive: false })
        .where(and(eq(extraLoadClaimItems.claimId, detail.id), eq(extraLoadClaimItems.isActive, true)));
      return {
        result: null,
        entityId: detail.id,
        before: { status: detail.status },
        after,
        detail: { termId: term.id, claimNumber: detail.claimNumber, reason: note! },
      };
    });
    refresh();
    return succeeded(`Claim #${detail.claimNumber} rejected. Its records have been released back to unclaimed so they can be corrected and resubmitted.`, { entityId: detail.id });
  }

  // command === "revoke" (D-3: approved & unbatched only)
  await auditedChange("extra_load_claim.revoke_approval", "extra_load_claim", async (tx) => {
    const [after] = await tx
      .update(extraLoadClaims)
      .set({
        status: "revoked",
        isActive: false,
        closedByUserId: actor.id,
        closedAt: now,
        closeNote: note!,
        revision: sql`${extraLoadClaims.revision} + 1`,
      })
      .where(and(eq(extraLoadClaims.id, detail.id), eq(extraLoadClaims.status, "approved"), eq(extraLoadClaims.revision, expectedRevision)))
      .returning();
    if (!after) throw new Error("Claim state changed under the extra-load lock.");
    await tx
      .update(extraLoadClaimItems)
      .set({ isActive: false })
      .where(and(eq(extraLoadClaimItems.claimId, detail.id), eq(extraLoadClaimItems.isActive, true)));
    return {
      result: null,
      entityId: detail.id,
      before: { status: detail.status },
      after,
      detail: { termId: term.id, claimNumber: detail.claimNumber, reason: note! },
    };
  });
  refresh();
  return succeeded(`Approval on Claim #${detail.claimNumber} revoked. Its records are unclaimed again while the revoked claim stays in history.`, { entityId: detail.id });
}

// ---------------------------------------------------------------------------
// Payment batches (Accounts officer / System administrator, D-2 & D-6)
// Allowed on both active and completed terms for already-approved claims.
// ---------------------------------------------------------------------------

async function runPaymentTx(termId: number, work: (actor: Exclude<Awaited<ReturnType<typeof actionActor>>, ActionResult>) => Promise<ActionResult>): Promise<ActionResult> {
  const pre = await actionActor("record_extra_load_payments");
  if ("ok" in pre) return pre;
  return db.transaction((tx) =>
    inDatabaseTransaction(tx, async () => {
      const actor = await actionActor("record_extra_load_payments");
      if ("ok" in actor) return actor;
      const [term] = await tx
        .select({ id: academicTerms.id, status: academicTerms.status })
        .from(academicTerms)
        .where(eq(academicTerms.id, termId))
        .limit(1);
      if (!term) return stale("Academic term not found.", "missing");
      if (term.status !== "active" && term.status !== "completed") {
        return stale("Payment batches can only be managed for active or completed terms.");
      }
      await lockExtraLoad(termId, tx);
      return work(actor);
    }),
  );
}

export async function createPaymentBatchAction(input: {
  termId: number;
  title: string;
  claimIds: number[];
}): Promise<ActionResult> {
  const pre = await actionActor("record_extra_load_payments");
  if ("ok" in pre) return pre;
  const termId = positiveInt(input?.termId);
  const title = parseBatchTitle(input?.title);
  const claimIds = uniquePositiveIds(input?.claimIds);
  if (!termId) return invalid("Select a valid term.");
  if (!title) return invalid("Enter a batch title of 2–160 characters.", { title: ["Enter 2–160 characters."] });
  if (!claimIds || claimIds.length === 0) return invalid("Select at least one approved claim to include in the batch.");

  return runPaymentTx(termId, async (actor) => {
    const claims = await db
      .select()
      .from(extraLoadClaims)
      .where(and(eq(extraLoadClaims.termId, termId), inArray(extraLoadClaims.id, claimIds)))
      .orderBy(asc(extraLoadClaims.claimNumber));
    if (claims.length !== claimIds.length) {
      return stale("One or more selected claims do not belong to this term. Refresh and try again.");
    }
    const notApproved = claims.find((c) => c.status !== "approved" || c.paymentBatchId != null);
    if (notApproved) {
      return stale(`Claim #${notApproved.claimNumber} is not available for batching (current state: ${notApproved.status}). Refresh the page.`);
    }
    const settleGuard = canSettleClaims(claims, { teacherId: actor.teacherId, canRecordPayments: true });
    if (!settleGuard.ok) return denied(settleGuard.reason, "forbidden");

    const totalClasses = claims.reduce((sum, c) => sum + c.classCount, 0);
    const totalAmount = fromPaisa(claims.reduce((sum, c) => sum + toPaisa(Number(c.totalAmount)), 0));
    const batchNumber = await nextBatchNumber(termId);

    const batch = await auditedChange("extra_load_payment_batch.create", "extra_load_payment_batch", async (tx) => {
      const [created] = await tx
        .insert(extraLoadPaymentBatches)
        .values({
          termId,
          batchNumber,
          title,
          status: "prepared",
          claimCount: claims.length,
          totalClasses,
          totalAmount: totalAmount.toFixed(2),
          createdByUserId: actor.id,
        })
        .returning();
      await tx
        .update(extraLoadClaims)
        .set({ status: "in_payment", paymentBatchId: created.id, revision: sql`${extraLoadClaims.revision} + 1` })
        .where(and(inArray(extraLoadClaims.id, claimIds), eq(extraLoadClaims.status, "approved")));
      return {
        result: created,
        entityId: created.id,
        after: created,
        detail: { termId, batchNumber, title, claimIds, claimCount: claims.length, totalClasses, totalAmount },
      };
    });

    refresh();
    return succeeded(`Payment Batch #${batch.batchNumber} created (${claims.length} ${claims.length === 1 ? "claim" : "claims"} · ৳${formatTaka(totalAmount)}).`, {
      entityId: batch.id,
    });
  });
}

export async function updatePaymentBatchAction(input: {
  batchId: number;
  title: string;
  claimIds: number[];
  expectedRevision: number;
}): Promise<ActionResult> {
  const pre = await actionActor("record_extra_load_payments");
  if ("ok" in pre) return pre;
  const batchId = positiveInt(input?.batchId);
  const title = parseBatchTitle(input?.title);
  const claimIds = uniquePositiveIds(input?.claimIds);
  const expectedRevision = positiveInt(input?.expectedRevision);
  if (!batchId || !expectedRevision) return invalid("Invalid payment batch request.");
  if (!title) return invalid("Enter a batch title of 2–160 characters.", { title: ["Enter 2–160 characters."] });
  if (!claimIds || claimIds.length === 0) return invalid("A prepared payment batch must contain at least one approved claim. Cancel the batch instead if you want to release all claims.");

  const [lookup] = await db.select({ termId: extraLoadPaymentBatches.termId }).from(extraLoadPaymentBatches).where(eq(extraLoadPaymentBatches.id, batchId)).limit(1);
  if (!lookup) {
    const pre = await actionActor("record_extra_load_payments");
    if ("ok" in pre) return pre;
    return stale("Payment batch not found.", "missing");
  }

  return runPaymentTx(lookup.termId, async (actor) => {
    const [batch] = await db.select().from(extraLoadPaymentBatches).where(eq(extraLoadPaymentBatches.id, batchId)).limit(1);
    if (!batch) return stale("Payment batch not found.", "missing");
    if (batch.status !== "prepared") return stale("Only prepared payment batches can be updated.");
    if (batch.revision !== expectedRevision) return stale("This payment batch changed while the page was open. Refresh before saving.");

    const currentClaims = await db.select().from(extraLoadClaims).where(eq(extraLoadClaims.paymentBatchId, batch.id));
    const currentIds = new Set(currentClaims.map((c) => c.id));
    const desiredIds = new Set(claimIds);
    const toRemove = currentClaims.filter((c) => !desiredIds.has(c.id));
    const toAddIds = claimIds.filter((id) => !currentIds.has(id));
    const toAdd = toAddIds.length
      ? await db.select().from(extraLoadClaims).where(and(eq(extraLoadClaims.termId, batch.termId), inArray(extraLoadClaims.id, toAddIds)))
      : [];
    if (toAdd.length !== toAddIds.length || toAdd.some((c) => c.status !== "approved" || c.paymentBatchId != null)) {
      return stale("One or more added claims are no longer available in Approved state. Refresh the page.");
    }

    const finalClaims = [...currentClaims.filter((c) => desiredIds.has(c.id)), ...toAdd];
    const settleGuard = canSettleClaims([...currentClaims, ...toAdd], { teacherId: actor.teacherId, canRecordPayments: true });
    if (!settleGuard.ok) return denied(settleGuard.reason, "forbidden");

    const totalClasses = finalClaims.reduce((sum, c) => sum + c.classCount, 0);
    const totalAmount = fromPaisa(finalClaims.reduce((sum, c) => sum + toPaisa(Number(c.totalAmount)), 0));

    await auditedChange("extra_load_payment_batch.update", "extra_load_payment_batch", async (tx) => {
      if (toRemove.length) {
        await tx
          .update(extraLoadClaims)
          .set({ status: "approved", paymentBatchId: null, revision: sql`${extraLoadClaims.revision} + 1` })
          .where(and(inArray(extraLoadClaims.id, toRemove.map((c) => c.id)), eq(extraLoadClaims.paymentBatchId, batch.id)));
      }
      if (toAdd.length) {
        await tx
          .update(extraLoadClaims)
          .set({ status: "in_payment", paymentBatchId: batch.id, revision: sql`${extraLoadClaims.revision} + 1` })
          .where(and(inArray(extraLoadClaims.id, toAdd.map((c) => c.id)), eq(extraLoadClaims.status, "approved")));
      }
      const [after] = await tx
        .update(extraLoadPaymentBatches)
        .set({
          title,
          claimCount: finalClaims.length,
          totalClasses,
          totalAmount: totalAmount.toFixed(2),
          revision: sql`${extraLoadPaymentBatches.revision} + 1`,
        })
        .where(and(eq(extraLoadPaymentBatches.id, batch.id), eq(extraLoadPaymentBatches.revision, expectedRevision)))
        .returning();
      return {
        result: null,
        entityId: batch.id,
        before: { title: batch.title, claimIds: [...currentIds], totalAmount: Number(batch.totalAmount) },
        after,
        detail: { termId: batch.termId, batchNumber: batch.batchNumber, added: toAddIds, removed: toRemove.map((c) => c.id), totalAmount },
      };
    });

    refresh();
    return succeeded(`Payment Batch #${batch.batchNumber} updated (${finalClaims.length} ${finalClaims.length === 1 ? "claim" : "claims"} · ৳${formatTaka(totalAmount)}).`, {
      entityId: batch.id,
    });
  });
}

export async function markPaymentBatchPaidAction(input: {
  batchId: number;
  paidDate: string;
  paymentMethod: string;
  paymentReference: string;
  paymentNote?: string | null;
  expectedRevision: number;
  paymentFingerprint: string;
}): Promise<ActionResult> {
  const pre = await actionActor("record_extra_load_payments");
  if ("ok" in pre) return pre;
  const batchId = positiveInt(input?.batchId);
  const expectedRevision = positiveInt(input?.expectedRevision);
  if (!batchId || !expectedRevision) return invalid("Invalid payment request.");

  const method = parsePaymentMethod(input?.paymentMethod);
  const reference = parsePaymentReference(input?.paymentReference);
  const note = parseOptionalNote(input?.paymentNote);
  const errors: Record<string, string[]> = {};
  if (!method) errors.paymentMethod = ["Choose a valid payment method."];
  if (!reference) errors.paymentReference = ["Enter a voucher, cheque or bank reference (1–120 characters)."];
  if (note === undefined) errors.paymentNote = [`Keep the note to ${NOTE_LIMIT} characters or fewer.`];
  if (Object.keys(errors).length) return invalid("Check the highlighted payment fields.", errors);

  const [lookup] = await db.select({ termId: extraLoadPaymentBatches.termId }).from(extraLoadPaymentBatches).where(eq(extraLoadPaymentBatches.id, batchId)).limit(1);
  if (!lookup) {
    const pre = await actionActor("record_extra_load_payments");
    if ("ok" in pre) return pre;
    return stale("Payment batch not found.", "missing");
  }

  return runPaymentTx(lookup.termId, async (actor) => {
    const [batch] = await db.select().from(extraLoadPaymentBatches).where(eq(extraLoadPaymentBatches.id, batchId)).limit(1);
    if (!batch) return stale("Payment batch not found.", "missing");
    if (batch.status !== "prepared") return stale("This payment batch is no longer in Prepared state.");
    if (batch.revision !== expectedRevision) return stale("This payment batch changed while the page was open. Refresh before marking paid.");

    const claims = await db.select().from(extraLoadClaims).where(eq(extraLoadClaims.paymentBatchId, batch.id));
    if (!claims.length || claims.some((c) => c.status !== "in_payment")) {
      return stale("Payment batch claims changed unexpectedly. Refresh the page.");
    }
    const settleGuard = canSettleClaims(claims, { teacherId: actor.teacherId, canRecordPayments: true });
    if (!settleGuard.ok) return denied(settleGuard.reason, "forbidden");

    const totalAmount = fromPaisa(claims.reduce((sum, c) => sum + toPaisa(Number(c.totalAmount)), 0));
    const liveFp = batchPaymentFingerprint(batch.id, claims.map((c) => c.id), totalAmount);
    if (input.paymentFingerprint !== liveFp) {
      return stale("The claims or total in this batch changed while the page was open. Refresh to confirm before marking paid.");
    }

    const now = new Date();
    const approvedDates = claims.map((c) => (c.approvedAt ? dhakaToday(c.approvedAt) : "")).filter(Boolean).sort();
    const minApprovedDate = approvedDates.at(-1) ?? "";
    const dateError = validatePaidDate(input.paidDate, minApprovedDate, dhakaToday(now));
    if (dateError) return invalid(dateError, { paidDate: [dateError] });

    await auditedChange("extra_load_payment_batch.mark_paid", "extra_load_payment_batch", async (tx) => {
      const [after] = await tx
        .update(extraLoadPaymentBatches)
        .set({
          status: "paid",
          paidDate: input.paidDate,
          paymentMethod: method!,
          paymentReference: reference!,
          paymentNote: note,
          paidByUserId: actor.id,
          paidAt: now,
          revision: sql`${extraLoadPaymentBatches.revision} + 1`,
        })
        .where(and(eq(extraLoadPaymentBatches.id, batch.id), eq(extraLoadPaymentBatches.status, "prepared"), eq(extraLoadPaymentBatches.revision, expectedRevision)))
        .returning();
      if (!after) throw new Error("Payment batch changed under the extra-load lock.");
      await tx
        .update(extraLoadClaims)
        .set({ status: "paid", paidAt: now, revision: sql`${extraLoadClaims.revision} + 1` })
        .where(and(eq(extraLoadClaims.paymentBatchId, batch.id), eq(extraLoadClaims.status, "in_payment")));
      return {
        result: null,
        entityId: batch.id,
        before: { status: batch.status },
        after,
        detail: {
          termId: batch.termId,
          batchNumber: batch.batchNumber,
          claimIds: claims.map((c) => c.id),
          totalAmount,
          paidDate: input.paidDate,
          paymentMethod: method!,
          paymentReference: reference!,
          paymentNote: note,
          fingerprint: liveFp,
        },
      };
    });

    refresh();
    return succeeded(`Payment Batch #${batch.batchNumber} marked Paid (Ref ${reference} · ৳${formatTaka(totalAmount)}). All included claims are now immutable.`, {
      entityId: batch.id,
    });
  });
}

export async function cancelPaymentBatchAction(input: {
  batchId: number;
  reason: string;
  expectedRevision: number;
}): Promise<ActionResult> {
  const pre = await actionActor("record_extra_load_payments");
  if ("ok" in pre) return pre;
  const batchId = positiveInt(input?.batchId);
  const expectedRevision = positiveInt(input?.expectedRevision);
  const reason = parseRequiredNote(input?.reason);
  if (!batchId || !expectedRevision) return invalid("Invalid cancel request.");
  if (!reason) return invalid(`Enter a reason of 1–${NOTE_LIMIT} characters for cancelling this batch.`, { reason: [`Enter 1–${NOTE_LIMIT} characters.`] });

  const [lookup] = await db.select({ termId: extraLoadPaymentBatches.termId }).from(extraLoadPaymentBatches).where(eq(extraLoadPaymentBatches.id, batchId)).limit(1);
  if (!lookup) {
    const pre = await actionActor("record_extra_load_payments");
    if ("ok" in pre) return pre;
    return stale("Payment batch not found.", "missing");
  }

  return runPaymentTx(lookup.termId, async (actor) => {
    const [batch] = await db.select().from(extraLoadPaymentBatches).where(eq(extraLoadPaymentBatches.id, batchId)).limit(1);
    if (!batch) return stale("Payment batch not found.", "missing");
    if (batch.status !== "prepared") return stale("Only prepared payment batches can be cancelled.");
    if (batch.revision !== expectedRevision) return stale("This payment batch changed while the page was open. Refresh before cancelling.");

    const claims = await db.select().from(extraLoadClaims).where(eq(extraLoadClaims.paymentBatchId, batch.id));
    const settleGuard = canSettleClaims(claims, { teacherId: actor.teacherId, canRecordPayments: true });
    if (!settleGuard.ok) return denied(settleGuard.reason, "forbidden");

    const now = new Date();
    await auditedChange("extra_load_payment_batch.cancel", "extra_load_payment_batch", async (tx) => {
      if (claims.length) {
        await tx
          .update(extraLoadClaims)
          .set({ status: "approved", paymentBatchId: null, revision: sql`${extraLoadClaims.revision} + 1` })
          .where(and(eq(extraLoadClaims.paymentBatchId, batch.id), eq(extraLoadClaims.status, "in_payment")));
      }
      const [after] = await tx
        .update(extraLoadPaymentBatches)
        .set({
          status: "cancelled",
          claimCount: 0,
          totalClasses: 0,
          totalAmount: "0.00",
          cancelledByUserId: actor.id,
          cancelledAt: now,
          cancelReason: reason,
          revision: sql`${extraLoadPaymentBatches.revision} + 1`,
        })
        .where(and(eq(extraLoadPaymentBatches.id, batch.id), eq(extraLoadPaymentBatches.status, "prepared"), eq(extraLoadPaymentBatches.revision, expectedRevision)))
        .returning();
      if (!after) throw new Error("Payment batch changed under the extra-load lock.");
      return {
        result: null,
        entityId: batch.id,
        before: { status: batch.status, claimIds: claims.map((c) => c.id), totalAmount: Number(batch.totalAmount) },
        after,
        detail: { termId: batch.termId, batchNumber: batch.batchNumber, releasedClaimIds: claims.map((c) => c.id), reason },
      };
    });

    refresh();
    return succeeded(`Payment Batch #${batch.batchNumber} cancelled. Its claims returned to Approved state.`, { entityId: batch.id });
  });
}
