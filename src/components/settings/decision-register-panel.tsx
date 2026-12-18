"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Archive, CheckCircle2, Clock3, History, PauseCircle, Plus, RotateCcw, X } from "lucide-react";
import { Badge, EmptyNote, Notice, Panel, StatCard, type Tone } from "@/components/ui";
import { buttonClass, inputClass } from "@/components/account/styles";
import {
  createDecisionAction,
  loadSettingsHistoryAction,
  setDecisionArchiveAction,
  updateDecisionAction,
} from "@/lib/decision-register-actions";
import {
  DECISION_CATEGORIES,
  DECISION_CATEGORY_LABELS,
  DECISION_MODULES,
  DECISION_MODULE_LABELS,
  DECISION_STATUSES,
  DECISION_STATUS_LABELS,
  filterDecisions,
  summarizeDecisions,
  type DecisionCategory,
  type DecisionFilters,
  type DecisionModule,
  type DecisionRowView,
  type DecisionStatus,
} from "@/lib/decision-register";
import type { SettingsAuditEntry } from "@/lib/institution-store";

const STATUS_META: Record<DecisionStatus, { tone: Tone; Icon: typeof AlertCircle }> = {
  open: { tone: "gold", Icon: AlertCircle },
  in_review: { tone: "neutral", Icon: Clock3 },
  decided: { tone: "pine", Icon: CheckCircle2 },
  deferred: { tone: "neutral", Icon: PauseCircle },
};

const formatStamp = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));

function StatusBadge({ status }: { status: DecisionStatus }) {
  const { tone, Icon } = STATUS_META[status];
  return (
    <Badge tone={tone}>
      <Icon size={11} className="mr-1 inline shrink-0" aria-hidden="true" />
      {DECISION_STATUS_LABELS[status]}
    </Badge>
  );
}

interface EditorState {
  mode: "create" | "edit";
  id?: number;
  revision?: number;
  originalStatus?: DecisionStatus;
  archivedAt?: string | null;
  code: string;
  category: DecisionCategory;
  title: string;
  status: DecisionStatus;
  ownerName: string;
  currentAssumption: string;
  evidence: string;
  decisionText: string;
  effectiveTermId: string;
  affectedModules: DecisionModule[];
  changeReason: string;
}

const emptyEditor = (): EditorState => ({
  mode: "create",
  code: "",
  category: "blocking",
  title: "",
  status: "open",
  ownerName: "",
  currentAssumption: "",
  evidence: "",
  decisionText: "",
  effectiveTermId: "",
  affectedModules: [],
  changeReason: "",
});

const editorFromRow = (row: DecisionRowView): EditorState => ({
  mode: "edit",
  id: row.id,
  revision: row.revision,
  originalStatus: row.status,
  archivedAt: row.archivedAt,
  code: row.code,
  category: row.category,
  title: row.title,
  status: row.status,
  ownerName: row.ownerName ?? "",
  currentAssumption: row.currentAssumption ?? "",
  evidence: row.evidence ?? "",
  decisionText: row.decisionText ?? "",
  effectiveTermId: row.effectiveTermId != null ? String(row.effectiveTermId) : "",
  affectedModules: [...row.affectedModules],
  changeReason: "",
});

