import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { CertificateDetailPanel } from "@/components/certificates/certificate-detail-panel";
import { requireActor } from "@/lib/auth";
import { certDepartments, loadIssuedCertificateDetail } from "@/lib/certificate-store";

export const dynamic = "force-dynamic";

export default async function IssuedCertificateDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ issued?: string }>;
}) {
  const { id: raw } = await params;
  const id = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(id)) notFound();

  const actor = await requireActor();
  const certificate = await loadIssuedCertificateDetail(id, certDepartments(actor));
  if (!certificate) notFound();

  const { issued } = await searchParams;

  return (
    <div className="min-w-0 space-y-4">
      <Link href="/certificates/register" className="inline-block text-[13px] font-semibold text-[var(--color-pine)] underline-offset-4 hover:underline">
        ← Issue register
      </Link>
      <PageHeader
        context={`Administration · Certificates · ${certificate.departmentCode}`}
        title={`${certificate.serialNumber} — ${certificate.recipientName}`}
      />
      <CertificateDetailPanel certificate={certificate} justIssued={issued === "1"} />
    </div>
  );
}
