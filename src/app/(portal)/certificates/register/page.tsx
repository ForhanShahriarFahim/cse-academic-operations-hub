import { EmptyNote, PageHeader } from "@/components/ui";
import { CertificatesHeader } from "@/components/certificates/cert-tabs";
import { RegisterBrowser } from "@/components/certificates/register-browser";
import { requireActor } from "@/lib/auth";
import {
  canManageAnyCerts,
  certDepartments,
  loadSignatures,
  loadTemplates,
  searchIssuedCertificates,
} from "@/lib/certificate-store";

export const dynamic = "force-dynamic";

export default async function CertificateRegisterPage() {
  const actor = await requireActor();
  const depts = certDepartments(actor);
  if (!canManageAnyCerts(depts)) {
    return (
      <div className="space-y-4">
        <PageHeader context="Administration" title="Certificates" />
        <EmptyNote>Viewing the certificate issue register requires the academic administrator, department approver or system administrator role.</EmptyNote>
      </div>
    );
  }

  const [register, templates, signatures] = await Promise.all([
    searchIssuedCertificates(depts, { page: 1, pageSize: 25 }),
    loadTemplates(depts),
    loadSignatures(depts),
  ]);

  return (
    <div className="min-w-0 space-y-5">
      <CertificatesHeader
        activeTab="register"
        counts={{ templates: templates.length, register: register.total, signatures: signatures.length }}
      />
      <RegisterBrowser
        initialRows={register.rows}
        initialTotal={register.total}
        initialMore={register.more}
        templates={templates}
      />
    </div>
  );
}