export function DecisionRegisterPanel({
  decisions,
  terms,
  canEdit,
  initialFilters,
}: {
  decisions: DecisionRowView[];
  terms: Array<{ id: number; name: string; status: string }>;
  canEdit: boolean;
  initialFilters: DecisionFilters;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [filters, setFilters] = useState<DecisionFilters>(initialFilters);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [archiveReason, setArchiveReason] = useState("");
  const [showArchiveForm, setShowArchiveForm] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [history, setHistory] = useState<SettingsAuditEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const editorFormRef = useRef<HTMLFormElement>(null);

  const summary = useMemo(() => summarizeDecisions(decisions), [decisions]);
  const visible = useMemo(() => filterDecisions(decisions, filters), [decisions, filters]);

  function pushFilterUrl(next: DecisionFilters) {
    setFilters(next);
    const params = new URLSearchParams();
    params.set("tab", "decisions");
    if (next.category !== "all") params.set("cat", next.category);
    if (next.status !== "all") params.set("status", next.status);
    if (next.module !== "all") params.set("mod", next.module);
    if (next.query.trim()) params.set("q", next.query.trim());
    if (next.showArchived) params.set("archived", "1");
    router.replace(`/settings?${params.toString()}`, { scroll: false });
  }

  async function loadItemHistory(id: number) {
    setHistoryLoading(true);
    try {
      const res = await loadSettingsHistoryAction({ entity: "institutional_decision", entityId: id });
      if (res.ok && res.entries) setHistory(res.entries);
    } finally {
      setHistoryLoading(false);
    }
  }

  function openEdit(row: DecisionRowView) {
    setEditor(editorFromRow(row));
    setFieldErrors({});
    setFeedback(null);
    setShowArchiveForm(false);
    setArchiveReason("");
    setHistory([]);
    void loadItemHistory(row.id);
  }

  function openCreate() {
    setEditor(emptyEditor());
    setFieldErrors({});
    setFeedback(null);
    setShowArchiveForm(false);
    setArchiveReason("");
    setHistory([]);
  }

  function toggleModule(mod: DecisionModule) {
    if (!editor) return;
    const has = editor.affectedModules.includes(mod);
    const next = has
      ? editor.affectedModules.filter((m) => m !== mod)
      : [...editor.affectedModules, mod];
    setEditor({ ...editor, affectedModules: next });
  }

  function onSubmitEditor(e: React.FormEvent) {
    e.preventDefault();
    if (!editor) return;
    setFeedback(null);
    setFieldErrors({});
    startTransition(async () => {
      const res = editor.mode === "create"
        ? await createDecisionAction({
            code: editor.code,
            category: editor.category,
            title: editor.title,
            status: editor.status,
            ownerName: editor.ownerName,
            currentAssumption: editor.currentAssumption,
            evidence: editor.evidence,
            decisionText: editor.decisionText,
            effectiveTermId: editor.effectiveTermId || null,
            affectedModules: editor.affectedModules,
          })
        : await updateDecisionAction({
            id: editor.id,
            expectedRevision: editor.revision,
            category: editor.category,
            title: editor.title,
            status: editor.status,
            ownerName: editor.ownerName,
            currentAssumption: editor.currentAssumption,
            evidence: editor.evidence,
            decisionText: editor.decisionText,
            effectiveTermId: editor.effectiveTermId || null,
            affectedModules: editor.affectedModules,
            changeReason: editor.changeReason,
          });
      setFeedback({ ok: res.ok, message: res.message });
      if (!res.ok) {
        const errs = res.outcome?.kind === "validation" ? (res.outcome.fieldErrors ?? {}) : {};
        setFieldErrors(errs);
        const firstField = Object.keys(errs)[0];
        if (firstField && editorFormRef.current) {
          editorFormRef.current.querySelector<HTMLElement>(`[name="${firstField}"]`)?.focus();
        }
        return;
      }
      setEditor(null);
      router.refresh();
    });
  }

  function onArchiveToggle(archive: boolean) {
    if (!editor || editor.mode !== "edit" || !editor.id) return;
    setFeedback(null);
    setFieldErrors({});
    startTransition(async () => {
      const res = await setDecisionArchiveAction({
        id: editor.id,
        archive,
        reason: archiveReason,
        expectedRevision: editor.revision,
      });
      setFeedback({ ok: res.ok, message: res.message });
      if (!res.ok) {
        setFieldErrors(res.outcome?.kind === "validation" ? (res.outcome.fieldErrors ?? {}) : {});
        return;
      }
      setShowArchiveForm(false);
      setArchiveReason("");
      setEditor(null);
      router.refresh();
    });
  }

  const err = (field: string) =>
    fieldErrors[field]?.[0] ? (
      <p id={`dec-err-${field}`} role="alert" className="mt-1 text-[12px] font-semibold text-[var(--color-clay)]">
        {fieldErrors[field][0]}
      </p>
    ) : null;

  const inv = (field: string) =>
    fieldErrors[field]?.length ? ({ "aria-invalid": true, "aria-describedby": `dec-err-${field}` } as const) : {};

  return (
    <div className="min-w-0 space-y-4">
      <Notice tone="warn" title="Specification reconciliation pending (Gate D-04)">
        Baseline seeded with the <strong>21 documented provisional items</strong> (12 blocking, 9 operational). Reconciling the missing original specification file (historical 21 vs 31 decision count) remains an institutional step; GitHub issue <strong>#14</strong> stays open until confirmed.
      </Notice>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Open blocking" value={summary.openBlocking} tone={summary.openBlocking > 0 ? "warn" : "good"} />
        <StatCard label="Open operational" value={summary.openOperational} />
        <StatCard label="In review" value={summary.inReview} />
        <StatCard label="Decided" value={summary.decided} tone="good" />
      </div>

      {feedback ? (
        <div
          role={feedback.ok ? "status" : "alert"}
          aria-live="polite"
          className={`rounded-md border-l-4 px-3.5 py-2.5 text-[13px] font-medium ${
            feedback.ok
              ? "border-[var(--color-pine)] bg-pine-tint text-[var(--color-pine)]"
              : "border-[var(--color-clay)] bg-clay-tint text-[var(--color-clay)]"
          }`}
        >
          {feedback.message}
        </div>
      ) : null}

      {editor ? (
        <Panel
          title={editor.mode === "create" ? "Add institutional decision" : `${canEdit ? "Inspect & edit" : "Inspect"} · ${editor.code}`}
          sub={editor.mode === "edit"
            ? `Revision ${editor.revision}${editor.archivedAt ? " · Archived (reactivate before editing)" : " · Marking an item Decided requires owner, evidence, and decision text."}`
            : "Add a new tracked institutional decision. Marking Decided immediately requires owner, evidence, and decision text."}
          actions={
            <button type="button" onClick={() => setEditor(null)} className="inline-flex min-h-8 items-center gap-1 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[12px] font-semibold">
              <X size={13} aria-hidden="true" /> Close
            </button>
          }
        >
          {canEdit && !editor.archivedAt ? (
            <form ref={editorFormRef} onSubmit={onSubmitEditor} className="grid min-w-0 gap-3.5 sm:grid-cols-2" noValidate>
              {editor.mode === "create" ? (
                <div>
                  <label htmlFor="dec-code" className="mb-1 block text-[12.5px] font-semibold text-ink-2">Decision code</label>
                  <input id="dec-code" name="code" type="text" maxLength={24} placeholder="e.g., DEC-13 or OPS-10" value={editor.code}
                    onChange={(e) => setEditor({ ...editor, code: e.target.value })} className={inputClass} {...inv("code")} />
                  {err("code")}
                </div>
              ) : null}

              <div>
                <label htmlFor="dec-category" className="mb-1 block text-[12.5px] font-semibold text-ink-2">Category</label>
                <select id="dec-category" name="category" value={editor.category}
                  onChange={(e) => setEditor({ ...editor, category: e.target.value as DecisionCategory })} className={inputClass} {...inv("category")}>
                  {DECISION_CATEGORIES.map((c) => <option key={c} value={c}>{DECISION_CATEGORY_LABELS[c]}</option>)}
                </select>
                {err("category")}
              </div>

              <div>
                <label htmlFor="dec-status" className="mb-1 block text-[12.5px] font-semibold text-ink-2">Status</label>
                <select id="dec-status" name="status" value={editor.status}
                  onChange={(e) => setEditor({ ...editor, status: e.target.value as DecisionStatus })} className={inputClass} {...inv("status")}>
                  {DECISION_STATUSES.map((s) => <option key={s} value={s}>{DECISION_STATUS_LABELS[s]}</option>)}
                </select>
                {err("status")}
              </div>

              <div>
                <label htmlFor="dec-owner" className="mb-1 block text-[12.5px] font-semibold text-ink-2">
                  Owner / decision authority {editor.status === "decided" ? "(required)" : "(optional)"}
                </label>
                <input id="dec-owner" name="ownerName" type="text" maxLength={120} placeholder="e.g., Department Head / Registrar" value={editor.ownerName}
                  onChange={(e) => setEditor({ ...editor, ownerName: e.target.value })} className={inputClass} {...inv("ownerName")} />
                {err("ownerName")}
              </div>

              <div>
                <label htmlFor="dec-term" className="mb-1 block text-[12.5px] font-semibold text-ink-2">Effective term (optional)</label>
                <select id="dec-term" name="effectiveTermId" value={editor.effectiveTermId}
                  onChange={(e) => setEditor({ ...editor, effectiveTermId: e.target.value })} className={inputClass} {...inv("effectiveTermId")}>
                  <option value="">Not linked to a specific term</option>
                  {terms.map((t) => <option key={t.id} value={String(t.id)}>{t.name} ({t.status})</option>)}
                </select>
                {err("effectiveTermId")}
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="dec-title" className="mb-1 block text-[12.5px] font-semibold text-ink-2">Decision prompt / title</label>
                <input id="dec-title" name="title" type="text" maxLength={240} value={editor.title}
                  onChange={(e) => setEditor({ ...editor, title: e.target.value })} className={inputClass} {...inv("title")} />
                {err("title")}
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="dec-assumption" className="mb-1 block text-[12.5px] font-semibold text-ink-2">Current provisional assumption</label>
                <textarea id="dec-assumption" name="currentAssumption" rows={2} maxLength={1000} value={editor.currentAssumption}
                  onChange={(e) => setEditor({ ...editor, currentAssumption: e.target.value })} className={inputClass} {...inv("currentAssumption")} />
                {err("currentAssumption")}
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="dec-evidence" className="mb-1 block text-[12.5px] font-semibold text-ink-2">
                  Evidence / source reference {editor.status === "decided" ? "(required)" : "(optional)"}
                </label>
                <textarea id="dec-evidence" name="evidence" rows={2} maxLength={2000} placeholder="Memo number, council minutes, source PDF section, or review record" value={editor.evidence}
                  onChange={(e) => setEditor({ ...editor, evidence: e.target.value })} className={inputClass} {...inv("evidence")} />
                {err("evidence")}
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="dec-decisionText" className="mb-1 block text-[12.5px] font-semibold text-ink-2">
                  Recorded decision {editor.status === "decided" ? "(required)" : "(optional)"}
                </label>
                <textarea id="dec-decisionText" name="decisionText" rows={2} maxLength={2000} placeholder="Record the confirmed institutional policy or resolution" value={editor.decisionText}
                  onChange={(e) => setEditor({ ...editor, decisionText: e.target.value })} className={inputClass} {...inv("decisionText")} />
                {err("decisionText")}
              </div>

              <fieldset className="sm:col-span-2">
                <legend className="mb-1.5 text-[12.5px] font-semibold text-ink-2">Affected portal modules</legend>
                <div className="flex flex-wrap gap-1.5">
                  {DECISION_MODULES.map((mod) => {
                    const checked = editor.affectedModules.includes(mod);
                    return (
                      <label key={mod} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[12px] ${
                        checked ? "border-[var(--color-pine)] bg-pine-tint font-semibold text-[var(--color-pine)]" : "border-[var(--color-line)] bg-white text-ink-2"
                      }`}>
                        <input type="checkbox" checked={checked} onChange={() => toggleModule(mod)} className="h-3.5 w-3.5 accent-[var(--color-pine)]" />
                        {DECISION_MODULE_LABELS[mod]}
                      </label>
                    );
                  })}
                </div>
                {err("affectedModules")}
              </fieldset>

              {editor.mode === "edit" ? (
                <div className="sm:col-span-2">
                  <label htmlFor="dec-reason" className="mb-1 block text-[12.5px] font-semibold text-ink-2">
                    Change reason {editor.originalStatus === "decided" && editor.status !== "decided" ? "(required to reopen a decided item)" : "(optional, audited)"}
                  </label>
                  <input id="dec-reason" name="changeReason" type="text" maxLength={500} value={editor.changeReason}
                    onChange={(e) => setEditor({ ...editor, changeReason: e.target.value })} className={inputClass} {...inv("changeReason")} />
                  {err("changeReason")}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2 pt-1 sm:col-span-2">
                <button type="submit" disabled={pending} className={buttonClass.primary}>
                  {pending ? "Saving…" : editor.mode === "create" ? "Add decision" : "Save decision"}
                </button>
                <button type="button" disabled={pending} onClick={() => setEditor(null)} className={buttonClass.secondary}>Cancel</button>
                {editor.mode === "edit" ? (
                  <button type="button" disabled={pending} onClick={() => setShowArchiveForm((v) => !v)} className={`${buttonClass.danger} sm:ml-auto`}>
                    <Archive size={13} className="mr-1.5 inline" aria-hidden="true" />
                    Archive decision
                  </button>
                ) : null}
              </div>
            </form>
          ) : (
            <div className="space-y-3 text-[13px]">
              <dl className="grid gap-2 sm:grid-cols-2">
                <div><dt className="text-[11px] font-semibold uppercase text-muted">Status</dt><dd className="mt-0.5"><StatusBadge status={editor.status} /></dd></div>
                <div><dt className="text-[11px] font-semibold uppercase text-muted">Owner</dt><dd className="font-medium">{editor.ownerName || "Unassigned"}</dd></div>
                <div className="sm:col-span-2"><dt className="text-[11px] font-semibold uppercase text-muted">Prompt</dt><dd className="font-medium">{editor.title}</dd></div>
                <div className="sm:col-span-2"><dt className="text-[11px] font-semibold uppercase text-muted">Current assumption</dt><dd>{editor.currentAssumption || "—"}</dd></div>
                <div className="sm:col-span-2"><dt className="text-[11px] font-semibold uppercase text-muted">Evidence</dt><dd>{editor.evidence || "—"}</dd></div>
                <div className="sm:col-span-2"><dt className="text-[11px] font-semibold uppercase text-muted">Recorded decision</dt><dd>{editor.decisionText || "—"}</dd></div>
              </dl>
              {canEdit && editor.archivedAt ? (
                <button type="button" disabled={pending} onClick={() => onArchiveToggle(false)} className={buttonClass.primary}>
                  <RotateCcw size={13} className="mr-1.5 inline" aria-hidden="true" />
                  Reactivate decision
                </button>
              ) : null}
            </div>
          )}

          {showArchiveForm && canEdit && editor.mode === "edit" && !editor.archivedAt ? (
            <div className="mt-4 rounded-md border border-[var(--color-clay)]/40 bg-clay-tint p-3">
              <label htmlFor="dec-archive-reason" className="mb-1 block text-[12.5px] font-semibold text-[var(--color-clay)]">
                Archive reason (required, 1–500 characters)
              </label>
              <input id="dec-archive-reason" name="reason" type="text" maxLength={500} value={archiveReason}
                onChange={(e) => setArchiveReason(e.target.value)} placeholder="Explain why this decision is being archived" className={inputClass} {...inv("reason")} />
              {err("reason")}
              <div className="mt-2.5 flex flex-wrap gap-2">
                <button type="button" disabled={pending} onClick={() => onArchiveToggle(true)} className={buttonClass.danger}>
                  {pending ? "Archiving…" : "Confirm archive"}
                </button>
                <button type="button" disabled={pending} onClick={() => setShowArchiveForm(false)} className={buttonClass.secondary}>Cancel</button>
              </div>
            </div>
          ) : null}

          {editor.mode === "edit" ? (
            <div className="mt-4 border-t border-[var(--color-line-soft)] pt-3">
              <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-2">
                <History size={13} aria-hidden="true" /> Change history for {editor.code}
              </h3>
              {historyLoading ? (
                <p className="mt-1.5 text-[12px] text-muted">Loading history…</p>
              ) : history.length === 0 ? (
                <p className="mt-1.5 text-[12px] text-muted">Seeded baseline item — no manual changes recorded yet.</p>
              ) : (
                <ul className="mt-2 space-y-1.5 text-[12px]">
                  {history.map((item) => (
                    <li key={item.id} className="rounded-r-md border-l-2 border-[var(--color-pine)] bg-wash px-2.5 py-1.5">
                      <p className="font-semibold">{item.summary}</p>
                      <p className="text-[11px] text-muted">
                        {item.actor} · {formatStamp(item.createdAt)} (Asia/Dhaka){item.reason ? ` · Reason: ${item.reason}` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </Panel>
      ) : null}

      <Panel
        title="Institutional decision register"
        sub={`${visible.length} shown of ${summary.activeTotal} active${summary.archivedTotal ? ` (${summary.archivedTotal} archived)` : ""} · Editable by System & Academic Administrators.`}
        actions={canEdit ? (
          <button type="button" onClick={openCreate} className={buttonClass.primary}>
            <Plus size={14} className="mr-1 inline" aria-hidden="true" />
            Add decision
          </button>
        ) : undefined}
      >
        <div className="mb-4 grid min-w-0 gap-2.5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_auto_auto_auto_auto]">
          <input
            type="search"
            aria-label="Search decisions"
            placeholder="Search code, title, owner, or evidence…"
            value={filters.query}
            onChange={(e) => pushFilterUrl({ ...filters, query: e.target.value })}
            className={inputClass}
          />
          <select
            aria-label="Filter by category"
            value={filters.category}
            onChange={(e) => pushFilterUrl({ ...filters, category: e.target.value as DecisionFilters["category"] })}
            className={inputClass}
          >
            <option value="all">All categories</option>
            {DECISION_CATEGORIES.map((c) => <option key={c} value={c}>{DECISION_CATEGORY_LABELS[c]}</option>)}
          </select>
          <select
            aria-label="Filter by status"
            value={filters.status}
            onChange={(e) => pushFilterUrl({ ...filters, status: e.target.value as DecisionFilters["status"] })}
            className={inputClass}
          >
            <option value="all">All statuses</option>
            {DECISION_STATUSES.map((s) => <option key={s} value={s}>{DECISION_STATUS_LABELS[s]}</option>)}
          </select>
          <select
            aria-label="Filter by module"
            value={filters.module}
            onChange={(e) => pushFilterUrl({ ...filters, module: e.target.value as DecisionFilters["module"] })}
            className={inputClass}
          >
            <option value="all">All modules</option>
            {DECISION_MODULES.map((m) => <option key={m} value={m}>{DECISION_MODULE_LABELS[m]}</option>)}
          </select>
          <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-[var(--color-line)] bg-wash px-3 text-[12.5px] font-medium">
            <input
              type="checkbox"
              checked={filters.showArchived}
              onChange={(e) => pushFilterUrl({ ...filters, showArchived: e.target.checked })}
              className="h-4 w-4 accent-[var(--color-pine)]"
            />
            Archived
          </label>
        </div>

        {visible.length === 0 ? (
          <EmptyNote>No decisions match the current filter.</EmptyNote>
        ) : (
          <>
            <div className="hidden overflow-x-auto rounded-md border border-[var(--color-line)] md:block" role="region" aria-label="Decision register table" tabIndex={0}>
              <table className="w-full border-collapse text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-[var(--color-line)] bg-wash text-[11px] uppercase tracking-wider text-muted">
                    <th className="px-3 py-2">Code</th>
                    <th className="px-3 py-2">Decision &amp; assumption</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Owner</th>
                    <th className="px-3 py-2">Effective term</th>
                    <th className="px-3 py-2">Modules</th>
                    <th className="px-3 py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line-soft)]">
                  {visible.map((row) => (
                    <tr key={row.id} className={row.archivedAt ? "bg-wash/60 opacity-80" : "bg-white"}>
                      <td className="whitespace-nowrap px-3 py-2.5 align-top">
                        <span className="font-mono text-[12px] font-bold text-[var(--color-pine)]">{row.code}</span>
                        <div className="mt-1"><Badge tone="neutral">{DECISION_CATEGORY_LABELS[row.category]}</Badge></div>
                        {row.archivedAt ? <div className="mt-1"><Badge tone="clay">Archived</Badge></div> : null}
                      </td>
                      <td className="min-w-[240px] px-3 py-2.5 align-top [overflow-wrap:anywhere]">
                        <p className="font-semibold text-[var(--color-ink)]">{row.title}</p>
                        {row.status === "decided" && row.decisionText ? (
                          <p className="mt-1 text-[12px] text-[var(--color-pine)]"><strong>Decision:</strong> {row.decisionText}</p>
                        ) : row.currentAssumption ? (
                          <p className="mt-1 text-[11.5px] text-muted">Assumption: {row.currentAssumption}</p>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 align-top"><StatusBadge status={row.status} /></td>
                      <td className="px-3 py-2.5 align-top">{row.ownerName ?? <span className="italic text-muted">Unassigned</span>}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 align-top">{row.effectiveTermName ?? "—"}</td>
                      <td className="px-3 py-2.5 align-top">
                        <div className="flex flex-wrap gap-1">
                          {row.affectedModules.length ? row.affectedModules.map((m) => (
                            <span key={m} className="rounded border border-[var(--color-line)] bg-wash px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
                              {DECISION_MODULE_LABELS[m]}
                            </span>
                          )) : <span className="text-muted">—</span>}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 align-top">
                        <button type="button" onClick={() => openEdit(row)} className="inline-flex min-h-8 items-center rounded-md border border-[var(--color-line)] bg-white px-2.5 text-[12px] font-semibold hover:bg-wash">
                          {canEdit ? "Inspect / edit" : "Inspect"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="grid gap-3 md:hidden" aria-label="Decision register list">
              {visible.map((row) => (
                <li key={row.id} className={`min-w-0 rounded-lg border border-[var(--color-line)] p-3 text-[13px] ${row.archivedAt ? "bg-wash/70" : "bg-white"}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[12px] font-bold text-[var(--color-pine)]">{row.code}</span>
                      <Badge tone="neutral">{DECISION_CATEGORY_LABELS[row.category]}</Badge>
                      {row.archivedAt ? <Badge tone="clay">Archived</Badge> : null}
                    </span>
                    <StatusBadge status={row.status} />
                  </div>
                  <p className="mt-1.5 font-semibold [overflow-wrap:anywhere]">{row.title}</p>
                  {row.status === "decided" && row.decisionText ? (
                    <p className="mt-1 text-[12px] text-[var(--color-pine)] [overflow-wrap:anywhere]"><strong>Decision:</strong> {row.decisionText}</p>
                  ) : row.currentAssumption ? (
                    <p className="mt-1 text-[12px] text-muted [overflow-wrap:anywhere]">{row.currentAssumption}</p>
                  ) : null}
                  <p className="mt-1.5 text-[12px] text-ink-2">
                    Owner: <strong>{row.ownerName ?? "Unassigned"}</strong> · Term: {row.effectiveTermName ?? "—"}
                  </p>
                  {row.affectedModules.length ? (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {row.affectedModules.map((m) => (
                        <span key={m} className="rounded border border-[var(--color-line)] bg-wash px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
                          {DECISION_MODULE_LABELS[m]}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <button type="button" onClick={() => openEdit(row)} className="mt-2.5 inline-flex min-h-9 w-full items-center justify-center rounded-md border border-[var(--color-line)] bg-wash px-3 text-[12.5px] font-semibold">
                    {canEdit ? "Inspect / edit" : "Inspect"}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>
    </div>
  );
}
