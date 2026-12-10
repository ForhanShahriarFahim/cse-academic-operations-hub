import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui";
import { PrintRoutineButton } from "@/components/teacher-routine/print-button";
import { CertificateCanvas } from "@/components/certificates/certificate-canvas";
import { requireActor } from "@/lib/auth";
import { pageGeometry } from "@/lib/certificates";
import { certDepartments, loadIssuedCertificateDetail } from "@/lib/certificate-store";

export const dynamic = "force-dynamic";

/**
 * CERT-01A exact A4/Letter certificate print page (D-7).
 * Served `Cache-Control: private, no-store, max-age=0` (next.config.ts).
 * Never mutates on GET; reprints are logged explicitly before opening print.
 */
export default async function IssuedCertificatePrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: raw } = await params;
  const id = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(id)) notFound();

  const actor = await requireActor();
  const cert = await loadIssuedCertificateDetail(id, certDepartments(actor));
  if (!cert) notFound();

  const geom = pageGeometry(cert.version.pageSize, cert.version.orientation);

  return (
    <div className="min-w-0 space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--color-line)] bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <Link href={`/certificates/issued/${cert.id}`} className="text-[13.5px] font-semibold text-[var(--color-pine)] underline-offset-4 hover:underline">
            ← {cert.serialNumber}
          </Link>
          <Badge tone={cert.status === "voided" ? "clay" : "pine"}>
            {cert.status === "voided" ? "VOID — Record inspection copy" : `Issued · v${cert.versionNumber}`}
          </Badge>
          <span className="text-[12.5px] text-muted">{geom.label} ({geom.widthMm} × {geom.heightMm} mm)</span>
        </div>
        <PrintRoutineButton label={cert.status === "voided" ? "Print VOID record copy" : "Print or save as PDF"} />
      </div>

      {cert.status === "voided" ? (
        <p className="no-print rounded-md border-l-4 border-[var(--color-clay)] bg-clay-tint px-4 py-2 text-[13px] text-[var(--color-clay)]">
          This certificate was voided (“{cert.voidReason}”). The sheet below carries a permanent VOID watermark for record inspection only.
        </p>
      ) : (
        <p className="no-print text-[12.5px] text-muted">
          In the browser print dialog, enable <strong>Background graphics</strong> and set margins to <strong>None / Default</strong> ({geom.label}) so the artwork reaches the exact page edges.
        </p>
      )}

      <article aria-label={`Certificate ${cert.serialNumber} for ${cert.recipientName}`}>
        <CertificateCanvas
          pageSize={cert.version.pageSize}
          orientation={cert.version.orientation}
          backgroundFileId={cert.version.backgroundFileId}
          layout={cert.version.layout}
          values={cert.fieldValues}
          voided={cert.status === "voided"}
          printReady
        />
      </article>
    </div>
  );
}
