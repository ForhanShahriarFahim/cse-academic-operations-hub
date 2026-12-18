import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { loadInstitutionHeader } from "@/lib/institution-store";
import { can, requireActor } from "@/lib/auth";
import { amountInWords } from "@/lib/extra-load";
import { CLAIM_STATUS_LABELS, isFrozenClaimStatus } from "@/lib/extra-load-claims";
import { loadClaimDetail } from "@/lib/extra-load-claim-store";
import { formatTaka, versionLabel } from "@/lib/policy-versions";
import { fmtTime } from "@/lib/time";

export const dynamic = "force-dynamic";

function displayDate(value: string) {
  const [year, month, day] = value.split("-");
  return `${day}.${month}.${year.slice(2)}`;
}

export default async function ExtraLoadClaimPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const claimId = Number(id);
  if (!Number.isSafeInteger(claimId) || claimId < 1) notFound();

  const actor = await requireActor();
  const [canView, canReview, claim, institution] = await Promise.all([
    can(actor, "view_payment_reports"),
    can(actor, "review_extra_load"),
    loadClaimDetail(claimId),
    loadInstitutionHeader(),
  ]);
  if (!claim) notFound();

  const canViewOwn = actor.teacherId != null && claim.teacherId === actor.teacherId
    && await can(actor, "submit_extra_load", { kind: "teacher", teacherId: actor.teacherId });
  if (!canView && !canReview && !canViewOwn) redirect("/forbidden");

  const courses = [...new Map(claim.items.map((row) => [row.courseCodeSnapshot, { code: row.courseCodeSnapshot, title: row.courseTitleSnapshot }])).values()];
  const blankCount = claim.sourceKind === "recorded" ? Math.max(0, 18 - claim.items.length) : 0;
  const approved = isFrozenClaimStatus(claim.status);
  const stampText = approved
    ? claim.status === "paid"
      ? `CLAIM #${claim.claimNumber} · PAID · REF ${claim.paymentReference ?? "—"} · ${claim.paidDate ?? ""}`
      : claim.status === "in_payment"
        ? `CLAIM #${claim.claimNumber} · APPROVED · IN PAYMENT BATCH #${claim.paymentBatchNumber ?? ""}`
        : `CLAIM #${claim.claimNumber} · APPROVED`
    : `DRAFT — NOT APPROVED (CLAIM #${claim.claimNumber} · ${CLAIM_STATUS_LABELS[claim.status].toUpperCase()})`;

  return (
    <div className="teacher-sheet mx-auto max-w-[210mm] bg-white text-black">
      <div className="no-print mb-4 flex items-center justify-between rounded-md border border-[var(--color-line)] bg-sheet p-3 font-sans">
        <Link href={`/extra-load/claims/${claim.id}`} className="text-[12px] font-semibold text-[var(--color-pine)]">← Claim #{claim.claimNumber}</Link>
        <PrintButton />
      </div>
      <article className="extra-load-document min-h-[297mm] px-[12mm] py-[10mm] font-['Times_New_Roman',serif] text-[12pt]">
        <header className="text-center leading-tight">
          {institution.logoUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element -- institution emblem */
            <img src={institution.logoUrl} alt="" className="mx-auto mb-1 h-[12mm] w-[12mm] object-contain" />
          ) : null}
          <h1 className="text-[18pt] font-bold">Extra Class Load</h1>
          <p className="mt-1 text-[13pt] font-bold">{institution.departmentName}</p>
          <p className="text-[12pt]">{institution.universityName}</p>
          <p className="text-[11pt]">Gokul, Bogura-5800</p>
          <p className={`mt-2 inline-block border px-2 py-0.5 font-sans text-[8.5pt] font-bold tracking-wide ${approved ? "border-[#184b38] text-[#184b38]" : "border-[#8f3b25] text-[#8f3b25]"}`}>
            {stampText}
          </p>
        </header>

        <p className="mt-5 font-bold">
          {claim.teacherDesignationSnapshot ?? "Teacher"}: {claim.teacherNameSnapshot}
          {claim.teacherCodeSnapshot ? ` (${claim.teacherCodeSnapshot})` : ""}
        </p>

        {claim.sourceKind === "recorded" ? (
          <>
            <table className="official-grid mt-3 w-full table-fixed">
              <colgroup><col className="w-[8%]" /><col className="w-[19%]" /><col /></colgroup>
              <thead><tr><th>S.N</th><th>Course Code</th><th>Course Title</th></tr></thead>
              <tbody>
                {courses.length ? courses.map((course, index) => (
                  <tr key={course.code}><td>{index + 1}</td><td>{course.code}</td><td className="text-left">{course.title}</td></tr>
                )) : <tr><td>1</td><td>&nbsp;</td><td>&nbsp;</td></tr>}
              </tbody>
            </table>

            <table className="official-grid mt-4 w-full table-fixed">
              <colgroup><col className="w-[7%]" /><col className="w-[16%]" /><col className="w-[19%]" /><col className="w-[14%]" /><col className="w-[17%]" /><col className="w-[13%]" /><col /></colgroup>
              <thead><tr><th>S.N</th><th>Date</th><th>Course Code</th><th>Batch</th><th>Time</th><th>Rate (Tk)</th><th>Signature</th></tr></thead>
              <tbody>
                {claim.items.map((entry, index) => (
                  <tr key={entry.id}>
                    <td>{index + 1}</td>
                    <td>{displayDate(entry.classDate)}</td>
                    <td>{entry.courseCodeSnapshot}{entry.changeKind ? ` (${entry.changeKind})` : ""}</td>
                    <td>{entry.batchLabelSnapshot}</td>
                    <td>{fmtTime(entry.startMinutes)}–{fmtTime(entry.endMinutes)}</td>
                    <td>{formatTaka(entry.rate)} ({versionLabel(entry.policyVersion)})</td>
                    <td>&nbsp;</td>
                  </tr>
                ))}
                {Array.from({ length: blankCount }, (_, index) => (
                  <tr key={`blank-${index}`}><td>{claim.items.length + index + 1}</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>
                ))}
              </tbody>
            </table>
          </>
        ) : (
          <table className="official-grid mt-4 w-full table-fixed">
            <thead><tr><th>Teacher Name</th><th>Source</th><th>Classes</th><th>Amount (Tk)</th><th>Signature</th></tr></thead>
            <tbody>
              <tr>
                <td className="text-left">{claim.teacherNameSnapshot}</td>
                <td>Manual paper sheet</td>
                <td>{claim.classCount}</td>
                <td>{formatTaka(claim.totalAmount)}</td>
                <td>&nbsp;</td>
              </tr>
            </tbody>
          </table>
        )}

        <p className="mt-4">
          <strong>Total:</strong> {claim.classCount} {claim.classCount === 1 ? "class" : "classes"} · Tk {formatTaka(claim.totalAmount)} ({amountInWords(claim.totalAmount)}).
        </p>

        <p className="mt-6 border-t border-[#999] pt-1 font-sans text-[8pt] text-[#444]">
          {claim.termName} · Claim #{claim.claimNumber} · Submitted by {claim.submittedByName}
          {claim.reviewedByName ? ` · ${claim.status === "rejected" ? "Rejected" : "Approved"} by ${claim.reviewedByName}` : ""}
          {" · "}Policy: {claim.policyVersionSummary}. Signatures remain blank on print.
        </p>
      </article>
    </div>
  );
}
