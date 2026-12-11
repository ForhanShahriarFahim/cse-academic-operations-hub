/**
 * GOV-01B — database reads and advisory locking for extra-load claims and
 * payment batches (spec D-1–D-7).
 */
import { and, asc, desc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  academicTerms,
  auditEvents,
  departments,
  extraLoadClaimItems,
  extraLoadClaims,
  extraLoadManualSummaries,
  extraLoadPaymentBatches,
  portalUsers,
  roleAssignments,
} from "@/db/schema";
import { hasCapability, ROLE_CAPABILITIES, type Actor, type Role } from "./auth/policy";
import {
  batchPaymentFingerprint,
  canReviewClaim,
  checkRecordedPolicyDrift,
  isFrozenClaimStatus,
  type BatchStatus,
  type ClaimSourceKind,
  type ClaimStatus,
  type PaymentMethod,
  type PolicyDriftCheck,
} from "./extra-load-claims";
import { loadTermPolicy, recordedDate } from "./policy-store";
import { fromPaisa, manualAmount, toPaisa, versionOn } from "./policy-versions";
import { dhakaToday } from "./room-lifecycle";

type Reader = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

const EXTRA_LOAD_LOCK = 61042;

/** Per-term exclusive advisory transaction lock serializing claim & batch writes. */
export async function lockExtraLoad(termId: number, reader: Reader = db) {
  await reader.execute(sql`select pg_advisory_xact_lock(${EXTRA_LOAD_LOCK}::integer, ${termId}::integer)`);
}

export interface ActiveClassClaimRef {
  claimId: number;
  claimNumber: number;
  status: ClaimStatus;
  isFrozen: boolean;
  rate: number;
  policyVersion: number;
}

export interface ActiveManualClaimRef {
  claimId: number;
  claimNumber: number;
  status: ClaimStatus;
  isFrozen: boolean;
  totalAmount: number;
  policyVersionSummary: string;
}

export interface ClaimItemView {
  id: number;
  extraLoadClassId: number | null;
  isActive: boolean;
  classDate: string;
  startMinutes: number;
  endMinutes: number;
  courseCodeSnapshot: string;
  courseTitleSnapshot: string;
  batchLabelSnapshot: string;
  classChangeId: number | null;
  changeKind: "Make-up" | "Substitute" | null;
  notes: string | null;
  rate: number;
  policyVersion: number;
}

export interface AuditTrailRow {
  id: number;
  action: string;
  actor: string;
  createdAt: string;
  detail: Record<string, unknown> | null;
}

export interface ClaimSummaryView {
  id: number;
  termId: number;
  termName: string;
  termStatus: string;
  claimNumber: number;
  sourceKind: ClaimSourceKind;
  teacherId: number | null;
  manualSummaryId: number | null;
  isActive: boolean;
  teacherNameSnapshot: string;
  teacherCodeSnapshot: string | null;
  teacherDesignationSnapshot: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  classCount: number;
  totalAmount: number;
  policyVersionSummary: string;
  workloadUnitsSnapshot: number | null;
  hasUnverifiedExternal: boolean;
  contentFingerprint: string;
  status: ClaimStatus;
  revision: number;
  submittedByUserId: number;
  submittedByName: string;
  submittedAt: string;
  submissionNote: string | null;
  reviewedByUserId: number | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  approvedAt: string | null;
  approvedFingerprint: string | null;
  closedByUserId: number | null;
  closedByName: string | null;
  closedAt: string | null;
  closeNote: string | null;
  paymentBatchId: number | null;
  paymentBatchNumber: number | null;
  paymentBatchTitle: string | null;
  paymentBatchStatus: BatchStatus | null;
  paymentReference: string | null;
  paymentMethod: PaymentMethod | null;
  paidDate: string | null;
  paidAt: string | null;
  policyDrift: PolicyDriftCheck | null;
}

