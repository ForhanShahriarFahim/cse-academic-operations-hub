import { EmptyNote, PageHeader } from "@/components/ui";
import { CertificatesHeader } from "@/components/certificates/cert-tabs";
import { SignaturesManager } from "@/components/certificates/signatures-manager";
import { requireActor } from "@/lib/auth";
import {
  authorizedCertDepartments,
  canManageAnyCerts,
  certDepartments,
  loadBulkRuns,
  loadSignatures,
  loadTemplates,
  searchIssuedCertificates,
} from "@/lib/certificate-store";
import { loadInstitutionProfile } from "@/lib/institution-store";

export const dynamic = "force-dynamic";

export default async function CertificateSignaturesPage() {
  const actor = await requireActor();
  const depts = certDepartments(actor);
  if (!canManageAnyCerts(depts)) {
    return (
      <div className="space-y-4">
        <PageHeader context="Administration" title="Certificates" />
        <EmptyNote>Managing certificates requires the academic administrator, department approver or system administrator role.</EmptyNote>
      </div>
    );
  }

  const [signatures, departments, templates, bulkRuns, register, institution] = await Promise.all([
    loadSignatures(depts),
    authorizedCertDepartments(depts),
    loadTemplates(depts),
    loadBulkRuns(depts),
    searchIssuedCertificates(depts, { page: 1, pageSize: 1 }),
    loadInstitutionProfile(),
  ]);

  return (
    <div className="min-w-0 space-y-5">
      <CertificatesHeader
        activeTab="signatures"
        counts={{ templates: templates.length, bulkRuns: bulkRuns.length, register: register.total, signatures: signatures.length }}
      />
      <SignaturesManager
        signatures={signatures}
        departments={departments}
        institutionLogo={institution.activeLogo && institution.logoUrl ? {
          url: institution.logoUrl,
          fileName: institution.activeLogo.fileName,
          widthPx: institution.activeLogo.widthPx,
          heightPx: institution.activeLogo.heightPx,
        } : null}
      />
    </div>
  );
}
