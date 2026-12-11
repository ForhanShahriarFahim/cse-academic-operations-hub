import { EmptyNote, PageHeader } from "@/components/ui";
import { CertificatesHeader } from "@/components/certificates/cert-tabs";
import { RegisterBrowser } from "@/components/certificates/register-browser";
import { requireActor } from "@/lib/auth";
import {
  canManageAnyCerts,
  certDepartments,
  loadBulkRuns,
  loadSignatures,
  loadTemplates,
  searchIssuedCertificates,
} from "@/lib/certificate-store";

export const dynamic = "force-dynamic";

export default async function CertificateRegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ run?: string }>;
}) {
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

  const { run: rawRun } = await searchParams;
  const initialBulkRunId = rawRun && /^\d{1,9}$/.test(rawRun) ? Number(rawRun) : null;

  const [register, templates, bulkRuns, signatures] = await Promise.all([
    searchIssuedCertificates(depts, { bulkRunId: initialBulkRunId, page: 1, pageSize: 25 }),
    loadTemplates(depts),
    loadBulkRuns(depts),
    loadSignatures(depts),
  ]);

  return (
    <div className="min-w-0 space-y-5">
      <CertificatesHeader
        activeTab="register"
        counts={{ templates: templates.length, bulkRuns: bulkRuns.length, register: register.total, signatures: signatures.length }}
      />
      <RegisterBrowser
        initialRows={register.rows}
        initialTotal={register.total}
        initialMore={register.more}
        templates={templates}
        bulkRuns={bulkRuns.map((r) => ({ id: r.id, title: r.title }))}
        initialBulkRunId={initialBulkRunId}
      />
    </div>
  );
}
