import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { TemplateDetailPanel } from "@/components/certificates/template-detail-panel";
import { requireActor } from "@/lib/auth";
import { certDepartments, loadTemplateDetail } from "@/lib/certificate-store";

export const dynamic = "force-dynamic";

export default async function CertificateTemplateDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: raw } = await params;
  const id = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(id)) notFound();

  const actor = await requireActor();
  const template = await loadTemplateDetail(id, certDepartments(actor));
  if (!template) notFound();

  return (
    <div className="min-w-0 space-y-4">
      <Link href="/certificates" className="inline-block text-[13px] font-semibold text-[var(--color-pine)] underline-offset-4 hover:underline">
        ← Certificates
      </Link>
      <PageHeader context={`Administration · Certificates · ${template.departmentCode}`} title={template.name} />
      <TemplateDetailPanel template={template} />
    </div>
  );
}
