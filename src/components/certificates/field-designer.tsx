"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Eye, ImagePlus, Plus, Save, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui";
import { useUnsavedGuard } from "@/components/attendance-marking";
import { useConfirm } from "@/components/confirm-dialog";
import { CertificateCanvas } from "./certificate-canvas";
import {
  activateVersionAction,
  replaceDraftBackgroundAction,
  saveDraftVersionAction,
} from "@/lib/certificate-actions";
import {
  CERT_ALIGNS,
  CERT_COLOR_SWATCHES,
  CERT_DATE_FORMATS,
  CERT_DATE_FORMAT_LABELS,
  CERT_FONTS,
  CERT_FONT_IDS,
  CERT_BG_MAX_LABEL,
  CERT_IMAGE_ACCEPT,
  CERT_MAX_FIELDS,
  CERT_MAX_OVERLAYS,
  CERT_STANDARD_FIELDS,
  CERT_STANDARD_KEYS,
  CERT_WEIGHTS,
  activationWarnings,
  backgroundNotices,
  certImageSizeRefusal,
  formatCertBytes,
  formatSerialNumber,
  normalizeCustomKey,
  pageGeometry,
  type CertAlign,
  type CertDateFormat,
  type CertFontId,
  type CertOrientation,
  type CertPageSize,
  type CertStandardKey,
  type CertWeight,
  type CertificateField,
  type CertificateLayout,
  type CertificateOverlay,
} from "@/lib/certificates";
import type { FileMeta, TemplateDetailView, TemplateVersionView } from "@/lib/certificate-store";