export interface ClaimDetailView extends ClaimSummaryView {
  items: ClaimItemView[];
  manualNotes: string | null;
  eligibleReviewers: number;
  audits: AuditTrailRow[];
}

export interface PaymentBatchSummaryView {
  id: number;
  termId: number;
  termName: string;
  termStatus: string;
  batchNumber: number;
  title: string;
  status: BatchStatus;
  claimCount: number;
  totalClasses: number;
  totalAmount: number;
  revision: number;
  createdByUserId: number;
  createdByName: string;
  createdAt: string;
  paidDate: string | null;
  paymentMethod: PaymentMethod | null;
  paymentReference: string | null;
  paymentNote: string | null;
  paidByUserId: number | null;
  paidByName: string | null;
  paidAt: string | null;
  cancelledByUserId: number | null;
  cancelledByName: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
}

export interface PaymentBatchDetailView extends PaymentBatchSummaryView {
  claims: ClaimSummaryView[];
  availableApprovedClaims: ClaimSummaryView[];
  paymentFingerprint: string;
  minApprovedDate: string;
  audits: AuditTrailRow[];
}

const REVIEWER_ROLES = (Object.keys(ROLE_CAPABILITIES) as Role[]).filter((role) =>
  (ROLE_CAPABILITIES[role] as readonly string[]).includes("review_extra_load"),
);

async function cseDeptId(reader: Reader = db): Promise<number | null> {
  const [row] = await reader.select({ id: departments.id }).from(departments).where(eq(departments.code, "CSE")).limit(1);
  return row?.id ?? null;
}

async function userNameMap(ids: Array<number | null | undefined>, reader: Reader = db): Promise<Map<number, string>> {
  const unique = [...new Set(ids.filter((id): id is number => id != null))];
  if (!unique.length) return new Map();
  const rows = await reader.select({ id: portalUsers.id, displayName: portalUsers.displayName })
    .from(portalUsers).where(inArray(portalUsers.id, unique));
  return new Map(rows.map((r) => [r.id, r.displayName]));
}

export async function loadActiveClassClaimMap(termId: number, reader: Reader = db): Promise<Map<number, ActiveClassClaimRef>> {
  const rows = await reader
    .select({
      extraLoadClassId: extraLoadClaimItems.extraLoadClassId,
      rate: extraLoadClaimItems.rate,
      policyVersion: extraLoadClaimItems.policyVersion,
      claimId: extraLoadClaims.id,
      claimNumber: extraLoadClaims.claimNumber,
      status: extraLoadClaims.status,
    })
    .from(extraLoadClaimItems)
    .innerJoin(extraLoadClaims, eq(extraLoadClaims.id, extraLoadClaimItems.claimId))
    .where(and(eq(extraLoadClaims.termId, termId), eq(extraLoadClaimItems.isActive, true)));
  const map = new Map<number, ActiveClassClaimRef>();
  for (const row of rows) {
    if (row.extraLoadClassId == null) continue;
    const status = row.status as ClaimStatus;
    map.set(row.extraLoadClassId, {
      claimId: row.claimId,
      claimNumber: row.claimNumber,
      status,
      isFrozen: isFrozenClaimStatus(status),
      rate: Number(row.rate),
      policyVersion: row.policyVersion,
    });
  }
  return map;
}

export async function loadActiveManualClaimMap(termId: number, reader: Reader = db): Promise<Map<number, ActiveManualClaimRef>> {
  const rows = await reader
    .select({
      manualSummaryId: extraLoadClaims.manualSummaryId,
      claimId: extraLoadClaims.id,
      claimNumber: extraLoadClaims.claimNumber,
      status: extraLoadClaims.status,
      totalAmount: extraLoadClaims.totalAmount,
      policyVersionSummary: extraLoadClaims.policyVersionSummary,
    })
    .from(extraLoadClaims)
    .where(and(eq(extraLoadClaims.termId, termId), eq(extraLoadClaims.sourceKind, "manual"), eq(extraLoadClaims.isActive, true)));
  const map = new Map<number, ActiveManualClaimRef>();
  for (const row of rows) {
    if (row.manualSummaryId == null) continue;
    const status = row.status as ClaimStatus;
    map.set(row.manualSummaryId, {
      claimId: row.claimId,
      claimNumber: row.claimNumber,
      status,
      isFrozen: isFrozenClaimStatus(status),
      totalAmount: Number(row.totalAmount),
      policyVersionSummary: row.policyVersionSummary,
    });
  }
  return map;
}

