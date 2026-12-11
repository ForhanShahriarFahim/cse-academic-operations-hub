"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Ban, Printer, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui";
import { useConfirm } from "@/components/confirm-dialog";
import { CertificateCanvas } from "./certificate-canvas";
import { recordReprintAction, voidCertificateAction } from "@/lib/certificate-actions";
import { CERT_CATEGORY_LABELS, pageGeometry } from "@/lib/certificates";
import type { IssuedCertificateDetail } from "@/lib/certificate-store";
import { fmtDate } from "@/lib/time";

const stamp = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka", hour12: false }).format(new Date(iso));

export function CertificateDetailPanel({
  certificate,
  justIssued = false,
}: {
  certificate: IssuedCertificateDetail;
  justIssued?: boolean;
}) {
  const router = useRouter();
  const [ask, confirmDialog] = useConfirm();
  const [pending, startTransition] = useTransition();
  const [reprintNote, setReprintNote] = useState("");
  const [voidReason, setVoidReason] = useState("");
  const [showVoidForm, setShowVoidForm] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(
    justIssued ? { ok: true, message: `Issued certificate ${certificate.serialNumber}. Use Print original below to print or save as PDF.` } : null,
  );

  const geom = pageGeometry(certificate.version.pageSize, certificate.version.orientation);

  function onRecordReprint(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await recordReprintAction({ certificateId: certificate.id, note: reprintNote });
      if (!res.ok) {
        setFeedback({ ok: false, message: res.message });
        return;
      }
      setReprintNote("");
      router.push(`/certificates/issued/${certificate.id}/print`);
      router.refresh();
    });
  }

  async function onVoidSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (voidReason.trim().length < 3) {
      setFeedback({ ok: false, message: "Enter a reason (3–300 characters) before voiding." });
      return;
    }
    const yes = await ask({
      title: `Void certificate ${certificate.serialNumber}?`,
      body: (
        <div className="space-y-2">
          <p>Voiding cannot be undone. Serial <strong className="font-mono">{certificate.serialNumber}</strong> will stay permanently retired and ordinary reprints will be blocked.</p>
          <p>After voiding, you can use <strong>Reissue as new</strong> to issue a corrected replacement with the next serial number.</p>
        </div>
      ),
      confirmLabel: "Void certificate",
      tone: "danger",
    });
    if (!yes) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await voidCertificateAction({ certificateId: certificate.id, reason: voidReason, confirmed: true });
      setFeedback({ ok: res.ok, message: res.message });
      if (res.ok) {
        setShowVoidForm(false);
        setVoidReason("");
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-5">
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

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(19rem,1fr)] lg:items-start">
        {/* Locked rendered certificate */}
        <section aria-labelledby="locked-preview-heading" className="min-w-0 space-y-3 rounded-lg border border-[var(--color-line)] bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="locked-preview-heading" className="font-display text-[17px] font-semibold">
              Locked copy · <span className="font-mono">{certificate.serialNumber}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={certificate.status === "voided" ? "clay" : "pine"}>
                {certificate.status === "voided" ? "Voided" : "Issued"}
              </Badge>
              <Badge tone="neutral">
                v{certificate.versionNumber}{certificate.versionStatus === "superseded" ? " (superseded)" : ""}
              </Badge>
            </div>
          </div>

          <CertificateCanvas
            pageSize={certificate.version.pageSize}
            orientation={certificate.version.orientation}
            backgroundFileId={certificate.version.backgroundFileId}
            layout={certificate.version.layout}
            values={certificate.fieldValues}
            voided={certificate.status === "voided"}
          />

          <p className="text-[12.5px] text-muted">
            Rendered from frozen template version <span className="font-mono">v{certificate.versionNumber}</span> ({geom.label}) and the exact field snapshot recorded at issue.
          </p>
        </section>

        {/* Actions & metadata */}
        <div className="min-w-0 space-y-4">
          <section className="rounded-lg border border-[var(--color-line)] bg-white p-4 space-y-3">
            <h2 className="font-display text-[16px] font-semibold">Actions</h2>

            {certificate.status === "issued" ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`/certificates/issued/${certificate.id}/print`}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white hover:bg-[var(--color-pine-2)]"
                  >
                    <Printer size={15} aria-hidden="true" />
                    {certificate.reprintCount === 0 ? "Print original / Save PDF" : "Open print view"}
                  </Link>
                  <button
                    type="button"
                    onClick={() => setShowVoidForm((v) => !v)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--color-clay)]/40 bg-clay-tint px-3.5 text-[13px] font-semibold text-[var(--color-clay)]"
                  >
                    <Ban size={14} aria-hidden="true" />
                    Void certificate…
                  </button>
                </div>

                <form onSubmit={onRecordReprint} className="space-y-2 border-t border-[var(--color-line-soft)] pt-3">
                  <label className="block text-[12.5px] font-semibold text-ink-2">
                    Record an audited reprint (optional note)
                    <input
                      type="text"
                      maxLength={300}
                      value={reprintNote}
                      onChange={(e) => setReprintNote(e.target.value)}
                      placeholder="e.g. Replaced creased copy, department file copy"
                      className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-normal"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={pending}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3.5 text-[13px] font-semibold text-[var(--color-pine)] hover:bg-wash disabled:opacity-60"
                  >
                    <Printer size={14} aria-hidden="true" />
                    {pending ? "Recording…" : "Record reprint & open print"}
                  </button>
                </form>

                {showVoidForm ? (
                  <form onSubmit={onVoidSubmit} className="space-y-2 rounded-md border border-[var(--color-clay)]/35 bg-clay-tint/50 p-3">
                    <label className="block text-[12.5px] font-semibold text-[var(--color-clay)]">
                      Reason for voiding (3–300 characters) *
                      <textarea
                        rows={2}
                        required
                        minLength={3}
                        maxLength={300}
                        value={voidReason}
                        onChange={(e) => setVoidReason(e.target.value)}
                        placeholder="e.g. Misspelled recipient name"
                        className="mt-1 block w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 py-1.5 text-[13px] font-normal text-[var(--color-ink)]"
                      />
                    </label>
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={pending}
                        className="inline-flex min-h-9 items-center rounded-md bg-[var(--color-clay)] px-3.5 text-[13px] font-semibold text-white disabled:opacity-60"
                      >
                        Void certificate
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
                ) : null}
              </>
            ) : (
              <div className="space-y-3">
                <div className="rounded-md border-l-4 border-[var(--color-clay)] bg-clay-tint px-3.5 py-2.5 text-[13px] text-[var(--color-clay)]">
                  <p><strong>Voided</strong> by {certificate.voidedByName ?? "an administrator"} on {certificate.voidedAt ? stamp(certificate.voidedAt) : "—"}.</p>
                  <p className="mt-0.5">Reason: “{certificate.voidReason}”</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`/certificates/issue?reissue=${certificate.id}`}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white hover:bg-[var(--color-pine-2)]"
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    Reissue as new
                  </Link>
                  <Link
                    href={`/certificates/issued/${certificate.id}/print`}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-3.5 text-[13px] font-semibold text-[var(--color-ink)] hover:bg-wash"
                  >
                    <Printer size={14} aria-hidden="true" />
                    Inspect VOID copy
                  </Link>
                </div>
              </div>
            )}
          </section>

          {/* Metadata */}
          <section className="rounded-lg border border-[var(--color-line)] bg-white p-4">
            <h2 className="font-display text-[16px] font-semibold">Record details</h2>
            <dl className="mt-2.5 grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
              <dt className="font-semibold text-muted">Serial</dt>
              <dd className="font-mono font-semibold">{certificate.serialNumber}</dd>
              <dt className="font-semibold text-muted">Recipient</dt>
              <dd className="[overflow-wrap:anywhere]">{certificate.recipientName}</dd>
              {certificate.recipientCode ? (
                <>
                  <dt className="font-semibold text-muted">Student ID</dt>
                  <dd className="font-mono">{certificate.recipientCode}</dd>
                </>
              ) : null}
              <dt className="font-semibold text-muted">Template</dt>
              <dd>
                <Link href={`/certificates/templates/${certificate.templateId}`} className="font-semibold text-[var(--color-pine)] underline-offset-4 hover:underline">
                  {certificate.templateName}
                </Link>{" "}
                <span className="font-mono text-muted">v{certificate.versionNumber}</span> ({CERT_CATEGORY_LABELS[certificate.templateCategory]})
              </dd>
              <dt className="font-semibold text-muted">Issue date</dt>
              <dd>{fmtDate(certificate.issueDate)}</dd>
              {certificate.termName ? (
                <>
                  <dt className="font-semibold text-muted">Term</dt>
                  <dd>{certificate.termName}</dd>
                </>
              ) : null}
              <dt className="font-semibold text-muted">Issued by</dt>
              <dd>{certificate.issuedByName} · {stamp(certificate.issuedAt)}</dd>
              {certificate.bulkRunId ? (
                <>
                  <dt className="font-semibold text-muted">Bulk run</dt>
                  <dd>
                    <Link href={`/certificates/bulk/${certificate.bulkRunId}`} className="font-semibold text-[var(--color-pine)] underline-offset-4 hover:underline">
                      Run #{certificate.bulkRunId}{certificate.bulkRunTitle ? ` · ${certificate.bulkRunTitle}` : ""}
                    </Link>
                  </dd>
                </>
              ) : null}
              {certificate.replacesSerial && certificate.replacesCertificateId ? (
                <>
                  <dt className="font-semibold text-muted">Replaces</dt>
                  <dd>
                    <Link href={`/certificates/issued/${certificate.replacesCertificateId}`} className="font-mono text-[var(--color-pine)] underline">
                      {certificate.replacesSerial}
                    </Link>
                  </dd>
                </>
              ) : null}
              {certificate.replacedBy.length > 0 ? (
                <>
                  <dt className="font-semibold text-muted">Reissued as</dt>
                  <dd className="flex flex-wrap gap-2">
                    {certificate.replacedBy.map((rep) => (
                      <Link key={rep.id} href={`/certificates/issued/${rep.id}`} className="font-mono text-[var(--color-pine)] underline">
                        {rep.serialNumber}
                      </Link>
                    ))}
                  </dd>
                </>
              ) : null}
            </dl>
          </section>

          {/* Reprint history */}
          <section className="rounded-lg border border-[var(--color-line)] bg-white p-4">
            <h2 className="font-display text-[16px] font-semibold">Reprint history ({certificate.reprints.length})</h2>
            {certificate.reprints.length === 0 ? (
              <p className="mt-1.5 text-[13px] text-muted">No reprints recorded yet.</p>
            ) : (
              <ul className="mt-2 divide-y divide-[var(--color-line-soft)] text-[13px]">
                {certificate.reprints.map((rep) => (
                  <li key={rep.id} className="py-2">
                    <div className="flex flex-wrap justify-between gap-2">
                      <strong>{rep.reprintedByName}</strong>
                      <span className="text-[12px] text-muted">{stamp(rep.reprintedAt)}</span>
                    </div>
                    {rep.note ? <p className="mt-0.5 text-ink-2">“{rep.note}”</p> : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Audit history */}
          {certificate.history.length > 0 ? (
            <section className="rounded-lg border border-[var(--color-line)] bg-white p-4">
              <h2 className="font-display text-[16px] font-semibold">Audit log</h2>
              <ul className="mt-2 divide-y divide-[var(--color-line-soft)] text-[12.5px]">
                {certificate.history.map((h) => (
                  <li key={h.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                    <span><strong>{h.action}</strong> · {h.actor}</span>
                    <span className="text-muted">{stamp(h.at)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
