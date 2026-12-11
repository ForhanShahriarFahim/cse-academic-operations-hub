import Link from "next/link";
import { Award, Files, Plus } from "lucide-react";
import { PageHeader } from "@/components/ui";

export function CertificatesHeader({
  activeTab,
  counts,
}: {
  activeTab: "templates" | "bulk" | "register" | "signatures";
  counts?: { templates?: number; bulkRuns?: number; register?: number; signatures?: number };
}) {
  const tabs = [
    { key: "templates", href: "/certificates", label: "Templates", count: counts?.templates },
    { key: "bulk", href: "/certificates/bulk", label: "Bulk runs", count: counts?.bulkRuns },
    { key: "register", href: "/certificates/register", label: "Issue register", count: counts?.register },
    { key: "signatures", href: "/certificates/signatures", label: "Signatures & seals", count: counts?.signatures },
  ] as const;

  return (
    <div className="space-y-4">
      <PageHeader
        context="Administration"
        title="Certificates"
        description="Versioned department certificate templates with Bangla and Latin fonts, single and bulk issuing, multi-page PDF/ZIP output and an immutable issue register."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/certificates/templates/new"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-3.5 text-[13.5px] font-semibold text-[var(--color-ink)] hover:bg-wash"
            >
              <Plus size={15} aria-hidden="true" />
              New template
            </Link>
            <Link
              href="/certificates/bulk/new"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3.5 text-[13.5px] font-semibold text-[var(--color-pine)] hover:bg-wash"
            >
              <Files size={15} aria-hidden="true" />
              Bulk issue
            </Link>
            <Link
              href="/certificates/issue"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white hover:bg-[var(--color-pine-2)]"
            >
              <Award size={15} aria-hidden="true" />
              Issue certificate
            </Link>
          </div>
        }
      />
      <nav aria-label="Certificates sections" className="flex flex-wrap gap-1 border-b border-[var(--color-line)]">
        {tabs.map((tab) => {
          const on = tab.key === activeTab;
          return (
            <Link
              key={tab.key}
              href={tab.href}
              aria-current={on ? "page" : undefined}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-t-md border px-3.5 text-[13.5px] font-semibold transition-colors ${
                on
                  ? "-mb-px border-[var(--color-line)] border-b-white bg-white text-[var(--color-ink)] shadow-[inset_0_3px_0_var(--color-pine)]"
                  : "border-transparent text-muted hover:text-[var(--color-ink)]"
              }`}
            >
              <span>{tab.label}</span>
              {tab.count != null ? <span className="tabular text-[12px] text-muted">({tab.count})</span> : null}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
