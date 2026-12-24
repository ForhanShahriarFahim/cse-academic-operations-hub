/**
 * GOV-01B — database-free domain rules for extra-load claim review and payment
 * batches (spec D-1–D-7). Pure TypeScript + node:crypto; never imports src/db.
 */
import { createHash } from "node:crypto";
import { safeCsv } from "./csv-safe";
import { formatTaka, fromPaisa, toPaisa } from "./policy-versions";

export const CLAIM_STATUSES = [
  "submitted",
  "approved",
  "in_payment",
  "paid",
  "rejected",
  "withdrawn",
  "revoked",
  "closed",
] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const ACTIVE_CLAIM_STATUSES: readonly ClaimStatus[] = ["submitted", "approved", "in_payment", "paid"];
export const FROZEN_CLAIM_STATUSES: readonly ClaimStatus[] = ["approved", "in_payment", "paid"];
export const FINAL_CLAIM_STATUSES: readonly ClaimStatus[] = ["paid", "rejected", "withdrawn", "revoked", "closed"];

export const BATCH_STATUSES = ["prepared", "paid", "cancelled"] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

export const PAYMENT_METHODS = ["bank_transfer", "cheque", "cash", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export type ClaimSourceKind = "recorded" | "manual";

export const NOTE_LIMIT = 500;
export const TITLE_MIN = 2;
export const TITLE_MAX = 160;
export const REF_MAX = 120;

/** The claims behind the "Returned / Closed" filter, on screen and in the CSV. */
export const CLOSED_CLAIM_STATUSES: readonly ClaimStatus[] = ["rejected", "withdrawn", "revoked", "closed"];
/** The claims of one filter of the claims list. */
export const claimMatchesFilter = (status: ClaimStatus, filter: string): boolean => filter === "all" || (filter === "closed_group" ? CLOSED_CLAIM_STATUSES.includes(status) : status === filter);

export const CLAIM_STATUS_LABELS: Record<ClaimStatus, string> = {
  submitted: "Awaiting review",
  approved: "Approved",
  in_payment: "In payment batch",
  paid: "Paid",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  revoked: "Approval revoked",
  closed: "Closed (term changed)",
};

export const CLAIM_STATUS_TONES: Record<ClaimStatus, "pine" | "gold" | "clay" | "muted"> = {
  submitted: "gold",
  approved: "pine",
  in_payment: "gold",
  paid: "pine",
  rejected: "clay",
  withdrawn: "muted",
  revoked: "clay",
  closed: "muted",
};

export const BATCH_STATUS_LABELS: Record<BatchStatus, string> = {
  prepared: "Prepared",
  paid: "Paid",
  cancelled: "Cancelled",
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
  cash: "Cash",
  other: "Other",
};

export const isActiveClaimStatus = (status: string): boolean => (ACTIVE_CLAIM_STATUSES as readonly string[]).includes(status);
export const isFrozenClaimStatus = (status: string): boolean => (FROZEN_CLAIM_STATUSES as readonly string[]).includes(status);
export const isFinalClaimStatus = (status: string): boolean => (FINAL_CLAIM_STATUSES as readonly string[]).includes(status);

// ---------------------------------------------------------------------------
// Text & civil-date validators
// ---------------------------------------------------------------------------

function cleanText(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

const hasControlChars = (text: string) => /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text);

/** Returns trimmed string, null when empty, or undefined when invalid. */
export function parseOptionalNote(raw: unknown, max = NOTE_LIMIT): string | null | undefined {
  if (raw == null) return null;
  if (typeof raw !== "string") return undefined;
  const text = raw.trim();
  if (!text) return null;
  if (text.length > max || hasControlChars(text)) return undefined;
  return text;
}

/** Returns trimmed string (1..max) or undefined when missing/invalid. */
export function parseRequiredNote(raw: unknown, max = NOTE_LIMIT): string | undefined {
  const value = parseOptionalNote(raw, max);
  return value == null ? undefined : value;
}

export function parseBatchTitle(raw: unknown): string | undefined {
  const text = cleanText(raw);
  if (text.length < TITLE_MIN || text.length > TITLE_MAX || hasControlChars(text)) return undefined;
  return text;
}

export function parsePaymentReference(raw: unknown): string | undefined {
  const text = cleanText(raw);
  if (text.length < 1 || text.length > REF_MAX || hasControlChars(text)) return undefined;
  return text;
}

export function parsePaymentMethod(raw: unknown): PaymentMethod | undefined {
  const text = cleanText(raw);
  return (PAYMENT_METHODS as readonly string[]).includes(text) ? (text as PaymentMethod) : undefined;
}

/** Real YYYY-MM-DD civil date within 2000–2100. */
export function isValidCivilDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

export function validatePaidDate(paidDate: unknown, minApprovedDate: string, maxDate?: string): string | null {
  if (!isValidCivilDate(paidDate)) return "Enter a valid payment date (YYYY-MM-DD).";
  if (minApprovedDate && paidDate < minApprovedDate) {
    return `Payment date (${paidDate}) cannot be earlier than the latest claim approval date (${minApprovedDate}).`;
  }
  if (maxDate && paidDate > maxDate) {
    return `Payment date (${paidDate}) cannot be after today (${maxDate}).`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Separation-of-duties & transition predicates (D-2, D-3)
// ---------------------------------------------------------------------------

export interface ClaimActorRef {
  id: number;
  teacherId: number | null;
  canReview: boolean;
  canRecordPayments: boolean;
}

export interface ClaimGuardSubject {
  status: ClaimStatus;
  submittedByUserId: number;
  teacherId: number | null;
  paymentBatchId: number | null;
}

export type GuardVerdict = { ok: true } | { ok: false; code: "permission" | "stale"; reason: string };

export function canReviewClaim(claim: ClaimGuardSubject, actor: ClaimActorRef): GuardVerdict {
  if (!actor.canReview) return { ok: false, code: "permission", reason: "You do not have permission to review extra-load claims." };
  if (claim.status !== "submitted") return { ok: false, code: "stale", reason: `This claim is ${CLAIM_STATUS_LABELS[claim.status].toLowerCase()} and can no longer be reviewed.` };
  if (actor.id === claim.submittedByUserId) {
    return { ok: false, code: "permission", reason: "You submitted this claim. Another authorized reviewer must approve or reject it." };
  }
  if (claim.teacherId != null && actor.teacherId != null && actor.teacherId === claim.teacherId) {
    return { ok: false, code: "permission", reason: "You cannot approve or reject an extra-load claim for your own teacher record." };
  }
  return { ok: true };
}

export function canRevokeClaim(claim: ClaimGuardSubject, actor: ClaimActorRef): GuardVerdict {
  if (!actor.canReview) return { ok: false, code: "permission", reason: "You do not have permission to revoke claim approvals." };
  if (claim.status === "in_payment" || claim.paymentBatchId != null) {
    return { ok: false, code: "stale", reason: "This claim is already in a payment batch. Cancel or remove it from the batch first." };
  }
  if (claim.status === "paid") {
    return { ok: false, code: "stale", reason: "Paid claims are immutable and cannot be revoked." };
  }
  if (claim.status !== "approved") {
    return { ok: false, code: "stale", reason: `Only approved, unbatched claims can be revoked (current state: ${CLAIM_STATUS_LABELS[claim.status]}).` };
  }
  if (claim.teacherId != null && actor.teacherId != null && actor.teacherId === claim.teacherId) {
    return { ok: false, code: "permission", reason: "You cannot revoke approval on a claim for your own teacher record." };
  }
  return { ok: true };
}

export function canWithdrawClaim(claim: ClaimGuardSubject, actor: Pick<ClaimActorRef, "id" | "teacherId">): GuardVerdict {
  if (claim.status !== "submitted") {
    return { ok: false, code: "stale", reason: `Only claims awaiting review can be withdrawn (current state: ${CLAIM_STATUS_LABELS[claim.status]}).` };
  }
  const isOwner = actor.id === claim.submittedByUserId || (claim.teacherId != null && actor.teacherId != null && actor.teacherId === claim.teacherId);
  if (!isOwner) {
    return { ok: false, code: "permission", reason: "Only the person who submitted this claim (or the claimed teacher) can withdraw it." };
  }
  return { ok: true };
}

export function canSettleClaims(
  claims: ReadonlyArray<{ id: number; claimNumber: number; teacherId: number | null; teacherNameSnapshot: string }>,
  actor: Pick<ClaimActorRef, "teacherId" | "canRecordPayments">,
): GuardVerdict {
  if (!actor.canRecordPayments) {
    return { ok: false, code: "permission", reason: "Only accounts officers or administrators with payment authority can manage payment batches." };
  }
  if (actor.teacherId != null) {
    const own = claims.find((c) => c.teacherId != null && c.teacherId === actor.teacherId);
    if (own) {
      return {
        ok: false,
        code: "permission",
        reason: `Claim #${own.claimNumber} is for your own teacher record (${own.teacherNameSnapshot}). Another accounts officer or administrator must record its payment.`,
      };
    }
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Canonical fingerprints & policy drift detection (D-3)
// ---------------------------------------------------------------------------

export interface FingerprintItem {
  extraLoadClassId: number | null;
  classDate: string;
  startMinutes: number;
  endMinutes: number;
  courseCode: string;
  batchLabel: string;
  classChangeId: number | null;
  rate: number;
  policyVersion: number;
}

export interface RecordedClaimFingerprintInput {
  termId: number;
  sourceKind: "recorded";
  teacherId: number;
  items: readonly FingerprintItem[];
  totalAmount: number;
}

export interface ManualClaimFingerprintInput {
  termId: number;
  sourceKind: "manual";
  manualSummaryId: number;
  teacherName: string;
  classCount: number;
  rate: number | null;
  policyVersion: number | null;
  totalAmount: number;
}

export type ClaimFingerprintInput = RecordedClaimFingerprintInput | ManualClaimFingerprintInput;

export function claimContentFingerprint(input: ClaimFingerprintInput): string {
  const payload = input.sourceKind === "recorded"
    ? {
        termId: input.termId,
        sourceKind: "recorded",
        teacherId: input.teacherId,
        totalPaisa: toPaisa(input.totalAmount),
        items: [...input.items]
          .sort((a, b) => (a.extraLoadClassId ?? 0) - (b.extraLoadClassId ?? 0) || a.classDate.localeCompare(b.classDate) || a.startMinutes - b.startMinutes)
          .map((item) => ({
            id: item.extraLoadClassId,
            d: item.classDate,
            s: item.startMinutes,
            e: item.endMinutes,
            c: item.courseCode,
            b: item.batchLabel,
            ch: item.classChangeId,
            r: toPaisa(item.rate),
            v: item.policyVersion,
          })),
      }
    : {
        termId: input.termId,
        sourceKind: "manual",
        manualSummaryId: input.manualSummaryId,
        teacherName: input.teacherName,
        classCount: input.classCount,
        ratePaisa: input.rate == null ? null : toPaisa(input.rate),
        policyVersion: input.policyVersion,
        totalPaisa: toPaisa(input.totalAmount),
      };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function batchPaymentFingerprint(batchId: number, claimIds: readonly number[], totalAmount: number): string {
  const payload = {
    batchId,
    claimIds: [...claimIds].sort((a, b) => a - b),
    totalPaisa: toPaisa(totalAmount),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export interface PolicyDriftCheck {
  drifted: boolean;
  submittedTotal: number;
  liveTotal: number;
  changedDates: string[];
}

export function checkRecordedPolicyDrift(
  items: ReadonlyArray<{ classDate: string; rate: number; policyVersion: number }>,
  liveForDate: (classDate: string) => { rate: number; policyVersion: number } | null,
): PolicyDriftCheck {
  let submittedPaisa = 0;
  let livePaisa = 0;
  const changed = new Set<string>();
  for (const item of items) {
    const sub = toPaisa(item.rate);
    submittedPaisa += sub;
    const live = liveForDate(item.classDate);
    if (!live) {
      changed.add(item.classDate);
      continue;
    }
    const cur = toPaisa(live.rate);
    livePaisa += cur;
    if (cur !== sub || live.policyVersion !== item.policyVersion) {
      changed.add(item.classDate);
    }
  }
  return {
    drifted: changed.size > 0 || livePaisa !== submittedPaisa,
    submittedTotal: fromPaisa(submittedPaisa),
    liveTotal: fromPaisa(livePaisa),
    changedDates: [...changed].sort(),
  };
}

// ---------------------------------------------------------------------------
// Approved Top Sheet & CSV projections (D-5)
// ---------------------------------------------------------------------------

export interface TopSheetClaimInput {
  id: number;
  claimNumber: number;
  sourceKind: ClaimSourceKind;
  teacherId: number | null;
  teacherNameSnapshot: string;
  classCount: number;
  totalAmount: number;
  policyVersionSummary: string;
  status: ClaimStatus;
}

export interface TopSheetRow {
  key: string;
  teacherName: string;
  classCount: number;
  amount: number;
  claimNumbers: number[];
  sourceKind: ClaimSourceKind;
}

export function buildApprovedTopSheet(claims: readonly TopSheetClaimInput[]): {
  rows: TopSheetRow[];
  totalClasses: number;
  totalAmount: number;
  policySummaries: string[];
} {
  const byKey = new Map<string, { teacherName: string; classCount: number; amountPaisa: number; claimNumbers: number[]; sourceKind: ClaimSourceKind }>();
  const summaries = new Set<string>();
  let totalClasses = 0;
  let totalPaisa = 0;

  for (const claim of claims) {
    if (!isFrozenClaimStatus(claim.status)) continue;
    const key = claim.sourceKind === "recorded" && claim.teacherId != null
      ? `teacher:${claim.teacherId}`
      : `manual:${claim.teacherNameSnapshot.toLowerCase()}:${claim.id}`;
    const amountPaisa = toPaisa(claim.totalAmount);
    const entry = byKey.get(key) ?? {
      teacherName: claim.teacherNameSnapshot,
      classCount: 0,
      amountPaisa: 0,
      claimNumbers: [],
      sourceKind: claim.sourceKind,
    };
    entry.classCount += claim.classCount;
    entry.amountPaisa += amountPaisa;
    entry.claimNumbers.push(claim.claimNumber);
    byKey.set(key, entry);
    totalClasses += claim.classCount;
    totalPaisa += amountPaisa;
    summaries.add(claim.policyVersionSummary);
  }

  const rows: TopSheetRow[] = [...byKey.entries()]
    .map(([key, v]) => ({
      key,
      teacherName: v.teacherName,
      classCount: v.classCount,
      amount: fromPaisa(v.amountPaisa),
      claimNumbers: v.claimNumbers.sort((a, b) => a - b),
      sourceKind: v.sourceKind,
    }))
    .sort((a, b) => a.teacherName.localeCompare(b.teacherName) || (a.claimNumbers[0] ?? 0) - (b.claimNumbers[0] ?? 0));

  return {
    rows,
    totalClasses,
    totalAmount: fromPaisa(totalPaisa),
    policySummaries: [...summaries].sort(),
  };
}

export interface ClaimCsvRow {
  termName: string;
  claimNumber: number;
  sourceKind: ClaimSourceKind;
  teacherCode: string | null;
  teacherName: string;
  periodFrom: string | null;
  periodTo: string | null;
  classCount: number;
  totalAmount: number;
  policyVersionSummary: string;
  status: ClaimStatus;
  submittedByName: string;
  submittedAtDhaka: string;
  reviewedByName: string | null;
  reviewedAtDhaka: string | null;
  batchNumber: number | null;
  paymentReference: string | null;
  paidDate: string | null;
}

export function claimsLedgerCsv(rows: readonly ClaimCsvRow[]): string {
  return safeCsv([
    [
      "Term",
      "Claim No.",
      "Source",
      "Teacher Code",
      "Teacher Name",
      "Period From",
      "Period To",
      "Classes",
      "Amount (Tk)",
      "Policy Versions",
      "Status",
      "Submitted By",
      "Submitted At (Asia/Dhaka)",
      "Reviewed By",
      "Reviewed At (Asia/Dhaka)",
      "Payment Batch",
      "Payment Reference",
      "Paid Date",
    ],
    ...rows.map((r) => [
      r.termName,
      `#${r.claimNumber}`,
      r.sourceKind === "recorded" ? "Recorded" : "Manual",
      r.teacherCode ?? "",
      r.teacherName,
      r.periodFrom ?? "",
      r.periodTo ?? "",
      r.classCount,
      formatTaka(r.totalAmount).replaceAll(",", ""),
      r.policyVersionSummary,
      CLAIM_STATUS_LABELS[r.status],
      r.submittedByName,
      r.submittedAtDhaka,
      r.reviewedByName ?? "",
      r.reviewedAtDhaka ?? "",
      r.batchNumber == null ? "" : `Batch #${r.batchNumber}`,
      r.paymentReference ?? "",
      r.paidDate ?? "",
    ]),
  ]);
}

export interface BatchCsvMeta {
  termName: string;
  batchNumber: number;
  title: string;
  status: BatchStatus;
  paidDate: string | null;
  paymentMethod: PaymentMethod | null;
  paymentReference: string | null;
}

export function paymentBatchCsv(batch: BatchCsvMeta, rows: readonly ClaimCsvRow[]): string {
  return safeCsv([
    [
      "Term",
      "Batch No.",
      "Batch Title",
      "Batch Status",
      "Payment Method",
      "Payment Reference",
      "Paid Date",
      "Claim No.",
      "Source",
      "Teacher Code",
      "Teacher Name",
      "Period From",
      "Period To",
      "Classes",
      "Frozen Amount (Tk)",
      "Policy Versions",
      "Approved By",
    ],
    ...rows.map((r) => [
      batch.termName,
      `Batch #${batch.batchNumber}`,
      batch.title,
      BATCH_STATUS_LABELS[batch.status],
      batch.paymentMethod ? PAYMENT_METHOD_LABELS[batch.paymentMethod] : "",
      batch.paymentReference ?? "",
      batch.paidDate ?? "",
      `#${r.claimNumber}`,
      r.sourceKind === "recorded" ? "Recorded" : "Manual",
      r.teacherCode ?? "",
      r.teacherName,
      r.periodFrom ?? "",
      r.periodTo ?? "",
      r.classCount,
      formatTaka(r.totalAmount).replaceAll(",", ""),
      r.policyVersionSummary,
      r.reviewedByName ?? "",
    ]),
  ]);
}
