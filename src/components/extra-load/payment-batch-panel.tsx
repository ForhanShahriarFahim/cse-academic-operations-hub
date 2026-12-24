"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState, useTransition } from "react";
import { CheckCircle2, Download, Printer, Save, ShieldAlert, XCircle } from "lucide-react";
import { useConfirm } from "@/components/confirm-dialog";
import type { ActionResult } from "@/lib/actions";
import {
  cancelPaymentBatchAction,
  markPaymentBatchPaidAction,
  updatePaymentBatchAction,
} from "@/lib/extra-load-claim-actions";
import {
  canSettleClaims,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  validatePaidDate,
  type PaymentMethod,
} from "@/lib/extra-load-claims";
import type { PaymentBatchDetailView } from "@/lib/extra-load-claim-store";
import { amountInWords } from "@/lib/extra-load";
import { formatTaka, fromPaisa, toPaisa } from "@/lib/policy-versions";
import { BatchStatusBadge, ClaimStatusBadge } from "./claim-status-badge";

const control = "w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 py-2 text-[12.5px]";

function dhakaDateTime(iso: string) {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka", hour12: false }).format(new Date(iso));
}

export function PaymentBatchPanel({
  batch,
  actorTeacherId,
  canRecordPayments,
  defaultPaidDate,
}: {
  batch: PaymentBatchDetailView;
  actorTeacherId: number | null;
  canRecordPayments: boolean;
  defaultPaidDate: string;
}) {
  const router = useRouter();
  const [ask, confirmDialog] = useConfirm();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  const paidDateErrorId = useId();
  const [title, setTitle] = useState(batch.title);
  const [selectedIds, setSelectedIds] = useState<number[]>(() => batch.claims.map((c) => c.id));
  const [paidDate, setPaidDate] = useState(defaultPaidDate);
  const paidDateError = result?.outcome?.kind === "validation" ? result.outcome.fieldErrors.paidDate?.[0] : undefined;
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("bank_transfer");
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentNote, setPaymentNote] = useState("");
  const [cancelReason, setCancelReason] = useState("");

  const allEditableClaims = useMemo(
    () => [...batch.claims, ...batch.availableApprovedClaims].sort((a, b) => a.claimNumber - b.claimNumber),
    [batch.claims, batch.availableApprovedClaims],
  );
  const currentSettleGuard = useMemo(
    () => canSettleClaims(batch.claims, { teacherId: actorTeacherId, canRecordPayments }),
    [batch.claims, actorTeacherId, canRecordPayments],
  );
  const editedTotal = useMemo(
    () => fromPaisa(allEditableClaims.filter((c) => selectedIds.includes(c.id)).reduce((s, c) => s + toPaisa(c.totalAmount), 0)),
    [allEditableClaims, selectedIds],
  );
  const hasEdits = title.trim() !== batch.title
    || selectedIds.length !== batch.claims.length
    || selectedIds.some((id) => !batch.claims.some((c) => c.id === id));

  const toggleClaim = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSaveBatch = async () => {
    startTransition(async () => {
      const res = await updatePaymentBatchAction({
        batchId: batch.id,
        title,
        claimIds: selectedIds,
        expectedRevision: batch.revision,
      });
      setResult(res);
      if (res.ok) router.refresh();
    });
  };

  const handleMarkPaid = async () => {
    const dateError = validatePaidDate(paidDate, batch.minApprovedDate, defaultPaidDate);
    if (dateError) {
      setResult({ ok: false, message: dateError, outcome: { kind: "validation", fieldErrors: { paidDate: [dateError] } } });
      return;
    }
    if (!await ask({
      title: `Mark Payment Batch #${batch.batchNumber} as Paid?`,
      body: `${batch.claimCount} ${batch.claimCount === 1 ? "claim" : "claims"} totalling ৳${formatTaka(batch.totalAmount)} will be marked Paid under reference "${paymentReference.trim()}" on ${paidDate}. Paid batches and claims are permanently immutable.`,
      confirmLabel: "Mark batch paid",
    })) return;
    startTransition(async () => {
      const res = await markPaymentBatchPaidAction({
        batchId: batch.id,
        paidDate,
        paymentMethod,
        paymentReference,
        paymentNote,
        expectedRevision: batch.revision,
        paymentFingerprint: batch.paymentFingerprint,
      });
      setResult(res);
      if (res.ok) router.refresh();
    });
  };

  const handleCancelBatch = async () => {
    if (!await ask({
      title: `Cancel Payment Batch #${batch.batchNumber}?`,
      body: `All ${batch.claimCount} claims in this batch will return to Approved state so they can be included in another batch. This cancelled batch stays in history.`,
      confirmLabel: "Cancel batch",
    })) return;
    startTransition(async () => {
      const res = await cancelPaymentBatchAction({
        batchId: batch.id,
        reason: cancelReason,
        expectedRevision: batch.revision,
      });
      setResult(res);
      if (res.ok) {
        setCancelReason("");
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

      {/* Summary card */}
      <section className="ruled rounded-lg bg-white">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-line-soft)] bg-wash/70 px-4 py-3">
          <div>
            <p className="micro-label">{batch.termName} ({batch.termStatus}) · Payment batch</p>
            <h2 className="font-display mt-0.5 text-[18px] font-semibold">Batch #{batch.batchNumber} · {batch.title}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <BatchStatusBadge status={batch.status} />
            {batch.status !== "cancelled" && (
              <>
                <Link href={`/extra-load/batches/${batch.id}/print`} target="_blank" className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-[var(--color-ink)] px-3 text-[12px] font-semibold text-white">
                  <Printer size={13} aria-hidden="true" /> Print Batch Top Sheet
                </Link>
                <form action={`/extra-load/batches/${batch.id}/export`} method="POST">
                  <button type="submit" className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-3 text-[12px] font-semibold text-ink hover:bg-wash">
                    <Download size={13} aria-hidden="true" /> Export CSV
                  </button>
                </form>
              </>
            )}
          </div>
        </header>

        <div className="grid gap-4 p-4 lg:grid-cols-2">
          <dl className="grid gap-y-2 text-[12.5px] sm:grid-cols-[9rem_1fr]">
            <dt className="font-semibold text-muted">Frozen total</dt>
            <dd className="font-mono font-semibold">
              ৳{formatTaka(batch.totalAmount)}{" "}
              <span className="font-sans font-normal text-muted">({amountInWords(batch.totalAmount)})</span>
            </dd>
            <dt className="font-semibold text-muted">Claims / Classes</dt>
            <dd className="font-mono">{batch.claimCount} {batch.claimCount === 1 ? "claim" : "claims"} · {batch.totalClasses} classes</dd>
            <dt className="font-semibold text-muted">Prepared by</dt>
            <dd>{batch.createdByName} · {dhakaDateTime(batch.createdAt)}</dd>
          </dl>

          {batch.status === "paid" && (
            <dl className="grid gap-y-2 rounded-md border border-[var(--color-pine)]/30 bg-pine-tint/40 p-3 text-[12.5px] sm:grid-cols-[9rem_1fr]">
              <dt className="font-semibold text-[var(--color-pine)]">Paid date</dt>
              <dd className="font-mono font-semibold">{batch.paidDate}</dd>
              <dt className="font-semibold text-[var(--color-pine)]">Reference</dt>
              <dd className="font-mono font-semibold">{batch.paymentReference} ({batch.paymentMethod ? PAYMENT_METHOD_LABELS[batch.paymentMethod] : ""})</dd>
              <dt className="font-semibold text-[var(--color-pine)]">Recorded by</dt>
              <dd>{batch.paidByName} · {batch.paidAt ? dhakaDateTime(batch.paidAt) : ""}</dd>
              {batch.paymentNote && (
                <>
                  <dt className="font-semibold text-[var(--color-pine)]">Note</dt>
                  <dd>{batch.paymentNote}</dd>
                </>
              )}
            </dl>
          )}

          {batch.status === "cancelled" && (
            <div className="rounded-md border border-[var(--color-clay)]/30 bg-clay-tint/50 p-3 text-[12.5px]">
              <p className="font-semibold text-[var(--color-clay)]">Cancelled by {batch.cancelledByName} · {batch.cancelledAt ? dhakaDateTime(batch.cancelledAt) : ""}</p>
              <p className="mt-1 text-ink-2">Reason: {batch.cancelReason}</p>
            </div>
          )}
        </div>
      </section>

      {/* Included claims table */}
      <section className="ruled rounded-lg bg-white">
        <header className="border-b border-[var(--color-line-soft)] px-4 py-3">
          <h3 className="font-display text-[15px] font-semibold">Included claims ({batch.claims.length})</h3>
        </header>
        <div role="region" aria-label="Included batch claims" tabIndex={0} className="table-region overflow-x-auto p-4">
          <table className="w-full min-w-[640px] text-[12px] [&_td]:px-2.5 [&_td]:py-2.5 [&_th]:px-2.5 [&_th]:py-2">
            <thead>
              <tr className="border-b border-[var(--color-line)] text-left">
                <th>Claim</th><th>Teacher</th><th>Source</th><th>Classes</th><th>Frozen amount</th><th>Approved by</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {batch.claims.length === 0 ? (
                <tr><td colSpan={7} className="py-5 text-center text-muted">No claims in this batch.</td></tr>
              ) : batch.claims.map((c) => (
                <tr key={c.id} className="border-b border-[var(--color-line-soft)]">
                  <td className="font-mono font-semibold">
                    <Link href={`/extra-load/claims/${c.id}`} className="text-[var(--color-pine)] underline">#{c.claimNumber}</Link>
                  </td>
                  <td className="font-medium">{c.teacherCodeSnapshot ? `${c.teacherCodeSnapshot} · ` : ""}{c.teacherNameSnapshot}</td>
                  <td>{c.sourceKind === "manual" ? "Manual" : `${c.periodFrom} – ${c.periodTo}`}</td>
                  <td className="font-mono">{c.classCount}</td>
                  <td className="font-mono font-semibold">৳{formatTaka(c.totalAmount)}</td>
                  <td>{c.reviewedByName ?? "—"}</td>
                  <td><ClaimStatusBadge status={c.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Accounts settlement controls (prepared batch only) */}
      {batch.status === "prepared" && canRecordPayments && (
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Mark batch paid */}
          <section className="ruled rounded-lg border-l-4 border-l-[var(--color-pine)] bg-white p-4" aria-labelledby="mark-paid-heading">
            <h3 id="mark-paid-heading" className="font-display text-[15px] font-semibold">Record disbursement &amp; mark Paid</h3>
            <p className="mt-0.5 text-[11.5px] text-muted">Once marked Paid, this batch and every claim inside it become permanently immutable.</p>

            {!currentSettleGuard.ok ? (
              <div className="mt-3 rounded-md border border-[var(--color-clay)]/35 bg-clay-tint p-3 text-[12.5px] text-[var(--color-clay)]">
                <p className="flex items-center gap-1.5 font-semibold"><ShieldAlert size={14} aria-hidden="true" /> Separation of duties</p>
                <p className="mt-0.5">{currentSettleGuard.reason}</p>
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <label>
                    <span className="micro-label mb-1 block">Paid date</span>
                    <input
                      type="date"
                      value={paidDate}
                      min={batch.minApprovedDate || undefined}
                      max={defaultPaidDate}
                      aria-invalid={!!paidDateError}
                      aria-describedby={paidDateError ? paidDateErrorId : undefined}
                      onChange={(e) => setPaidDate(e.target.value)}
                      className={control}
                      required
                    />
                    {paidDateError && (
                      <span id={paidDateErrorId} role="alert" className="mt-1 block text-[11.5px] font-medium text-[var(--color-clay)]">
                        {paidDateError}
                      </span>
                    )}
                  </label>
                  <label>
                    <span className="micro-label mb-1 block">Payment method</span>
                    <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)} className={control}>
                      {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>)}
                    </select>
                  </label>
                </div>
                <label className="block">
                  <span className="micro-label mb-1 block">Voucher / cheque / bank reference (required)</span>
                  <input value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} maxLength={120} placeholder="e.g. ACC-2026-0412" className={control} required />
                </label>
                <label className="block">
                  <span className="micro-label mb-1 block">Payment note (optional)</span>
                  <input value={paymentNote} onChange={(e) => setPaymentNote(e.target.value)} maxLength={500} placeholder="e.g. Credited via Agrani Bank advice" className={control} />
                </label>
                {hasEdits && (
                  <p className="text-[11.5px] font-semibold text-gold-text">Save or discard your batch membership edits before marking Paid.</p>
                )}
                <button
                  type="button"
                  disabled={pending || hasEdits || !paymentReference.trim() || !paidDate}
                  onClick={handleMarkPaid}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[12.5px] font-semibold text-white disabled:opacity-50"
                >
                  <CheckCircle2 size={14} aria-hidden="true" /> {pending ? "Recording…" : `Mark batch paid (৳${formatTaka(batch.totalAmount)})`}
                </button>
              </div>
            )}
          </section>

          {/* Edit batch membership & Cancel batch */}
          <div className="space-y-4">
            <section className="ruled rounded-lg bg-white p-4" aria-labelledby="edit-batch-heading">
              <h3 id="edit-batch-heading" className="font-display text-[15px] font-semibold">Edit prepared batch</h3>
              <div className="mt-3 space-y-2.5">
                <label className="block">
                  <span className="micro-label mb-1 block">Batch title</span>
                  <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} className={control} />
                </label>
                <div className="space-y-1.5">
                  <span className="micro-label block">Approved claims in batch ({selectedIds.length} selected · ৳{formatTaka(editedTotal)})</span>
                  {allEditableClaims.map((c) => {
                    const isOwn = actorTeacherId != null && c.teacherId === actorTeacherId;
                    return (
                      <label key={c.id} className="flex items-center justify-between gap-2 rounded border border-[var(--color-line-soft)] px-2.5 py-1.5 text-[12px]">
                        <span className="flex items-center gap-2">
                          <input type="checkbox" disabled={isOwn} checked={selectedIds.includes(c.id)} onChange={() => toggleClaim(c.id)} />
                          <span className="font-mono font-semibold">#{c.claimNumber}</span>
                          <span>{c.teacherNameSnapshot}</span>
                        </span>
                        <span className="font-mono">৳{formatTaka(c.totalAmount)}</span>
                      </label>
                    );
                  })}
                </div>
                <button
                  type="button"
                  disabled={pending || !hasEdits || selectedIds.length === 0 || title.trim().length < 2}
                  onClick={handleSaveBatch}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3.5 text-[12px] font-semibold text-[var(--color-pine)] hover:bg-pine-tint disabled:opacity-50"
                >
                  <Save size={13} aria-hidden="true" /> Save batch changes
                </button>
              </div>
            </section>

            <section className="ruled rounded-lg bg-white p-4" aria-labelledby="cancel-batch-heading">
              <h3 id="cancel-batch-heading" className="font-display text-[15px] font-semibold text-[var(--color-clay)]">Cancel prepared batch</h3>
              <p className="mt-0.5 text-[11.5px] text-muted">Releases all claims back to Approved state so they can be batched later.</p>
              <div className="mt-2.5 space-y-2.5">
                <label className="block">
                  <span className="micro-label mb-1 block">Reason for cancellation (required, 1–500 chars)</span>
                  <input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} maxLength={500} placeholder="e.g. Split into separate bank batches" className={control} />
                </label>
                <button
                  type="button"
                  disabled={pending || !cancelReason.trim() || !currentSettleGuard.ok}
                  onClick={handleCancelBatch}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--color-clay)] bg-white px-3.5 text-[12px] font-semibold text-[var(--color-clay)] hover:bg-clay-tint disabled:opacity-50"
                >
                  <XCircle size={13} aria-hidden="true" /> Cancel batch
                </button>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* Audit history */}
      {batch.audits.length > 0 && (
        <details className="ruled rounded-lg bg-white p-4">
          <summary className="cursor-pointer font-display text-[14px] font-semibold">Audit history ({batch.audits.length})</summary>
          <ul className="mt-3 divide-y divide-[var(--color-line-soft)] text-[12px]">
            {batch.audits.map((a) => (
              <li key={a.id} className="py-2">
                <span className="font-mono font-semibold">{a.action}</span> · {a.actor} · <span className="text-muted">{dhakaDateTime(a.createdAt)}</span>
                {typeof a.detail?.paymentReference === "string" && <span className="block font-mono text-ink-2">Ref: {a.detail.paymentReference}</span>}
                {typeof a.detail?.reason === "string" && <span className="block text-ink-2">Reason: {a.detail.reason}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
