"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Archive, Award, CheckCircle2, CopyPlus, Files, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui";
import { useConfirm } from "@/components/confirm-dialog";
import {
  activateVersionAction,
  createDraftVersionAction,
  deleteTemplateAction,
  discardDraftVersionAction,
  editTemplateDetailsAction,
  setTemplateArchiveAction,
} from "@/lib/certificate-actions";
import {
  CERT_CATEGORIES,
  CERT_CATEGORY_LABELS,
  activationWarnings,
  formatCertBytes,
  pageGeometry,
} from "@/lib/certificates";
import type { TemplateDetailView, TemplateVersionView } from "@/lib/certificate-store";

const stamp = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka", hour12: false }).format(new Date(iso));

export function TemplateDetailPanel({ template }: { template: TemplateDetailView }) {
  const router = useRouter();
  const [ask, confirmDialog] = useConfirm();
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(template.name);
  const [category, setCategory] = useState<string>(template.category);
  const [serialPrefix, setSerialPrefix] = useState(template.serialPrefix);
  const [description, setDescription] = useState(template.description ?? "");
  const [changeNote, setChangeNote] = useState("");

  function onSaveDetails(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await editTemplateDetailsAction({
        id: template.id,
        expectedUpdatedAt: template.updatedAt,
        name,
        category,
        serialPrefix,
        description,
      });
      setFeedback({ ok: res.ok, message: res.message });
      if (res.ok) {
        setEditing(false);
        router.refresh();
      }
    });
  }

  async function onArchiveToggle() {
    const archiving = template.status === "active";
    if (archiving) {
      const yes = await ask({
        title: `Archive "${template.name}"?`,
        body: "Archived templates cannot issue new certificates. Existing certificates remain readable and reprintable from the issue register.",
        confirmLabel: "Archive template",
        tone: "danger",
      });
      if (!yes) return;
    }
    setFeedback(null);
    startTransition(async () => {
      const res = await setTemplateArchiveAction({ id: template.id, expectedUpdatedAt: template.updatedAt, archive: archiving });
      setFeedback({ ok: res.ok, message: res.message });
      if (res.ok) router.refresh();
    });
  }

  async function onDeleteTemplate() {
    const yes = await ask({
      title: `Delete draft template "${template.name}"?`,
      body: "This template has never been activated and has zero issued certificates. It will be removed permanently.",
      confirmLabel: "Delete template",
      tone: "danger",
    });
    if (!yes) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await deleteTemplateAction({ id: template.id, confirmed: true });
      if (!res.ok) {
        setFeedback({ ok: false, message: res.message });
        return;
      }
      router.push("/certificates");
      router.refresh();
    });
  }

  function onNewDraft() {
    setFeedback(null);
    startTransition(async () => {
      const res = await createDraftVersionAction({ templateId: template.id, changeNote });
      setFeedback({ ok: res.ok, message: res.message });
      if (res.ok) {
        setChangeNote("");
        router.push(`/certificates/templates/${template.id}/design`);
        router.refresh();
      }
    });
  }

  async function onActivate(ver: TemplateVersionView) {
    const warnings = activationWarnings(ver.layout);
    const yes = await ask({
      title: `Activate version v${ver.versionNumber}?`,
      body: (
        <div className="space-y-2">
          <p>Activating v{ver.versionNumber} freezes its background, signatures and field layout permanently{template.activeVersion ? ` and supersedes v${template.activeVersion.versionNumber}` : ""}.</p>
          {warnings.length ? (
            <ul className="list-disc pl-5 text-gold-text">
              {warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          ) : null}
        </div>
      ),
      confirmLabel: `Activate v${ver.versionNumber}`,
      tone: "primary",
    });
    if (!yes) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await activateVersionAction({ versionId: ver.id, expectedUpdatedAt: ver.updatedAt });
      setFeedback({ ok: res.ok, message: res.message });
      if (res.ok) router.refresh();
    });
  }

  async function onDiscardDraft(ver: TemplateVersionView) {
    const yes = await ask({
      title: `Discard Draft v${ver.versionNumber}?`,
      body: "Unsaved changes and this draft version will be permanently removed. Earlier versions are unaffected.",
      confirmLabel: "Discard draft",
      tone: "danger",
    });
    if (!yes) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await discardDraftVersionAction({ versionId: ver.id, confirmed: true });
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

      {/* Details & actions */}
      <section className="rounded-lg border border-[var(--color-line)] bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={template.status === "active" ? "pine" : "neutral"}>
                {template.status === "active" ? "Active template" : "Archived"}
              </Badge>
              <Badge tone="neutral">{CERT_CATEGORY_LABELS[template.category]}</Badge>
              <span className="font-mono text-[13px] font-semibold text-ink-2">Prefix: {template.serialPrefix}</span>
            </div>
            {template.description ? <p className="mt-2 text-[13.5px] text-ink-2">{template.description}</p> : null}
            <p className="mt-1 text-[12.5px] text-muted">
              Created by {template.createdByName} on {stamp(template.createdAt)} · {template.issuedCount} {template.issuedCount === 1 ? "certificate" : "certificates"} issued
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {template.status === "active" && template.activeVersion ? (
              <>
                <Link
                  href={`/certificates/issue?template=${template.id}`}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-3.5 text-[13px] font-semibold text-white hover:bg-[var(--color-pine-2)]"
                >
                  <Award size={14} aria-hidden="true" />
                  Issue certificate
                </Link>
                <Link
                  href={`/certificates/bulk/new?template=${template.id}`}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3.5 text-[13px] font-semibold text-[var(--color-pine)] hover:bg-wash"
                >
                  <Files size={14} aria-hidden="true" />
                  Bulk issue
                </Link>
              </>
            ) : null}
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-semibold text-[var(--color-ink)] hover:bg-wash"
            >
              <Pencil size={14} aria-hidden="true" />
              {editing ? "Close edit" : "Edit details"}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={onArchiveToggle}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-semibold text-[var(--color-ink)] hover:bg-wash disabled:opacity-60"
            >
              {template.status === "active" ? <><Archive size={14} aria-hidden="true" />Archive</> : <><RotateCcw size={14} aria-hidden="true" />Reactivate</>}
            </button>
            {template.canDelete ? (
              <button
                type="button"
                disabled={pending}
                onClick={onDeleteTemplate}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-clay)]/40 bg-clay-tint px-3 text-[13px] font-semibold text-[var(--color-clay)] disabled:opacity-60"
              >
                <Trash2 size={14} aria-hidden="true" />
                Delete draft
              </button>
            ) : null}
          </div>
        </div>

        {editing ? (
          <form onSubmit={onSaveDetails} className="mt-4 grid gap-3 border-t border-[var(--color-line-soft)] pt-4 sm:grid-cols-2">
            <label className="block text-[13px] font-semibold text-ink-2">
              Name
              <input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={120}
                className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] px-3 text-[13.5px] font-normal" />
            </label>
            <label className="block text-[13px] font-semibold text-ink-2">
              Category
              <select value={category} onChange={(e) => setCategory(e.target.value)}
                className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] px-3 text-[13.5px] font-normal">
                {CERT_CATEGORIES.map((c) => <option key={c} value={c}>{CERT_CATEGORY_LABELS[c]}</option>)}
              </select>
            </label>
            <label className="block text-[13px] font-semibold text-ink-2">
              Serial prefix
              <input value={serialPrefix} onChange={(e) => setSerialPrefix(e.target.value.toUpperCase())} required minLength={2} maxLength={20}
                className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] px-3 font-mono text-[13.5px] uppercase" />
            </label>
            <label className="block text-[13px] font-semibold text-ink-2">
              Description
              <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500}
                className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] px-3 text-[13.5px] font-normal" />
            </label>
            <div className="sm:col-span-2 flex gap-2">
              <button type="submit" disabled={pending} className="inline-flex min-h-10 items-center rounded-md bg-[var(--color-pine)] px-4 text-[13px] font-semibold text-white disabled:opacity-60">
                Save details
              </button>
            </div>
          </form>
        ) : null}
      </section>

      {/* Versions */}
      <section aria-labelledby="versions-heading" className="overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-line)] bg-sheet px-4 py-3">
          <div>
            <h2 id="versions-heading" className="font-display text-[17px] font-semibold">Versions ({template.versions.length})</h2>
            <p className="text-[12.5px] text-muted">Active and superseded versions are frozen in the database so issued certificates regenerate identically.</p>
          </div>
          {!template.draftVersion && template.status === "active" ? (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={changeNote}
                onChange={(e) => setChangeNote(e.target.value)}
                maxLength={300}
                placeholder="Optional note for new version…"
                aria-label="Note for new draft version"
                className="min-h-10 rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px]"
              />
              <button
                type="button"
                disabled={pending}
                onClick={onNewDraft}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3 text-[13px] font-semibold text-[var(--color-pine)] hover:bg-wash disabled:opacity-60"
              >
                <CopyPlus size={14} aria-hidden="true" />
                New draft from v{template.activeVersion?.versionNumber ?? template.versions[0]?.versionNumber}
              </button>
            </div>
          ) : null}
        </div>
        <div className="table-region overflow-x-auto" tabIndex={0} role="region" aria-label="Template versions">
          <table className="ledger stack">
            <thead>
              <tr>
                <th>Version</th>
                <th>Status</th>
                <th>Page &amp; background</th>
                <th>Layers</th>
                <th>Issued</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {template.versions.map((v) => {
                const geom = pageGeometry(v.pageSize, v.orientation);
                return (
                  <tr key={v.id}>
                    <td data-label="Version">
                      <span className="font-mono font-semibold">v{v.versionNumber}</span>
                      {v.changeNote ? <span className="block text-[12px] text-muted whitespace-normal">{v.changeNote}</span> : null}
                    </td>
                    <td data-label="Status">
                      <Badge tone={v.status === "active" ? "pine" : v.status === "draft" ? "gold" : "neutral"}>
                        {v.status === "active" ? "Active (frozen)" : v.status === "draft" ? "Draft" : "Superseded"}
                      </Badge>
                      {v.activatedAt ? <span className="mt-0.5 block text-[11.5px] text-muted">Activated {stamp(v.activatedAt)}</span> : null}
                    </td>
                    <td data-label="Page" className="wrap">
                      <span className="block font-medium">{geom.label}</span>
                      <span className="block text-[12px] text-muted">{v.backgroundFileName} ({v.backgroundWidthPx} × {v.backgroundHeightPx} px, {formatCertBytes(v.backgroundByteSize)})</span>
                    </td>
                    <td data-label="Layers">
                      {v.layout.fields.length} fields · {v.layout.overlays.length} signatures
                    </td>
                    <td data-label="Issued" className="num">{v.issuedCount}</td>
                    <td data-label="Actions">
                      {v.status === "draft" ? (
                        <div className="flex flex-wrap gap-1.5">
                          <Link
                            href={`/certificates/templates/${template.id}/design`}
                            className="inline-flex min-h-9 items-center gap-1 rounded-md border border-[var(--color-pine)] bg-white px-2.5 text-[12.5px] font-semibold text-[var(--color-pine)] hover:bg-wash"
                          >
                            <Pencil size={13} aria-hidden="true" />
                            Design
                          </Link>
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => onActivate(v)}
                            className="inline-flex min-h-9 items-center gap-1 rounded-md bg-[var(--color-pine)] px-2.5 text-[12.5px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:opacity-60"
                          >
                            <CheckCircle2 size={13} aria-hidden="true" />
                            Activate
                          </button>
                          {template.versions.length > 1 ? (
                            <button
                              type="button"
                              disabled={pending}
                              onClick={() => onDiscardDraft(v)}
                              className="inline-flex min-h-9 items-center gap-1 rounded-md border border-[var(--color-clay)]/40 bg-clay-tint px-2.5 text-[12.5px] font-semibold text-[var(--color-clay)] disabled:opacity-60"
                            >
                              <Trash2 size={13} aria-hidden="true" />
                              Discard
                            </button>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-[12px] text-muted">Immutable</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Audit history */}
      {template.history.length > 0 ? (
        <section aria-labelledby="tpl-history-heading" className="rounded-lg border border-[var(--color-line)] bg-white p-4">
          <h2 id="tpl-history-heading" className="font-display text-[16px] font-semibold">Template history</h2>
          <ul className="mt-2 divide-y divide-[var(--color-line-soft)] text-[13px]">
            {template.history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <span><strong>{h.action}</strong> · {h.actor}</span>
                <span className="text-[12px] text-muted">{stamp(h.at)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