/** Active accounts eligible to review a specific claim (excluding submitter and claimed teacher). */
export async function eligibleExtraLoadReviewerCount(
  submittedByUserId: number,
  teacherId: number | null,
  reader: Reader = db,
  now = new Date(),
): Promise<number> {
  const cse = await cseDeptId(reader);
  const rows = await reader
    .selectDistinct({ id: portalUsers.id, teacherId: portalUsers.teacherId })
    .from(roleAssignments)
    .innerJoin(portalUsers, eq(portalUsers.id, roleAssignments.userId))
    .where(
      and(
        eq(portalUsers.status, "active"),
        inArray(roleAssignments.role, REVIEWER_ROLES),
        cse != null ? or(isNull(roleAssignments.departmentId), eq(roleAssignments.departmentId, cse)) : isNull(roleAssignments.departmentId),
        lte(roleAssignments.activeFrom, now),
        or(isNull(roleAssignments.activeTo), gt(roleAssignments.activeTo, now)),
      ),
    );
  return rows.filter((u) => u.id !== submittedByUserId && (teacherId == null || u.teacherId !== teacherId)).length;
}

async function computeSubmittedDrift(
  termId: number,
  claims: ReadonlyArray<{ id: number; status: string; sourceKind: string; manualSummaryId: number | null; totalAmount: string }>,
  reader: Reader,
): Promise<Map<number, PolicyDriftCheck>> {
  const submitted = claims.filter((c) => c.status === "submitted");
  const result = new Map<number, PolicyDriftCheck>();
  if (!submitted.length) return result;
  const policy = await loadTermPolicy(termId, reader);
  const timeline = policy?.timeline ?? null;

  const recordedIds = submitted.filter((c) => c.sourceKind === "recorded").map((c) => c.id);
  const itemsByClaim = new Map<number, Array<{ classDate: string; rate: number; policyVersion: number }>>();
  if (recordedIds.length) {
    const items = await reader
      .select({
        claimId: extraLoadClaimItems.claimId,
        classDate: extraLoadClaimItems.classDate,
        rate: extraLoadClaimItems.rate,
        policyVersion: extraLoadClaimItems.policyVersion,
      })
      .from(extraLoadClaimItems)
      .where(inArray(extraLoadClaimItems.claimId, recordedIds));
    for (const item of items) {
      const list = itemsByClaim.get(item.claimId) ?? [];
      list.push({ classDate: item.classDate, rate: Number(item.rate), policyVersion: item.policyVersion });
      itemsByClaim.set(item.claimId, list);
    }
  }

  const manualIds = submitted.flatMap((c) => (c.sourceKind === "manual" && c.manualSummaryId != null ? [c.manualSummaryId] : []));
  const manuals = manualIds.length
    ? new Map((await reader.select().from(extraLoadManualSummaries).where(inArray(extraLoadManualSummaries.id, manualIds))).map((m) => [m.id, m]))
    : new Map<number, typeof extraLoadManualSummaries.$inferSelect>();

  for (const c of submitted) {
    if (c.sourceKind === "recorded") {
      const items = itemsByClaim.get(c.id) ?? [];
      result.set(
        c.id,
        checkRecordedPolicyDrift(items, (classDate) => {
          if (!timeline) return null;
          const v = versionOn(timeline, classDate);
          return { rate: v.figures.extraClassRate, policyVersion: v.version };
        }),
      );
    } else {
      const subTotal = Number(c.totalAmount);
      const manual = c.manualSummaryId != null ? manuals.get(c.manualSummaryId) : undefined;
      if (!manual || !timeline) {
        result.set(c.id, { drifted: true, submittedTotal: subTotal, liveTotal: 0, changedDates: [] });
      } else {
        const priced = manualAmount(timeline, {
          recordedDate: recordedDate(manual.createdAt),
          classCount: manual.classCount,
          rateOverride: manual.rateOverride == null ? null : Number(manual.rateOverride),
          amountOverride: manual.amountOverride == null ? null : Number(manual.amountOverride),
        });
        const drifted = toPaisa(priced.amount) !== toPaisa(subTotal);
        result.set(c.id, {
          drifted,
          submittedTotal: subTotal,
          liveTotal: priced.amount,
          changedDates: drifted ? [recordedDate(manual.createdAt)] : [],
        });
      }
    }
  }
  return result;
}

