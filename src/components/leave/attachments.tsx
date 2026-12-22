"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/confirm-dialog";
import { addLeaveAttachmentsAction, removeLeaveAttachmentAction } from "@/lib/leave-actions";
import { ATTACH_ACCEPT, ATTACH_LABELS, ATTACH_MAX_FILES, formatBytes, submissionRefusal, type AttachType } from "@/lib/leave-files";
import { invalid, type ActionResult } from "@/lib/action-result";

export interface AttachmentItem { id: number; fileName: string; contentType: AttachType; byteSize: number; uploadedBy: string; uploadedAt: string; canRemove: boolean }

/** LEAVE-01B: the application's private files (D-1–D-3). Shown only to the full audience; the server rechecks every rule. */
export function LeaveAttachments({ requestId, updatedAt, items, canAdd, addNote }: {
  requestId: number; updatedAt: string; items: AttachmentItem[]; canAdd: boolean; addNote: string | null;
}) {
  const id = useId();
  const router = useRouter();
  const [ask, dialog] = useConfirm();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const status = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const left = ATTACH_MAX_FILES - items.length;
  const fileError = result?.outcome?.kind === "validation" ? result.outcome.fieldErrors.files?.[0] : undefined;

  async function run(work: () => Promise<ActionResult>) {
    if (pending) return;
    setPending(true); setResult(null);
    let response: ActionResult;
    try { response = await work(); } catch { response = { ok: false, message: "The result could not be confirmed. Reload to see the current files before trying again." }; }
    setPending(false); setResult(response);
    if (response.ok) { form.current?.reset(); router.refresh(); }
    requestAnimationFrame(() => status.current?.focus());
  }

  return <div>
    {dialog}
    <div ref={status} tabIndex={-1} role={result && !result.ok ? "alert" : "status"}
      className={result ? `mt-2 rounded-md border px-3 py-2 text-[13px] ${result.ok ? "border-[#b9ccb9] bg-pine-tint text-[var(--color-pine)]" : "border-[var(--color-clay)]/35 bg-clay-tint text-[var(--color-clay)]"}` : "sr-only"}>{result?.message ?? ""}</div>
    {items.length ? <ul className="ruled mt-2 overflow-hidden rounded-lg">{items.map(a => <li key={a.id}
      className="grid min-w-0 grid-cols-[2.4rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 border-t border-[var(--color-line-soft)] bg-white px-3 py-2.5 first:border-t-0 sm:grid-cols-[2.4rem_minmax(0,1fr)_auto]">
      <span aria-hidden="true" className={`grid h-11 w-9 place-items-center rounded-[3px_10px_3px_3px] border-[1.5px] text-[10px] font-extrabold tracking-wide ${a.contentType === "application/pdf" ? "border-[var(--color-clay)] text-[var(--color-clay)]" : "border-[var(--color-pine)] text-[var(--color-pine)]"}`}>{ATTACH_LABELS[a.contentType] === "JPEG" ? "JPG" : ATTACH_LABELS[a.contentType]}</span>
      <div className="min-w-0 text-[13px]"><b className="break-all">{a.fileName}</b>
        <span className="block text-[12px] text-muted">{ATTACH_LABELS[a.contentType]} · {formatBytes(a.byteSize)} · added by {a.uploadedBy}, {a.uploadedAt}</span></div>
      <div className="col-span-2 flex flex-wrap gap-1.5 sm:col-span-1 sm:justify-end">
        <a href={`/leave/${requestId}/attachments/${a.id}`} download className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-pine)] bg-white px-3 text-[12.5px] font-semibold text-[var(--color-pine)]"
          aria-label={`Download ${a.fileName}`}>Download</a>
        {a.canRemove && <button type="button" disabled={pending} onClick={() => void (async () => {
          if (!await ask({ title: `Remove ${a.fileName}?`, confirmLabel: "Remove file", body: "The file is deleted from the application. Its name stays in the history." })) return;
          await run(() => removeLeaveAttachmentAction(a.id, updatedAt));
        })()} className="inline-flex min-h-11 items-center rounded-md border border-[var(--color-clay)] bg-white px-3 text-[12.5px] font-semibold text-[var(--color-clay)] disabled:opacity-60"
          aria-label={`Remove ${a.fileName}`}>Remove</button>}
      </div></li>)}</ul>
      : <p className="mt-2 rounded-md border border-dashed border-[var(--color-line)] bg-wash px-3 py-2.5 text-[13px]">No files attached.</p>}
    {canAdd && left > 0 && <form ref={form} noValidate className="mt-3 rounded-md border-[1.5px] border-dashed border-[#818f83] bg-white p-3"
      onSubmit={e => { e.preventDefault(); const data = new FormData(e.currentTarget);
        // Checked here too: a host can cut off an oversized request before the server could explain it.
        const refusal = submissionRefusal(data.getAll("files").filter(f => f instanceof File));
        void run(async () => refusal ? invalid(refusal, { files: [refusal] }) : addLeaveAttachmentsAction(data)); }}>
      <input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="expectedUpdatedAt" value={updatedAt} />
      <label className="block text-[13px] font-semibold">Add {left === ATTACH_MAX_FILES ? "files" : left === 1 ? "one more file" : `up to ${left} more files`}
        <input type="file" name="files" multiple={left > 1} accept={ATTACH_ACCEPT} required aria-invalid={fileError ? true : undefined} aria-describedby={`${id}-hint`}
          className="mt-1 block w-full min-h-11 rounded-md border border-[#818f83] bg-white px-2 py-2 text-[13px] font-normal file:mr-3 file:rounded file:border-0 file:bg-[var(--color-pine-tint)] file:px-2 file:py-1 file:font-semibold" /></label>
      <span id={`${id}-hint`} className={`mt-1 block text-[11.5px] ${fileError ? "font-semibold text-[var(--color-clay)]" : "text-muted"}`}>{fileError ?? "PDF, JPEG or PNG, up to 2 MB each and 4 MB at a time. Files download; they never open in the page."}</span>
      <button type="submit" disabled={pending} className="mt-2 inline-flex min-h-11 items-center rounded-md bg-[var(--color-pine)] px-4 text-[13px] font-semibold text-white disabled:opacity-60">{pending ? "Adding…" : "Add"}</button>
    </form>}
    {canAdd && left <= 0 && <p className="mt-2 text-[12px] text-muted">{ATTACH_MAX_FILES} files is the most an application can have.</p>}
    {addNote && <p className="mt-2 text-[12px] text-muted">{addNote}</p>}
  </div>;
}
