"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Archive, RotateCcw, Trash2, Upload } from "lucide-react";
import { Badge, EmptyNote } from "@/components/ui";
import { useConfirm } from "@/components/confirm-dialog";
import { deleteSignatureAction, importInstitutionLogoToCertificatesAction, setSignatureStatusAction, uploadSignatureAction } from "@/lib/certificate-actions";
import { CERT_IMAGE_ACCEPT, certImageSizeRefusal, formatCertBytes } from "@/lib/certificates";
import type { DeptOption, FileMeta } from "@/lib/certificate-store";

export function SignaturesManager({
  signatures,
  departments,
  institutionLogo = null,
}: {
  signatures: FileMeta[];
  departments: DeptOption[];
  institutionLogo?: { url: string; fileName: string; widthPx: number; heightPx: number } | null;
}) {
  const router = useRouter();
  const [ask, confirmDialog] = useConfirm();
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [label, setLabel] = useState("");
  const [departmentId, setDepartmentId] = useState(String(departments[0]?.id ?? ""));

  function onUpload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    // Checked here too: a host can cut off an oversized request before the server could explain it.
    const file = fd.get("file");
    const tooLarge = file instanceof File ? certImageSizeRefusal(file, "signature") : null;
    if (tooLarge) { setFeedback({ ok: false, message: tooLarge }); return; }
    setFeedback(null);
    startTransition(async () => {
      const res = await uploadSignatureAction(fd);
      setFeedback({ ok: res.ok, message: res.message });
      if (res.ok) {
        setLabel("");
        form.reset();
        setDepartmentId(String(departments[0]?.id ?? ""));
        router.refresh();
      }
    });
  }

  function onToggleStatus(sig: FileMeta) {
    const next = sig.status === "active" ? "retired" : "active";
    setFeedback(null);
    startTransition(async () => {
      const res = await setSignatureStatusAction({ id: sig.id, status: next });
      setFeedback({ ok: res.ok, message: res.message });
      if (res.ok) router.refresh();
    });
  }

  async function onDelete(sig: FileMeta) {
    const yes = await ask({
      title: `Delete "${sig.label}"?`,
      body: "This signature is not used by any template version and will be removed permanently.",
      confirmLabel: "Delete signature",
      tone: "danger",
    });
    if (!yes) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await deleteSignatureAction({ id: sig.id, confirmed: true });
      setFeedback({ ok: res.ok, message: res.message });
      if (res.ok) router.refresh();
    });
  }

  function onImportInstitutionLogo() {
    const deptId = Number(departmentId || departments[0]?.id);
    if (!Number.isSafeInteger(deptId) || deptId < 1) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await importInstitutionLogoToCertificatesAction(deptId);
      setFeedback({ ok: res.ok, message: res.message });
      if (res.ok) router.refresh();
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

      {institutionLogo ? (
        <section aria-labelledby="import-logo-heading" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--color-line)] bg-[#faf8f3] p-4">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- institution emblem preview */}
            <img src={institutionLogo.url} alt="" className="h-12 w-12 shrink-0 rounded border border-[var(--color-line)] bg-white object-contain p-1" />
            <div>
              <h2 id="import-logo-heading" className="font-display text-[15px] font-semibold">Institution logo from Settings</h2>
              <p className="text-[12.5px] text-muted">
                {institutionLogo.fileName} ({institutionLogo.widthPx} × {institutionLogo.heightPx} px) · Copies into certificate assets so templates stay immutable if the logo changes later.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={pending}
            onClick={onImportInstitutionLogo}
            className="inline-flex min-h-10 items-center rounded-md border border-[var(--color-pine)] bg-[var(--color-pine)] px-3.5 text-[13px] font-semibold text-white hover:bg-[#1a4932] disabled:opacity-60"
          >
            Import current institution logo
          </button>
        </section>
      ) : null}

      <section aria-labelledby="upload-sig-heading" className="rounded-lg border border-[var(--color-line)] bg-white p-4">
        <h2 id="upload-sig-heading" className="font-display text-[17px] font-semibold">Upload a signature or seal image</h2>
        <p className="mt-1 text-[13px] text-muted">
          PNG (transparent recommended) or JPEG, up to 500 KB and 2000 × 2000 px. Stored in the database and never overwritten once placed on a template version.
        </p>
        <form onSubmit={onUpload} className="mt-3 grid gap-3 sm:grid-cols-3 sm:items-end">
          {departments.length > 1 ? (
            <label className="block text-[13px] font-semibold text-ink-2">
              Department
              <select
                name="departmentId"
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13.5px] font-normal"
              >
                {departments.map((d) => <option key={d.id} value={d.id}>{d.code} — {d.name}</option>)}
              </select>
            </label>
          ) : (
            <input type="hidden" name="departmentId" value={departmentId} />
          )}

          <label className="block text-[13px] font-semibold text-ink-2">
            Label
            <input
              name="label"
              type="text"
              required
              minLength={2}
              maxLength={120}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Head of Department, CSE"
              className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13.5px] font-normal"
            />
          </label>

          <label className="block text-[13px] font-semibold text-ink-2">
            Image file (PNG or JPEG)
            <input
              name="file"
              type="file"
              required
              accept={CERT_IMAGE_ACCEPT}
              className="mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 py-2 text-[13px] font-normal"
            />
          </label>

          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={pending}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[13.5px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:opacity-60"
            >
              <Upload size={15} aria-hidden="true" />
              {pending ? "Uploading…" : "Upload signature"}
            </button>
          </div>
        </form>
      </section>

      {signatures.length === 0 ? (
        <EmptyNote>
          No signature or seal images yet. Upload one above if your templates place digital signatures, or leave this empty if certificates are signed by hand.
        </EmptyNote>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {signatures.map((sig) => (
            <article key={sig.id} className="flex flex-col overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
              <div className="flex items-start justify-between gap-2 border-b border-[var(--color-line-soft)] bg-sheet px-3.5 py-2.5">
                <div className="min-w-0">
                  <h3 className="text-[14px] font-semibold [overflow-wrap:anywhere]">{sig.label}</h3>
                  <p className="text-[12px] text-muted">{sig.departmentCode} · {sig.widthPx} × {sig.heightPx} px · {formatCertBytes(sig.byteSize)}</p>
                </div>
                <Badge tone={sig.status === "active" ? "pine" : "neutral"}>
                  {sig.status === "active" ? "Active" : "Retired"}
                </Badge>
              </div>
              <div className="flex h-28 items-center justify-center bg-white p-3">
                {/* eslint-disable-next-line @next/next/no-img-element -- authenticated private signature preview */}
                <img src={`/certificates/files/${sig.id}`} alt={sig.label} className="max-h-full max-w-full object-contain" />
              </div>
              <div className="mt-auto border-t border-[var(--color-line-soft)] bg-sheet px-3.5 py-2.5 text-[12px] text-muted">
                <p>
                  {sig.inUseCount === 0
                    ? "Not placed on any template version yet."
                    : `Placed on ${sig.inUseCount} template ${sig.inUseCount === 1 ? "version" : "versions"} (protected for reprints).`}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => onToggleStatus(sig)}
                    className="inline-flex min-h-9 items-center gap-1 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[12.5px] font-semibold text-[var(--color-ink)] hover:bg-wash disabled:opacity-60"
                  >
                    {sig.status === "active" ? <><Archive size={13} aria-hidden="true" />Retire</> : <><RotateCcw size={13} aria-hidden="true" />Restore</>}
                  </button>
                  {sig.inUseCount === 0 ? (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => onDelete(sig)}
                      className="inline-flex min-h-9 items-center gap-1 rounded-md border border-[var(--color-clay)]/40 bg-clay-tint px-2.5 text-[12.5px] font-semibold text-[var(--color-clay)] disabled:opacity-60"
                    >
                      <Trash2 size={13} aria-hidden="true" />Delete
                    </button>
                  ) : null}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