async function hydrateClaims(
  rows: Array<typeof extraLoadClaims.$inferSelect>,
  reader: Reader = db,
): Promise<ClaimSummaryView[]> {
  if (!rows.length) return [];
  const termIds = [...new Set(rows.map((r) => r.termId))];
  const batchIds = [...new Set(rows.flatMap((r) => (r.paymentBatchId != null ? [r.paymentBatchId] : [])))];
  const [terms, batches, users] = await Promise.all([
    reader.select({ id: academicTerms.id, name: academicTerms.name, status: academicTerms.status })
      .from(academicTerms).where(inArray(academicTerms.id, termIds)),
    batchIds.length
      ? reader.select().from(extraLoadPaymentBatches).where(inArray(extraLoadPaymentBatches.id, batchIds))
      : Promise.resolve([]),
    userNameMap(rows.flatMap((r) => [r.submittedByUserId, r.reviewedByUserId, r.closedByUserId]), reader),
  ]);
  const termMap = new Map(terms.map((t) => [t.id, t]));
  const batchMap = new Map(batches.map((b) => [b.id, b]));
  const drifts = new Map<number, PolicyDriftCheck>();
  for (const tid of termIds) {
    const termDrift = await computeSubmittedDrift(tid, rows.filter((r) => r.termId === tid), reader);
    for (const [k, v] of termDrift) drifts.set(k, v);
  }
  return rows.map((row) => {
    const term = termMap.get(row.termId);
    const batch = row.paymentBatchId != null ? batchMap.get(row.paymentBatchId) : undefined;
    return {
      id: row.id,
      termId: row.termId,
      termName: term?.name ?? `Term #${row.termId}`,
      termStatus: term?.status ?? "unknown",
      claimNumber: row.claimNumber,
      sourceKind: row.sourceKind as ClaimSourceKind,
      teacherId: row.teacherId,
      manualSummaryId: row.manualSummaryId,
      isActive: row.isActive,
      teacherNameSnapshot: row.teacherNameSnapshot,
      teacherCodeSnapshot: row.teacherCodeSnapshot,
      teacherDesignationSnapshot: row.teacherDesignationSnapshot,
      periodFrom: row.periodFrom,
      periodTo: row.periodTo,
      classCount: row.classCount,
      totalAmount: Number(row.totalAmount),
      policyVersionSummary: row.policyVersionSummary,
      workloadUnitsSnapshot: row.workloadUnitsSnapshot == null ? null : Number(row.workloadUnitsSnapshot),
      hasUnverifiedExternal: row.hasUnverifiedExternal,
      contentFingerprint: row.contentFingerprint,
      status: row.status as ClaimStatus,
      revision: row.revision,
      submittedByUserId: row.submittedByUserId,
      submittedByName: users.get(row.submittedByUserId) ?? "Unknown user",
      submittedAt: row.submittedAt.toISOString(),
      submissionNote: row.submissionNote,
      reviewedByUserId: row.reviewedByUserId,
      reviewedByName: row.reviewedByUserId == null ? null : users.get(row.reviewedByUserId) ?? "Unknown user",
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      reviewNote: row.reviewNote,
      approvedAt: row.approvedAt?.toISOString() ?? null,
      approvedFingerprint: row.approvedFingerprint,
      closedByUserId: row.closedByUserId,
      closedByName: row.closedByUserId == null ? null : users.get(row.closedByUserId) ?? "Unknown user",
      closedAt: row.closedAt?.toISOString() ?? null,
      closeNote: row.closeNote,
      paymentBatchId: row.paymentBatchId,
      paymentBatchNumber: batch?.batchNumber ?? null,
      paymentBatchTitle: batch?.title ?? null,
      paymentBatchStatus: (batch?.status as BatchStatus | undefined) ?? null,
      paymentReference: batch?.paymentReference ?? null,
      paymentMethod: (batch?.paymentMethod as PaymentMethod | undefined) ?? null,
      paidDate: batch?.paidDate ?? null,
      paidAt: row.paidAt?.toISOString() ?? null,
      policyDrift: drifts.get(row.id) ?? null,
    };
  });
}

