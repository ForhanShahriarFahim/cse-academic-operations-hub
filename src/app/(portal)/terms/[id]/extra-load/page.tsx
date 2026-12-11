import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { CompletedTermPayments } from "@/components/extra-load/completed-term-payments";
import { can, requireActor } from "@/lib/auth";
import { getTermWorkspace } from "@/lib/term-data";
import { loadTermClaims, loadTermPaymentBatches } from "@/lib/extra-load-claim-store";

export const dynamic = "force-dynamic";

export default async function TermExtraLoadPaymentsPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const actor = await requireActor();
  const [canView, canReview, canRecordPayments] = await Promise.all([
    can(actor, "view_payment_reports"),
    can(actor, "review_extra_load"),
    can(actor, "record_extra_load_payments"),
  ]);
  if (!canView && !canReview && !canRecordPayments) redirect("/forbidden");

  const summary = await getTermWorkspace(id);
  if (!summary) notFound();
  const [claims, batches] = await Promise.all([loadTermClaims(id), loadTermPaymentBatches(id)]);

  return (
    <div>
      <Link href={`/terms/${id}`} className="mb-3 inline-block text-[13px] font-semibold text-[var(--color-pine)] hover:underline">
        ← {summary.term.name} workspace
      </Link>
      <PageHeader
        context={`${summary.term.status} term · Extra class load`}
        title={`${summary.term.name} — Claims & payments`}
        description="Academic records for completed terms are read-only. Accounts may settle already-approved honorarium claims without modifying academic facts."
      />
      <CompletedTermPayments
        termId={summary.term.id}
        termName={summary.term.name}
        termStatus={summary.term.status}
        actorTeacherId={actor.teacherId}
        canRecordPayments={canRecordPayments}
        claims={claims}
        batches={batches}
      />
    </div>
  );
}
