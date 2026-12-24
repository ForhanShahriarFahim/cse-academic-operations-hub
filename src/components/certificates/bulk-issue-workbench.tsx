"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Upload,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui";
import { useConfirm } from "@/components/confirm-dialog";
import { CertificateCanvas } from "./certificate-canvas";
import type { IssueTemplateOption } from "./issue-form";
import {
  commitBulkCertificatesAction,
  inspectCertificateSpreadsheetAction,
  loadPortalBatchRecipientsAction,
  loadPortalCourseRecipientsAction,
  parseCertificateSpreadsheetAction,
  previewBulkCertificatesAction,
} from "@/lib/certificate-bulk-actions";
import { issueFieldDefault, pageGeometry } from "@/lib/certificates";
import {
  bulkMappableFields,
  bulkUploadSizeRefusal,
  CERT_BULK_MAX_ROWS,
  type BulkEvaluationSummary,
  type BulkRecipientDraft,
  type CertBulkSourceKind,
} from "@/lib/certificates-bulk";
import type { PortalBatchOption, PortalCourseGroupOption } from "@/lib/certificate-store";

function columnLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function BulkIssueWorkbench({
  templates,
  terms,
  defaultTermId,
  defaultToday,
  initialTemplateId,
  canPickStudents,
  portalBatches,
  portalCourseGroups,
  defaultInstitution,
}: {
  templates: IssueTemplateOption[];
  terms: Array<{ id: number; name: string; status: string }>;
  defaultTermId: number | null;
  defaultToday: string;
  initialTemplateId: number | null;
  canPickStudents: boolean;
  portalBatches: PortalBatchOption[];
  portalCourseGroups: PortalCourseGroupOption[];
  defaultInstitution?: { universityName: string; departmentName: string };
}) {
  const router = useRouter();
  const [ask, confirmDialog] = useConfirm();
  const [pending, startTransition] = useTransition();

  const startTemplate = templates.find((t) => t.id === initialTemplateId) ?? templates[0];
  const [templateId, setTemplateId] = useState<number>(startTemplate?.id ?? 0);
  const selected = templates.find((t) => t.id === templateId) ?? templates[0];

  const [title, setTitle] = useState<string>(startTemplate ? `${startTemplate.name} — ${defaultToday}` : "");
  const [defaultIssueDate, setDefaultIssueDate] = useState<string>(defaultToday);
  const [termId, setTermId] = useState<string>(defaultTermId ? String(defaultTermId) : "");

  // Source mode: portal batch, portal course, or spreadsheet (csv/xlsx)
  const [sourceMode, setSourceMode] = useState<"batch" | "course" | "spreadsheet">(canPickStudents ? "batch" : "spreadsheet");
  const [sourceKind, setSourceKind] = useState<CertBulkSourceKind>(canPickStudents ? "batch" : "csv");
  const [selectedBatchId, setSelectedBatchId] = useState<string>(() => {
    const first = portalBatches.find((b) => b.activeStudentCount > 0) ?? portalBatches[0];
    return first ? String(first.id) : "";
  });
  const [courseTermId, setCourseTermId] = useState<string>(defaultTermId ? String(defaultTermId) : (terms[0] ? String(terms[0].id) : ""));

  const groupsForTerm = useMemo(
    () => portalCourseGroups.filter((g) => String(g.termId) === courseTermId),
    [portalCourseGroups, courseTermId],
  );
  const [selectedGroupId, setSelectedGroupId] = useState<string>(() => {
    const tId = defaultTermId ? String(defaultTermId) : String(terms[0]?.id ?? "");
    const inTerm = portalCourseGroups.filter((g) => String(g.termId) === tId);
    const first = inTerm.find((g) => g.activeStudentCount > 0) ?? inTerm[0];
    return first ? String(first.teachingGroupId) : "";
  });

  // Spreadsheet upload state
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [sheetChoices, setSheetChoices] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedSheetId, setSelectedSheetId] = useState<string>("");
  const [headings, setHeadings] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Array<string | null>>([]);
  const [sheetFormat, setSheetFormat] = useState<"csv" | "xlsx">("csv");

  // Shared run-wide defaults
  const targetFields = useMemo(
    () => (selected ? bulkMappableFields(selected.version.layout) : []),
    [selected],
  );
  const sharedFields = useMemo(
    () => targetFields.filter((f) => f.allowSharedDefault),
    [targetFields],
  );
  const [sharedDefaults, setSharedDefaults] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    if (startTemplate) {
      for (const f of bulkMappableFields(startTemplate.version.layout)) {
        if (f.allowSharedDefault) init[f.key] = issueFieldDefault(f, defaultInstitution);
      }
      const activeTerm = terms.find((t) => t.id === defaultTermId);
      if (activeTerm && init.term === "") init.term = activeTerm.name;
    }
    return init;
  });

  // Loaded recipient drafts + server-evaluated preview + single-use review token
  const [drafts, setDrafts] = useState<BulkRecipientDraft[]>([]);
  const [summary, setSummary] = useState<BulkEvaluationSummary | null>(null);
  const [reviewToken, setReviewToken] = useState<string | null>(null);
  const [previewDirty, setPreviewDirty] = useState<boolean>(false);
  const [previewRowKey, setPreviewRowKey] = useState<string | null>(null);
  const [editingRowKey, setEditingRowKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const geom = selected ? pageGeometry(selected.version.pageSize, selected.version.orientation) : null;

  function clearPreviewState() {
    setSummary(null);
    setReviewToken(null);
    setPreviewDirty(false);
    setPreviewRowKey(null);
    setEditingRowKey(null);
  }

  function onTemplateChange(nextId: number) {
    setTemplateId(nextId);
    const tpl = templates.find((t) => t.id === nextId);
    if (!tpl) return;
    setTitle(`${tpl.name} — ${defaultIssueDate}`);
    const nextShared: Record<string, string> = {};
    for (const f of bulkMappableFields(tpl.version.layout)) {
      if (f.allowSharedDefault) nextShared[f.key] = issueFieldDefault(f, defaultInstitution);
    }
    const t = terms.find((x) => String(x.id) === termId);
    if (t && nextShared.term === "") nextShared.term = t.name;
    setSharedDefaults(nextShared);
    setDrafts([]);
    setHeadings([]);
    setMapping([]);
    setSheetChoices([]);
    setSelectedSheetId("");
    setUploadedFile(null);
    clearPreviewState();
    setFeedback(null);
  }

  function onSourceModeChange(next: "batch" | "course" | "spreadsheet") {
    setSourceMode(next);
    setSourceKind(next === "spreadsheet" ? sheetFormat : next);
    setDrafts([]);
    clearPreviewState();
    setFeedback(null);
  }

  function onCourseTermChange(nextTerm: string) {
    setCourseTermId(nextTerm);
    setTermId(nextTerm);
    const first = portalCourseGroups.find((g) => String(g.termId) === nextTerm);
    setSelectedGroupId(first ? String(first.teachingGroupId) : "");
    const t = terms.find((x) => String(x.id) === nextTerm);
    if (t) setSharedDefaults((prev) => ({ ...prev, term: t.name }));
    setDrafts([]);
    clearPreviewState();
  }

  /**
   * The recipients on screen belong to the batch or course they were loaded from; another choice starts again.
   * The source controls are off while an answer is on its way, so it cannot land under another choice.
   */
  function onRecipientSourceChange(select: (value: string) => void, value: string) {
    select(value);
    setDrafts([]);
    clearPreviewState();
  }

  function runServerPreview(
    nextDrafts: BulkRecipientDraft[],
    overrideKind?: CertBulkSourceKind,
    overrideTitle?: string,
    overrideTermId?: string,
    overrideBatchId?: string,
    overrideGroupId?: string,
    overrideShared?: Record<string, string>,
  ) {
    if (!selected || !nextDrafts.length) return;
    const effectiveKind = overrideKind ?? sourceKind;
    const effectiveTitle = (overrideTitle ?? title).trim() || `${selected.name} — ${defaultIssueDate}`;
    const effectiveTerm = overrideTermId ?? (effectiveKind === "course" ? courseTermId : termId);
    const effectiveBatch = overrideBatchId ?? selectedBatchId;
    const effectiveGroup = overrideGroupId ?? selectedGroupId;
    const effectiveShared = overrideShared ?? sharedDefaults;

    startTransition(async () => {
      const res = await previewBulkCertificatesAction({
        templateId: selected.id,
        expectedVersionId: selected.version.id,
        title: effectiveTitle,
        sourceKind: effectiveKind,
        sourceBatchId: effectiveKind === "batch" && effectiveBatch ? Number(effectiveBatch) : null,
        sourceTeachingGroupId: effectiveKind === "course" && effectiveGroup ? Number(effectiveGroup) : null,
        termId: effectiveTerm ? Number(effectiveTerm) : null,
        defaultIssueDate,
        sharedDefaults: effectiveShared,
        drafts: nextDrafts,
      });
      setFeedback({ ok: res.ok, message: res.message });
      if (res.summary) {
        setSummary(res.summary);
        setReviewToken(res.reviewToken ?? null);
        setPreviewDirty(false);
        const firstReady = res.summary.rows.find((r) => r.included && r.resolved) ?? res.summary.rows[0] ?? null;
        setPreviewRowKey((prev) =>
          prev && res.summary!.rows.some((r) => r.key === prev && r.resolved) ? prev : (firstReady?.key ?? null),
        );
      } else {
        setReviewToken(null);
      }
    });
  }

  function onLoadBatch() {
    if (!selected || !selectedBatchId) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await loadPortalBatchRecipientsAction({ batchId: Number(selectedBatchId) });
      if (!res.ok || !res.drafts) {
        setFeedback({ ok: false, message: res.message });
        return;
      }
      const nextTitle = `${selected.name} — ${res.batchLabel ?? "Batch"}`;
      setTitle(nextTitle);
      setSourceKind("batch");
      setDrafts(res.drafts);
      runServerPreview(res.drafts, "batch", nextTitle, termId, selectedBatchId);
    });
  }

  function onLoadCourse() {
    if (!selected || !courseTermId || !selectedGroupId) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await loadPortalCourseRecipientsAction({
        termId: Number(courseTermId),
        teachingGroupId: Number(selectedGroupId),
      });
      if (!res.ok || !res.drafts) {
        setFeedback({ ok: false, message: res.message });
        return;
      }
      const nextTitle = `${selected.name} — ${res.courseLabel ?? "Course"}`.slice(0, 160);
      setTitle(nextTitle);
      setTermId(courseTermId);
      setSourceKind("course");
      setDrafts(res.drafts);
      const nextShared = { ...sharedDefaults, ...(res.termName ? { term: res.termName } : {}) };
      setSharedDefaults(nextShared);
      runServerPreview(res.drafts, "course", nextTitle, courseTermId, undefined, selectedGroupId, nextShared);
    });
  }

  function inspectFile(file: File, worksheet?: string) {
    if (!selected) return;
    setFeedback(null);
    const fd = new FormData();
    fd.set("templateId", String(selected.id));
    fd.set("file", file);
    if (worksheet) fd.set("worksheet", worksheet);

    startTransition(async () => {
      const res = await inspectCertificateSpreadsheetAction(fd);
      setFeedback({ ok: res.ok, message: res.message });
      if (!res.ok) {
        setHeadings([]);
        setMapping([]);
        setSheetChoices([]);
        setSelectedSheetId("");
        setDrafts([]);
        clearPreviewState();
        return;
      }
      const fmt = res.format ?? "csv";
      setSheetFormat(fmt);
      setSourceKind(fmt);
      setSheetChoices(res.choices ?? []);
      setSelectedSheetId(res.selectedSheetId ?? "");
      setHeadings(res.headings ?? []);
      setMapping(res.suggestedMapping ?? []);
      setDrafts([]);
      clearPreviewState();
    });
  }

  function onFilePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    const tooLarge = file ? bulkUploadSizeRefusal(file) : null;
    setUploadedFile(tooLarge ? null : file);
    if (tooLarge) setFeedback({ ok: false, message: tooLarge });
    if (!file || tooLarge) {
      setHeadings([]);
      setMapping([]);
      setSheetChoices([]);
      setSelectedSheetId("");
      setDrafts([]);
      clearPreviewState();
      return;
    }
    inspectFile(file);
  }

  function onWorksheetChange(nextSheetId: string) {
    setSelectedSheetId(nextSheetId);
    if (uploadedFile && nextSheetId) inspectFile(uploadedFile, nextSheetId);
  }

  function onMapAndPreviewSpreadsheet() {
    if (!selected || !uploadedFile) return;
    setFeedback(null);
    const fd = new FormData();
    fd.set("templateId", String(selected.id));
    fd.set("file", uploadedFile);
    if (selectedSheetId) fd.set("worksheet", selectedSheetId);
    fd.set("mapping", JSON.stringify(mapping));

    startTransition(async () => {
      const res = await parseCertificateSpreadsheetAction(fd);
      if (!res.ok || !res.drafts) {
        setFeedback({ ok: false, message: res.message });
        return;
      }
      const fmt = res.format ?? sheetFormat;
      setSourceKind(fmt);
      setDrafts(res.drafts);
      runServerPreview(res.drafts, fmt);
    });
  }

  function updateDraft(key: string, patch: Partial<BulkRecipientDraft>) {
    setDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...patch } : d)));
    setReviewToken(null);
    setPreviewDirty(true);
  }

  function updateDraftValue(key: string, fieldKey: string, value: string) {
    setDrafts((prev) =>
      prev.map((d) => (d.key === key ? { ...d, values: { ...d.values, [fieldKey]: value } } : d)),
    );
    setReviewToken(null);
    setPreviewDirty(true);
  }

  function setAllIncluded(included: boolean) {
    setDrafts((prev) => prev.map((d) => ({ ...d, included })));
    setReviewToken(null);
    setPreviewDirty(true);
  }

  async function onCommitRun() {
    if (!selected || !summary || !summary.canCommit || !reviewToken || previewDirty) return;
    const yes = await ask({
      title: `Issue ${summary.ready} ${summary.ready === 1 ? "certificate" : "certificates"}?`,
      body: (
        <div className="space-y-2">
          <p>
            This will atomically issue <strong>{summary.ready}</strong> {summary.ready === 1 ? "certificate" : "certificates"} using{" "}
            <strong>{selected.name}</strong> (<span className="font-mono">v{selected.version.versionNumber}</span>) and allocate{" "}
            {summary.ready} sequential serial {summary.ready === 1 ? "number" : "numbers"}.
          </p>
          {summary.warnings > 0 ? (
            <p className="text-gold-text">
              Note: {summary.warnings} included {summary.warnings === 1 ? "row has" : "rows have"} a duplicate warning.
            </p>
          ) : null}
          <p>Issued certificates cannot be edited later (mistakes must be voided and reissued).</p>
        </div>
      ),
      confirmLabel: `Issue ${summary.ready} ${summary.ready === 1 ? "certificate" : "certificates"}`,
    });
    if (!yes) return;

    setFeedback(null);
    startTransition(async () => {
      const effectiveTerm = sourceKind === "course" ? courseTermId : termId;
      const res = await commitBulkCertificatesAction({
        templateId: selected.id,
        expectedVersionId: selected.version.id,
        title: title.trim(),
        sourceKind,
        sourceBatchId: sourceKind === "batch" && selectedBatchId ? Number(selectedBatchId) : null,
        sourceTeachingGroupId: sourceKind === "course" && selectedGroupId ? Number(selectedGroupId) : null,
        termId: effectiveTerm ? Number(effectiveTerm) : null,
        defaultIssueDate,
        sharedDefaults,
        drafts,
        reviewToken,
      });
      if (!res.ok || !res.runId) {
        setFeedback({ ok: false, message: res.message });
        // The review is used up or out of date: offer the refresh that the message asks for.
        setReviewToken(null);
        setPreviewDirty(true);
        return;
      }
      router.push(`/certificates/bulk/${res.runId}?justIssued=1`);
      router.refresh();
    });
  }

  const previewableRows = useMemo(
    () => (summary ? summary.rows.filter((r) => r.resolved !== null) : []),
    [summary],
  );
  const activePreviewIdx = previewableRows.findIndex((r) => r.key === previewRowKey);
  const activePreviewRow = activePreviewIdx >= 0 ? previewableRows[activePreviewIdx] : previewableRows[0] ?? null;

  if (!selected || !geom) return null;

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

      {/* Step 1: Template, run metadata & recipient source */}
      <section aria-labelledby="bulk-step1-heading" className="rounded-lg border border-[var(--color-line)] bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-line-soft)] pb-3">
          <div>
            <h2 id="bulk-step1-heading" className="font-display text-[17px] font-semibold">
              1. Template, run details &amp; recipient source
            </h2>
            <p className="text-[12.5px] text-muted">
              Up to {CERT_BULK_MAX_ROWS} recipients per run · Serials are allocated atomically on confirm.
            </p>
          </div>
          <Badge tone="pine">
            v{selected.version.versionNumber} Active · {geom.label}
          </Badge>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-[12.5px] font-semibold text-ink-2">
            Certificate template *
            <select
              value={selected.id}
              disabled={pending}
              onChange={(e) => onTemplateChange(Number(e.target.value))}
              className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] font-normal"
            >
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.serialPrefix} · v{t.version.versionNumber})
                </option>
              ))}
            </select>
          </label>

          <label className="block text-[12.5px] font-semibold text-ink-2 lg:col-span-2">
            Bulk run title *
            <input
              type="text"
              required
              minLength={2}
              maxLength={160}
              value={title}
              onChange={(e) => { setTitle(e.target.value); setReviewToken(null); if (summary) setPreviewDirty(true); }}
              placeholder="e.g. IoT Workshop 2026 — HSC-22B"
              className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-normal"
            />
          </label>

          <label className="block text-[12.5px] font-semibold text-ink-2">
            Default issue date *
            <input
              type="date"
              required
              value={defaultIssueDate}
              onChange={(e) => { setDefaultIssueDate(e.target.value); setReviewToken(null); if (summary) setPreviewDirty(true); }}
              className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 font-mono text-[13px]"
            />
          </label>
        </div>

        {/* Source mode switcher */}
        <div className="space-y-3 border-t border-[var(--color-line-soft)] pt-3">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Recipient source">
            {canPickStudents ? (
              <>
                <button
                  type="button"
                  aria-pressed={sourceMode === "batch"}
                  disabled={pending}
                  onClick={() => onSourceModeChange("batch")}
                  className={`inline-flex min-h-10 items-center gap-1.5 rounded-md border px-3.5 text-[13px] font-semibold ${
                    sourceMode === "batch"
                      ? "border-[var(--color-pine)] bg-pine-tint text-[var(--color-pine)]"
                      : "border-[var(--color-line)] bg-white text-ink-2 hover:bg-wash"
                  }`}
                >
                  <Users size={14} aria-hidden="true" />
                  Portal batch
                </button>
                <button
                  type="button"
                  aria-pressed={sourceMode === "course"}
                  disabled={pending}
                  onClick={() => onSourceModeChange("course")}
                  className={`inline-flex min-h-10 items-center gap-1.5 rounded-md border px-3.5 text-[13px] font-semibold ${
                    sourceMode === "course"
                      ? "border-[var(--color-pine)] bg-pine-tint text-[var(--color-pine)]"
                      : "border-[var(--color-line)] bg-white text-ink-2 hover:bg-wash"
                  }`}
                >
                  <Users size={14} aria-hidden="true" />
                  Portal course
                </button>
              </>
            ) : null}
            <button
              type="button"
              aria-pressed={sourceMode === "spreadsheet"}
              disabled={pending}
              onClick={() => onSourceModeChange("spreadsheet")}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-md border px-3.5 text-[13px] font-semibold ${
                sourceMode === "spreadsheet"
                  ? "border-[var(--color-pine)] bg-pine-tint text-[var(--color-pine)]"
                  : "border-[var(--color-line)] bg-white text-ink-2 hover:bg-wash"
              }`}
            >
              <FileSpreadsheet size={14} aria-hidden="true" />
              Upload CSV / Excel (.xlsx)
            </button>
          </div>

          {!canPickStudents ? (
            <p className="rounded-md border-l-4 border-[var(--color-gold)] bg-gold-tint px-3.5 py-2 text-[12.5px] text-ink-2">
              Loading portal batches or course rosters requires student-directory permission. Upload a UTF-8 CSV or plain Excel (<code>.xlsx</code>) file below; rows are issued verbatim without reading the student directory.
            </p>
          ) : null}

          {/* Portal Batch Panel */}
          {canPickStudents && sourceMode === "batch" ? (
            <div className="grid gap-3 rounded-md border border-[var(--color-line-soft)] bg-sheet p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)_auto] sm:items-end">
              <label className="block text-[12.5px] font-semibold text-ink-2">
                Batch (active or graduated)
                <select
                  value={selectedBatchId}
                  disabled={pending}
                  onChange={(e) => onRecipientSourceChange(setSelectedBatchId, e.target.value)}
                  className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] font-normal"
                >
                  {portalBatches.length === 0 ? <option value="">No active or graduated batches</option> : null}
                  {portalBatches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label} ({b.status}) — {b.activeStudentCount} active {b.activeStudentCount === 1 ? "student" : "students"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-[12.5px] font-semibold text-ink-2">
                Academic term (optional)
                <select
                  value={termId}
                  disabled={pending}
                  onChange={(e) => {
                    setTermId(e.target.value);
                    const t = terms.find((x) => String(x.id) === e.target.value);
                    if (t) setSharedDefaults((prev) => ({ ...prev, term: t.name }));
                    if (summary) { setReviewToken(null); setPreviewDirty(true); }
                  }}
                  className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] font-normal"
                >
                  <option value="">None</option>
                  {terms.map((t) => <option key={t.id} value={t.id}>{t.name}{t.status === "active" ? " (Active)" : ""}</option>)}
                </select>
              </label>
              <button
                type="button"
                disabled={pending || !selectedBatchId}
                onClick={onLoadBatch}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:opacity-60"
              >
                <Users size={14} aria-hidden="true" />
                {pending ? "Loading…" : "Load batch students"}
              </button>
            </div>
          ) : null}

          {/* Portal Course Panel */}
          {canPickStudents && sourceMode === "course" ? (
            <div className="grid gap-3 rounded-md border border-[var(--color-line-soft)] bg-sheet p-3 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)_auto] sm:items-end">
              <label className="block text-[12.5px] font-semibold text-ink-2">
                Academic term
                <select
                  value={courseTermId}
                  disabled={pending}
                  onChange={(e) => onCourseTermChange(e.target.value)}
                  className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] font-normal"
                >
                  {terms.map((t) => <option key={t.id} value={t.id}>{t.name}{t.status === "active" ? " (Active)" : ""}</option>)}
                </select>
              </label>
              <label className="block text-[12.5px] font-semibold text-ink-2">
                Course teaching group
                <select
                  value={selectedGroupId}
                  disabled={pending}
                  onChange={(e) => onRecipientSourceChange(setSelectedGroupId, e.target.value)}
                  className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] font-normal"
                >
                  {groupsForTerm.length === 0 ? <option value="">No teaching groups in this term</option> : null}
                  {groupsForTerm.map((g) => (
                    <option key={g.teachingGroupId} value={g.teachingGroupId}>
                      {g.courseLabel} ({g.audienceLabel}) — {g.activeStudentCount} enrolled
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={pending || !selectedGroupId}
                onClick={onLoadCourse}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:opacity-60"
              >
                <Users size={14} aria-hidden="true" />
                {pending ? "Loading…" : "Load course roster"}
              </button>
            </div>
          ) : null}

          {/* Spreadsheet Upload & Mapping Panel */}
          {sourceMode === "spreadsheet" ? (
            <div className="space-y-3 rounded-md border border-[var(--color-line-soft)] bg-sheet p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border-l-4 border-[var(--color-pine)] bg-wash px-3.5 py-2 text-[12.5px]">
                <span>
                  <strong>Template-specific samples</strong> for <em>{selected.name} v{selected.version.versionNumber}</em> (text cells, English &amp; Bangla rows):
                </span>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={`/certificates/bulk/sample?templateId=${selected.id}&format=csv`}
                    className="inline-flex min-h-9 items-center gap-1 rounded-md border border-[var(--color-pine)] bg-white px-2.5 text-[12.5px] font-semibold text-[var(--color-pine)] hover:bg-wash"
                  >
                    <Download size={13} aria-hidden="true" />
                    Sample CSV (UTF-8)
                  </a>
                  <a
                    href={`/certificates/bulk/sample?templateId=${selected.id}&format=xlsx`}
                    className="inline-flex min-h-9 items-center gap-1 rounded-md border border-[var(--color-pine)] bg-white px-2.5 text-[12.5px] font-semibold text-[var(--color-pine)] hover:bg-wash"
                  >
                    <Download size={13} aria-hidden="true" />
                    Sample Excel (.xlsx)
                  </a>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:items-end">
                <label className="block text-[12.5px] font-semibold text-ink-2 lg:col-span-2">
                  Upload UTF-8 CSV or plain Excel (.xlsx) — up to 256 KiB, max {CERT_BULK_MAX_ROWS} rows
                  <input
                    type="file"
                    accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={onFilePicked}
                    className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 py-1.5 text-[13px] font-normal"
                  />
                </label>

                <label className="block text-[12.5px] font-semibold text-ink-2">
                  Academic term (optional)
                  <select
                    value={termId}
                    disabled={pending}
                    onChange={(e) => {
                      setTermId(e.target.value);
                      const t = terms.find((x) => String(x.id) === e.target.value);
                      if (t) setSharedDefaults((prev) => ({ ...prev, term: t.name }));
                      if (summary) { setReviewToken(null); setPreviewDirty(true); }
                    }}
                    className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] font-normal"
                  >
                    <option value="">None</option>
                    {terms.map((t) => <option key={t.id} value={t.id}>{t.name}{t.status === "active" ? " (Active)" : ""}</option>)}
                  </select>
                </label>
              </div>

              {sheetChoices.length > 1 ? (
                <div className="space-y-1">
                  <label className="block text-[12.5px] font-semibold text-ink-2">
                    Visible worksheet
                    <select
                      value={selectedSheetId}
                      onChange={(e) => onWorksheetChange(e.target.value)}
                      className="mt-1 block min-h-10 w-full max-w-md rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[13px] font-normal"
                    >
                      <option value="">Choose a visible worksheet…</option>
                      {sheetChoices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </label>
                  <p className="text-[12px] text-muted">
                    Nonblank rows in the selected worksheet are included even if hidden or filtered in Excel.
                  </p>
                </div>
              ) : null}

              {headings.length > 0 ? (
                <div className="space-y-2.5 rounded-md border border-[var(--color-line)] bg-white p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[13.5px] font-semibold">Map spreadsheet columns to template fields</h3>
                    <span className="text-[12px] text-muted">
                      Map <strong>Recipient name</strong>; other fields can come from columns or shared defaults below.
                    </span>
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {headings.map((heading, idx) => (
                      <label key={idx} className="block text-[12px] font-semibold text-ink-2">
                        <span className="font-mono text-muted">{columnLetter(idx)}</span> — {heading || "(blank heading)"}
                        <select
                          value={mapping[idx] ?? ""}
                          onChange={(e) => {
                            const nextVal = e.target.value || null;
                            setMapping((prev) => prev.map((v, i) => (i === idx ? nextVal : v)));
                          }}
                          className="mt-1 block min-h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 text-[12.5px] font-normal"
                        >
                          <option value="">Ignore column</option>
                          {targetFields.map((tf) => (
                            <option key={tf.key} value={tf.key}>
                              {tf.label}{tf.required ? " *" : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={pending || !mapping.includes("recipient_name")}
                      onClick={onMapAndPreviewSpreadsheet}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:opacity-60"
                    >
                      <Upload size={14} aria-hidden="true" />
                      {pending ? "Building preview…" : "Build preview from file"}
                    </button>
                    {!mapping.includes("recipient_name") ? (
                      <span className="text-[12.5px] text-[var(--color-clay)]">Map one column to Recipient name first.</span>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Shared run-wide defaults */}
          {sharedFields.length > 0 ? (
            <div className="space-y-2 border-t border-[var(--color-line-soft)] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[13.5px] font-semibold">Shared run-wide defaults</h3>
                <span className="text-[12px] text-muted">Applied to every recipient where a per-row value is blank.</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {sharedFields.map((f) => (
                  <label key={f.key} className="block text-[12.5px] font-semibold text-ink-2">
                    {f.label}{f.required ? " *" : ""}
                    <input
                      type="text"
                      maxLength={300}
                      value={sharedDefaults[f.key] ?? ""}
                      onChange={(e) => {
                        setSharedDefaults((prev) => ({ ...prev, [f.key]: e.target.value }));
                        if (summary) { setReviewToken(null); setPreviewDirty(true); }
                      }}
                      placeholder={f.defaultValue || `Optional shared ${f.label.toLowerCase()}`}
                      className="mt-1 block min-h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-[13px] font-normal"
                    />
                  </label>
                ))}
              </div>
              {drafts.length > 0 && previewDirty ? (
                <div>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => runServerPreview(drafts)}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3 text-[12.5px] font-semibold text-[var(--color-pine)] hover:bg-wash disabled:opacity-60"
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                    Refresh preview with updated defaults
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* Step 2 & 3: Preview, duplicate warnings, live certificate canvas & atomic confirm */}
      {summary ? (
        <section aria-labelledby="bulk-step2-heading" className="space-y-4">
          {/* KPI strip */}
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-[var(--color-line)] bg-white px-3.5 py-2.5">
              <div className="font-display text-[22px] font-bold text-[var(--color-pine)] tabular">{summary.ready}</div>
              <div className="text-[12px] text-muted">Ready to issue (included)</div>
            </div>
            <div className="rounded-lg border border-[var(--color-line)] bg-white px-3.5 py-2.5">
              <div className="font-display text-[22px] font-bold text-gold-text tabular">{summary.warnings}</div>
              <div className="text-[12px] text-muted">Duplicate warnings (non-blocking)</div>
            </div>
            <div className="rounded-lg border border-[var(--color-line)] bg-white px-3.5 py-2.5">
              <div className="font-display text-[22px] font-bold text-[var(--color-clay)] tabular">{summary.blockingErrors}</div>
              <div className="text-[12px] text-muted">Blocking errors</div>
            </div>
            <div className="rounded-lg border border-[var(--color-line)] bg-white px-3.5 py-2.5">
              <div className="font-display text-[22px] font-bold text-muted tabular">{summary.excluded}</div>
              <div className="text-[12px] text-muted">Excluded</div>
            </div>
          </div>

          <div className="grid gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(21rem,1fr)] xl:items-start">
            {/* Recipient preview table */}
            <div className="min-w-0 overflow-hidden rounded-lg border border-[var(--color-line)] bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-line-soft)] bg-sheet px-4 py-3">
                <div>
                  <h2 id="bulk-step2-heading" className="font-display text-[17px] font-semibold">
                    2. Recipient preview ({summary.total})
                  </h2>
                  <p className="text-[12px] text-muted">
                    Uncheck rows to exclude or click Edit to adjust per-row fields (never modifies the student directory).
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAllIncluded(true)}
                    className="min-h-8 rounded border border-[var(--color-line)] bg-white px-2.5 text-[12px] font-semibold text-ink-2 hover:bg-wash"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllIncluded(false)}
                    className="min-h-8 rounded border border-[var(--color-line)] bg-white px-2.5 text-[12px] font-semibold text-ink-2 hover:bg-wash"
                  >
                    Clear all
                  </button>
                  {previewDirty ? (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => runServerPreview(drafts)}
                      className="inline-flex min-h-8 items-center gap-1 rounded bg-[var(--color-pine)] px-2.5 text-[12px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:opacity-60"
                    >
                      <RefreshCw size={12} aria-hidden="true" />
                      Refresh preview
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="table-region max-h-[34rem] overflow-auto" tabIndex={0} role="region" aria-label="Bulk recipient preview list">
                <table className="ledger stack">
                  <thead>
                    <tr>
                      <th>Use</th>
                      <th>Row / ID</th>
                      <th>Recipient &amp; values</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.rows.map((row) => {
                      const draft = drafts.find((d) => d.key === row.key);
                      const isViewing = activePreviewRow?.key === row.key;
                      const isEditing = editingRowKey === row.key;
                      return (
                        <tr
                          key={row.key}
                          className={
                            isViewing
                              ? "bg-pine-tint/60"
                              : row.status === "error"
                                ? "bg-clay-tint/40"
                                : !row.included
                                  ? "bg-sheet"
                                  : ""
                          }
                        >
                          <td data-label="Use">
                            <input
                              type="checkbox"
                              aria-label={`Include ${row.recipientName || `row ${row.sourceRow ?? row.key}`}`}
                              checked={draft?.included ?? row.included}
                              onChange={(e) => updateDraft(row.key, { included: e.target.checked })}
                              className="h-4 w-4 accent-[var(--color-pine)]"
                            />
                          </td>
                          <td data-label="Row / ID" className="font-mono text-[12px]">
                            {row.sourceRow ? <span>Row {row.sourceRow}</span> : null}
                            {row.recipientCode ? <span className="block text-muted">{row.recipientCode}</span> : null}
                          </td>
                          <td data-label="Recipient" className="wrap">
                            <strong className="font-semibold">{row.recipientName || "(missing name)"}</strong>
                            {row.resolved ? (
                              <div className="mt-0.5 text-[12px] text-muted">
                                {sharedFields
                                  .map((f) => (row.resolved?.fieldValues[f.key] ? `${f.label}: ${row.resolved.fieldValues[f.key]}` : null))
                                  .filter(Boolean)
                                  .join(" · ") || "Default fields only"}
                              </div>
                            ) : null}
                            {row.errors.map((err, i) => (
                              <p key={i} className="mt-1 text-[12px] font-medium text-[var(--color-clay)]">
                                {err}
                              </p>
                            ))}
                            {row.warnings.map((warn, i) => (
                              <p key={i} className="mt-1 text-[12px] font-medium text-gold-text">
                                {warn}
                              </p>
                            ))}

                            {isEditing && draft ? (
                              <div className="mt-2 space-y-2 rounded-md border border-[var(--color-line)] bg-white p-2.5">
                                {draft.parseError ? <p className="text-[12px] text-ink-2">This row of the file could not be read, so its other cells are missing here. Correct the file and upload it again, or exclude the row.</p> : null}
                                <label className="block text-[11.5px] font-semibold text-ink-2">
                                  Recipient name *
                                  <input
                                    type="text"
                                    maxLength={160}
                                    value={draft.recipientName}
                                    onChange={(e) => updateDraft(row.key, { recipientName: e.target.value })}
                                    className="mt-0.5 block min-h-8 w-full rounded border border-[var(--color-line)] px-2 text-[12.5px] font-normal"
                                  />
                                </label>
                                {sharedFields.map((f) => (
                                  <label key={f.key} className="block text-[11.5px] font-semibold text-ink-2">
                                    {f.label} (row override)
                                    <input
                                      type="text"
                                      maxLength={300}
                                      value={draft.values[f.key] ?? ""}
                                      onChange={(e) => updateDraftValue(row.key, f.key, e.target.value)}
                                      placeholder={sharedDefaults[f.key] || "Uses shared default"}
                                      className="mt-0.5 block min-h-8 w-full rounded border border-[var(--color-line)] px-2 text-[12.5px] font-normal"
                                    />
                                  </label>
                                ))}
                                <button
                                  type="button"
                                  disabled={pending}
                                  onClick={() => { setEditingRowKey(null); runServerPreview(drafts); }}
                                  className="inline-flex min-h-8 items-center rounded bg-[var(--color-pine)] px-2.5 text-[12px] font-semibold text-white"
                                >
                                  Done &amp; refresh
                                </button>
                              </div>
                            ) : null}
                          </td>
                          <td data-label="Status">
                            {row.status === "ready" ? <Badge tone="pine">Ready</Badge> : null}
                            {row.status === "warning" ? <Badge tone="gold">Warning</Badge> : null}
                            {row.status === "error" ? <Badge tone="clay">Error</Badge> : null}
                            {row.status === "excluded" ? <Badge tone="neutral">Excluded</Badge> : null}
                          </td>
                          <td data-label="Actions">
                            <div className="flex flex-wrap gap-1">
                              <button
                                type="button"
                                disabled={!row.resolved}
                                onClick={() => setPreviewRowKey(row.key)}
                                className={`min-h-8 rounded border px-2 text-[12px] font-semibold disabled:opacity-45 ${
                                  isViewing
                                    ? "border-[var(--color-pine)] bg-[var(--color-pine)] text-white"
                                    : "border-[var(--color-pine)] bg-white text-[var(--color-pine)] hover:bg-wash"
                                }`}
                              >
                                {isViewing ? "Viewing" : "Preview"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingRowKey(isEditing ? null : row.key)}
                                className="min-h-8 rounded border border-[var(--color-line)] bg-white px-2 text-[12px] font-semibold text-ink-2 hover:bg-wash"
                              >
                                {isEditing ? "Close" : "Edit"}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Step 3: Commit bar */}
              <div className="space-y-3 border-t border-[var(--color-line)] bg-sheet p-4">
                {summary.blockingErrors > 0 ? (
                  <p className="flex items-start gap-2 rounded-md border-l-4 border-[var(--color-clay)] bg-clay-tint px-3 py-2 text-[12.5px] font-medium text-[var(--color-clay)]">
                    <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>
                      {summary.blockingErrors} included {summary.blockingErrors === 1 ? "row has" : "rows have"} blocking errors. Fix the row, re-upload the spreadsheet, or uncheck failing rows before issuing.
                    </span>
                  </p>
                ) : null}

                {previewDirty ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border-l-4 border-[var(--color-gold)] bg-gold-tint px-3 py-2 text-[12.5px] text-ink-2">
                    <span>Preview edits are pending validation. Refresh preview to verify duplicates and unlock issuing.</span>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => runServerPreview(drafts)}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:opacity-60"
                    >
                      <RefreshCw size={13} aria-hidden="true" />
                      {pending ? "Refreshing…" : "Refresh preview"}
                    </button>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted">
                    <CheckCircle2 size={14} className="text-[var(--color-pine)]" aria-hidden="true" />
                    All-or-nothing atomic commit · Single-use review proof {reviewToken && !previewDirty ? "ready" : "pending"}
                  </span>
                  <button
                    type="button"
                    disabled={pending || previewDirty || !summary.canCommit || !reviewToken}
                    onClick={onCommitRun}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-5 text-[13.5px] font-semibold text-white hover:bg-[var(--color-pine-2)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Award size={15} aria-hidden="true" />
                    {pending
                      ? "Issuing…"
                      : `Issue ${summary.ready} ${summary.ready === 1 ? "certificate" : "certificates"}`}
                  </button>
                </div>
              </div>
            </div>

            {/* Live <CertificateCanvas> preview */}
            <div className="min-w-0 space-y-3 rounded-lg border border-[var(--color-line)] bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-block rounded border border-[var(--color-gold)] bg-gold-tint px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-gold-text">
                  Preview — Not issued
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={activePreviewIdx <= 0}
                    onClick={() => setPreviewRowKey(previewableRows[activePreviewIdx - 1]?.key ?? null)}
                    className="inline-flex min-h-8 items-center gap-0.5 rounded border border-[var(--color-line)] bg-white px-2 text-[12px] font-semibold disabled:opacity-45"
                  >
                    <ChevronLeft size={14} aria-hidden="true" />
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={activePreviewIdx < 0 || activePreviewIdx >= previewableRows.length - 1}
                    onClick={() => setPreviewRowKey(previewableRows[activePreviewIdx + 1]?.key ?? null)}
                    className="inline-flex min-h-8 items-center gap-0.5 rounded border border-[var(--color-line)] bg-white px-2 text-[12px] font-semibold disabled:opacity-45"
                  >
                    Next
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                  {summary.longestNameRowKey ? (
                    <button
                      type="button"
                      onClick={() => setPreviewRowKey(summary.longestNameRowKey)}
                      className="min-h-8 rounded border border-[var(--color-pine)] bg-white px-2.5 text-[12px] font-semibold text-[var(--color-pine)] hover:bg-wash"
                    >
                      Preview longest name
                    </button>
                  ) : null}
                </div>
              </div>

              {activePreviewRow?.resolved ? (
                <>
                  <p className="text-[12.5px] text-muted">
                    Showing <strong>{activePreviewRow.recipientName}</strong>
                    {activePreviewRow.recipientCode ? ` (${activePreviewRow.recipientCode})` : ""} — valid row{" "}
                    {activePreviewIdx + 1} of {previewableRows.length}.
                  </p>
                  <CertificateCanvas
                    pageSize={selected.version.pageSize}
                    orientation={selected.version.orientation}
                    backgroundFileId={selected.version.backgroundFileId}
                    layout={selected.version.layout}
                    values={activePreviewRow.resolved.fieldValues}
                    serialPreview={`${selected.serialPrefix}-${activePreviewRow.resolved.issueYear}-####`}
                  />
                </>
              ) : (
                <p className="rounded-md bg-sheet p-4 text-[13px] text-muted">
                  No valid recipient row is available to preview yet. Fix a row error to see the live certificate preview.
                </p>
              )}

              <p className="text-[12px] text-muted">
                Exact <span className="font-mono">{geom.label}</span> projection. No serial numbers are consumed until you click{" "}
                <strong>Issue</strong>.
              </p>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
