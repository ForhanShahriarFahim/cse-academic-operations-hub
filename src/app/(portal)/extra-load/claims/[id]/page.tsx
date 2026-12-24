import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { TermWriteProvider } from "@/components/term-write-context";
import { PageHeader } from "@/components/ui";
import { ClaimDetailPanel } from "@/components/extra-load/claim-detail-panel";
import { can, requireActor } from "@/lib/auth";
import { loadClaimDetail } from "@/lib/extra-load-claim-store";
import { captureActiveContext } from "@/lib/term-context";

export const dynamic = "force-dynamic";

export default async function ExtraLoadClaimDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const claimId = Number(id);
  if (!Number.isSafeInteger(claimId) || claimId < 1) notFound();

  const actor = await requireActor();
  const [canReview, canViewReports, canRecordPayments, claim] = await Promise.all([
    can(actor, "review_extra_load"),
    can(actor, "view_payment_reports"),
    can(actor, "record_extra_load_payments"),
    loadClaimDetail(claimId),
  ]);
  if (!claim) notFound();

  const isOwnTeacher = actor.teacherId != null && claim.teacherId === actor.teacherId
    && await can(actor, "submit_extra_load", { kind: "teacher", teacherId: actor.teacherId });
  if (!canReview && !canViewReports && !canRecordPayments && !isOwnTeacher) {
    redirect("/forbidden");
  }

  let writeContext = null;
  let isActiveTerm = false;
  try {
    const active = await captureActiveContext();
    writeContext = active.writeContext;
    isActiveTerm = active.term.id === claim.termId && claim.termStatus === "active";
  } catch {
    isActiveTerm = false;
  }

  // The payments of a finished term are for reviewers; a teacher goes back to their own claims.
  const canOpenPayments = canReview || canViewReports || canRecordPayments;
  const backToClaims = isActiveTerm || !canOpenPayments;
  const backHref = backToClaims ? "/extra-load?tab=claims" : `/terms/${claim.termId}/extra-load`;

  const body = (
    <div>
      <Link href={backHref} className="mb-3 inline-block text-[13px] font-semibold text-[var(--color-pine)] hover:underline">
        ← {backToClaims ? "Extra class load claims" : `${claim.termName} extra-load payments`}
      </Link>
      <PageHeader
        context={`${claim.termName} · Extra class load`}
        title={`Claim #${claim.claimNumber}`}
        description="Review frozen class records, workload disclosure, policy version trace and approval/payment history."
      />
      <ClaimDetailPanel
        claim={claim}
        actorId={actor.id}
        actorTeacherId={actor.teacherId}
        canReview={canReview}
        canOpenBatch={canOpenPayments}
        canRecordPayments={canRecordPayments}
        isActiveTerm={isActiveTerm}
      />
    </div>
  );

  return writeContext ? <TermWriteProvider value={writeContext}>{body}</TermWriteProvider> : body;
}