const round2 = (n: number) => Math.round(n * 100) / 100;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const makeId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export function FieldDesigner({
  template,
  version,
  signatures,
}: {
  template: TemplateDetailView;
  version: TemplateVersionView;
  signatures: FileMeta[];
}) {
  const router = useRouter();
  const [ask, confirmDialog] = useConfirm();
  const [pending, startTransition] = useTransition();

  const [pageSize, setPageSize] = useState<CertPageSize>(version.pageSize);
  const [orientation, setOrientation] = useState<CertOrientation>(version.orientation);
  const [changeNote, setChangeNote] = useState(version.changeNote ?? "");
  const [layout, setLayout] = useState<CertificateLayout>(version.layout);
  const [selectedId, setSelectedId] = useState<string | null>(version.layout.fields[0]?.id ?? version.layout.overlays[0]?.id ?? null);
  const [sampleMode, setSampleMode] = useState<"en" | "bn">("en");
  const [showFrames, setShowFrames] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  // Add-layer controls
  const [addStandardKey, setAddStandardKey] = useState<CertStandardKey>("recipient_name");
  const [customLabel, setCustomLabel] = useState("");
  const [addSigId, setAddSigId] = useState<string>(String(signatures[0]?.id ?? ""));

  // Closing the tab, and following any link of the portal, ask first (CERT-01A).
  const askToLeave = useCallback((body: string) => ask({ title: "Leave without saving?", body, confirmLabel: "Leave without saving" }), [ask]);
  useUnsavedGuard(dirty, askToLeave, "Your changes to this draft will be lost.");

  // What is on screen now, so that a save knows whether something changed while it was on its way.
  const current = JSON.stringify([pageSize, orientation, changeNote, layout]);
  const latest = useRef(current);
  useEffect(() => { latest.current = current; }, [current]);

  const selectedField = useMemo(() => layout.fields.find((f) => f.id === selectedId) ?? null, [layout.fields, selectedId]);
  const selectedOverlay = useMemo(() => layout.overlays.find((o) => o.id === selectedId) ?? null, [layout.overlays, selectedId]);
  const geom = pageGeometry(pageSize, orientation);
  const bgNotices = backgroundNotices(version.backgroundWidthPx, version.backgroundHeightPx, orientation);
  const serialPreview = formatSerialNumber(template.serialPrefix, new Date().getFullYear(), 1);

  function updateField(id: string, patch: Partial<CertificateField>) {
    setDirty(true);
    setLayout((prev) => ({
      ...prev,
      fields: prev.fields.map((f) => {
        if (f.id !== id) return f;
        const next = { ...f, ...patch };
        next.width = clamp(round2(next.width), 5, 100);
        next.x = clamp(round2(next.x), 0, round2(100 - next.width));
        next.y = clamp(round2(next.y), 0, 95);
        return next;
      }),
    }));
  }

  function updateOverlay(id: string, patch: Partial<CertificateOverlay>) {
    setDirty(true);
    setLayout((prev) => ({
      ...prev,
      overlays: prev.overlays.map((o) => {
        if (o.id !== id) return o;
        const next = { ...o, ...patch };
        next.width = clamp(round2(next.width), 3, 50);
        next.x = clamp(round2(next.x), 0, round2(100 - next.width));
        next.y = clamp(round2(next.y), 0, 95);
        return next;
      }),
    }));
  }

  function addFixedField() {
    if (layout.fields.length >= CERT_MAX_FIELDS) {
      setFeedback({ ok: false, message: `At most ${CERT_MAX_FIELDS} text fields can be placed on one version.` });
      return;
    }
    const id = makeId("fixed");
    const next: CertificateField = {
      id,
      kind: "fixed",
      key: "",
      label: "Fixed text",
      text: sampleMode === "bn" ? "সনদপত্র" : "Certificate Text",
      sampleText: "",
      required: false,
      x: 20,
      y: 28,
      width: 60,
      fontFamily: sampleMode === "bn" ? "noto-serif-bn" : "source-serif",
      fontSizePt: 18,
      fontWeight: 600,
      italic: false,
      uppercase: false,
      color: "#134228",
      align: "center",
      lineHeight: 1.25,
    };
    setDirty(true);
    setLayout((prev) => ({ ...prev, fields: [...prev.fields, next] }));
    setSelectedId(id);
  }

  function addStandardField() {
    if (layout.fields.length >= CERT_MAX_FIELDS) {
      setFeedback({ ok: false, message: `At most ${CERT_MAX_FIELDS} text fields can be placed on one version.` });
      return;
    }
    const meta = CERT_STANDARD_FIELDS[addStandardKey];
    const id = makeId(addStandardKey);
    const next: CertificateField = {
      id,
      kind: "standard",
      key: addStandardKey,
      label: meta.label,
      text: "",
      sampleText: "",
      required: addStandardKey === "recipient_name",
      ...(addStandardKey === "issue_date" ? { dateFormat: sampleMode === "bn" ? "long_bn" : "long_en" } : {}),
      x: 18,
      y: 48,
      width: 64,
      fontFamily: addStandardKey === "serial_number" ? "mono" : sampleMode === "bn" ? "noto-serif-bn" : "source-serif",
      fontSizePt: addStandardKey === "recipient_name" ? 28 : addStandardKey === "serial_number" ? 10 : 15,
      fontWeight: addStandardKey === "recipient_name" ? 700 : 400,
      italic: false,
      uppercase: false,
      color: "#101d16",
      align: "center",
      lineHeight: 1.25,
    };
    setDirty(true);
    setLayout((prev) => ({ ...prev, fields: [...prev.fields, next] }));
    setSelectedId(id);
  }

  function addCustomField() {
    if (layout.fields.length >= CERT_MAX_FIELDS) {
      setFeedback({ ok: false, message: `At most ${CERT_MAX_FIELDS} text fields can be placed on one version.` });
      return;
    }
    const label = customLabel.trim();
    const key = normalizeCustomKey(label);
    if (!label || key.length < 2 || (CERT_STANDARD_KEYS as readonly string[]).includes(key)) {
      setFeedback({ ok: false, message: "Enter a custom field label with at least 2 letters (for example Role or Duration)." });
      return;
    }
    if (layout.fields.some((f) => f.kind === "custom" && f.key === key)) {
      setFeedback({ ok: false, message: `Custom field "${key}" already exists on this draft.` });
      return;
    }
    const id = makeId(`c_${key}`);
    const next: CertificateField = {
      id,
      kind: "custom",
      key,
      label,
      text: "",
      sampleText: "",
      required: false,
      x: 20,
      y: 62,
      width: 60,
      fontFamily: sampleMode === "bn" ? "noto-sans-bn" : "inter",
      fontSizePt: 14,
      fontWeight: 400,
      italic: false,
      uppercase: false,
      color: "#333333",
      align: "center",
      lineHeight: 1.25,
    };
    setDirty(true);
    setLayout((prev) => ({ ...prev, fields: [...prev.fields, next] }));
    setCustomLabel("");
    setSelectedId(id);
    setFeedback(null);
  }

  function addSignatureOverlay() {
    if (layout.overlays.length >= CERT_MAX_OVERLAYS) {
      setFeedback({ ok: false, message: `At most ${CERT_MAX_OVERLAYS} signature overlays can be placed on one version.` });
      return;
    }
    const sig = signatures.find((s) => String(s.id) === addSigId);
    if (!sig) return;
    const id = makeId("sig");
    const next: CertificateOverlay = {
      id,
      fileId: sig.id,
      label: sig.label,
      x: 62,
      y: 70,
      width: 20,
    };
    setDirty(true);
    setLayout((prev) => ({ ...prev, overlays: [...prev.overlays, next] }));
    setSelectedId(id);
  }

  function removeSelected() {
    if (!selectedId) return;
    setDirty(true);
    setLayout((prev) => ({
      ...prev,
      fields: prev.fields.filter((f) => f.id !== selectedId),
      overlays: prev.overlays.filter((o) => o.id !== selectedId),
    }));
    setSelectedId(null);
  }

  function nudgeSelected(dx: number, dy: number) {
    if (selectedField) {
      updateField(selectedField.id, { x: selectedField.x + dx, y: selectedField.y + dy });
    } else if (selectedOverlay) {
      updateOverlay(selectedOverlay.id, { x: selectedOverlay.x + dx, y: selectedOverlay.y + dy });
    }
  }

  function saveDraft(): Promise<boolean> {
    return new Promise((resolve) => {
      setFeedback(null);
      startTransition(async () => {
        const res = await saveDraftVersionAction({
          versionId: version.id,
          expectedUpdatedAt: version.updatedAt,
          pageSize,
          orientation,
          changeNote,
          layout,
        });
        setFeedback({ ok: res.ok, message: res.message });
        if (res.ok) {
          if (latest.current === current) setDirty(false);
          router.refresh();
          resolve(true);
        } else {
          resolve(false);
        }
      });
    });
  }

  async function onActivate() {
    if (dirty) {
      setFeedback({ ok: false, message: "Save your draft changes before activating this version." });
      return;
    }
    const warnings = activationWarnings(layout);
    const yes = await ask({
      title: `Activate v${version.versionNumber} of "${template.name}"?`,
      body: (
        <div className="space-y-2">
          <p>Activating freezes this version&apos;s background, signatures and fields permanently so future certificates and reprints never drift.</p>
          {warnings.length ? (
            <ul className="list-disc pl-5 text-gold-text">
              {warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          ) : null}
        </div>
      ),
      confirmLabel: `Activate v${version.versionNumber}`,
      tone: "primary",
    });
    if (!yes) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await activateVersionAction({ versionId: version.id, expectedUpdatedAt: version.updatedAt });
      setFeedback({ ok: res.ok, message: res.message });
      if (res.ok) {
        router.push(`/certificates/templates/${template.id}`);
        router.refresh();
      }
    });
  }

  function onReplaceBackground(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    fd.set("versionId", String(version.id));
    fd.set("expectedUpdatedAt", version.updatedAt);
    // Checked here too: a host can cut off an oversized request before the server could explain it.
    const background = fd.get("background");
    const tooLarge = background instanceof File ? certImageSizeRefusal(background, "background") : null;
    if (tooLarge) { setFeedback({ ok: false, message: tooLarge }); return; }
    setFeedback(null);
    startTransition(async () => {
      const res = await replaceDraftBackgroundAction(fd);
      setFeedback({ ok: res.ok, message: res.message });
      if (res.ok) {
        form.reset();
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-4">
      {confirmDialog}

      {/* Top action bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-line)] bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="gold">Draft v{version.versionNumber}</Badge>
          <span className="text-[13px] text-muted">{geom.label} · {geom.widthMm} × {geom.heightMm} mm</span>
          {dirty ? <Badge tone="clay">Unsaved changes</Badge> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSampleMode((m) => (m === "en" ? "bn" : "en"))}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-semibold text-[var(--color-ink)] hover:bg-wash"
          >
            <Eye size={14} aria-hidden="true" />
            Sample: {sampleMode === "en" ? "English" : "বাংলা"}
          </button>
          <button
            type="button"
            onClick={() => setShowFrames((v) => !v)}
            className="inline-flex min-h-10 items-center rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-semibold text-[var(--color-ink)] hover:bg-wash"
          >
            Frames: {showFrames ? "On" : "Off"}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => void saveDraft()}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3.5 text-[13px] font-semibold text-[var(--color-pine)] hover:bg-wash disabled:opacity-60"
          >
            <Save size={14} aria-hidden="true" />
            {pending ? "Saving…" : "Save draft"}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={onActivate}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-3.5 text-[13px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:opacity-60"
          >
            <CheckCircle2 size={14} aria-hidden="true" />
            Activate v{version.versionNumber}
          </button>
        </div>
      </div>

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

      {bgNotices.length ? (
        <div className="rounded-md border-l-4 border-[var(--color-gold)] bg-gold-tint px-4 py-2.5 text-[13px] text-gold-text">
          {bgNotices.map((n) => <p key={n}>{n}</p>)}
        </div>
      ) : null}

      {/* Main designer grid: canvas left, inspector right; stacks on phones */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(19rem,1fr)] lg:items-start">
        <div className="min-w-0 space-y-3">
          <CertificateCanvas
            pageSize={pageSize}
            orientation={orientation}
            backgroundFileId={version.backgroundFileId}
            layout={layout}
            sampleMode={sampleMode}
            serialPreview={serialPreview}
            interactive
            showFrames={showFrames}
            showCenterGuide={showFrames}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onMoveField={(id, x, y) => updateField(id, { x, y })}
            onResizeField={(id, width) => updateField(id, { width })}
            onMoveOverlay={(id, x, y) => updateOverlay(id, { x, y })}
            onResizeOverlay={(id, width) => updateOverlay(id, { width })}
          />
          <p className="text-[12.5px] text-muted">
            Background: <span className="font-mono">{version.backgroundFileName}</span> ({version.backgroundWidthPx} × {version.backgroundHeightPx} px, {formatCertBytes(version.backgroundByteSize)}).
            Drag fields on desktop, or press Tab and Arrow keys (Shift + Arrow for 2% steps), or use the numeric controls.
          </p>

          {/* Page settings & replace background */}
          <details className="rounded-lg border border-[var(--color-line)] bg-white p-3.5">
            <summary className="cursor-pointer text-[13.5px] font-semibold">Page geometry, version note &amp; background image</summary>
            <div className="mt-3 space-y-3 border-t border-[var(--color-line-soft)] pt-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-[12.5px] font-semibold text-ink-2">
                  Page size
                  <select
                    value={pageSize}
                    onChange={(e) => { setDirty(true); setPageSize(e.target.value as CertPageSize); }}
                    className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] font-normal"
                  >
                    <option value="a4">A4 (297 × 210 mm)</option>
                    <option value="letter">Letter (279.4 × 215.9 mm)</option>
                  </select>
                </label>
                <label className="block text-[12.5px] font-semibold text-ink-2">
                  Orientation
                  <select
                    value={orientation}
                    onChange={(e) => { setDirty(true); setOrientation(e.target.value as CertOrientation); }}
                    className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] font-normal"
                  >
                    <option value="landscape">Landscape</option>
                    <option value="portrait">Portrait</option>
                  </select>
                </label>
              </div>
              <label className="block text-[12.5px] font-semibold text-ink-2">
                Version change note (optional)
                <input
                  type="text"
                  value={changeNote}
                  maxLength={300}
                  onChange={(e) => { setDirty(true); setChangeNote(e.target.value); }}
                  placeholder="e.g. Updated border for 2026"
                  className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-normal"
                />
              </label>
              <form onSubmit={onReplaceBackground} className="flex flex-wrap items-end gap-2 border-t border-[var(--color-line-soft)] pt-3">
                <label className="min-w-0 flex-1 text-[12.5px] font-semibold text-ink-2">
                  Replace background image (PNG or JPEG, up to {CERT_BG_MAX_LABEL})
                  <input
                    name="background"
                    type="file"
                    required
                    accept={CERT_IMAGE_ACCEPT}
                    className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2 py-1.5 text-[12.5px] font-normal"
                  />
                </label>
                <button
                  type="submit"
                  disabled={pending}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3 text-[13px] font-semibold text-[var(--color-pine)] hover:bg-wash disabled:opacity-60"
                >
                  <ImagePlus size={14} aria-hidden="true" />
                  Replace background
                </button>
              </form>
            </div>
          </details>
        </div>

        {/* Right inspector */}
        <aside className="min-w-0 space-y-4">
          {/* Add layers */}
          <section className="rounded-lg border border-[var(--color-line)] bg-white p-3.5 space-y-3">
            <h2 className="font-display text-[15px] font-semibold">Add layers</h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={addFixedField}
                className="inline-flex min-h-9 items-center gap-1 rounded-md border border-[var(--color-line)] bg-sheet px-2.5 text-[12.5px] font-semibold hover:bg-wash"
              >
                <Plus size={13} aria-hidden="true" />Fixed text
              </button>
            </div>
            <div className="flex gap-1.5">
              <select
                value={addStandardKey}
                onChange={(e) => setAddStandardKey(e.target.value as CertStandardKey)}
                aria-label="Standard field to add"
                className="min-h-9 min-w-0 flex-1 rounded-md border border-[var(--color-line)] bg-white px-2 text-[12.5px]"
              >
                {CERT_STANDARD_KEYS.map((k) => <option key={k} value={k}>{CERT_STANDARD_FIELDS[k].label}</option>)}
              </select>
              <button
                type="button"
                onClick={addStandardField}
                className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md border border-[var(--color-pine)] bg-white px-2.5 text-[12.5px] font-semibold text-[var(--color-pine)] hover:bg-wash"
              >
                <Plus size={13} aria-hidden="true" />Add
              </button>
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                maxLength={60}
                placeholder="Custom field (e.g. Role, Hours)"
                aria-label="Custom field label"
                className="min-h-9 min-w-0 flex-1 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[12.5px]"
              />
              <button
                type="button"
                onClick={addCustomField}
                className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md border border-[var(--color-pine)] bg-white px-2.5 text-[12.5px] font-semibold text-[var(--color-pine)] hover:bg-wash"
              >
                <Plus size={13} aria-hidden="true" />Custom
              </button>
            </div>
            {signatures.length > 0 ? (
              <div className="flex gap-1.5">
                <select
                  value={addSigId}
                  onChange={(e) => setAddSigId(e.target.value)}
                  aria-label="Signature image to add"
                  className="min-h-9 min-w-0 flex-1 rounded-md border border-[var(--color-line)] bg-white px-2 text-[12.5px]"
                >
                  {signatures.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
                <button
                  type="button"
                  onClick={addSignatureOverlay}
                  className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md border border-[var(--color-gold)] bg-gold-tint px-2.5 text-[12.5px] font-semibold text-gold-text"
                >
                  <Plus size={13} aria-hidden="true" />Signature
                </button>
              </div>
            ) : (
              <p className="text-[12px] text-muted">Upload PNG/JPEG signatures in the Signatures &amp; seals tab to place them here.</p>
            )}
          </section>

          {/* Selected field / overlay inspector */}
          <section className="rounded-lg border border-[var(--color-line)] bg-white p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-[15px] font-semibold">
                {selectedField ? selectedField.label : selectedOverlay ? `Signature: ${selectedOverlay.label}` : "Select a layer"}
              </h2>
              {selectedField || selectedOverlay ? (
                <button
                  type="button"
                  onClick={removeSelected}
                  className="inline-flex min-h-8 items-center gap-1 rounded-md border border-[var(--color-clay)]/40 bg-clay-tint px-2 text-[12px] font-semibold text-[var(--color-clay)]"
                >
                  <Trash2 size={12} aria-hidden="true" />Remove
                </button>
              ) : null}
            </div>

            {selectedField ? (
              <div className="space-y-2.5 text-[12.5px]">
                <p className="text-muted">
                  Kind: <strong>{selectedField.kind}</strong>
                  {selectedField.key ? <> · key <span className="font-mono">{selectedField.key}</span></> : null}
                </p>

                {selectedField.kind === "fixed" ? (
                  <label className="block font-semibold text-ink-2">
                    Fixed text (English or Bangla)
                    <textarea
                      rows={2}
                      value={selectedField.text}
                      maxLength={300}
                      onChange={(e) => updateField(selectedField.id, { text: e.target.value })}
                      className="mt-1 block w-full rounded-md border border-[var(--color-line)] px-2.5 py-1.5 text-[13px] font-normal"
                    />
                  </label>
                ) : (
                  <label className="block font-semibold text-ink-2">
                    Field label
                    <input
                      type="text"
                      value={selectedField.label}
                      maxLength={60}
                      onChange={(e) => updateField(selectedField.id, { label: e.target.value })}
                      className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] px-2.5 text-[13px] font-normal"
                    />
                  </label>
                )}

                {selectedField.kind === "standard" && selectedField.key === "issue_date" ? (
                  <label className="block font-semibold text-ink-2">
                    Date format
                    <select
                      value={selectedField.dateFormat ?? "long_en"}
                      onChange={(e) => updateField(selectedField.id, { dateFormat: e.target.value as CertDateFormat })}
                      className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px] font-normal"
                    >
                      {CERT_DATE_FORMATS.map((fmt) => <option key={fmt} value={fmt}>{CERT_DATE_FORMAT_LABELS[fmt]}</option>)}
                    </select>
                  </label>
                ) : null}

                {selectedField.kind === "custom" ? (
                  <label className="block font-semibold text-ink-2">
                    Default value (optional)
                    <input
                      type="text"
                      value={selectedField.text}
                      maxLength={200}
                      onChange={(e) => updateField(selectedField.id, { text: e.target.value })}
                      className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] px-2.5 text-[13px] font-normal"
                    />
                  </label>
                ) : null}

                {selectedField.kind !== "fixed" && selectedField.key !== "serial_number" ? (
                  <label className="flex items-center gap-2 font-semibold text-ink-2">
                    <input
                      type="checkbox"
                      checked={selectedField.required}
                      disabled={selectedField.key === "recipient_name"}
                      onChange={(e) => updateField(selectedField.id, { required: e.target.checked })}
                    />
                    Required when issuing
                  </label>
                ) : null}

                <label className="block font-semibold text-ink-2">
                  Font family
                  <select
                    value={selectedField.fontFamily}
                    onChange={(e) => updateField(selectedField.id, { fontFamily: e.target.value as CertFontId })}
                    className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px] font-normal"
                  >
                    {CERT_FONT_IDS.map((fid) => <option key={fid} value={fid}>{CERT_FONTS[fid].label}</option>)}
                  </select>
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="block font-semibold text-ink-2">
                    Size (pt)
                    <input
                      type="number"
                      min={6}
                      max={72}
                      step={0.5}
                      value={selectedField.fontSizePt}
                      onChange={(e) => updateField(selectedField.id, { fontSizePt: clamp(Number(e.target.value) || 12, 6, 72) })}
                      className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] px-2 font-mono text-[13px]"
                    />
                  </label>
                  <label className="block font-semibold text-ink-2">
                    Weight
                    <select
                      value={selectedField.fontWeight}
                      onChange={(e) => updateField(selectedField.id, { fontWeight: Number(e.target.value) as CertWeight })}
                      className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px] font-normal"
                    >
                      {CERT_WEIGHTS.map((w) => <option key={w} value={w}>{w === 400 ? "Regular (400)" : w === 600 ? "Semi-bold (600)" : "Bold (700)"}</option>)}
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="block font-semibold text-ink-2">
                    Align
                    <select
                      value={selectedField.align}
                      onChange={(e) => updateField(selectedField.id, { align: e.target.value as CertAlign })}
                      className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 text-[13px] font-normal"
                    >
                      {CERT_ALIGNS.map((a) => <option key={a} value={a}>{a[0].toUpperCase() + a.slice(1)}</option>)}
                    </select>
                  </label>
                  <label className="block font-semibold text-ink-2">
                    Line height
                    <input
                      type="number"
                      min={1}
                      max={1.8}
                      step={0.05}
                      value={selectedField.lineHeight}
                      onChange={(e) => updateField(selectedField.id, { lineHeight: clamp(Number(e.target.value) || 1.25, 1, 1.8) })}
                      className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] px-2 font-mono text-[13px]"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-1.5 font-semibold text-ink-2">
                    <input type="checkbox" checked={selectedField.italic} onChange={(e) => updateField(selectedField.id, { italic: e.target.checked })} />
                    Italic
                  </label>
                  <label className="flex items-center gap-1.5 font-semibold text-ink-2">
                    <input type="checkbox" checked={selectedField.uppercase} onChange={(e) => updateField(selectedField.id, { uppercase: e.target.checked })} />
                    Uppercase
                  </label>
                </div>

                <div>
                  <label className="block font-semibold text-ink-2">
                    Color
                    <div className="mt-1 flex items-center gap-2">
                      <input
                        type="color"
                        value={selectedField.color}
                        onChange={(e) => updateField(selectedField.id, { color: e.target.value })}
                        aria-label="Color picker"
                        className="h-9 w-11 cursor-pointer rounded border border-[var(--color-line)] bg-white p-0.5"
                      />
                      <input
                        type="text"
                        value={selectedField.color}
                        onChange={(e) => {
                          const v = e.target.value.trim();
                          if (/^#[0-9a-fA-F]{6}$/.test(v)) updateField(selectedField.id, { color: v.toLowerCase() });
                        }}
                        aria-label="Hex color"
                        className="min-h-9 w-28 rounded-md border border-[var(--color-line)] px-2 font-mono text-[13px]"
                      />
                      <div className="flex items-center gap-1">
                        {CERT_COLOR_SWATCHES.map((sw) => (
                          <button
                            key={sw.hex}
                            type="button"
                            title={sw.label}
                            aria-label={`Set color ${sw.label}`}
                            onClick={() => updateField(selectedField.id, { color: sw.hex })}
                            className="h-6 w-6 rounded-full border border-[var(--color-line)]"
                            style={{ backgroundColor: sw.hex }}
                          />
                        ))}
                      </div>
                    </div>
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <label className="block font-semibold text-ink-2">
                    X (%)
                    <input type="number" min={0} max={95} step={0.5} value={selectedField.x}
                      onChange={(e) => updateField(selectedField.id, { x: Number(e.target.value) || 0 })}
                      className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] px-2 font-mono text-[12.5px]" />
                  </label>
                  <label className="block font-semibold text-ink-2">
                    Y (%)
                    <input type="number" min={0} max={95} step={0.5} value={selectedField.y}
                      onChange={(e) => updateField(selectedField.id, { y: Number(e.target.value) || 0 })}
                      className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] px-2 font-mono text-[12.5px]" />
                  </label>
                  <label className="block font-semibold text-ink-2">
                    Width (%)
                    <input type="number" min={5} max={100} step={0.5} value={selectedField.width}
                      onChange={(e) => updateField(selectedField.id, { width: Number(e.target.value) || 20 })}
                      className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] px-2 font-mono text-[12.5px]" />
                  </label>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-1">
                  <button type="button" onClick={() => nudgeSelected(-1, 0)} className="min-h-8 rounded border border-[var(--color-line)] px-2.5 text-[12px] font-semibold">← Left</button>
                  <button type="button" onClick={() => nudgeSelected(0, -1)} className="min-h-8 rounded border border-[var(--color-line)] px-2.5 text-[12px] font-semibold">↑ Up</button>
                  <button type="button" onClick={() => nudgeSelected(0, 1)} className="min-h-8 rounded border border-[var(--color-line)] px-2.5 text-[12px] font-semibold">↓ Down</button>
                  <button type="button" onClick={() => nudgeSelected(1, 0)} className="min-h-8 rounded border border-[var(--color-line)] px-2.5 text-[12px] font-semibold">→ Right</button>
                  <button
                    type="button"
                    onClick={() => updateField(selectedField.id, { x: round2((100 - selectedField.width) / 2) })}
                    className="min-h-8 rounded border border-[var(--color-pine)]/40 px-2.5 text-[12px] font-semibold text-[var(--color-pine)]"
                  >
                    Center H
                  </button>
                </div>
              </div>
            ) : selectedOverlay ? (
              <div className="space-y-2.5 text-[12.5px]">
                <p className="text-muted">Aspect ratio is locked automatically so the signature never stretches.</p>
                <div className="grid grid-cols-3 gap-2">
                  <label className="block font-semibold text-ink-2">
                    X (%)
                    <input type="number" min={0} max={95} step={0.5} value={selectedOverlay.x}
                      onChange={(e) => updateOverlay(selectedOverlay.id, { x: Number(e.target.value) || 0 })}
                      className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] px-2 font-mono text-[12.5px]" />
                  </label>
                  <label className="block font-semibold text-ink-2">
                    Y (%)
                    <input type="number" min={0} max={95} step={0.5} value={selectedOverlay.y}
                      onChange={(e) => updateOverlay(selectedOverlay.id, { y: Number(e.target.value) || 0 })}
                      className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] px-2 font-mono text-[12.5px]" />
                  </label>
                  <label className="block font-semibold text-ink-2">
                    Width (%)
                    <input type="number" min={3} max={50} step={0.5} value={selectedOverlay.width}
                      onChange={(e) => updateOverlay(selectedOverlay.id, { width: Number(e.target.value) || 15 })}
                      className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] px-2 font-mono text-[12.5px]" />
                  </label>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <button type="button" onClick={() => nudgeSelected(-1, 0)} className="min-h-8 rounded border border-[var(--color-line)] px-2.5 text-[12px] font-semibold">← Left</button>
                  <button type="button" onClick={() => nudgeSelected(0, -1)} className="min-h-8 rounded border border-[var(--color-line)] px-2.5 text-[12px] font-semibold">↑ Up</button>
                  <button type="button" onClick={() => nudgeSelected(0, 1)} className="min-h-8 rounded border border-[var(--color-line)] px-2.5 text-[12px] font-semibold">↓ Down</button>
                  <button type="button" onClick={() => nudgeSelected(1, 0)} className="min-h-8 rounded border border-[var(--color-line)] px-2.5 text-[12px] font-semibold">→ Right</button>
                </div>
              </div>
            ) : (
              <p className="text-[13px] text-muted">Choose a field or signature from the canvas or the layer list below.</p>
            )}
          </section>

          {/* Layer list */}
          <section className="overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
            <h2 className="border-b border-[var(--color-line)] bg-sheet px-3.5 py-2 text-[12px] font-bold uppercase tracking-[0.06em] text-muted">
              Layers ({layout.fields.length} text · {layout.overlays.length} signatures)
            </h2>
            <ul className="divide-y divide-[var(--color-line-soft)]">
              {layout.fields.map((f) => (
                <li key={f.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(f.id)}
                    className={`flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[13px] ${
                      selectedId === f.id ? "bg-pine-tint font-semibold text-[var(--color-pine)]" : "hover:bg-wash"
                    }`}
                  >
                    <span className="truncate">{f.kind === "fixed" ? `Fixed: ${f.text}` : f.label}</span>
                    <Badge tone={f.required ? "pine" : "neutral"}>{f.kind === "fixed" ? "Fixed" : f.required ? "Required" : "Data"}</Badge>
                  </button>
                </li>
              ))}
              {layout.overlays.map((o) => (
                <li key={o.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(o.id)}
                    className={`flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[13px] ${
                      selectedId === o.id ? "bg-pine-tint font-semibold text-[var(--color-pine)]" : "hover:bg-wash"
                    }`}
                  >
                    <span className="truncate">{o.label}</span>
                    <Badge tone="gold">Signature</Badge>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
