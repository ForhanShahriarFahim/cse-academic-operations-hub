"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Archive, Ban, Download, Printer } from "lucide-react";
import { Badge } from "@/components/ui";
import { useConfirm } from "@/components/confirm-dialog";
import {
  prepareBulkZipDownloadAction,
  recordBulkReprintAction,
  recordBulkZipDownloadAction,
  voidBulkRunRemainingAction,
} from "@/lib/certificate-bulk-actions";
import { buildBulkCertificatesZip } from "@/lib/certificate-canvas-renderer";
import { CERT_CATEGORY_LABELS, pageGeometry } from "@/lib/certificates";
import { CERT_BULK_SOURCE_LABELS } from "@/lib/certificates-bulk";
import type { BulkRunDetailView } from "@/lib/certificate-store";
import { fmtDate } from "@/lib/time";

const stamp = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka", hour12: false }).format(new Date(iso));

export function BulkRunDetailPanel({
  run,
  justIssued = false,
}: {
  run: BulkRunDetailView;
  justIssued?: boolean;
}) {
  const router = useRouter();
  const [ask, confirmDialog] = useConfirm();
  const [pending, startTransition] = useTransition();
  const [reprintNote, setReprintNote] = useState("");
  const [voidReason, setVoidReason] = useState("");
  const [showVoidForm, setShowVoidForm] = useState(false);
  const [zipProgress, setZipProgress] = useState<{ done: number; total: number } | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(
    justIssued
      ? {
          ok: true,
          message: `Issued ${run.issuedCount} ${run.issuedCount === 1 ? "certificate" : "certificates"} (${run.firstSerial}${run.issuedCount > 1 ? ` – ${run.lastSerial}` : ""}). Use Print all or Download ZIP below.`,
        }
      : null,
  );

  const geom = pageGeometry(run.version.pageSize, run.version.orientation);
  const hasActive = run.activeCount > 0;

  function onBulkReprint(e: React.FormEvent) {
    e.preventDefault();
    if (!hasActive) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await recordBulkReprintAction({ runId: run.id, note: reprintNote });
      if (!res.ok) {
        setFeedback({ ok: false, message: res.message });
        return;
      }
      setReprintNote("");
      router.push(`/certificates/bulk/${run.id}/print`);
      router.refresh();
    });
  }

  async function onDownloadZip() {
    if (!hasActive || zipProgress) return;
    setFeedback(null);
    setZipProgress({ done: 0, total: run.activeCount });
    try {
      const prepared = await prepareBulkZipDownloadAction({ runId: run.id });
      if (!prepared.ok || !prepared.payload) {
        setFeedback({ ok: false, message: prepared.message });
        return;
      }
      const { blob, fileName, fileCount } = await buildBulkCertificatesZip(prepared.payload, (done, total) => {
        setZipProgress({ done, total });
      });
      const recorded = await recordBulkZipDownloadAction({
        runId: run.id,
        expectedActiveIds: prepared.payload.certificates.map((c) => c.id),
      });
      if (!recorded.ok) {
        setFeedback({ ok: false, message: recorded.message });
        if (recorded.outcome?.kind === "stale") router.refresh();
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setFeedback({
        ok: true,
        message: `Downloaded ${fileName} with ${fileCount} individual PDF ${fileCount === 1 ? "certificate" : "certificates"} and register.csv.`,
      });
      router.refresh();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : "Could not generate the ZIP archive. Try Print all / Save as PDF instead.",
      });
    } finally {
      setZipProgress(null);
    }
  }

  async function onVoidRemaining(e: React.FormEvent) {
    e.preventDefault();
    if (!hasActive) return;
    if (voidReason.trim().length < 3) {
      setFeedback({ ok: false, message: "Enter a reason (3–300 characters) before voiding." });
      return;
    }
    const yes = await ask({
      title: `Void remaining ${run.activeCount} ${run.activeCount === 1 ? "certificate" : "certificates"} in Run #${run.id}?`,
      body: (
        <div className="space-y-2">
          <p>
            Voiding cannot be undone. All <strong>{run.activeCount}</strong> currently active certificates in{" "}
            <strong>{run.title}</strong> will be marked Voided and their serial numbers will remain permanently retired.
          </p>
          {run.voidedCount > 0 ? (
            <p>The {run.voidedCount} already-voided {run.voidedCount === 1 ? "certificate keeps" : "certificates keep"} their original void reason.</p>
          ) : null}
        </div>
      ),
      confirmLabel: `Void ${run.activeCount} ${run.activeCount === 1 ? "certificate" : "certificates"}`,
      tone: "danger",
    });
    if (!yes) return;

    setFeedback(null);
    startTransition(async () => {
      const res = await voidBulkRunRemainingAction({ runId: run.id, reason: voidReason, confirmed: true });
      setFeedback({ ok: res.ok, message: res.message });
      if (res.ok) {
        setShowVoidForm(false);
        setVoidReason("");
        router.refresh();
      }
    });
  }

  return (
    <div className="min-w-0 space-y-5">
      {confirmDialog}

      {feedback ? (
        <div
          role="status"
          aria-live="polite"
          className={`rounded-md border-l-4 px-4 py-2.5 text-[13.5px] font-medium ${
            feedback.ok
              ? "border-[var(--color-pine)] bg-pine-tint text-[var(--color-pine)]"
              : "border-[var(--color-clay)] bg-clay-tint text-[var(--color-clay)]"
          }`}
        >
          {feedback.message}
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
        {/* Outputs & Bulk reprint */}
        <section aria-labelledby="bulk-outputs-heading" className="rounded-lg border border-[var(--color-line)] bg-white p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="bulk-outputs-heading" className="font-display text-[17px] font-semibold">
              Print &amp; download outputs
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {run.activeCount > 0 ? <Badge tone="pine">{run.activeCount} active</Badge> : null}
              {run.voidedCount > 0 ? <Badge tone="clay">{run.voidedCount} voided</Badge> : null}
            </div>
          </div>

          {!hasActive ? (
            <p className="rounded-md border-l-4 border-[var(--color-clay)] bg-clay-tint px-3.5 py-2 text-[13px] text-[var(--color-clay)]">
              All {run.issuedCount} certificates in this run have been voided. Multi-page print, ZIP download and bulk reprint are disabled; CSV export remains available for audit records.
            </p>
          ) : run.voidedCount > 0 ? (
            <p className="rounded-md border-l-4 border-[var(--color-gold)] bg-gold-tint px-3.5 py-2 text-[12.5px] text-ink-2">
              {run.voidedCount} voided {run.voidedCount === 1 ? "certificate is" : "certificates are"} automatically excluded from Print all, ZIP download and bulk reprints.
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {hasActive ? (
              <>
                <Link
                  href={`/certificates/bulk/${run.id}/print`}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white hover:bg-[var(--color-pine-2)]"
                >
                  <Printer size={15} aria-hidden="true" />
                  Print all / Multi-page PDF ({run.activeCount})
                </Link>
                <button
                  type="button"
                  disabled={Boolean(zipProgress) || pending}
                  onClick={onDownloadZip}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3.5 text-[13.5px] font-semibold text-[var(--color-pine)] hover:bg-wash disabled:opacity-60"
                >
                  <Archive size={15} aria-hidden="true" />
                  {zipProgress ? `Building ZIP (${zipProgress.done}/${zipProgress.total})…` : `Download ZIP (${run.activeCount} PDFs + CSV)`}
                </button>
              </>
            ) : null}
            <form method="post" action={`/certificates/bulk/${run.id}/export`}>
              <button
                type="submit"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-3.5 text-[13px] font-semibold text-[var(--color-ink)] hover:bg-wash"
              >
                <Download size={14} aria-hidden="true" />
                Export run CSV (UTF-8)
              </button>
            </form>
          </div>

          {zipProgress ? (
            <div role="status" aria-live="polite" className="rounded-md border border-[var(--color-line)] bg-wash p-3 space-y-1.5">
              <div className="flex items-center justify-between text-[12.5px] font-semibold text-ink-2">
                <span>Rendering individual PDFs with native Bangla fonts (200 DPI)…</span>
                <span className="font-mono">{zipProgress.done} / {zipProgress.total}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-[var(--color-line)]">
                <div
                  className="h-full bg-[var(--color-pine)] transition-all"
                  style={{ width: `${Math.round((zipProgress.done / Math.max(1, zipProgress.total)) * 100)}%` }}
                />
              </div>
            </div>
          ) : null}

          {hasActive ? (
            <form onSubmit={onBulkReprint} className="space-y-2 border-t border-[var(--color-line-soft)] pt-3">
              <label className="block text-[12.5px] font-semibold text-ink-2">
                Record an audited bulk reprint (optional note)
                <input
                  type="text"
                  maxLength={300}
                  value={reprintNote}
                  onChange={(e) => setReprintNote(e.target.value)}
                  placeholder="e.g. Color printer jam — reprinted batch"
                  className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-normal"
                />
              </label>
              <button
                type="submit"
                disabled={pending || Boolean(zipProgress)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3.5 text-[13px] font-semibold text-[var(--color-pine)] hover:bg-wash disabled:opacity-60"
              >
                <Printer size={14} aria-hidden="true" />
                {pending ? "Recording…" : `Record reprint for ${run.activeCount} active & open print`}
              </button>
            </form>
          ) : null}
        </section>

        {/* Run metadata & Void remaining safety valve */}
        <section aria-labelledby="bulk-meta-heading" className="rounded-lg border border-[var(--color-line)] bg-white p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="bulk-meta-heading" className="font-display text-[17px] font-semibold">Run details</h2>
            <Badge tone="neutral">v{run.versionNumber} · {geom.label}</Badge>
          </div>
          <dl className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
            <dt className="font-semibold text-muted">Template</dt>
            <dd>
              <Link href={`/certificates/templates/${run.templateId}`} className="font-semibold text-[var(--color-pine)] underline-offset-4 hover:underline">
                {run.templateName}
              </Link>{" "}
              <span className="font-mono text-muted">v{run.versionNumber}</span> ({CERT_CATEGORY_LABELS[run.templateCategory]})
            </dd>
            <dt className="font-semibold text-muted">Source</dt>
            <dd>{CERT_BULK_SOURCE_LABELS[run.sourceKind]} · {run.sourceLabel}</dd>
            <dt className="font-semibold text-muted">Serial range</dt>
            <dd className="font-mono font-semibold">
              {run.firstSerial}{run.issuedCount > 1 ? ` – ${run.lastSerial}` : ""}
            </dd>
            <dt className="font-semibold text-muted">Default date</dt>
            <dd>{fmtDate(run.issueDate)}</dd>
            {run.termName ? (
              <>
                <dt className="font-semibold text-muted">Term</dt>
                <dd>{run.termName}</dd>
              </>
            ) : null}
            <dt className="font-semibold text-muted">Issued by</dt>
            <dd>{run.createdByName} · {stamp(run.createdAt)}</dd>
            <dt className="font-semibold text-muted">Register view</dt>
            <dd>
              <Link href={`/certificates/register?run=${run.id}`} className="font-semibold text-[var(--color-pine)] underline-offset-4 hover:underline">
                Filter Issue register to Run #{run.id}
              </Link>
            </dd>
          </dl>

          {hasActive ? (
            <div className="border-t border-[var(--color-line-soft)] pt-3">
              {!showVoidForm ? (
                <button
                  type="button"
                  onClick={() => setShowVoidForm(true)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-clay)]/40 bg-clay-tint px-3.5 text-[13px] font-semibold text-[var(--color-clay)]"
                >
                  <Ban size={14} aria-hidden="true" />
                  Void remaining {run.activeCount} {run.activeCount === 1 ? "certificate" : "certificates"}…
                </button>
              ) : (
                <form onSubmit={onVoidRemaining} className="space-y-2 rounded-md border border-[var(--color-clay)]/35 bg-clay-tint/50 p-3">
                  <label className="block text-[12.5px] font-semibold text-[var(--color-clay)]">
                    Reason for voiding remaining {run.activeCount} active certificates (3–300 characters) *
                    <textarea
                      rows={2}
                      required
                      minLength={3}
                      maxLength={300}
                      value={voidReason}
                      onChange={(e) => setVoidReason(e.target.value)}
                      placeholder="e.g. Wrong event date on shared run defaults"
                      className="mt-1 block w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 py-1.5 text-[13px] font-normal text-[var(--color-ink)]"
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="submit"
                      disabled={pending}
                      className="inline-flex min-h-9 items-center rounded-md bg-[var(--color-clay)] px-3.5 text-[13px] font-semibold text-white disabled:opacity-60"
                    >
                      Void remaining {run.activeCount}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowVoidForm(false)}
                      className="inline-flex min-h-9 items-center rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-semibold"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : null}
        </section>
      </div>

      {/* Certificates in this run */}
      <section aria-labelledby="bulk-certs-heading" className="overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-line-soft)] bg-sheet px-4 py-3">
          <h2 id="bulk-certs-heading" className="font-display text-[17px] font-semibold">
            Certificates in Run #{run.id} ({run.certificates.length})
          </h2>
          <span className="text-[12.5px] text-muted">
            Open any certificate to print, void or reissue individually.
          </span>
        </div>
        <div className="table-region overflow-x-auto" tabIndex={0} role="region" aria-label={`Certificates in bulk run ${run.id}`}>
          <table className="ledger stack">
            <thead>
              <tr>
                <th>Serial</th>
                <th>Recipient</th>
                <th>Student ID</th>
                <th>Issue date</th>
                <th className="num">Reprints</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {run.certificates.map((cert) => (
                <tr key={cert.id} className={cert.status === "voided" ? "bg-sheet" : ""}>
                  <td data-label="Serial">
                    <Link
                      href={`/certificates/issued/${cert.id}`}
                      className={`font-mono font-semibold underline-offset-4 hover:underline ${
                        cert.status === "voided" ? "line-through text-muted" : "text-[var(--color-pine)]"
                      }`}
                    >
                      {cert.serialNumber}
                    </Link>
                  </td>
                  <td data-label="Recipient" className="wrap">
                    <strong className="font-semibold">{cert.recipientName}</strong>
                    {cert.voidReason ? <span className="block text-[12px] text-[var(--color-clay)]">Voided: “{cert.voidReason}”</span> : null}
                  </td>
                  <td data-label="Student ID" className="font-mono text-[12.5px]">
                    {cert.recipientCode ?? "—"}
                  </td>
                  <td data-label="Issue date" className="tabular">{fmtDate(cert.issueDate)}</td>
                  <td data-label="Reprints" className="num">{cert.reprintCount}</td>
                  <td data-label="Status">
                    <Badge tone={cert.status === "voided" ? "clay" : "pine"}>
                      {cert.status === "voided" ? "Voided" : "Issued"}
                    </Badge>
                  </td>
                  <td data-label="Action">
                    <Link
                      href={`/certificates/issued/${cert.id}`}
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
      </section>

      {/* Run audit log */}
      {run.history.length > 0 ? (
        <section className="rounded-lg border border-[var(--color-line)] bg-white p-4">
          <h2 className="font-display text-[16px] font-semibold">Run audit log</h2>
          <ul className="mt-2 divide-y divide-[var(--color-line-soft)] text-[12.5px]">
            {run.history.map((h) => (
              <li key={h.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                <span><strong>{h.action}</strong> · {h.actor}</span>
                <span className="text-muted">{stamp(h.at)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
