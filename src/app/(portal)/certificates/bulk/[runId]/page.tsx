import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { BulkRunDetailPanel } from "@/components/certificates/bulk-run-detail-panel";
import { requireActor } from "@/lib/auth";
import { certDepartments, loadBulkRunDetail } from "@/lib/certificate-store";

export const dynamic = "force-dynamic";

export default async function CertificateBulkRunDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ runId: string }>;
  searchParams: Promise<{ justIssued?: string }>;
}) {
  const { runId: raw } = await params;
  const runId = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(runId)) notFound();

  const actor = await requireActor();
  const run = await loadBulkRunDetail(runId, certDepartments(actor));
  if (!run) notFound();

  const { justIssued } = await searchParams;

  return (
    <div className="min-w-0 space-y-5">
      <PageHeader
        context={`Administration · Certificates · Run #${run.id}`}
        title={run.title}
        description={`${run.templateName} v${run.versionNumber} · ${run.firstSerial}${run.issuedCount > 1 ? ` – ${run.lastSerial}` : ""}`}
        actions={
          <Link
            href="/certificates/bulk"
            className="inline-flex min-h-10 items-center rounded-md border border-[var(--color-line)] bg-white px-3.5 text-[13px] font-semibold text-[var(--color-ink)] hover:bg-wash"
          >
            ← Back to Bulk runs
          </Link>
        }
      />

      <BulkRunDetailPanel run={run} justIssued={justIssued === "1"} />
    </div>
  );
}
