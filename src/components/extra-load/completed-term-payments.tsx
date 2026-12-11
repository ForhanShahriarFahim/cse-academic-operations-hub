"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { ArrowRight, Download, Plus, Printer } from "lucide-react";
import { useConfirm } from "@/components/confirm-dialog";
import type { ActionResult } from "@/lib/actions";
import { createPaymentBatchAction } from "@/lib/extra-load-claim-actions";
import type { ClaimSummaryView, PaymentBatchSummaryView } from "@/lib/extra-load-claim-store";
import { amountInWords } from "@/lib/extra-load";
import { formatTaka, fromPaisa, toPaisa } from "@/lib/policy-versions";
import { BatchStatusBadge, ClaimStatusBadge } from "./claim-status-badge";

const control = "w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 py-2 text-[12.5px]";

export function CompletedTermPayments({
  termId,
  termName,
  termStatus,
  actorTeacherId,
  canRecordPayments,
  claims,
  batches,
}: {
  termId: number;
  termName: string;
  termStatus: string;
  actorTeacherId: number | null;
  canRecordPayments: boolean;
  claims: ClaimSummaryView[];
  batches: PaymentBatchSummaryView[];
}) {
  const router = useRouter();
  const [ask, confirmDialog] = useConfirm();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  const approvedUnbatched = useMemo(() => claims.filter((c) => c.status === "approved"), [claims]);
  const [title, setTitle] = useState(`${termName} Honorarium Settlement`);
  const [selectedIds, setSelectedIds] = useState<number[]>(() =>
    approvedUnbatched.filter((c) => actorTeacherId == null || c.teacherId !== actorTeacherId).map((c) => c.id),
  );

  const validIds = selectedIds.filter((id) => approvedUnbatched.some((c) => c.id === id && (actorTeacherId == null || c.teacherId !== actorTeacherId)));
  const selectedTotal = fromPaisa(approvedUnbatched.filter((c) => validIds.includes(c.id)).reduce((s, c) => s + toPaisa(c.totalAmount), 0));

  const toggle = (id: number) => setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const createBatch = async () => {
    if (!validIds.length) return;
    if (!await ask({
      title: `Create payment batch "${title.trim()}" for ${termName}?`,
      body: `${validIds.length} already-approved ${validIds.length === 1 ? "claim" : "claims"} totalling ৳${formatTaka(selectedTotal)} will be grouped into a payment batch. No academic records of this completed term are modified.`,
      confirmLabel: "Create payment batch",
    })) return;
    startTransition(async () => {
      const res = await createPaymentBatchAction({ termId, title, claimIds: validIds });
      setResult(res);
      if (res.ok && res.outcome?.kind === "success" && res.outcome.entityId) router.push(`/extra-load/batches/${res.outcome.entityId}`);
      else if (res.ok) router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      {confirmDialog}

      {result && (
        <p role="status" aria-live="polite" className={`rounded-md border px-3.5 py-2.5 text-[12.5px] font-medium ${result.ok ? "border-[var(--color-pine)]/35 bg-pine-tint text-[var(--color-pine)]" : "border-[var(--color-clay)]/35 bg-clay-tint text-[var(--color-clay)]"}`}>
          {result.message}
        </p>
      )}

      {canRecordPayments && (termStatus === "completed" || termStatus === "active") && approvedUnbatched.length > 0 && (
        <section className="ruled rounded-lg border-l-4 border-l-[var(--color-pine)] bg-white p-4">
          <h2 className="font-display text-[15px] font-semibold">Settle approved claims ({termName})</h2>
          <p className="mt-0.5 text-[11.5px] text-muted">Accounts can batch and mark already-approved claims Paid after term completion without altering any academic record.</p>
          <div className="mt-3 space-y-2.5">
            <label className="block">
              <span className="micro-label mb-1 block">Batch title</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} className={control} />
            </label>
            {approvedUnbatched.map((c) => {
              const own = actorTeacherId != null && c.teacherId === actorTeacherId;
              return (
                <label key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--color-line-soft)] px-3 py-2 text-[12px]">
                  <span className="flex items-center gap-2">
                    <input type="checkbox" disabled={own} checked={!own && validIds.includes(c.id)} onChange={() => toggle(c.id)} />
                    <span className="font-mono font-semibold">Claim #{c.claimNumber}</span>
                    <span>{c.teacherNameSnapshot}</span>
                  </span>
                  <span className="font-mono font-semibold">৳{formatTaka(c.totalAmount)}</span>
                </label>
              );
            })}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <p className="text-[12.5px]">Selected: <strong>{validIds.length}</strong> · <strong className="font-mono">৳{formatTaka(selectedTotal)}</strong>{selectedTotal > 0 ? ` (${amountInWords(selectedTotal)})` : ""}</p>
              <button type="button" disabled={pending || !validIds.length || title.trim().length < 2} onClick={createBatch} className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[12.5px] font-semibold text-white disabled:opacity-50">
                <Plus size={14} aria-hidden="true" /> Create payment batch
              </button>
            </div>
          </div>
        </section>
      )}

      <section className="ruled rounded-lg bg-white">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-line-soft)] px-4 py-3">
          <h2 className="font-display text-[15px] font-semibold">Payment batches ({batches.length})</h2>
          <div className="flex flex-wrap gap-2">
            <Link href={`/extra-load/top-sheet/print?termId=${termId}`} target="_blank" className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-[var(--color-ink)] px-3 text-[12px] font-semibold text-white">
              <Printer size={13} aria-hidden="true" /> Approved Top Sheet
            </Link>
            <form action={`/extra-load/export?termId=${termId}`} method="POST">
              <button type="submit" className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-3 text-[12px] font-semibold text-ink hover:bg-wash">
                <Download size={13} aria-hidden="true" /> Export Claims CSV
              </button>
            </form>
          </div>
        </header>
        <div role="region" aria-label="Term payment batches" tabIndex={0} className="table-region overflow-x-auto p-4">
          <table className="w-full min-w-[600px] text-[12px] [&_td]:px-2.5 [&_td]:py-2.5 [&_th]:px-2.5 [&_th]:py-2">
            <thead><tr className="border-b border-[var(--color-line)] text-left"><th>Batch</th><th>Title</th><th>Status</th><th>Claims</th><th>Total</th><th>Reference</th><th className="text-right">Action</th></tr></thead>
            <tbody>
              {batches.length === 0 ? <tr><td colSpan={7} className="py-5 text-center text-muted">No payment batches for this term.</td></tr> : batches.map((b) => (
                <tr key={b.id} className="border-b border-[var(--color-line-soft)]">
                  <td className="font-mono font-semibold">#{b.batchNumber}</td>
                  <td>{b.title}</td>
                  <td><BatchStatusBadge status={b.status} /></td>
                  <td className="font-mono">{b.claimCount}</td>
                  <td className="font-mono font-semibold">৳{formatTaka(b.totalAmount)}</td>
                  <td className="font-mono text-[11.5px]">{b.paymentReference ? `${b.paymentReference} (${b.paidDate})` : "—"}</td>
                  <td className="text-right"><Link href={`/extra-load/batches/${b.id}`} className="font-semibold text-[var(--color-pine)] hover:underline">Open</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ruled rounded-lg bg-white">
        <header className="border-b border-[var(--color-line-soft)] px-4 py-3">
          <h2 className="font-display text-[15px] font-semibold">Term claims ({claims.length})</h2>
        </header>
        <div role="region" aria-label="Term claims" tabIndex={0} className="table-region overflow-x-auto p-4">
          <table className="w-full min-w-[600px] text-[12px] [&_td]:px-2.5 [&_td]:py-2.5 [&_th]:px-2.5 [&_th]:py-2">
            <thead><tr className="border-b border-[var(--color-line)] text-left"><th>Claim</th><th>Teacher</th><th>Classes</th><th>Amount</th><th>Status</th><th className="text-right">Action</th></tr></thead>
            <tbody>
              {claims.length === 0 ? <tr><td colSpan={6} className="py-5 text-center text-muted">No extra-load claims recorded for this term.</td></tr> : claims.map((c) => (
                <tr key={c.id} className="border-b border-[var(--color-line-soft)]">
                  <td className="font-mono font-semibold">#{c.claimNumber}</td>
                  <td>{c.teacherNameSnapshot}</td>
                  <td className="font-mono">{c.classCount}</td>
                  <td className="font-mono font-semibold">৳{formatTaka(c.totalAmount)}</td>
                  <td><ClaimStatusBadge status={c.status} /></td>
                  <td className="text-right"><Link href={`/extra-load/claims/${c.id}`} className="inline-flex items-center gap-1 font-semibold text-[var(--color-pine)] hover:underline">Open <ArrowRight size={12} aria-hidden="true" /></Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
