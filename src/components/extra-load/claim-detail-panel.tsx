"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { AlertTriangle, CheckCircle2, Printer, RotateCcw, ShieldAlert, XCircle } from "lucide-react";
import { useTermActions } from "@/components/term-write-context";
import { useConfirm } from "@/components/confirm-dialog";
import type { ActionResult } from "@/lib/actions";
import {
  canRevokeClaim,
  canReviewClaim,
  canWithdrawClaim,
  PAYMENT_METHOD_LABELS,
} from "@/lib/extra-load-claims";
import type { ClaimDetailView } from "@/lib/extra-load-claim-store";
import { amountInWords } from "@/lib/extra-load";
import { formatTaka, versionLabel } from "@/lib/policy-versions";
import { fmtRange } from "@/lib/time";
import { formatWorkloadUnits } from "@/lib/workload";
import { ClaimStatusBadge } from "./claim-status-badge";

function dhakaDateTime(iso: string) {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka", hour12: false }).format(new Date(iso));
}

export function ClaimDetailPanel({
  claim,
  actorId,
  actorTeacherId,
  canReview,
  canOpenBatch,
  canRecordPayments,
  isActiveTerm,
}: {
  claim: ClaimDetailView;
  actorId: number;
  actorTeacherId: number | null;
  canReview: boolean;
  /** Reviewers, payment recorders and report readers; a plain teacher only sees the batch number. */
  canOpenBatch: boolean;
  canRecordPayments: boolean;
  isActiveTerm: boolean;
}) {
  const router = useRouter();
  const { decideClaimAction, withdrawClaimAction } = useTermActions();
  const [ask, confirmDialog] = useConfirm();
  const [note, setNote] = useState("");
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  const subject = {
    status: claim.status,
    submittedByUserId: claim.submittedByUserId,
    teacherId: claim.teacherId,
    paymentBatchId: claim.paymentBatchId,
  };
  const actorRef = { id: actorId, teacherId: actorTeacherId, canReview, canRecordPayments };
  const reviewVerdict = canReviewClaim(subject, actorRef);
  const revokeVerdict = canRevokeClaim(subject, actorRef);
  const withdrawVerdict = canWithdrawClaim(subject, { id: actorId, teacherId: actorTeacherId });
  const drifted = claim.status === "submitted" && (claim.policyDrift?.drifted ?? false);

  const runDecision = async (command: "approve" | "reject" | "revoke") => {
    const label = command === "approve" ? "Approve claim" : command === "reject" ? "Reject claim" : "Revoke approval";
    const body = command === "approve"
      ? `Approve Claim #${claim.claimNumber} (${claim.classCount} classes · ৳${formatTaka(claim.totalAmount)})? Line rates and total will be permanently frozen.`
      : command === "reject"
        ? `Reject Claim #${claim.claimNumber}? Its records will return to Unclaimed so they can be corrected and resubmitted, while this rejected attempt stays in history.`
        : `Revoke approval on Claim #${claim.claimNumber}? Its records will return to Unclaimed while this revoked claim stays in history.`;
    if (!await ask({ title: `${label} #${claim.claimNumber}?`, body, confirmLabel: label })) return;
    startTransition(async () => {
      const res = await decideClaimAction(claim.id, {
        command,
        note,
        expectedRevision: claim.revision,
        contentFingerprint: claim.contentFingerprint,
      });
      setResult(res);
      if (res.ok) {
        setNote("");
        router.refresh();
      }
    });
  };

  const runWithdraw = async () => {
    if (!await ask({
      title: `Withdraw Claim #${claim.claimNumber}?`,
      body: "Its records will return to Unclaimed so you can edit or resubmit. This withdrawn claim stays in history.",
      confirmLabel: "Withdraw claim",
    })) return;
    startTransition(async () => {
      const res = await withdrawClaimAction(claim.id, note);
      setResult(res);
      if (res.ok) {
        setNote("");
        router.refresh();
      }
    });
  };

  return (
    <div className="space-y-4">
      {confirmDialog}

      {result && (
        <p
          role="status"
          aria-live="polite"
          className={`rounded-md border px-3.5 py-2.5 text-[12.5px] font-medium ${
            result.ok
              ? "border-[var(--color-pine)]/35 bg-pine-tint text-[var(--color-pine)]"
              : "border-[var(--color-clay)]/35 bg-clay-tint text-[var(--color-clay)]"
          }`}
        >
          {result.message}
        </p>
      )}

      {/* Policy drift warning */}
      {drifted && claim.policyDrift && (
        <div role="alert" className="rounded-lg border border-[var(--color-clay)]/45 border-l-4 border-l-[var(--color-clay)] bg-clay-tint p-4 text-[13px]">
          <p className="flex items-center gap-1.5 font-semibold text-[var(--color-clay)]">
            <AlertTriangle size={15} aria-hidden="true" /> Payment policy changed since submission
          </p>
          <p className="mt-1 text-ink">
            Submitted total: <strong className="font-mono">৳{formatTaka(claim.policyDrift.submittedTotal)}</strong> · Current approved policy total: <strong className="font-mono">৳{formatTaka(claim.policyDrift.liveTotal)}</strong>
            {claim.policyDrift.changedDates.length > 0 ? ` (affected dates: ${claim.policyDrift.changedDates.join(", ")})` : ""}.
          </p>
          <p className="mt-1 text-[12px] text-ink-2">
            Approval is blocked so out-of-date figures cannot be frozen. Reject with a note (or ask the submitter to withdraw) and resubmit at the updated rate.
          </p>
        </div>
      )}

      {/* Summary & timeline */}
      <section className="ruled rounded-lg bg-white">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-line-soft)] bg-wash/70 px-4 py-3">
          <div>
            <p className="micro-label">{claim.termName} · {claim.sourceKind === "manual" ? "Manual top-sheet claim" : "Recorded classes claim"}</p>
            <h2 className="font-display mt-0.5 text-[18px] font-semibold">
              Claim #{claim.claimNumber} · {claim.teacherCodeSnapshot ? `${claim.teacherCodeSnapshot} · ` : ""}{claim.teacherNameSnapshot}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ClaimStatusBadge status={claim.status} />
            <Link href={`/extra-load/claims/${claim.id}/print`} target="_blank" className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-3 text-[12px] font-semibold text-ink hover:bg-wash">
              <Printer size={13} aria-hidden="true" /> Print claim sheet
            </Link>
          </div>
        </header>

        <div className="grid gap-4 p-4 lg:grid-cols-[1.2fr_1fr]">
          <dl className="grid gap-y-2 text-[12.5px] sm:grid-cols-[10rem_1fr]">
            <dt className="font-semibold text-muted">Amount</dt>
            <dd className="font-mono font-semibold">
              ৳{formatTaka(claim.totalAmount)} <span className="font-sans font-normal text-muted">({amountInWords(claim.totalAmount)})</span>
            </dd>
            <dt className="font-semibold text-muted">Classes / Period</dt>
            <dd>{claim.classCount} {claim.classCount === 1 ? "class" : "classes"}{claim.periodFrom && claim.periodTo ? ` · ${claim.periodFrom} to ${claim.periodTo}` : " · manual paper sheet"}</dd>
            {claim.workloadUnitsSnapshot != null && (
              <>
                <dt className="font-semibold text-muted">Workload at submit</dt>
                <dd>
                  <span className="font-mono font-semibold">{formatWorkloadUnits(claim.workloadUnitsSnapshot)}</span> workload credit-hours
                  {claim.hasUnverifiedExternal && <span className="ml-2 rounded border border-[var(--color-gold)]/45 bg-gold-tint px-1.5 py-px text-[11px] font-semibold text-gold-text">External teaching pending verification</span>}
                </dd>
              </>
            )}
            <dt className="font-semibold text-muted">Policy trace</dt>
            <dd className="text-ink-2">{claim.policyVersionSummary}</dd>
            {claim.manualNotes && (
              <>
                <dt className="font-semibold text-muted">Manual entry note</dt>
                <dd>{claim.manualNotes}</dd>
              </>
            )}
          </dl>

          <ul className="space-y-2 rounded-md border border-[var(--color-line-soft)] bg-sheet p-3 text-[12px]">
            <li>
              <strong className="text-ink">Submitted:</strong> {claim.submittedByName} · {dhakaDateTime(claim.submittedAt)}
              {claim.submissionNote && <p className="mt-0.5 text-ink-2">&ldquo;{claim.submissionNote}&rdquo;</p>}
            </li>
            {claim.reviewedByName && claim.reviewedAt && (
              <li className="border-t border-[var(--color-line-soft)] pt-2">
                <strong className="text-ink">{claim.status === "rejected" ? "Rejected" : "Approved"}:</strong> {claim.reviewedByName} · {dhakaDateTime(claim.reviewedAt)}
                {claim.reviewNote && <p className="mt-0.5 text-ink-2">&ldquo;{claim.reviewNote}&rdquo;</p>}
              </li>
            )}
            {claim.closedAt && (
              <li className="border-t border-[var(--color-line-soft)] pt-2">
                <strong className="text-ink">{claim.status === "withdrawn" ? "Withdrawn" : claim.status === "revoked" ? "Approval revoked" : "Closed"}:</strong>{" "}
                {claim.closedByName ?? "System"} · {dhakaDateTime(claim.closedAt)}
                {claim.closeNote && <p className="mt-0.5 text-ink-2">&ldquo;{claim.closeNote}&rdquo;</p>}
              </li>
            )}
            {claim.paymentBatchId != null && (
              <li className="border-t border-[var(--color-line-soft)] pt-2">
                <strong className="text-ink">Payment batch:</strong>{" "}
                {canOpenBatch ? <Link href={`/extra-load/batches/${claim.paymentBatchId}`} className="font-semibold text-[var(--color-pine)] underline">
                  Batch #{claim.paymentBatchNumber} ({claim.paymentBatchTitle})
                </Link> : <span>Batch #{claim.paymentBatchNumber}</span>}
                {claim.paidDate && claim.paymentReference && (
                  <p className="mt-0.5 font-mono text-[11.5px] text-[var(--color-pine)]">
                    Paid {claim.paidDate} · {claim.paymentMethod ? PAYMENT_METHOD_LABELS[claim.paymentMethod] : ""} · Ref {claim.paymentReference}
                  </p>
                )}
              </li>
            )}
          </ul>
        </div>
      </section>

      {/* Frozen itemized classes (recorded claims) */}
      {claim.sourceKind === "recorded" && (
        <section className="ruled rounded-lg bg-white">
          <header className="border-b border-[var(--color-line-soft)] px-4 py-3">
            <h3 className="font-display text-[15px] font-semibold">Frozen class records ({claim.items.length})</h3>
          </header>
          <div role="region" aria-label="Claimed extra classes" tabIndex={0} className="table-region overflow-x-auto p-4">
            <table className="w-full min-w-[640px] text-[12px] [&_td]:px-2.5 [&_td]:py-2 [&_th]:px-2.5 [&_th]:py-2">
              <thead>
                <tr className="border-b border-[var(--color-line)] text-left">
                  <th>Date</th><th>Course</th><th>Audience</th><th>Time</th><th>Source</th><th>Rate</th><th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {claim.items.map((item) => (
                  <tr key={item.id} className="border-b border-[var(--color-line-soft)]">
                    <td className="whitespace-nowrap font-mono">{item.classDate}</td>
                    <td><span className="font-mono font-semibold">{item.courseCodeSnapshot}</span> · {item.courseTitleSnapshot}</td>
                    <td>{item.batchLabelSnapshot}</td>
                    <td className="whitespace-nowrap font-mono">{fmtRange(item.startMinutes, item.endMinutes)}</td>
                    <td>{item.changeKind ? `${item.changeKind}${item.classChangeId ? ` #${item.classChangeId}` : ""}` : "Recorded"}</td>
                    <td className="whitespace-nowrap font-mono font-semibold">৳{formatTaka(item.rate)} <span className="font-normal text-muted">{versionLabel(item.policyVersion)}</span></td>
                    <td className="text-ink-2">{item.notes ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Action panel (active term only for submit/review/revoke/withdraw) */}
      {isActiveTerm && (claim.status === "submitted" || claim.status === "approved") && (
        <section className="ruled rounded-lg bg-white p-4" aria-labelledby="claim-actions-heading">
          <h3 id="claim-actions-heading" className="font-display text-[15px] font-semibold">Actions</h3>

          {claim.status === "submitted" && canReview && !reviewVerdict.ok && (
            <div className="mt-2 rounded-md border border-[var(--color-line)] bg-wash p-3 text-[12.5px] text-ink-2">
              <p className="flex items-center gap-1.5 font-semibold text-ink"><ShieldAlert size={14} aria-hidden="true" /> Separation of duties</p>
              <p className="mt-0.5">{reviewVerdict.reason}</p>
              {claim.eligibleReviewers === 0 && (
                <p className="mt-1 text-[12px] text-[var(--color-clay)]">No other active reviewer account currently holds claim review authority. An administrator must assign a second reviewer.</p>
              )}
            </div>
          )}

          {(reviewVerdict.ok || withdrawVerdict.ok || revokeVerdict.ok) && (
            <div className="mt-3 space-y-3">
              <label className="block">
                <span className="micro-label mb-1 block">
                  {claim.status === "approved"
                    ? "Reason for revoking approval (required, 1–500 characters)"
                    : reviewVerdict.ok
                      ? "Review note (optional to approve; required 1–500 chars to reject)"
                      : "Withdrawal note (optional, max 500 chars)"}
                </span>
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={500}
                  rows={3}
                  placeholder={claim.status === "approved" ? "Explain why this unpaid approval is being revoked…" : "Add verification note or rejection reason…"}
                  className="w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-[12.5px]"
                />
              </label>

              <div className="flex flex-wrap gap-2">
                {reviewVerdict.ok && (
                  <>
                    <button
                      type="button"
                      disabled={pending || drifted}
                      onClick={() => runDecision("approve")}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[12.5px] font-semibold text-white disabled:opacity-50"
                    >
                      <CheckCircle2 size={14} aria-hidden="true" /> Approve claim (freeze ৳{formatTaka(claim.totalAmount)})
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => runDecision("reject")}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-clay)] bg-white px-4 text-[12.5px] font-semibold text-[var(--color-clay)] hover:bg-clay-tint disabled:opacity-50"
                    >
                      <XCircle size={14} aria-hidden="true" /> Reject &amp; return records
                    </button>
                  </>
                )}

                {withdrawVerdict.ok && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={runWithdraw}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-4 text-[12.5px] font-semibold text-ink hover:bg-wash disabled:opacity-50"
                  >
                    <RotateCcw size={14} aria-hidden="true" /> Withdraw claim
                  </button>
                )}

                {revokeVerdict.ok && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => runDecision("revoke")}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-clay)] bg-white px-4 text-[12.5px] font-semibold text-[var(--color-clay)] hover:bg-clay-tint disabled:opacity-50"
                  >
                    <AlertTriangle size={14} aria-hidden="true" /> Revoke unpaid approval
                  </button>
                )}
              </div>
            </div>
          )}

          {claim.status === "approved" && canRecordPayments && (
            <p className="mt-3 border-t border-[var(--color-line-soft)] pt-3 text-[12.5px]">
              Ready for Accounts disbursement:{" "}
              <Link href="/extra-load?tab=payments" className="font-semibold text-[var(--color-pine)] underline">
                Include in a payment batch →
              </Link>
            </p>
          )}
        </section>
      )}

      {/* Audit history */}
      {claim.audits.length > 0 && (
        <details className="ruled rounded-lg bg-white p-4">
          <summary className="cursor-pointer font-display text-[14px] font-semibold">Audit history ({claim.audits.length})</summary>
          <ul className="mt-3 divide-y divide-[var(--color-line-soft)] text-[12px]">
            {claim.audits.map((a) => (
              <li key={a.id} className="py-2">
                <span className="font-mono font-semibold">{a.action}</span> · {a.actor} · <span className="text-muted">{dhakaDateTime(a.createdAt)}</span>
                {typeof a.detail?.reason === "string" && <span className="block text-ink-2">Reason: {a.detail.reason}</span>}
                {typeof a.detail?.note === "string" && <span className="block text-ink-2">Note: {a.detail.note}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
