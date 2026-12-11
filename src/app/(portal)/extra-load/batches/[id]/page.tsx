import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { PaymentBatchPanel } from "@/components/extra-load/payment-batch-panel";
import { can, requireActor } from "@/lib/auth";
import { loadPaymentBatchDetail } from "@/lib/extra-load-claim-store";
import { dhakaToday } from "@/lib/room-lifecycle";

export const dynamic = "force-dynamic";

export default async function ExtraLoadBatchDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const batchId = Number(id);
  if (!Number.isSafeInteger(batchId) || batchId < 1) notFound();

  const actor = await requireActor();
  const [canView, canReview, canRecordPayments] = await Promise.all([
    can(actor, "view_payment_reports"),
    can(actor, "review_extra_load"),
    can(actor, "record_extra_load_payments"),
  ]);
  if (!canView && !canReview && !canRecordPayments) redirect("/forbidden");

  const batch = await loadPaymentBatchDetail(batchId);
  if (!batch) notFound();

  const backHref = batch.termStatus === "active" ? "/extra-load?tab=payments" : `/terms/${batch.termId}/extra-load`;
  return (
    <div>
      <Link href={backHref} className="mb-3 inline-block text-[13px] font-semibold text-[var(--color-pine)] hover:underline">
        ← {batch.termStatus === "active" ? "Payments & top sheets" : `${batch.termName} extra-load payments`}
      </Link>
      <PageHeader
        context={`${batch.termName} · Extra class load`}
        title={`Payment Batch #${batch.batchNumber}`}
        description="Manage approved honorarium disbursement, print the official Batch Top Sheet and record immutable payment references."
      />
      <PaymentBatchPanel
        batch={batch}
        actorTeacherId={actor.teacherId}
        canRecordPayments={canRecordPayments}
        defaultPaidDate={dhakaToday()}
      />
    </div>
  );
}
