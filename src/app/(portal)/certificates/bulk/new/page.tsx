import Link from "next/link";
import { EmptyNote, PageHeader } from "@/components/ui";
import { BulkIssueWorkbench } from "@/components/certificates/bulk-issue-workbench";
import { requireActor } from "@/lib/auth";
import { dhakaToday } from "@/lib/calendar-records";
import {
  canManageAnyCerts,
  canPickCertStudents,
  certDepartments,
  loadActiveIssueTemplates,
  loadPortalBulkSourceOptions,
} from "@/lib/certificate-store";
import { loadInstitutionHeader } from "@/lib/institution-store";

export const dynamic = "force-dynamic";

export default async function CertificateBulkNewPage({
  searchParams,
}: {
  searchParams: Promise<{ template?: string }>;
}) {
  const actor = await requireActor();
  const depts = certDepartments(actor);
  if (!canManageAnyCerts(depts)) {
    return (
      <div className="space-y-4">
        <PageHeader context="Administration · Certificates" title="Bulk issue certificates" />
        <EmptyNote>Issuing bulk certificates requires the academic administrator, department approver or system administrator role.</EmptyNote>
      </div>
    );
  }

  const { template: rawTemplate } = await searchParams;
  const initialTemplateId = rawTemplate && /^\d{1,9}$/.test(rawTemplate) ? Number(rawTemplate) : null;
  const canPickStudents = canPickCertStudents(actor);

  const [issueData, portalSources, institution] = await Promise.all([
    loadActiveIssueTemplates(depts),
    canPickStudents ? loadPortalBulkSourceOptions() : Promise.resolve({ batches: [], courseGroups: [] }),
    loadInstitutionHeader(),
  ]);

  const activeTerm = issueData.terms.find((t) => t.status === "active") ?? issueData.terms[0] ?? null;

  return (
    <div className="min-w-0 space-y-5">
      <PageHeader
        context="Administration · Certificates"
        title="Bulk issue certificates"
        description="Load recipients from a portal batch, course roster, UTF-8 CSV or plain Excel (.xlsx) workbook, preview certificates and issue up to 200 atomically."
        actions={
          <Link
            href="/certificates/bulk"
            className="inline-flex min-h-10 items-center rounded-md border border-[var(--color-line)] bg-white px-3.5 text-[13px] font-semibold text-[var(--color-ink)] hover:bg-wash"
          >
            ← Back to Bulk runs
          </Link>
        }
      />

      {issueData.templates.length === 0 ? (
        <EmptyNote>
          No active certificate template versions are ready to issue yet.{" "}
          <Link href="/certificates" className="font-semibold text-[var(--color-pine)] underline">
            Open Templates
          </Link>{" "}
          to activate a template version first.
        </EmptyNote>
      ) : (
        <BulkIssueWorkbench
          templates={issueData.templates}
          terms={issueData.terms}
          defaultTermId={activeTerm?.id ?? null}
          defaultToday={dhakaToday()}
          initialTemplateId={initialTemplateId}
          canPickStudents={canPickStudents}
          portalBatches={portalSources.batches}
          portalCourseGroups={portalSources.courseGroups}
          defaultInstitution={{ universityName: institution.universityName, departmentName: institution.departmentName }}
        />
      )}
    </div>
  );
}
