import Link from "next/link";
import { Award, Files, Layers, Pencil } from "lucide-react";
import { Badge, EmptyNote, PageHeader } from "@/components/ui";
import { CertificatesHeader } from "@/components/certificates/cert-tabs";
import { requireActor } from "@/lib/auth";
import { CERT_CATEGORY_LABELS, pageGeometry } from "@/lib/certificates";
import {
  canManageAnyCerts,
  certDepartments,
  loadBulkRuns,
  loadSignatures,
  loadTemplates,
  searchIssuedCertificates,
} from "@/lib/certificate-store";

export const dynamic = "force-dynamic";

export default async function CertificatesTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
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

  const { view } = await searchParams;
  const showArchived = view === "archived";

  const [templates, bulkRuns, register, signatures] = await Promise.all([
    loadTemplates(depts),
    loadBulkRuns(depts),
    searchIssuedCertificates(depts, { page: 1, pageSize: 1 }),
    loadSignatures(depts),
  ]);

  const activeTemplates = templates.filter((t) => t.status === "active");
  const archivedTemplates = templates.filter((t) => t.status === "archived");
  const shown = showArchived ? archivedTemplates : activeTemplates;

  return (
    <div className="min-w-0 space-y-5">
      <CertificatesHeader
        activeTab="templates"
        counts={{ templates: templates.length, bulkRuns: bulkRuns.length, register: register.total, signatures: signatures.length }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/certificates"
            className={`inline-flex min-h-9 items-center rounded-full border px-3 text-[13px] font-semibold ${
              !showArchived
                ? "border-[var(--color-pine)] bg-pine-tint text-[var(--color-pine)]"
                : "border-[var(--color-line)] bg-white text-muted hover:text-[var(--color-ink)]"
            }`}
          >
            Active ({activeTemplates.length})
          </Link>
          <Link
            href="/certificates?view=archived"
            className={`inline-flex min-h-9 items-center rounded-full border px-3 text-[13px] font-semibold ${
              showArchived
                ? "border-[var(--color-pine)] bg-pine-tint text-[var(--color-pine)]"
                : "border-[var(--color-line)] bg-white text-muted hover:text-[var(--color-ink)]"
            }`}
          >
            Archived ({archivedTemplates.length})
          </Link>
        </div>
        <p className="text-[12.5px] text-muted">
          Activating a version freezes its background, signatures and fields so reprints always match.
        </p>
      </div>

      {shown.length === 0 ? (
        <EmptyNote>
          {showArchived
            ? "No archived certificate templates."
            : "No certificate templates yet. Create a template by uploading a PNG or JPEG certificate background, place fields in the designer, and activate v1 to start issuing."}
        </EmptyNote>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {shown.map((t) => {
            const geom = t.activeVersion ? pageGeometry(t.activeVersion.pageSize, t.activeVersion.orientation) : null;
            return (
              <article key={t.id} className="flex flex-col overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
                <div className="flex items-start justify-between gap-3 border-b border-[var(--color-line-soft)] bg-sheet px-4 py-3">
                  <div className="min-w-0">
                    <h2 className="font-display text-[17px] font-semibold leading-snug [overflow-wrap:anywhere]">
                      <Link href={`/certificates/templates/${t.id}`} className="underline-offset-4 hover:underline">
                        {t.name}
                      </Link>
                    </h2>
                    <p className="mt-0.5 text-[12.5px] text-muted">
                      {CERT_CATEGORY_LABELS[t.category]} · <span className="font-mono font-semibold text-ink-2">{t.serialPrefix}</span>
                      {geom ? ` · ${geom.label}` : ""}
                      {depts === "all" || depts.length > 1 ? ` · ${t.departmentCode}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                    {t.status === "archived" ? (
                      <Badge tone="neutral">Archived</Badge>
                    ) : t.activeVersion ? (
                      <Badge tone="pine">v{t.activeVersion.versionNumber} Active</Badge>
                    ) : (
                      <Badge tone="gold">Draft only</Badge>
                    )}
                    {t.draftVersion && t.activeVersion ? (
                      <Badge tone="gold">v{t.draftVersion.versionNumber} Draft</Badge>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-1 flex-col justify-between gap-3 px-4 py-3 text-[13px] text-ink-2">
                  <div>
                    {t.description ? <p className="mb-1.5 text-[13px] text-ink-2">{t.description}</p> : null}
                    <p className="text-[12.5px] text-muted">
                      {t.versionCount} {t.versionCount === 1 ? "version" : "versions"} · {t.issuedCount} {t.issuedCount === 1 ? "certificate" : "certificates"} issued
                    </p>
                    {!t.activeVersion && t.status === "active" ? (
                      <p className="mt-1 text-[12.5px] text-gold-text">
                        Activate Draft v{t.draftVersion?.versionNumber ?? 1} in the designer before issuing certificates.
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {t.status === "active" && t.activeVersion ? (
                      <>
                        <Link
                          href={`/certificates/issue?template=${t.id}`}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-3 text-[13px] font-semibold text-white hover:bg-[var(--color-pine-2)]"
                        >
                          <Award size={14} aria-hidden="true" />
                          Issue
                        </Link>
                        <Link
                          href={`/certificates/bulk/new?template=${t.id}`}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3 text-[13px] font-semibold text-[var(--color-pine)] hover:bg-wash"
                        >
                          <Files size={14} aria-hidden="true" />
                          Bulk issue
                        </Link>
                      </>
                    ) : null}
                    {t.draftVersion ? (
                      <Link
                        href={`/certificates/templates/${t.id}/design`}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3 text-[13px] font-semibold text-[var(--color-pine)] hover:bg-wash"
                      >
                        <Pencil size={14} aria-hidden="true" />
                        {t.activeVersion ? `Resume draft v${t.draftVersion.versionNumber}` : "Open designer"}
                      </Link>
                    ) : null}
                    <Link
                      href={`/certificates/templates/${t.id}`}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-semibold text-[var(--color-ink)] hover:bg-wash"
                    >
                      <Layers size={14} aria-hidden="true" />
                      Versions &amp; details
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