export async function loadTermClaims(termId: number, reader: Reader = db): Promise<ClaimSummaryView[]> {
  const rows = await reader.select().from(extraLoadClaims)
    .where(eq(extraLoadClaims.termId, termId))
    .orderBy(desc(extraLoadClaims.claimNumber), desc(extraLoadClaims.id));
  return hydrateClaims(rows, reader);
}

export async function loadClaimDetail(claimId: number, reader: Reader = db): Promise<ClaimDetailView | null> {
  if (!Number.isSafeInteger(claimId) || claimId < 1) return null;
  const [row] = await reader.select().from(extraLoadClaims).where(eq(extraLoadClaims.id, claimId)).limit(1);
  if (!row) return null;
  const [hydrated] = await hydrateClaims([row], reader);
  const [itemRows, manualRow, eligibleReviewers, auditRows] = await Promise.all([
    reader.select().from(extraLoadClaimItems)
      .where(eq(extraLoadClaimItems.claimId, claimId))
      .orderBy(asc(extraLoadClaimItems.classDate), asc(extraLoadClaimItems.startMinutes), asc(extraLoadClaimItems.id)),
    row.manualSummaryId != null
      ? reader.select({ notes: extraLoadManualSummaries.notes }).from(extraLoadManualSummaries).where(eq(extraLoadManualSummaries.id, row.manualSummaryId)).limit(1)
      : Promise.resolve([]),
    row.status === "submitted" ? eligibleExtraLoadReviewerCount(row.submittedByUserId, row.teacherId, reader) : Promise.resolve(0),
    reader.select().from(auditEvents)
      .where(and(eq(auditEvents.entity, "extra_load_claim"), eq(auditEvents.entityId, claimId)))
      .orderBy(desc(auditEvents.at), desc(auditEvents.id)),
  ]);
  return {
    ...hydrated,
    items: itemRows.map((it) => ({
      id: it.id,
      extraLoadClassId: it.extraLoadClassId,
      isActive: it.isActive,
      classDate: it.classDate,
      startMinutes: it.startMinutes,
      endMinutes: it.endMinutes,
      courseCodeSnapshot: it.courseCodeSnapshot,
      courseTitleSnapshot: it.courseTitleSnapshot,
      batchLabelSnapshot: it.batchLabelSnapshot,
      classChangeId: it.classChangeId,
      changeKind: (it.changeKind as "Make-up" | "Substitute" | null) ?? null,
      notes: it.notes,
      rate: Number(it.rate),
      policyVersion: it.policyVersion,
    })),
    manualNotes: manualRow[0]?.notes ?? null,
    eligibleReviewers,
    audits: auditRows.map((a) => ({
      id: a.id,
      action: a.action,
      actor: a.actorDisplayName ?? a.actor,
      createdAt: a.at.toISOString(),
      detail: (a.detail as Record<string, unknown> | null) ?? null,
    })),
  };
}

