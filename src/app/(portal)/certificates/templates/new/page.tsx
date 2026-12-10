import Link from "next/link";
import { EmptyNote, PageHeader } from "@/components/ui";
import { NewTemplateForm } from "@/components/certificates/new-template-form";
import { requireActor } from "@/lib/auth";
import { authorizedCertDepartments, canManageAnyCerts, certDepartments } from "@/lib/certificate-store";

export const dynamic = "force-dynamic";

export default async function NewCertificateTemplatePage() {
  const actor = await requireActor();
  const depts = certDepartments(actor);
  if (!canManageAnyCerts(depts)) {
    return (
      <div className="space-y-4">
        <PageHeader context="Administration · Certificates" title="New certificate template" />
        <EmptyNote>You do not have permission to create certificate templates.</EmptyNote>
      </div>
    );
  }
  const departments = await authorizedCertDepartments(depts);
  return (
    <div className="min-w-0 space-y-4">
      <Link href="/certificates" className="inline-block text-[13px] font-semibold text-[var(--color-pine)] underline-offset-4 hover:underline">
        ← Certificates
      </Link>
      <PageHeader
        context="Administration · Certificates"
        title="New certificate template"
        description="Upload your certificate background image to start Draft v1, then place fields and signatures in the visual designer."
      />
      <NewTemplateForm departments={departments} />
    </div>
  );
}
