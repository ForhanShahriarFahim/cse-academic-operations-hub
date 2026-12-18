import Link from "next/link";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { PrintButton } from "@/components/print-button";
import { db } from "@/db";
import { academicTerms } from "@/db/schema";
import { loadInstitutionHeader } from "@/lib/institution-store";
import { getExtraLoadData } from "@/lib/academic-operations";
import { can, requireActor } from "@/lib/auth";
import { amountInWords } from "@/lib/extra-load";
import { buildApprovedTopSheet } from "@/lib/extra-load-claims";
import { loadTermClaims } from "@/lib/extra-load-claim-store";
import { fromPaisa, rateTrace, toPaisa } from "@/lib/policy-versions";

export const dynamic = "force-dynamic";

export default async function ExtraLoadTopSheetPrintPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; scope?: string; termId?: string }>;
}) {
  const actor = await requireActor();
  if (!await can(actor, "view_payment_reports")) redirect("/forbidden");
  const institution = await loadInstitutionHeader();
  const query = await searchParams;
  const isDraft = query.scope === "draft";

  // GOV-01B D-5: default official Top Sheet includes ONLY approved / in_payment / paid claims.
  if (!isDraft) {
    let termId: number;
    let termName: string;
    if (query.termId && /^[1-9]\d{0,9}$/.test(query.termId)) {
      const [term] = await db.select({ id: academicTerms.id, name: academicTerms.name }).from(academicTerms).where(eq(academicTerms.id, Number(query.termId))).limit(1);
      if (!term) {
        return <div className="mx-auto max-w-xl rounded-md border border-[var(--color-clay)]/40 bg-clay-tint p-5 text-sm">
          <h1 className="font-display text-lg font-semibold">Term not found</h1>
          <Link href="/extra-load?tab=payments" className="mt-3 inline-block font-semibold text-[var(--color-pine)] underline">← Extra class load</Link>
        </div>;
      }
      termId = term.id;
      termName = term.name;
    } else {
      const source = await getExtraLoadData();
      termId = source.data.term.id;
      termName = source.data.term.name;
    }

    const claims = await loadTermClaims(termId);
    const sheet = buildApprovedTopSheet(claims);
    if (sheet.rows.length === 0) {
      return (
        <div className="mx-auto max-w-xl rounded-md border border-[var(--color-line)] bg-sheet p-5 text-sm">
          <h1 className="font-display text-lg font-semibold">No approved claims for {termName}</h1>
          <p className="mt-2 text-ink-2">
            The official Top Sheet includes only approved, batched or paid claims. Approve submitted claims first, or open the{" "}
            <Link href="/extra-load/top-sheet/print?scope=draft" className="font-semibold text-[var(--color-pine)] underline">preliminary Draft Top Sheet</Link>.
          </p>
          <Link href="/extra-load?tab=payments" className="mt-3 inline-block font-semibold text-[var(--color-pine)] underline">← Extra class load</Link>
        </div>
      );
    }

    const blankCount = Math.max(0, 10 - sheet.rows.length);
    return (
      <div className="top-sheet mx-auto max-w-[216mm] bg-white text-black">
        <div className="no-print mb-4 flex items-center justify-between rounded-md border border-[var(--color-line)] bg-sheet p-3 font-sans">
          <Link href="/extra-load?tab=payments" className="text-[12px] font-semibold text-[var(--color-pine)]">← Extra class load</Link>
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
          <p className="mt-1 text-center font-sans text-[8.5pt] font-bold tracking-wide text-[#184b38]">APPROVED CLAIMS ONLY · {termName.toUpperCase()}</p>
          <p className="mt-4 font-bold">Honorarium list of CSE dept. for Extra Classes</p>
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
            {termName} · Approved claims only · Payment policy: {sheet.policySummaries.join("; ")}.
          </p>
        </article>
      </div>
    );
  }

  // Preliminary Draft Top Sheet (?scope=draft) — clearly stamped as unapproved.
  const source = await getExtraLoadData(query.from, query.to);
  const appRows = source.teacherSummaries.filter((row) => row.classCount > 0).map((row) => ({ name: row.teacher.fullName, classes: row.classCount, amount: row.amount }));
  const manualRows = source.manualSummaries.map((row) => ({ name: row.teacherName, classes: row.classCount, amount: row.amount }));
  const unpriced = [...appRows, ...manualRows].some((row) => row.amount == null);
  if (source.policyMissing || unpriced) {
    return <div className="mx-auto max-w-xl rounded-md border border-[var(--color-clay)]/40 bg-clay-tint p-5 text-sm">
      <h1 className="font-display text-lg font-semibold">Top sheet not available</h1>
      <p className="mt-2">This term has no approved payment policy, so the claims are not priced. Approve its baseline on Settings, then print again.</p>
      <Link href="/extra-load" className="mt-3 inline-block font-semibold text-[var(--color-pine)] underline">← Extra class load</Link>
    </div>;
  }
  const rows = [...appRows, ...manualRows].map((row) => ({ ...row, amount: row.amount! }));
  const total = fromPaisa(rows.reduce((sum, row) => sum + toPaisa(row.amount), 0));
  const blankCount = Math.max(0, 10 - rows.length);
  return <div className="top-sheet mx-auto max-w-[216mm] bg-white text-black">
    <div className="no-print mb-4 flex items-center justify-between rounded-md border border-[var(--color-line)] bg-sheet p-3 font-sans"><Link href="/extra-load?tab=payments" className="text-[12px] font-semibold text-[var(--color-pine)]">← Extra class load</Link><PrintButton /></div>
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
      <p className="mt-1 text-center font-sans text-[8.5pt] font-bold tracking-wide text-[#8f3b25]">DRAFT — INCLUDES UNAPPROVED RECORDS (NOT FOR PAYMENT)</p>
      <p className="mt-4 font-bold">Honorarium list of CSE dept. for Extra Classes</p>
      <table className="official-grid mt-2 w-full table-fixed">
        <colgroup><col className="w-[11%]" /><col className="w-[31%]" /><col className="w-[18%]" /><col className="w-[18%]" /><col /></colgroup>
        <thead><tr><th>Serial<br />No.</th><th>Teacher&apos;s Name</th><th>Number of<br />Classes</th><th>Number of<br />Amount</th><th>Signature</th></tr></thead>
        <tbody>
          {rows.map((row, index) => <tr key={`${row.name}-${index}`}><td>{index + 1}</td><td className="text-left">{row.name}</td><td>{row.classes}</td><td>{row.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td><td>&nbsp;</td></tr>)}
          {Array.from({ length: blankCount }, (_, index) => <tr key={`blank-${index}`}><td>{rows.length + index + 1}</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>)}
          <tr className="font-bold"><td colSpan={3} className="text-right">Total:</td><td>{total.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td><td>&nbsp;</td></tr>
        </tbody>
      </table>
      <p className="mt-3"><strong>In word:</strong> {amountInWords(total)}.</p>
      <div className="mt-20 w-56 border-t border-black pt-1 text-center leading-tight"><p className="font-bold">Head</p><p>{institution.departmentShortName}</p><p>{institution.universityName}</p></div>
      {source.versionsUsed.length > 0 && <p className="policy-trace mt-10 border-t border-[#999] pt-1 font-sans text-[8pt] text-[#444]">Preliminary draft · Payment policy: {rateTrace(source.versionsUsed)}{source.manualSummaries.some((row) => row.policyVersion == null) ? "; manual overrides as entered" : ""}.</p>}
    </article>
  </div>;
}
