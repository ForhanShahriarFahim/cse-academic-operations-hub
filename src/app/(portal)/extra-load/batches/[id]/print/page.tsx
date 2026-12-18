import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { loadInstitutionHeader } from "@/lib/institution-store";
import { can, requireActor } from "@/lib/auth";
import { amountInWords } from "@/lib/extra-load";
import { buildApprovedTopSheet, PAYMENT_METHOD_LABELS } from "@/lib/extra-load-claims";
import { loadPaymentBatchDetail } from "@/lib/extra-load-claim-store";

export const dynamic = "force-dynamic";

export default async function ExtraLoadBatchTopSheetPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const batchId = Number(id);
  if (!Number.isSafeInteger(batchId) || batchId < 1) notFound();

  const actor = await requireActor();
  const allowed = await can(actor, "view_payment_reports") || await can(actor, "record_extra_load_payments");
  if (!allowed) redirect("/forbidden");

  const batch = await loadPaymentBatchDetail(batchId);
  if (!batch || batch.status === "cancelled") notFound();
  const institution = await loadInstitutionHeader();

  const sheet = buildApprovedTopSheet(batch.claims);
  const blankCount = Math.max(0, 10 - sheet.rows.length);
  const stamp = batch.status === "paid"
    ? `BATCH #${batch.batchNumber} · PAID · ${batch.paymentMethod ? PAYMENT_METHOD_LABELS[batch.paymentMethod].toUpperCase() : ""} · REF ${batch.paymentReference ?? "—"} · ${batch.paidDate ?? ""}`
    : `BATCH #${batch.batchNumber} · PREPARED — NOT YET PAID`;

  return (
    <div className="top-sheet mx-auto max-w-[216mm] bg-white text-black">
      <div className="no-print mb-4 flex items-center justify-between rounded-md border border-[var(--color-line)] bg-sheet p-3 font-sans">
        <Link href={`/extra-load/batches/${batch.id}`} className="text-[12px] font-semibold text-[var(--color-pine)]">← Batch #{batch.batchNumber}</Link>
        <PrintButton />
      </div>
      <article className="extra-load-document min-h-[279mm] px-[25mm] py-[20mm] font-['Times_New_Roman',serif] text-[12pt]">
        <header className="text-center leading-tight">
          {institution.logoUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element -- institution emblem */
            <img src={institution.logoUrl} alt="" className="mx-auto mb-1 h-[12mm] w-[12mm] object-contain" />
          ) : null}
          <h1 className="text-[18pt] font-bold">Extra Class Load</h1>
          <p className="mt-1 text-[13pt] font-bold">{institution.departmentName}</p>
          <p className="text-[12pt]">{institution.universityName}</p>
          <p className="text-[11pt]">Gokul, Bogura-5800</p>
          <div className="mt-2 border-b-2 border-[#4472c4]" />
        </header>
        <h2 className="mt-5 text-center text-[14pt] font-bold underline">Top sheet</h2>
        <p className="mt-1 text-center font-sans text-[8.5pt] font-bold tracking-wide text-[#184b38]">{stamp}</p>
        <p className="mt-4 font-bold">Honorarium list of CSE dept. for Extra Classes — {batch.title}</p>
        <table className="official-grid mt-2 w-full table-fixed">
          <colgroup><col className="w-[11%]" /><col className="w-[31%]" /><col className="w-[18%]" /><col className="w-[18%]" /><col /></colgroup>
          <thead><tr><th>Serial<br />No.</th><th>Teacher&apos;s Name</th><th>Number of<br />Classes</th><th>Number of<br />Amount</th><th>Signature</th></tr></thead>
          <tbody>
            {sheet.rows.map((row, index) => (
              <tr key={row.key}>
                <td>{index + 1}</td>
                <td className="text-left">{row.teacherName}</td>
                <td>{row.classCount}</td>
                <td>{row.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                <td>&nbsp;</td>
              </tr>
            ))}
            {Array.from({ length: blankCount }, (_, index) => (
              <tr key={`blank-${index}`}><td>{sheet.rows.length + index + 1}</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>
            ))}
            <tr className="font-bold">
              <td colSpan={3} className="text-right">Total:</td>
              <td>{sheet.totalAmount.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
              <td>&nbsp;</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-3"><strong>In word:</strong> {amountInWords(sheet.totalAmount)}.</p>
        <div className="mt-20 w-56 border-t border-black pt-1 text-center leading-tight">
          <p className="font-bold">Head</p>
          <p>{institution.departmentShortName}</p>
          <p>{institution.universityName}</p>
        </div>
        <p className="policy-trace mt-10 border-t border-[#999] pt-1 font-sans text-[8pt] text-[#444]">
          {batch.termName} · Batch #{batch.batchNumber} (Claims {batch.claims.map((c) => `#${c.claimNumber}`).join(", ")}) · Payment policy: {sheet.policySummaries.join("; ")}.
        </p>
      </article>
    </div>
  );
}
