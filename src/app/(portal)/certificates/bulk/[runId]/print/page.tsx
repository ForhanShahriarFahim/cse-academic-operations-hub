import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, EmptyNote } from "@/components/ui";
import { PrintRoutineButton } from "@/components/teacher-routine/print-button";
import { CertificateCanvas } from "@/components/certificates/certificate-canvas";
import styles from "@/components/certificates/certificate-print.module.css";
import { requireActor } from "@/lib/auth";
import { pageGeometry } from "@/lib/certificates";
import { certDepartments, loadBulkRunDetail } from "@/lib/certificate-store";

export const dynamic = "force-dynamic";

/**
 * CERT-01B multi-page exact A4/Letter certificate print packet (D-6).
 * Served `Cache-Control: private, no-store, max-age=0` (next.config.ts).
 * Never mutates on GET; skips voided certificates automatically.
 */
export default async function BulkRunPrintPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId: raw } = await params;
  const runId = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(runId)) notFound();

  const actor = await requireActor();
  const run = await loadBulkRunDetail(runId, certDepartments(actor));
  if (!run) notFound();

  const activeCerts = run.certificates.filter((c) => c.status === "issued");
  const geom = pageGeometry(run.version.pageSize, run.version.orientation);

  return (
    <div className="min-w-0 space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--color-line)] bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <Link href={`/certificates/bulk/${run.id}`} className="text-[13.5px] font-semibold text-[var(--color-pine)] underline-offset-4 hover:underline">
            ← Run #{run.id} · {run.title}
          </Link>
          <Badge tone="pine">
            {activeCerts.length} active {activeCerts.length === 1 ? "sheet" : "sheets"} · v{run.versionNumber}
          </Badge>
          {run.voidedCount > 0 ? (
            <Badge tone="gold">{run.voidedCount} voided omitted</Badge>
          ) : null}
          <span className="text-[12.5px] text-muted">{geom.label} ({geom.widthMm} × {geom.heightMm} mm)</span>
        </div>
        {activeCerts.length > 0 ? (
          <PrintRoutineButton label={`Print or save ${activeCerts.length}-page PDF`} />
        ) : null}
      </div>

      {activeCerts.length === 0 ? (
        <EmptyNote>
          All {run.issuedCount} certificates in Run #{run.id} have been voided. Nothing is available to print.
        </EmptyNote>
      ) : (
        <>
          <p className="no-print text-[12.5px] text-muted">
            In the browser print dialog, enable <strong>Background graphics</strong> and set margins to <strong>None / Default</strong> ({geom.label}) so every certificate fits 1 per exact physical page.
          </p>

          <div className={styles.bulkPacket}>
            {activeCerts.map((cert) => (
              <article
                key={cert.id}
                className={styles.bulkPageBreak}
                aria-label={`Certificate ${cert.serialNumber} for ${cert.recipientName}`}
              >
                <CertificateCanvas
                  pageSize={run.version.pageSize}
                  orientation={run.version.orientation}
                  backgroundFileId={run.version.backgroundFileId}
                  layout={run.version.layout}
                  values={cert.fieldValues}
                  printReady
                />
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