async function hydrateBatches(
  rows: Array<typeof extraLoadPaymentBatches.$inferSelect>,
  reader: Reader = db,
): Promise<PaymentBatchSummaryView[]> {
  if (!rows.length) return [];
  const termIds = [...new Set(rows.map((r) => r.termId))];
  const [terms, users] = await Promise.all([
    reader.select({ id: academicTerms.id, name: academicTerms.name, status: academicTerms.status })
      .from(academicTerms).where(inArray(academicTerms.id, termIds)),
    userNameMap(rows.flatMap((r) => [r.createdByUserId, r.paidByUserId, r.cancelledByUserId]), reader),
  ]);
  const termMap = new Map(terms.map((t) => [t.id, t]));
  return rows.map((row) => {
    const term = termMap.get(row.termId);
    return {
      id: row.id,
      termId: row.termId,
      termName: term?.name ?? `Term #${row.termId}`,
      termStatus: term?.status ?? "unknown",
      batchNumber: row.batchNumber,
      title: row.title,
      status: row.status as BatchStatus,
      claimCount: row.claimCount,
      totalClasses: row.totalClasses,
      totalAmount: Number(row.totalAmount),
      revision: row.revision,
      createdByUserId: row.createdByUserId,
      createdByName: users.get(row.createdByUserId) ?? "Unknown user",
      createdAt: row.createdAt.toISOString(),
      paidDate: row.paidDate,
      paymentMethod: (row.paymentMethod as PaymentMethod | null) ?? null,
      paymentReference: row.paymentReference,
      paymentNote: row.paymentNote,
      paidByUserId: row.paidByUserId,
      paidByName: row.paidByUserId == null ? null : users.get(row.paidByUserId) ?? "Unknown user",
      paidAt: row.paidAt?.toISOString() ?? null,
      cancelledByUserId: row.cancelledByUserId,
      cancelledByName: row.cancelledByUserId == null ? null : users.get(row.cancelledByUserId) ?? "Unknown user",
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      cancelReason: row.cancelReason,
    };
  });
}

export async function loadTermPaymentBatches(termId: number, reader: Reader = db): Promise<PaymentBatchSummaryView[]> {
  const rows = await reader.select().from(extraLoadPaymentBatches)
    .where(eq(extraLoadPaymentBatches.termId, termId))
    .orderBy(desc(extraLoadPaymentBatches.batchNumber), desc(extraLoadPaymentBatches.id));
  return hydrateBatches(rows, reader);
}

export async function loadPaymentBatchDetail(batchId: number, reader: Reader = db): Promise<PaymentBatchDetailView | null> {
  if (!Number.isSafeInteger(batchId) || batchId < 1) return null;
  const [row] = await reader.select().from(extraLoadPaymentBatches).where(eq(extraLoadPaymentBatches.id, batchId)).limit(1);
  if (!row) return null;
  const [hydrated] = await hydrateBatches([row], reader);
  const [batchClaimRows, approvedRows, auditRows] = await Promise.all([
    reader.select().from(extraLoadClaims).where(eq(extraLoadClaims.paymentBatchId, batchId)).orderBy(asc(extraLoadClaims.claimNumber)),
    row.status === "prepared"
      ? reader.select().from(extraLoadClaims).where(and(eq(extraLoadClaims.termId, row.termId), eq(extraLoadClaims.status, "approved"))).orderBy(asc(extraLoadClaims.claimNumber))
      : Promise.resolve([]),
    reader.select().from(auditEvents)
      .where(and(eq(auditEvents.entity, "extra_load_payment_batch"), eq(auditEvents.entityId, batchId)))
      .orderBy(desc(auditEvents.at), desc(auditEvents.id)),
  ]);
  const [claims, availableApprovedClaims] = await Promise.all([
    hydrateClaims(batchClaimRows, reader),
    hydrateClaims(approvedRows, reader),
  ]);
  const approvedDates = claims.map((c) => (c.approvedAt ? dhakaToday(new Date(c.approvedAt)) : "")).filter(Boolean).sort();
  const minApprovedDate = approvedDates.at(-1) ?? "";
  return {
    ...hydrated,
    claims,
    availableApprovedClaims,
    paymentFingerprint: batchPaymentFingerprint(row.id, claims.map((c) => c.id), hydrated.totalAmount),
    minApprovedDate,
    audits: auditRows.map((a) => ({
      id: a.id,
      action: a.action,
      actor: a.actorDisplayName ?? a.actor,
      createdAt: a.at.toISOString(),
      detail: (a.detail as Record<string, unknown> | null) ?? null,
    })),
  };
}

