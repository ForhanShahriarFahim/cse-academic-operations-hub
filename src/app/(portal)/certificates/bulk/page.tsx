import Link from "next/link";
import { Files, Printer } from "lucide-react";
import { Badge, EmptyNote, PageHeader } from "@/components/ui";
import { CertificatesHeader } from "@/components/certificates/cert-tabs";
import { requireActor } from "@/lib/auth";
import { pageGeometry } from "@/lib/certificates";
import { CERT_BULK_SOURCE_LABELS } from "@/lib/certificates-bulk";
import {
  canManageAnyCerts,
  certDepartments,
  BULK_RUN_LIST_LIMIT,
  loadBulkRuns,
  loadSignatures,
  loadTemplates,
  searchIssuedCertificates,
} from "@/lib/certificate-store";
import { fmtDate } from "@/lib/time";

export const dynamic = "force-dynamic";

const stamp = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka", hour12: false }).format(new Date(iso));

export default async function CertificateBulkRunsPage() {
  const actor = await requireActor();
  const depts = certDepartments(actor);
  if (!canManageAnyCerts(depts)) {
    return (
      <div className="space-y-4">
        <PageHeader context="Administration" title="Certificates" />
        <EmptyNote>Managing bulk certificate runs requires the academic administrator, department approver or system administrator role.</EmptyNote>
      </div>
    );
  }

  const [runs, templates, register, signatures] = await Promise.all([
    loadBulkRuns(depts),
    loadTemplates(depts),
    searchIssuedCertificates(depts, { page: 1, pageSize: 1 }),
    loadSignatures(depts),
  ]);

  return (
    <div className="min-w-0 space-y-5">
      <CertificatesHeader
        activeTab="bulk"
        counts={{ templates: templates.length, bulkRuns: runs.length, register: register.total, signatures: signatures.length }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-muted">
          Immutable bulk certificate runs. Open any run to print a multi-page PDF, download individual PDFs in a ZIP, export CSV or record a bulk reprint.
        </p>
        <Link
          href="/certificates/bulk/new"
          className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-3.5 text-[13px] font-semibold text-white hover:bg-[var(--color-pine-2)]"
        >
          <Files size={14} aria-hidden="true" />
          Start bulk issue
        </Link>
      </div>

      {runs.length === 0 ? (
        <EmptyNote>
          No bulk certificate runs have been issued yet. Activate a template version and click <strong>Bulk issue</strong> to generate certificates from a portal batch, course roster, CSV or Excel file.
        </EmptyNote>
      ) : (
        <div className="overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
          {runs.length === BULK_RUN_LIST_LIMIT ? <p className="border-b border-[var(--color-line-soft)] px-4 py-2.5 text-[12.5px] text-ink-2">Only the latest {BULK_RUN_LIST_LIMIT} runs are listed. To open an older run, find one of its certificates in the issue register and choose its run number.</p> : null}
          <div className="table-region overflow-x-auto" tabIndex={0} role="region" aria-label="Bulk certificate runs">
            <table className="ledger stack">
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Template &amp; version</th>
                  <th>Source</th>
                  <th>Serial range</th>
                  <th>Certificates</th>
                  <th>Issued</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => {
                  const geom = pageGeometry(run.pageSize, run.orientation);
                  const portalSource = run.sourceKind === "batch" || run.sourceKind === "course";
                  return (
                    <tr key={run.id}>
                      <td data-label="Run" className="wrap">
                        <Link
                          href={`/certificates/bulk/${run.id}`}
                          className="font-semibold text-[var(--color-pine)] underline-offset-4 hover:underline"
                        >
                          #{run.id} · {run.title}
                        </Link>
                        <span className="block text-[12px] text-muted">
                          Issue date: {fmtDate(run.issueDate)}
                          {depts === "all" || depts.length > 1 ? ` · ${run.departmentCode}` : ""}
                        </span>
                      </td>
                      <td data-label="Template" className="wrap">
                        <span>{run.templateName}</span>
                        <span className="block text-[12px] text-muted">
                          <span className="font-mono">v{run.versionNumber}</span>
                          {run.versionStatus === "superseded" ? " (superseded)" : ""} · {geom.label}
                        </span>
                      </td>
                      <td data-label="Source" className="wrap">
                        <Badge tone={portalSource ? "pine" : "gold"}>{CERT_BULK_SOURCE_LABELS[run.sourceKind]}</Badge>
                        <span className="mt-0.5 block text-[12px] text-muted">{run.sourceLabel}</span>
                      </td>
                      <td data-label="Serial range" className="font-mono text-[12.5px]">
                        <span>{run.firstSerial}</span>
                        {run.issuedCount > 1 ? <span className="block text-muted">– {run.lastSerial}</span> : null}
                      </td>
                      <td data-label="Certificates">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {run.activeCount > 0 ? <Badge tone="pine">{run.activeCount} active</Badge> : null}
                          {run.voidedCount > 0 ? <Badge tone="clay">{run.voidedCount} voided</Badge> : null}
                        </div>
                      </td>
                      <td data-label="Issued">
                        <span>{run.createdByName}</span>
                        <span className="block text-[12px] text-muted">{stamp(run.createdAt)}</span>
                      </td>
                      <td data-label="Actions">
                        <div className="flex flex-wrap gap-1.5">
                          <Link
                            href={`/certificates/bulk/${run.id}`}
                            className="inline-flex min-h-9 items-center rounded-md bg-[var(--color-pine)] px-2.5 text-[12.5px] font-semibold text-white hover:bg-[var(--color-pine-2)]"
                          >
                            Open
                          </Link>
                          {run.activeCount > 0 ? (
                            <Link
                              href={`/certificates/bulk/${run.id}/print`}
                              className="inline-flex min-h-9 items-center gap-1 rounded-md border border-[var(--color-pine)] bg-white px-2.5 text-[12.5px] font-semibold text-[var(--color-pine)] hover:bg-wash"
                            >
                              <Printer size={13} aria-hidden="true" />
                              Print all
                            </Link>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
