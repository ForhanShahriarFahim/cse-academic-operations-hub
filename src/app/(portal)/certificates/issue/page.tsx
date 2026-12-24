import Link from "next/link";
import { EmptyNote, PageHeader } from "@/components/ui";
import { IssueCertificateForm, type ReissuePrefill } from "@/components/certificates/issue-form";
import { requireActor } from "@/lib/auth";
import { dhakaToday } from "@/lib/calendar-records";
import {
  canManageAnyCerts,
  canPickCertStudents,
  certDepartments,
  loadActiveIssueTemplates,
  loadIssuedCertificateDetail,
} from "@/lib/certificate-store";
import { loadInstitutionHeader } from "@/lib/institution-store";

export const dynamic = "force-dynamic";

export default async function IssueCertificatePage({
  searchParams,
}: {
  searchParams: Promise<{ template?: string; reissue?: string }>;
}) {
  const actor = await requireActor();
  const depts = certDepartments(actor);
  if (!canManageAnyCerts(depts)) {
    return (
      <div className="space-y-4">
        <PageHeader context="Administration · Certificates" title="Issue a certificate" />
        <EmptyNote>You do not have permission to issue certificates.</EmptyNote>
      </div>
    );
  }

  const { template: rawTemplate, reissue: rawReissue } = await searchParams;
  const initialTemplateId = rawTemplate && /^\d{1,9}$/.test(rawTemplate) ? Number(rawTemplate) : null;
  const reissueId = rawReissue && /^\d{1,9}$/.test(rawReissue) ? Number(rawReissue) : null;

  const [{ templates, terms, batches, courses }, reissueRecord, institution] = await Promise.all([
    loadActiveIssueTemplates(depts),
    reissueId ? loadIssuedCertificateDetail(reissueId, depts) : Promise.resolve(null),
    loadInstitutionHeader(),
  ]);

  const reissue: ReissuePrefill | null =
    reissueRecord && reissueRecord.status === "voided"
      ? {
          certificateId: reissueRecord.id,
          serialNumber: reissueRecord.serialNumber,
          templateId: reissueRecord.templateId,
          templateVersionId: reissueRecord.templateVersionId,
          recipientName: reissueRecord.recipientName,
          recipientCode: reissueRecord.recipientCode,
          studentId: reissueRecord.studentId,
          termId: reissueRecord.termId,
          issueDate: reissueRecord.issueDate,
          fieldValues: reissueRecord.fieldValues,
        }
      : null;

  const activeTerm = terms.find((t) => t.status === "active");

  return (
    <div className="min-w-0 space-y-4">
      <Link href="/certificates" className="inline-block text-[13px] font-semibold text-[var(--color-pine)] underline-offset-4 hover:underline">
        ← Certificates
      </Link>
      <PageHeader
        context="Administration · Certificates"
        title="Issue a certificate"
        description="Preview the exact certificate layout before committing. Issuing allocates a unique sequential serial number and records an immutable entry in the issue register."
      />
      {templates.length === 0 ? (
        <EmptyNote>
          No active certificate template is ready to issue yet. Create a template and activate its Draft v1 first on{" "}
          <Link href="/certificates" className="font-semibold underline">Certificates</Link>.
        </EmptyNote>
      ) : (
        <IssueCertificateForm
          templates={templates}
          terms={terms}
          batches={batches}
          courses={courses}
          defaultTermId={activeTerm?.id ?? null}
          defaultToday={dhakaToday()}
          initialTemplateId={initialTemplateId}
          canPickStudents={canPickCertStudents(actor)}
          reissue={reissue}
          defaultInstitution={{ universityName: institution.universityName, departmentName: institution.departmentName }}
        />
      )}
    </div>
  );
}
