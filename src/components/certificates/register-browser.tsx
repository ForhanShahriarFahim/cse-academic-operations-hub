"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Download, Search } from "lucide-react";
import { Badge, EmptyNote } from "@/components/ui";
import { searchRegisterAction } from "@/lib/certificate-actions";
import { CERT_CATEGORIES, CERT_CATEGORY_LABELS } from "@/lib/certificates";
import type { IssuedCertificateSummary, TemplateListItem } from "@/lib/certificate-store";
import { fmtDate } from "@/lib/time";

interface RegisterFilters { query: string; templateId: string; bulkRunId: string; category: string; status: "all" | "issued" | "voided"; fromDate: string; toDate: string }

export function RegisterBrowser({
  initialRows,
  initialTotal,
  initialMore,
  templates,
  bulkRuns = [],
  initialBulkRunId = null,
}: {
  initialRows: IssuedCertificateSummary[];
  initialTotal: number;
  initialMore: boolean;
  templates: TemplateListItem[];
  bulkRuns?: Array<{ id: number; title: string }>;
  initialBulkRunId?: number | null;
}) {
  const [pending, startTransition] = useTransition();
  const [rows, setRows] = useState(initialRows);
  const [total, setTotal] = useState(initialTotal);
  const [more, setMore] = useState(initialMore);
  const [page, setPage] = useState(1);

  const [query, setQuery] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [bulkRunId, setBulkRunId] = useState(initialBulkRunId ? String(initialBulkRunId) : "");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState<"all" | "issued" | "voided">("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  // The filters behind the list on screen. Pages and the export use these, not what is typed but not applied yet.
  const [applied, setApplied] = useState<RegisterFilters>({ query: "", templateId: "", bulkRunId: initialBulkRunId ? String(initialBulkRunId) : "", category: "", status: "all", fromDate: "", toDate: "" });

  function runSearch(nextPage: number, filters: RegisterFilters) {
    setMessage(null);
    startTransition(async () => {
      const res = await searchRegisterAction({
        query: filters.query,
        templateId: filters.templateId || null,
        bulkRunId: filters.bulkRunId || null,
        category: filters.category || null,
        status: filters.status,
        fromDate: filters.fromDate || null,
        toDate: filters.toDate || null,
        page: nextPage,
      });
      if (!res.ok) {
        setMessage(res.message);
        return;
      }
      setApplied(filters);
      if (res.rows) {
        setRows(res.rows);
        setTotal(res.total ?? 0);
        setMore(Boolean(res.more));
        setPage(res.page ?? nextPage);
      }
    });
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    runSearch(1, { query, templateId, bulkRunId, category, status, fromDate, toDate });
  }

  function onReset() {
    setQuery("");
    setTemplateId("");
    setBulkRunId("");
    setCategory("");
    setStatus("all");
    setFromDate("");
    setToDate("");
    startTransition(async () => {
      const res = await searchRegisterAction({ status: "all", page: 1 });
      if (res.ok && res.rows) {
        setRows(res.rows);
        setTotal(res.total ?? 0);
        setMore(Boolean(res.more));
        setPage(1);
        setApplied({ query: "", templateId: "", bulkRunId: "", category: "", status: "all", fromDate: "", toDate: "" });
      }
    });
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-[var(--color-line)] bg-white p-4">
        <form onSubmit={onSubmit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
          <label className="block text-[12.5px] font-semibold text-ink-2 lg:col-span-2">
            Search serial, recipient or Student ID
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. CSE-CERT-2026-0001 or name…"
              className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-normal"
            />
          </label>
          <label className="block text-[12.5px] font-semibold text-ink-2">
            Template
            <select
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] font-normal"
            >
              <option value="">All templates</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label className="block text-[12.5px] font-semibold text-ink-2">
            Category
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] font-normal"
            >
              <option value="">All categories</option>
              {CERT_CATEGORIES.map((c) => <option key={c} value={c}>{CERT_CATEGORY_LABELS[c]}</option>)}
            </select>
          </label>
          <label className="block text-[12.5px] font-semibold text-ink-2">
            Status
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as "all" | "issued" | "voided")}
              className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] font-normal"
            >
              <option value="all">All</option>
              <option value="issued">Issued</option>
              <option value="voided">Voided</option>
            </select>
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={pending}
              className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md bg-[var(--color-pine)] px-3 text-[13px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:opacity-60"
            >
              <Search size={14} aria-hidden="true" />
              {pending ? "…" : "Filter"}
            </button>
            <button
              type="button"
              onClick={onReset}
              className="inline-flex min-h-10 items-center justify-center rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] font-semibold text-ink-2 hover:bg-wash"
            >
              Clear
            </button>
          </div>
          <label className="block text-[12.5px] font-semibold text-ink-2">
            Issue date from
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)}
              className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 font-mono text-[13px]" />
          </label>
          <label className="block text-[12.5px] font-semibold text-ink-2">
            Issue date to
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)}
              className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 font-mono text-[13px]" />
          </label>
          {bulkRuns.length > 0 ? (
            <label className="block text-[12.5px] font-semibold text-ink-2 lg:col-span-2">
              Bulk run
              <select
                value={bulkRunId}
                onChange={(e) => setBulkRunId(e.target.value)}
                className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] font-normal"
              >
                <option value="">All runs &amp; single issues</option>
                {bulkRuns.map((r) => <option key={r.id} value={r.id}>Run #{r.id} · {r.title}</option>)}
              </select>
            </label>
          ) : null}
        </form>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-line-soft)] pt-3">
          <p className="text-[13px] text-muted" role="status" aria-live="polite">
            {message ?? `${total} ${total === 1 ? "certificate" : "certificates"} matching current filters (page ${page}).`}
          </p>
          <form method="post" action="/certificates/register/export">
            <input type="hidden" name="query" value={applied.query} />
            <input type="hidden" name="templateId" value={applied.templateId} />
            <input type="hidden" name="bulkRunId" value={applied.bulkRunId} />
            <input type="hidden" name="category" value={applied.category} />
            <input type="hidden" name="status" value={applied.status} />
            <input type="hidden" name="fromDate" value={applied.fromDate} />
            <input type="hidden" name="toDate" value={applied.toDate} />
            <button
              type="submit"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3 text-[13px] font-semibold text-[var(--color-pine)] hover:bg-wash"
            >
              <Download size={14} aria-hidden="true" />
              Export CSV (UTF-8)
            </button>
          </form>
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyNote>
          {initialTotal === 0
            ? "No certificates have been issued yet. Activate a template version and click Issue certificate."
            : "No certificates match these filters."}
        </EmptyNote>
      ) : (
        <div className="overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
          <div className="table-region overflow-x-auto" tabIndex={0} role="region" aria-label="Certificate issue register">
            <table className="ledger stack">
              <thead>
                <tr>
                  <th>Serial</th>
                  <th>Recipient</th>
                  <th>Template &amp; version</th>
                  <th>Issue date</th>
                  <th>Issued by</th>
                  <th className="num">Reprints</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td data-label="Serial">
                      <Link
                        href={`/certificates/issued/${r.id}`}
                        className={`font-mono font-semibold underline-offset-4 hover:underline ${r.status === "voided" ? "line-through text-muted" : "text-[var(--color-pine)]"}`}
                      >
                        {r.serialNumber}
                      </Link>
                      {r.replacesSerial ? <span className="block text-[11.5px] text-muted">Replaces {r.replacesSerial}</span> : null}
                      {r.bulkRunId ? (
                        <Link
                          href={`/certificates/bulk/${r.bulkRunId}`}
                          className="block text-[11.5px] font-semibold text-muted underline-offset-4 hover:text-[var(--color-pine)] hover:underline"
                        >
                          Run #{r.bulkRunId}
                        </Link>
                      ) : null}
                    </td>
                    <td data-label="Recipient" className="wrap">
                      <strong className="font-semibold">{r.recipientName}</strong>
                      {r.recipientCode ? <span className="block font-mono text-[12px] text-muted">{r.recipientCode}</span> : null}
                    </td>
                    <td data-label="Template" className="wrap">
                      <span>{r.templateName}</span>
                      <span className="block text-[12px] text-muted">
                        <span className="font-mono">v{r.versionNumber}</span>{r.versionStatus === "superseded" ? " (superseded)" : ""} · {CERT_CATEGORY_LABELS[r.templateCategory]}
                      </span>
                    </td>
                    <td data-label="Issue date" className="tabular">{fmtDate(r.issueDate)}</td>
                    <td data-label="Issued by">{r.issuedByName}</td>
                    <td data-label="Reprints" className="num">{r.reprintCount}</td>
                    <td data-label="Status">
                      <Badge tone={r.status === "voided" ? "clay" : "pine"}>
                        {r.status === "voided" ? "Voided" : "Issued"}
                      </Badge>
                    </td>
                    <td data-label="Action">
                      <Link
                        href={`/certificates/issued/${r.id}`}
                        className="inline-flex min-h-9 items-center rounded-md border border-[var(--color-pine)] bg-white px-2.5 text-[12.5px] font-semibold text-[var(--color-pine)] hover:bg-wash"
                      >
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {page > 1 || more ? (
            <div className="flex items-center justify-between border-t border-[var(--color-line)] bg-sheet px-4 py-2.5">
              <button
                type="button"
                disabled={pending || page <= 1}
                onClick={() => runSearch(page - 1, applied)}
                className="min-h-9 rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-semibold disabled:opacity-50"
              >
                Previous
              </button>
              <span className="text-[12.5px] text-muted">Page {page}</span>
              <button
                type="button"
                disabled={pending || !more}
                onClick={() => runSearch(page + 1, applied)}
                className="min-h-9 rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-semibold disabled:opacity-50"
              >
                Next
              </button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
