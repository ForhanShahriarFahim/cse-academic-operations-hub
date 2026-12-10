import Link from "next/link";
import { notFound } from "next/navigation";
import { EmptyNote, PageHeader } from "@/components/ui";
import { FieldDesigner } from "@/components/certificates/field-designer";
import { requireActor } from "@/lib/auth";
import { certDepartments, loadSignatures, loadTemplateDetail } from "@/lib/certificate-store";

export const dynamic = "force-dynamic";

export default async function CertificateTemplateDesignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: raw } = await params;
  const id = /^\d{1,9}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(id)) notFound();

  const actor = await requireActor();
  const depts = certDepartments(actor);
  const template = await loadTemplateDetail(id, depts);
  if (!template) notFound();

  const draft = template.versions.find((v) => v.status === "draft") ?? null;
  const signatures = (await loadSignatures([template.departmentId], true));

  return (
    <div className="min-w-0 space-y-4">
      <Link href={`/certificates/templates/${template.id}`} className="inline-block text-[13px] font-semibold text-[var(--color-pine)] underline-offset-4 hover:underline">
        ← {template.name}
      </Link>
      <PageHeader
        context={`Administration · Certificates · ${template.departmentCode}`}
        title={`Field designer — ${template.name}`}
      />
      {draft ? (
        <FieldDesigner template={template} version={draft} signatures={signatures} />
      ) : (
        <EmptyNote>
          This template has no open draft version. Active and superseded versions are immutable; go back to{" "}
          <Link href={`/certificates/templates/${template.id}`} className="font-semibold underline">
            {template.name}
          </Link>{" "}
          and create a new draft version to make changes.
        </EmptyNote>
      )}
    </div>
  );
}