export interface ExtraLoadCues {
  reviewClaims: Array<{
    id: number;
    claimNumber: number;
    teacherName: string;
    teacherCode: string | null;
    classCount: number;
    totalAmount: number;
    submittedByName: string;
    drifted: boolean;
  }>;
  approvedUnbatchedCount: number;
  approvedUnbatchedAmount: number;
  preparedBatchCount: number;
  preparedBatchAmount: number;
  completedUnpaidCount: number;
}

/** Read-only Dashboard & My day cues (D-7). */
export async function loadExtraLoadCues(actor: Actor | null, activeTermId: number, now = new Date(), reader: Reader = db): Promise<ExtraLoadCues> {
  const empty: ExtraLoadCues = {
    reviewClaims: [],
    approvedUnbatchedCount: 0,
    approvedUnbatchedAmount: 0,
    preparedBatchCount: 0,
    preparedBatchAmount: 0,
    completedUnpaidCount: 0,
  };
  if (!actor) return empty;
  const cse = await cseDeptId(reader);
  const canReview = hasCapability(actor, "review_extra_load", cse, now);
  const canPay = hasCapability(actor, "record_extra_load_payments", cse, now);
  if (!canReview && !canPay) return empty;

  const claims = await loadTermClaims(activeTermId, reader);
  const reviewClaims = canReview
    ? claims
        .filter((c) =>
          canReviewClaim(
            { status: c.status, submittedByUserId: c.submittedByUserId, teacherId: c.teacherId, paymentBatchId: c.paymentBatchId },
            { id: actor.id, teacherId: actor.teacherId, canReview: true, canRecordPayments: canPay },
          ).ok,
        )
        .map((c) => ({
          id: c.id,
          claimNumber: c.claimNumber,
          teacherName: c.teacherNameSnapshot,
          teacherCode: c.teacherCodeSnapshot,
          classCount: c.classCount,
          totalAmount: c.totalAmount,
          submittedByName: c.submittedByName,
          drifted: c.policyDrift?.drifted ?? false,
        }))
    : [];

  if (!canPay) return { ...empty, reviewClaims };
  const unbatched = claims.filter((c) => c.status === "approved" && (actor.teacherId == null || c.teacherId !== actor.teacherId));
  const batches = (await loadTermPaymentBatches(activeTermId, reader)).filter((b) => b.status === "prepared");
  const completedRows = await reader
    .select({ id: extraLoadClaims.id, teacherId: extraLoadClaims.teacherId })
    .from(extraLoadClaims)
    .innerJoin(academicTerms, eq(academicTerms.id, extraLoadClaims.termId))
    .where(and(eq(academicTerms.status, "completed"), inArray(extraLoadClaims.status, ["approved", "in_payment"])));
  const completedUnpaidCount = completedRows.filter((r) => actor.teacherId == null || r.teacherId !== actor.teacherId).length;

  return {
    reviewClaims,
    approvedUnbatchedCount: unbatched.length,
    approvedUnbatchedAmount: fromPaisa(unbatched.reduce((s, c) => s + toPaisa(c.totalAmount), 0)),
    preparedBatchCount: batches.length,
    preparedBatchAmount: fromPaisa(batches.reduce((s, b) => s + toPaisa(b.totalAmount), 0)),
    completedUnpaidCount,
  };
}
