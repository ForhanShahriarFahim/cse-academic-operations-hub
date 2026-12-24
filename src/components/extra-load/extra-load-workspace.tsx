"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { ArrowRight, CheckSquare, Download, FileText, Plus, Printer, Send, Trash2 } from "lucide-react";
import { useTermActions } from "@/components/term-write-context";
import { useConfirm } from "@/components/confirm-dialog";
import type { ActionResult } from "@/lib/actions";
import { createPaymentBatchAction } from "@/lib/extra-load-claim-actions";
import {
  canReviewClaim,
  CLAIM_STATUS_LABELS,
  claimMatchesFilter,
  type ClaimStatus,
} from "@/lib/extra-load-claims";
import type { ClaimSummaryView, PaymentBatchSummaryView } from "@/lib/extra-load-claim-store";
import { amountInWords, isExtraLoadEligible } from "@/lib/extra-load";
import { formatTaka, fromPaisa, toPaisa, versionLabel } from "@/lib/policy-versions";
import { fmtRange } from "@/lib/time";
import { formatWorkloadUnits } from "@/lib/workload";
import { BatchStatusBadge, ClaimStatusBadge } from "./claim-status-badge";

export type ExtraLoadTab = "classes" | "claims" | "payments" | "manual";

export type ChangeClaim =
  | { ok: true; changeId: number; teacherId: number; teacherName: string; role: "Make-up" | "Substitute"; classDate: string; startMinutes: number; endMinutes: number; classLabel: string }
  | { ok: false; changeId: number; reason: string };

interface Teacher { id: number; fullName: string; shortCode: string; designation: string | null }
interface Group { id: number; courseCode: string; courseTitle: string; audience: string; teacherIds: number[] }
interface Entry {
  id: number;
  teacherId: number;
  teacherName: string;
  teacherShortCode: string;
  classDate: string;
  startMinutes: number;
  endMinutes: number;
  courseCodeSnapshot: string;
  batchLabelSnapshot: string;
  rate: number | null;
  policyVersion: number | null;
  rateFrozen: boolean;
  claim: { id: number; claimNumber: number; status: ClaimStatus } | null;
  changeKind?: "Make-up" | "Substitute" | null;
}
interface Summary {
  teacher: Teacher;
  assignedWorkloadUnits: number;
  hasUnverifiedExternal: boolean;
  classCount: number;
  amount: number | null;
  rates: number[];
}
interface ManualRow {
  id: number;
  teacherName: string;
  classCount: number;
  amount: number | null;
  rate: number | null;
  policyVersion: number | null;
  notes: string | null;
  claim: { id: number; claimNumber: number; status: ClaimStatus } | null;
}

const control = "w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 py-2 text-[12.5px]";

function formatDhakaShort(iso: string) {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka", hour12: false }).format(new Date(iso));
}

export function ExtraLoadWorkspace({
  termId,
  termName,
  termStart,
  termEnd,
  today,
  activeTab,
  actorId,
  actorTeacherId,
  canSubmit,
  submitAny,
  canReview,
  canViewReports,
  canRecordPayments,
  policyMissing,
  threshold,
  rate,
  multipleRates,
  claim = null,
  groups,
  entries,
  summaries,
  manualRows,
  claims,
  batches,
}: {
  termId: number;
  termName: string;
  termStart: string;
  termEnd: string;
  /** Today in Dhaka: an extra class is recorded on its date or later. */
  today: string;
  activeTab: ExtraLoadTab;
  actorId: number;
  actorTeacherId: number | null;
  canSubmit: boolean;
  /** A system administrator records and claims for any teacher; a teacher only for themselves (GOV-01B D-2). */
  submitAny: boolean;
  canReview: boolean;
  canViewReports: boolean;
  canRecordPayments: boolean;
  policyMissing: boolean;
  threshold: number | null;
  rate: number | null;
  multipleRates: boolean;
  claim?: ChangeClaim | null;
  groups: Group[];
  entries: Entry[];
  summaries: Summary[];
  manualRows: ManualRow[];
  claims: ClaimSummaryView[];
  batches: PaymentBatchSummaryView[];
}) {
  const router = useRouter();
  const {
    createExtraLoadClassAction,
    deleteExtraLoadClassAction,
    createManualTopSheetRowAction,
    deleteManualTopSheetRowAction,
    submitRecordedClaimAction,
    submitManualClaimAction,
  } = useTermActions();
  const [ask, confirmDialog] = useConfirm();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  const eligibleNow = (units: number) => threshold != null && isExtraLoadEligible(units, threshold);
  const maySubmitFor = (id: number) => submitAny || id === actorTeacherId;
  const eligible = summaries.filter((row) => eligibleNow(row.assignedWorkloadUnits) && maySubmitFor(row.teacher.id));
  const printable = summaries.filter((row) => eligibleNow(row.assignedWorkloadUnits) || row.classCount > 0);
  const defaultTeacherId = (actorTeacherId != null && summaries.some((s) => s.teacher.id === actorTeacherId) ? actorTeacherId : eligible[0]?.teacher.id ?? summaries[0]?.teacher.id) ?? 0;

  // The form starts with a teacher that its menu really offers.
  const [teacherId, setTeacherId] = useState(() => (eligible.find((row) => row.teacher.id === actorTeacherId) ?? eligible[0])?.teacher.id ?? 0);
  const [claimTeacherId, setClaimTeacherId] = useState(defaultTeacherId);
  const [selectedClassIds, setSelectedClassIds] = useState<number[]>(() =>
    entries.filter((e) => e.claim == null && e.teacherId === defaultTeacherId).map((e) => e.id),
  );
  const [submissionNote, setSubmissionNote] = useState("");
  const [claimFilter, setClaimFilter] = useState<string>("all");
  const [batchTitle, setBatchTitle] = useState(`${termName} Honorarium Batch`);
  const [selectedBatchClaimIds, setSelectedBatchClaimIds] = useState<number[]>(() =>
    claims
      .filter((c) => c.status === "approved" && (actorTeacherId == null || c.teacherId !== actorTeacherId))
      .map((c) => c.id),
  );
  const [from, setFrom] = useState(termStart);
  const [to, setTo] = useState(termEnd);
  const classForm = useRef<HTMLFormElement>(null);
  const manualForm = useRef<HTMLFormElement>(null);
  const claimForm = useRef<HTMLFormElement>(null);

  const assignedGroups = useMemo(() => groups.filter((group) => group.teacherIds.includes(teacherId)), [groups, teacherId]);

  const unclaimedTeachers = useMemo(() => {
    const map = new Map<number, { id: number; label: string; count: number }>();
    for (const e of entries) {
      if (e.claim != null || !(submitAny || e.teacherId === actorTeacherId)) continue;
      const cur = map.get(e.teacherId) ?? { id: e.teacherId, label: `${e.teacherShortCode} · ${e.teacherName}`, count: 0 };
      cur.count += 1;
      map.set(e.teacherId, cur);
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [entries, submitAny, actorTeacherId]);

  const effectiveClaimTeacherId = unclaimedTeachers.some((t) => t.id === claimTeacherId)
    ? claimTeacherId
    : (unclaimedTeachers[0]?.id ?? 0);

  const claimableEntries = useMemo(
    () => entries.filter((e) => e.claim == null && e.teacherId === effectiveClaimTeacherId),
    [entries, effectiveClaimTeacherId],
  );
  const activeSelectedIds = useMemo(
    () => selectedClassIds.filter((id) => claimableEntries.some((e) => e.id === id)),
    [selectedClassIds, claimableEntries],
  );
  const selectedTotalPaisa = useMemo(
    () => claimableEntries.filter((e) => activeSelectedIds.includes(e.id)).reduce((sum, e) => sum + (e.rate == null ? 0 : toPaisa(e.rate)), 0),
    [claimableEntries, activeSelectedIds],
  );

  const reviewQueue = useMemo(
    () =>
      claims.filter(
        (c) =>
          canReviewClaim(
            { status: c.status, submittedByUserId: c.submittedByUserId, teacherId: c.teacherId, paymentBatchId: c.paymentBatchId },
            { id: actorId, teacherId: actorTeacherId, canReview, canRecordPayments },
          ).ok,
      ),
    [claims, actorId, actorTeacherId, canReview, canRecordPayments],
  );

  const filteredClaims = useMemo(() => {
    if (claimFilter === "all" || claimFilter === "closed_group") return claims.filter((c) => claimMatchesFilter(c.status, claimFilter));
    return claims.filter((c) => c.status === claimFilter);
  }, [claims, claimFilter]);

  const approvedUnbatched = useMemo(() => claims.filter((c) => c.status === "approved"), [claims]);
  const validBatchClaimIds = useMemo(
    () => selectedBatchClaimIds.filter((id) => approvedUnbatched.some((c) => c.id === id && (actorTeacherId == null || c.teacherId !== actorTeacherId))),
    [selectedBatchClaimIds, approvedUnbatched, actorTeacherId],
  );
  const selectedBatchTotal = useMemo(
    () => fromPaisa(approvedUnbatched.filter((c) => validBatchClaimIds.includes(c.id)).reduce((sum, c) => sum + toPaisa(c.totalAmount), 0)),
    [approvedUnbatched, validBatchClaimIds],
  );

  const approvedUnbatchedTotal = fromPaisa(approvedUnbatched.reduce((s, c) => s + toPaisa(c.totalAmount), 0));
  const preparedBatches = batches.filter((b) => b.status === "prepared");
  const preparedBatchesTotal = fromPaisa(preparedBatches.reduce((s, b) => s + toPaisa(b.totalAmount), 0));
  const paidBatches = batches.filter((b) => b.status === "paid");
  const paidBatchesTotal = fromPaisa(paidBatches.reduce((s, b) => s + toPaisa(b.totalAmount), 0));

  const tabs: Array<{ id: ExtraLoadTab; label: string; badge?: number; visible: boolean }> = [
    { id: "classes", label: canReview || canViewReports ? "Recorded classes" : "My extra classes", badge: entries.filter((e) => e.claim == null).length || undefined, visible: canSubmit || canReview || canViewReports },
    { id: "claims", label: canReview ? "Claims & review" : canViewReports || canRecordPayments ? "Term claims" : "My claims", badge: canReview ? reviewQueue.length || undefined : claims.length || undefined, visible: true },
    { id: "payments", label: "Payments & top sheets", badge: approvedUnbatched.length || undefined, visible: canViewReports || canReview || canRecordPayments },
    { id: "manual", label: "Manual entries", badge: manualRows.filter((m) => m.claim == null).length || undefined, visible: canReview },
  ];

  const runForm = (form: HTMLFormElement, action: (data: FormData) => Promise<ActionResult>) => {
    startTransition(async () => {
      const response = await action(new FormData(form));
      setResult(response);
      if (response.ok) {
        form.reset();
        router.refresh();
      }
    });
  };

  const toggleClassId = (id: number) => {
    setSelectedClassIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleBatchClaim = (id: number) => {
    setSelectedBatchClaimIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSubmitClaim = async () => {
    if (!effectiveClaimTeacherId || activeSelectedIds.length === 0) return;
    const teacherLabel = unclaimedTeachers.find((t) => t.id === effectiveClaimTeacherId)?.label ?? "this teacher";
    const confirmed = await ask({
      title: `Submit extra-load claim for ${teacherLabel}?`,
      body: `${activeSelectedIds.length} ${activeSelectedIds.length === 1 ? "class" : "classes"} totalling ৳${formatTaka(fromPaisa(selectedTotalPaisa))} will be locked for review. You can withdraw the claim before a reviewer decides.`,
      confirmLabel: "Submit claim",
    });
    if (!confirmed) return;
    startTransition(async () => {
      const res = await submitRecordedClaimAction({
        teacherId: effectiveClaimTeacherId,
        classIds: activeSelectedIds,
        note: submissionNote,
      });
      setResult(res);
      if (res.ok) {
        setSubmissionNote("");
        setSelectedClassIds([]);
        router.refresh();
      }
    });
  };

  const handleSubmitManualClaim = async (row: ManualRow) => {
    const confirmed = await ask({
      title: `Submit manual claim for ${row.teacherName}?`,
      body: `${row.classCount} classes (${row.amount == null ? "unpriced" : `৳${formatTaka(row.amount)}`}) will enter the Claims & review queue for second-person approval. You cannot approve a manual claim you submit.`,
      confirmLabel: "Submit manual claim",
    });
    if (!confirmed) return;
    startTransition(async () => {
      const res = await submitManualClaimAction({ manualSummaryId: row.id });
      setResult(res);
      if (res.ok) router.refresh();
    });
  };

  const handleCreateBatch = async () => {
    if (validBatchClaimIds.length === 0) return;
    const confirmed = await ask({
      title: `Create payment batch "${batchTitle.trim()}"?`,
      body: `${validBatchClaimIds.length} approved ${validBatchClaimIds.length === 1 ? "claim" : "claims"} totalling ৳${formatTaka(selectedBatchTotal)} will move to In payment batch. You can still print the Batch Top Sheet or cancel the batch before marking it paid.`,
      confirmLabel: "Create payment batch",
    });
    if (!confirmed) return;
    startTransition(async () => {
      const res = await createPaymentBatchAction({ termId, title: batchTitle, claimIds: validBatchClaimIds });
      setResult(res);
      if (res.ok) {
        setSelectedBatchClaimIds([]);
        if (res.outcome?.kind === "success" && res.outcome.entityId) router.push(`/extra-load/batches/${res.outcome.entityId}`);
        else router.refresh();
      }
    });
  };

  return (
    <div className="space-y-4">
      {confirmDialog}

      {/* Role-aware tab strip */}
      <nav aria-label="Extra class load sections" className="flex flex-wrap gap-1.5 border-b border-[var(--color-line)] pb-2">
        {tabs.filter((t) => t.visible).map((tab) => {
          const current = tab.id === activeTab;
          return (
            <Link
              key={tab.id}
              href={`/extra-load?tab=${tab.id}`}
              aria-current={current ? "page" : undefined}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-md border px-3 py-1.5 text-[13px] font-semibold transition-colors ${
                current
                  ? "border-[var(--color-pine)] bg-[var(--color-pine)] text-white"
                  : "border-[var(--color-line)] bg-sheet text-ink hover:bg-wash"
              }`}
            >
              <span>{tab.label}</span>
              {tab.badge != null && (
                <span className={`rounded-full px-1.5 py-px font-mono text-[11px] ${current ? "bg-white/20 text-white" : "bg-wash text-ink-2"}`}>
                  {tab.badge}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {result && (
        <p
          role="status"
          aria-live="polite"
          className={`rounded-md border px-3.5 py-2.5 text-[12.5px] font-medium ${
            result.ok
              ? "border-[var(--color-pine)]/35 bg-pine-tint text-[var(--color-pine)]"
              : "border-[var(--color-clay)]/35 bg-clay-tint text-[var(--color-clay)]"
          }`}
        >
          {result.message}
        </p>
      )}

      {/* ===================================================================
          TAB 1: RECORDED CLASSES & SUBMIT CLAIM
         =================================================================== */}
      {activeTab === "classes" && (
        <div className="space-y-4">
          <p className="text-[12.5px] text-ink-2">
            Eligibility uses recorded workload allocations, including recorded external work. Once classes are submitted in a claim, they cannot be removed unless the claim is withdrawn or rejected.
          </p>
          {summaries.some((row) => row.hasUnverifiedExternal) && (
            <p className="text-[12px] text-muted">
              External teaching is pending verification for marked teachers. Their recorded total is a known minimum and is disclosed on every submitted claim.
            </p>
          )}

          {claim && (
            <section className="ruled rounded-lg border-l-4 border-l-[var(--color-pine)]" aria-labelledby="claim-heading">
              <header className="border-b border-[var(--color-line-soft)] px-4 py-3">
                <h2 id="claim-heading" className="font-display text-[15px] font-semibold">Record a class change as extra load</h2>
                <p className="mt-0.5 text-[11.5px] text-muted">The class, date and time come from the recorded change and cannot be edited here. The threshold in force on the class date is checked when saving.</p>
              </header>
              {claim.ok ? (
                <form
                  ref={claimForm}
                  className="grid gap-3 p-4 sm:grid-cols-[1fr_auto] sm:items-end"
                  onSubmit={(event) => { event.preventDefault(); runForm(claimForm.current!, createExtraLoadClassAction); }}
                >
                  <input type="hidden" name="classChangeId" value={claim.changeId} />
                  <input type="hidden" name="teacherId" value={claim.teacherId} />
                  <dl className="grid gap-x-4 gap-y-1 text-[12.5px] sm:grid-cols-[auto_1fr]">
                    <dt className="micro-label">{claim.role}</dt><dd className="font-semibold">{claim.classLabel}</dd>
                    <dt className="micro-label">Date and time</dt><dd className="font-mono">{claim.classDate} · {fmtRange(claim.startMinutes, claim.endMinutes)}</dd>
                    <dt className="micro-label">Teacher</dt><dd>{claim.teacherName}</dd>
                    <dt className="micro-label">Change</dt><dd className="font-mono">#{claim.changeId}</dd>
                  </dl>
                  <div className="grid gap-2">
                    <label><span className="micro-label mb-1 block">Notes (optional)</span><input name="notes" className={control} /></label>
                    <button disabled={pending || (result?.ok ?? false)} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[12.5px] font-semibold text-white disabled:opacity-50">
                      <Plus size={14} aria-hidden="true" />{pending ? "Saving…" : "Record as extra load"}
                    </button>
                  </div>
                </form>
              ) : (
                <p role="status" className="px-4 py-3 text-[12.5px]"><strong>Change #{claim.changeId} cannot be recorded as extra load.</strong> {claim.reason}</p>
              )}
            </section>
          )}

          {/* Submit unclaimed classes as a claim */}
          {canSubmit && unclaimedTeachers.length > 0 && (
            <section className="ruled rounded-lg border-l-4 border-l-[var(--color-pine)] bg-sheet" aria-labelledby="submit-claim-heading">
              <header className="flex flex-wrap items-baseline justify-between gap-3 border-b border-[var(--color-line-soft)] bg-pine-tint/60 px-4 py-3">
                <div>
                  <h2 id="submit-claim-heading" className="font-display text-[15px] font-semibold">Submit selected classes as a claim</h2>
                  <p className="mt-0.5 text-[11.5px] text-ink-2">
                    Check the unclaimed classes below, add an optional note and send them for second-person review.
                  </p>
                </div>
                <span className="font-mono text-[13.5px] font-semibold text-[var(--color-pine)]">
                  {activeSelectedIds.length} selected · ৳{formatTaka(fromPaisa(selectedTotalPaisa))}
                </span>
              </header>
              <div className="grid gap-3 p-4 md:grid-cols-[1fr_auto] md:items-end">
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {unclaimedTeachers.length > 1 && (
                    <label>
                      <span className="micro-label mb-1 block">Teacher for claim</span>
                      <select
                        value={effectiveClaimTeacherId}
                        onChange={(e) => {
                          const next = Number(e.target.value);
                          setClaimTeacherId(next);
                          setSelectedClassIds(entries.filter((row) => row.claim == null && row.teacherId === next).map((row) => row.id));
                        }}
                        className={control}
                      >
                        {unclaimedTeachers.map((t) => (
                          <option key={t.id} value={t.id}>{t.label} ({t.count} unclaimed)</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className={unclaimedTeachers.length > 1 ? "" : "sm:col-span-2"}>
                    <span className="micro-label mb-1 block">Submission note (optional, max 500 chars)</span>
                    <input
                      value={submissionNote}
                      onChange={(e) => setSubmissionNote(e.target.value)}
                      maxLength={500}
                      placeholder="e.g. July week 1–2 extra classes"
                      className={control}
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedClassIds(claimableEntries.map((e) => e.id))}
                    className="inline-flex min-h-10 items-center gap-1 rounded-md border border-[var(--color-line)] bg-white px-3 text-[12px] font-medium text-ink"
                  >
                    <CheckSquare size={13} aria-hidden="true" /> Select all ({claimableEntries.length})
                  </button>
                  <button
                    type="button"
                    disabled={pending || policyMissing || activeSelectedIds.length === 0}
                    onClick={handleSubmitClaim}
                    className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[12.5px] font-semibold text-white disabled:opacity-50"
                  >
                    <Send size={13} aria-hidden="true" />
                    {pending ? "Submitting…" : `Submit claim (${activeSelectedIds.length})`}
                  </button>
                </div>
              </div>
            </section>
          )}

          <div className="space-y-4">
            {canSubmit && (
              <section className="ruled rounded-lg">
                <header className="border-b border-[var(--color-line-soft)] px-4 py-3">
                  <h2 className="font-display text-[15px] font-semibold">Record a daily extra class</h2>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    {threshold == null
                      ? "No approved threshold yet; extra classes cannot be recorded."
                      : `Only teachers above ${formatWorkloadUnits(threshold)} workload credit-hours are eligible today. The threshold on the class date is checked when saving.`}
                  </p>
                </header>
                <form
                  ref={classForm}
                  className="grid gap-3 p-4 lg:grid-cols-2"
                  onSubmit={(event) => { event.preventDefault(); runForm(classForm.current!, createExtraLoadClassAction); }}
                >
                  <label>
                    <span className="micro-label mb-1 block">Teacher</span>
                    <select name="teacherId" value={teacherId} onChange={(event) => setTeacherId(Number(event.target.value))} className={control} required>
                      {eligible.length === 0 && <option value="">{submitAny ? "No teacher is currently above the threshold" : "You are not above the threshold"}</option>}
                      {eligible.map((row) => (
                        <option key={row.teacher.id} value={row.teacher.id}>
                          {row.teacher.shortCode} · {row.teacher.fullName} ({formatWorkloadUnits(row.assignedWorkloadUnits)} h){row.hasUnverifiedExternal ? " · external pending" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="micro-label mb-1 block">Extra-load course</span>
                    <select name="teachingGroupId" className={control} required>
                      <option value="">Choose assigned course…</option>
                      {assignedGroups.map((group) => (
                        <option key={group.id} value={group.id}>{group.courseCode} · {group.audience} · {group.courseTitle}</option>
                      ))}
                    </select>
                  </label>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <label><span className="micro-label mb-1 block">Date</span><input name="classDate" type="date" min={termStart} max={today < termEnd ? today : termEnd} className={control} required /></label>
                    <label><span className="micro-label mb-1 block">Start</span><input name="startTime" type="time" className={control} required /></label>
                    <label><span className="micro-label mb-1 block">End</span><input name="endTime" type="time" className={control} required /></label>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                    <label><span className="micro-label mb-1 block">Notes (optional)</span><input name="notes" placeholder="e.g. replacement class" className={control} /></label>
                    <button disabled={pending || eligible.length === 0} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 py-2 text-[12.5px] font-semibold text-white disabled:opacity-50">
                      <Plus size={14} aria-hidden="true" />{pending ? "Saving…" : "Add extra class"}
                    </button>
                  </div>
                </form>
              </section>
            )}

            <section className="ruled rounded-lg">
              <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--color-line-soft)] px-4 py-3">
                <h2 className="font-display text-[15px] font-semibold">Recorded extra classes</h2>
                <span className="text-[11.5px] text-muted">{entries.length} total · {entries.filter((e) => e.claim == null).length} unclaimed</span>
              </header>

              {/* Desktop table */}
              <div role="region" aria-label="Recorded extra classes" tabIndex={0} className="table-region hidden overflow-x-auto p-4 md:block">
                <table className="routine-table w-full text-[12px]">
                  <thead>
                    <tr>
                      {canSubmit && <th className="px-2 py-2 text-left"><span className="micro-label">Claim</span></th>}
                      {["Date", "Teacher", "Course", "Audience", "Time", "Rate", "Status", ""].map((h) => (
                        <th key={h} className="px-2 py-2 text-left"><span className="micro-label">{h}</span></th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {entries.length === 0 ? (
                      <tr><td colSpan={canSubmit ? 9 : 8} className="px-3 py-6 text-center text-muted">No extra classes recorded yet.</td></tr>
                    ) : entries.map((entry) => {
                      const selectable = canSubmit && entry.claim == null && entry.teacherId === effectiveClaimTeacherId;
                      return (
                        <tr key={entry.id} className={entry.claim ? "bg-sheet" : ""}>
                          {canSubmit && (
                            <td className="px-2 py-2">
                              <input
                                type="checkbox"
                                disabled={!selectable}
                                checked={selectable && activeSelectedIds.includes(entry.id)}
                                onChange={() => toggleClassId(entry.id)}
                                aria-label={`Select ${entry.courseCodeSnapshot} on ${entry.classDate} for claim`}
                              />
                            </td>
                          )}
                          <td className="whitespace-nowrap px-2 py-2 font-mono">{entry.classDate}</td>
                          <td className="px-2 py-2">{entry.teacherShortCode} · {entry.teacherName}</td>
                          <td className="px-2 py-2 font-mono font-semibold">
                            {entry.courseCodeSnapshot}
                            {entry.changeKind && (
                              <span className="ml-1.5 rounded-sm bg-pine-tint px-1 py-0.5 font-sans text-[10.5px] font-semibold text-[var(--color-pine)]">
                                {entry.changeKind}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2">{entry.batchLabelSnapshot}</td>
                          <td className="whitespace-nowrap px-2 py-2 font-mono">{fmtRange(entry.startMinutes, entry.endMinutes)}</td>
                          <td className="whitespace-nowrap px-2 py-2 font-mono">
                            {entry.rate == null ? "—" : `৳${formatTaka(entry.rate)}`}
                            {entry.policyVersion != null && <span className="ml-1 text-[10.5px] text-muted">{versionLabel(entry.policyVersion)}{entry.rateFrozen ? " frozen" : ""}</span>}
                          </td>
                          <td className="px-2 py-2">
                            {entry.claim ? (
                              <Link href={`/extra-load/claims/${entry.claim.id}`} className="hover:underline">
                                <ClaimStatusBadge status={entry.claim.status} claimNumber={entry.claim.claimNumber} />
                              </Link>
                            ) : (
                              <span className="rounded-[10px] border border-[var(--color-line)] bg-wash px-2 py-0.5 text-[11px] font-medium text-ink-2">Unclaimed</span>
                            )}
                          </td>
                          <td className="px-2 py-2 text-right">
                            {canSubmit && maySubmitFor(entry.teacherId) && entry.claim == null && (
                              <button
                                type="button"
                                aria-label={`Remove extra class ${entry.courseCodeSnapshot} on ${entry.classDate}`}
                                title="Remove"
                                disabled={pending}
                                onClick={async () => {
                                  if (await ask({
                                    title: `Remove ${entry.courseCodeSnapshot} on ${entry.classDate}?`,
                                    body: `This extra class will no longer count toward ${entry.teacherName}'s claim or appear on printed sheets.`,
                                    confirmLabel: "Remove extra class",
                                  })) {
                                    startTransition(async () => {
                                      const res = await deleteExtraLoadClassAction(entry.id);
                                      setResult(res);
                                      if (res.ok) router.refresh();
                                    });
                                  }
                                }}
                                className="rounded p-1 text-[var(--color-clay)] hover:bg-clay-tint"
                              >
                                <Trash2 size={13} aria-hidden="true" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile cards */}
              <div className="space-y-2.5 p-3 md:hidden">
                {entries.length === 0 ? (
                  <p className="py-4 text-center text-[12.5px] text-muted">No extra classes recorded yet.</p>
                ) : entries.map((entry) => {
                  const selectable = canSubmit && entry.claim == null && entry.teacherId === effectiveClaimTeacherId;
                  return (
                    <div key={entry.id} className="rounded-md border border-[var(--color-line)] bg-white p-3 text-[12.5px]">
                      <div className="flex items-start justify-between gap-2">
                        <label className="flex items-center gap-2 font-semibold">
                          {canSubmit && (
                            <input
                              type="checkbox"
                              disabled={!selectable}
                              checked={selectable && activeSelectedIds.includes(entry.id)}
                              onChange={() => toggleClassId(entry.id)}
                            />
                          )}
                          <span className="font-mono">{entry.classDate} · {entry.courseCodeSnapshot}</span>
                        </label>
                        <span className="font-mono font-semibold">{entry.rate == null ? "—" : `৳${formatTaka(entry.rate)}`}</span>
                      </div>
                      <p className="mt-1 text-ink-2">{entry.teacherShortCode} · {entry.teacherName} · {entry.batchLabelSnapshot}</p>
                      <p className="mt-0.5 font-mono text-[11.5px] text-muted">
                        {fmtRange(entry.startMinutes, entry.endMinutes)}
                        {entry.changeKind ? ` · ${entry.changeKind}` : ""}
                        {entry.policyVersion != null ? ` · ${versionLabel(entry.policyVersion)}${entry.rateFrozen ? " frozen" : ""}` : ""}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        {entry.claim ? (
                          <Link href={`/extra-load/claims/${entry.claim.id}`} className="hover:underline">
                            <ClaimStatusBadge status={entry.claim.status} claimNumber={entry.claim.claimNumber} />
                          </Link>
                        ) : (
                          <span className="rounded-[10px] border border-[var(--color-line)] bg-wash px-2 py-0.5 text-[11px] font-medium text-ink-2">Unclaimed</span>
                        )}
                        {canSubmit && maySubmitFor(entry.teacherId) && entry.claim == null && (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={async () => {
                              if (await ask({
                                title: `Remove ${entry.courseCodeSnapshot} on ${entry.classDate}?`,
                                body: `This extra class will no longer count toward ${entry.teacherName}'s claim.`,
                                confirmLabel: "Remove extra class",
                              })) {
                                startTransition(async () => {
                                  const res = await deleteExtraLoadClassAction(entry.id);
                                  setResult(res);
                                  if (res.ok) router.refresh();
                                });
                              }
                            }}
                            className="inline-flex min-h-9 items-center gap-1 rounded border border-[var(--color-clay)]/40 px-2.5 text-[12px] font-semibold text-[var(--color-clay)]"
                          >
                            <Trash2 size={12} aria-hidden="true" /> Remove
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ===================================================================
          TAB 2: CLAIMS & REVIEW
         =================================================================== */}
      {activeTab === "claims" && (
        <div className="space-y-4">
          {canReview && reviewQueue.length > 0 && (
            <section className="ruled rounded-lg border-l-4 border-l-[var(--color-gold)] bg-gold-tint/50" aria-labelledby="waiting-review-heading">
              <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--color-line-soft)] px-4 py-3">
                <div>
                  <h2 id="waiting-review-heading" className="font-display text-[15px] font-semibold">Waiting for your review ({reviewQueue.length})</h2>
                  <p className="mt-0.5 text-[11.5px] text-ink-2">Claims submitted by another person that you are eligible to approve or reject.</p>
                </div>
              </header>
              <ul className="divide-y divide-[var(--color-line-soft)] px-4">
                {reviewQueue.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[12.5px]">
                    <div className="min-w-0">
                      <p className="font-semibold">
                        Claim #{c.claimNumber} · {c.teacherCodeSnapshot ? `${c.teacherCodeSnapshot} · ` : ""}{c.teacherNameSnapshot}
                        {c.sourceKind === "manual" && <span className="ml-1.5 rounded border border-[var(--color-line)] bg-white px-1.5 py-px text-[10.5px] font-medium text-ink-2">Manual</span>}
                      </p>
                      <p className="text-[11.5px] text-ink-2">
                        {c.classCount} {c.classCount === 1 ? "class" : "classes"} · <span className="font-mono font-semibold">৳{formatTaka(c.totalAmount)}</span>
                        {c.periodFrom && c.periodTo ? ` · ${c.periodFrom} to ${c.periodTo}` : ""} · submitted by {c.submittedByName}
                        {c.policyDrift?.drifted && <strong className="ml-1.5 text-[var(--color-clay)]">· Policy rate changed since submission</strong>}
                      </p>
                    </div>
                    <Link href={`/extra-load/claims/${c.id}`} className="inline-flex min-h-9 items-center gap-1 rounded-md bg-[var(--color-pine)] px-3 text-[12px] font-semibold text-white">
                      Review <ArrowRight size={13} aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="ruled rounded-lg">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-line-soft)] px-4 py-3">
              <div>
                <h2 className="font-display text-[15px] font-semibold">{canReview || canViewReports ? "All term claims" : "Your submitted claims"}</h2>
                <p className="mt-0.5 text-[11.5px] text-muted">Every claim preserves its frozen class records, policy versions and audit history.</p>
              </div>
              {(canViewReports || canReview) && (
                <form action={`/extra-load/export?termId=${termId}${claimFilter !== "all" ? `&status=${claimFilter}` : ""}`} method="POST">
                  <button type="submit" className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-3 text-[12px] font-semibold text-ink hover:bg-wash">
                    <Download size={13} aria-hidden="true" /> Export CSV
                  </button>
                </form>
              )}
            </header>

            <div className="flex flex-wrap gap-1.5 border-b border-[var(--color-line-soft)] px-4 py-2.5">
              {[
                ["all", `All (${claims.length})`],
                ["submitted", `Awaiting review (${claims.filter((c) => c.status === "submitted").length})`],
                ["approved", `Approved (${claims.filter((c) => c.status === "approved").length})`],
                ["in_payment", `In payment (${claims.filter((c) => c.status === "in_payment").length})`],
                ["paid", `Paid (${claims.filter((c) => c.status === "paid").length})`],
                ["closed_group", `Returned / Closed (${claims.filter((c) => claimMatchesFilter(c.status, "closed_group")).length})`],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setClaimFilter(id)}
                  className={`rounded-full border px-2.5 py-1 text-[11.5px] font-semibold ${
                    claimFilter === id
                      ? "border-[var(--color-pine)] bg-pine-tint text-[var(--color-pine)]"
                      : "border-[var(--color-line)] bg-white text-ink-2 hover:bg-wash"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Desktop table */}
            <div role="region" aria-label="Extra-load claims" tabIndex={0} className="table-region hidden overflow-x-auto p-4 md:block">
              <table className="w-full min-w-[760px] text-[12px] [&_td]:px-2.5 [&_td]:py-2.5 [&_th]:px-2.5 [&_th]:py-2">
                <thead>
                  <tr className="border-b border-[var(--color-line)] text-left">
                    <th>Claim</th><th>Teacher</th><th>Period</th><th>Classes</th><th>Amount</th><th>Status</th><th>Submitted / Reviewed</th><th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredClaims.length === 0 ? (
                    <tr><td colSpan={8} className="py-6 text-center text-muted">No claims match this filter.</td></tr>
                  ) : filteredClaims.map((c) => (
                    <tr key={c.id} className="border-b border-[var(--color-line-soft)] bg-white">
                      <td className="font-mono font-semibold">#{c.claimNumber}</td>
                      <td>
                        <span className="font-medium">{c.teacherCodeSnapshot ? `${c.teacherCodeSnapshot} · ` : ""}{c.teacherNameSnapshot}</span>
                        {c.sourceKind === "manual" && <span className="ml-1.5 rounded border border-[var(--color-line)] bg-wash px-1.5 py-px text-[10.5px] text-ink-2">Manual</span>}
                        {c.hasUnverifiedExternal && <span className="block text-[11px] text-gold-text">External teaching pending verification</span>}
                        {c.policyDrift?.drifted && <span className="block text-[11px] font-semibold text-[var(--color-clay)]">Policy rate changed since submission</span>}
                      </td>
                      <td className="whitespace-nowrap font-mono text-[11.5px]">{c.periodFrom && c.periodTo ? `${c.periodFrom} – ${c.periodTo}` : "Manual sheet"}</td>
                      <td className="font-mono">{c.classCount}</td>
                      <td className="whitespace-nowrap font-mono font-semibold">৳{formatTaka(c.totalAmount)}</td>
                      <td>
                        <ClaimStatusBadge status={c.status} />
                        {c.paymentBatchNumber != null && (
                          <span className="mt-0.5 block text-[11px] text-muted">
                            Batch #{c.paymentBatchNumber}{c.paymentReference ? ` · ${c.paymentReference}` : ""}
                          </span>
                        )}
                      </td>
                      <td className="text-[11.5px] text-ink-2">
                        <div>By {c.submittedByName}</div>
                        <div className="text-muted">{formatDhakaShort(c.submittedAt)}</div>
                        {c.reviewedByName && <div>Reviewed by {c.reviewedByName}</div>}
                      </td>
                      <td className="text-right">
                        <Link href={`/extra-load/claims/${c.id}`} className="inline-flex items-center gap-1 font-semibold text-[var(--color-pine)] hover:underline">
                          Open <ArrowRight size={12} aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <div className="space-y-2.5 p-3 md:hidden">
              {filteredClaims.length === 0 ? (
                <p className="py-5 text-center text-[12.5px] text-muted">No claims match this filter.</p>
              ) : filteredClaims.map((c) => (
                <div key={c.id} className="rounded-md border border-[var(--color-line)] bg-white p-3 text-[12.5px]">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold">Claim #{c.claimNumber} · {c.teacherNameSnapshot}</span>
                    <span className="font-mono font-semibold">৳{formatTaka(c.totalAmount)}</span>
                  </div>
                  <p className="mt-1 text-[11.5px] text-ink-2">
                    {c.classCount} classes · {c.sourceKind === "manual" ? "Manual" : `${c.periodFrom} – ${c.periodTo}`}
                  </p>
                  {c.policyDrift?.drifted && <p className="mt-1 text-[11.5px] font-semibold text-[var(--color-clay)]">Policy rate changed since submission</p>}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <ClaimStatusBadge status={c.status} />
                    <Link href={`/extra-load/claims/${c.id}`} className="inline-flex min-h-9 items-center gap-1 rounded-md border border-[var(--color-pine)] px-3 text-[12px] font-semibold text-[var(--color-pine)]">
                      Open <ArrowRight size={12} aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================
          TAB 3: PAYMENTS & TOP SHEETS
         =================================================================== */}
      {activeTab === "payments" && (canViewReports || canReview || canRecordPayments) && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-[var(--color-line)] bg-sheet px-4 py-3">
              <p className="text-[12px] text-muted">Approved · ready for batching</p>
              <p className="font-display mt-1 text-[22px] font-semibold">{approvedUnbatched.length} · ৳{formatTaka(approvedUnbatchedTotal)}</p>
            </div>
            <div className="rounded-lg border border-[var(--color-line)] bg-sheet px-4 py-3">
              <p className="text-[12px] text-muted">In prepared payment batches</p>
              <p className="font-display mt-1 text-[22px] font-semibold text-gold-text">{preparedBatches.length} · ৳{formatTaka(preparedBatchesTotal)}</p>
            </div>
            <div className="rounded-lg border border-[var(--color-line)] bg-sheet px-4 py-3">
              <p className="text-[12px] text-muted">Paid this term (immutable)</p>
              <p className="font-display mt-1 text-[22px] font-semibold text-[var(--color-pine)]">{paidBatches.length} · ৳{formatTaka(paidBatchesTotal)}</p>
            </div>
          </div>

          {canRecordPayments && (
            <section className="ruled rounded-lg border-l-4 border-l-[var(--color-pine)]" aria-labelledby="create-batch-heading">
              <header className="border-b border-[var(--color-line-soft)] px-4 py-3">
                <h2 id="create-batch-heading" className="font-display text-[15px] font-semibold">Create payment batch from approved claims</h2>
                <p className="mt-0.5 text-[11.5px] text-muted">Only approved claims can enter a payment batch. Frozen approved amounts cannot be altered here.</p>
              </header>
              {approvedUnbatched.length === 0 ? (
                <p className="p-4 text-[12.5px] text-muted">No approved unbatched claims in {termName} right now.</p>
              ) : (
                <div className="space-y-3 p-4">
                  <label>
                    <span className="micro-label mb-1 block">Batch title</span>
                    <input value={batchTitle} onChange={(e) => setBatchTitle(e.target.value)} maxLength={160} className={control} />
                  </label>
                  <div className="space-y-1.5">
                    {approvedUnbatched.map((c) => {
                      const isOwnTeacher = actorTeacherId != null && c.teacherId === actorTeacherId;
                      return (
                        <label
                          key={c.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-[12.5px]"
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              disabled={isOwnTeacher}
                              checked={!isOwnTeacher && validBatchClaimIds.includes(c.id)}
                              onChange={() => toggleBatchClaim(c.id)}
                            />
                            <span className="font-mono font-semibold">Claim #{c.claimNumber}</span>
                            <span>{c.teacherNameSnapshot}</span>
                            <span className="text-[11.5px] text-muted">({c.classCount} {c.classCount === 1 ? "class" : "classes"} · {c.sourceKind})</span>
                            {isOwnTeacher && <span className="text-[11px] font-semibold text-[var(--color-clay)]">Own teacher record — another officer must settle</span>}
                          </span>
                          <span className="font-mono font-semibold">৳{formatTaka(c.totalAmount)}</span>
                        </label>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-line-soft)] pt-3">
                    <p className="text-[12.5px]">
                      Selected: <strong>{validBatchClaimIds.length}</strong> · <strong className="font-mono">৳{formatTaka(selectedBatchTotal)}</strong>
                      {selectedBatchTotal > 0 && <span className="ml-1.5 text-muted">({amountInWords(selectedBatchTotal)})</span>}
                    </p>
                    <button
                      type="button"
                      disabled={pending || validBatchClaimIds.length === 0 || batchTitle.trim().length < 2}
                      onClick={handleCreateBatch}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-4 text-[12.5px] font-semibold text-white disabled:opacity-50"
                    >
                      <Plus size={14} aria-hidden="true" /> {pending ? "Creating…" : "Create payment batch"}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Payment batches table */}
          <section className="ruled rounded-lg">
            <header className="border-b border-[var(--color-line-soft)] px-4 py-3">
              <h2 className="font-display text-[15px] font-semibold">Payment batches</h2>
            </header>
            <div role="region" aria-label="Payment batches" tabIndex={0} className="table-region overflow-x-auto p-4">
              <table className="w-full min-w-[680px] text-[12px] [&_td]:px-2.5 [&_td]:py-2.5 [&_th]:px-2.5 [&_th]:py-2">
                <thead>
                  <tr className="border-b border-[var(--color-line)] text-left">
                    <th>Batch</th><th>Title</th><th>Status</th><th>Claims / Classes</th><th>Frozen total</th><th>Payment reference</th><th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.length === 0 ? (
                    <tr><td colSpan={7} className="py-5 text-center text-muted">No payment batches created for this term yet.</td></tr>
                  ) : batches.map((b) => (
                    <tr key={b.id} className="border-b border-[var(--color-line-soft)] bg-white">
                      <td className="font-mono font-semibold">#{b.batchNumber}</td>
                      <td className="font-medium">{b.title}</td>
                      <td><BatchStatusBadge status={b.status} /></td>
                      <td className="font-mono">{b.claimCount} / {b.totalClasses}</td>
                      <td className="font-mono font-semibold">৳{formatTaka(b.totalAmount)}</td>
                      <td className="text-[11.5px]">
                        {b.paymentReference ? <span className="font-mono">{b.paymentReference} ({b.paidDate})</span> : b.cancelReason ? <span className="text-muted">Cancelled: {b.cancelReason}</span> : <span className="text-muted">Not disbursed yet</span>}
                      </td>
                      <td className="text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-2">
                          <Link href={`/extra-load/batches/${b.id}`} className="font-semibold text-[var(--color-pine)] hover:underline">Open</Link>
                          {b.status !== "cancelled" && (
                            <Link href={`/extra-load/batches/${b.id}/print`} target="_blank" className="inline-flex items-center gap-1 text-ink hover:underline">
                              <Printer size={12} aria-hidden="true" /> Top sheet
                            </Link>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Print center */}
          <section className="ruled rounded-lg">
            <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--color-line-soft)] px-4 py-3">
              <div>
                <h2 className="font-display text-[15px] font-semibold">Print center</h2>
                <p className="mt-0.5 text-[11.5px] text-muted">Official Top Sheet prints approved/paid claims only. Preliminary Draft Top Sheet stamps unapproved records clearly.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href={`/extra-load/top-sheet/print`} target="_blank" className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-[var(--color-ink)] px-3 text-[12px] font-semibold text-white">
                  <Printer size={13} aria-hidden="true" /> Official Top Sheet (approved)
                </Link>
                <Link href={`/extra-load/top-sheet/print?scope=draft&from=${from}&to=${to}`} target="_blank" className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-3 text-[12px] font-semibold text-ink hover:bg-wash">
                  <FileText size={13} aria-hidden="true" /> Draft Top Sheet
                </Link>
              </div>
            </header>
            <div className="p-4">
              <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label><span className="micro-label mb-1 block">Date-range sheet from</span><input type="date" value={from} min={termStart} max={termEnd} onChange={(e) => setFrom(e.target.value)} className={control} /></label>
                <label><span className="micro-label mb-1 block">To</span><input type="date" value={to} min={termStart} max={termEnd} onChange={(e) => setTo(e.target.value)} className={control} /></label>
              </div>
              <div role="region" aria-label="Eligible teachers and recorded sheets" tabIndex={0} className="table-region overflow-x-auto">
                <table className="w-full min-w-[540px] text-[12px] [&_td]:px-2 [&_th]:px-2">
                  <thead><tr className="border-b border-[var(--color-line)] text-left"><th className="py-1.5">Teacher</th><th>Workload h</th><th>Recorded classes</th><th>Amount</th><th className="text-right">Date-range sheet</th></tr></thead>
                  <tbody>
                    {printable.length === 0 ? (
                      <tr><td colSpan={5} className="py-4 text-muted">No eligible teachers or recorded classes.</td></tr>
                    ) : printable.map((row) => (
                      <tr key={row.teacher.id} className="border-b border-[var(--color-line-soft)]">
                        <td className="py-2 font-medium">
                          {row.teacher.fullName}
                          {!eligibleNow(row.assignedWorkloadUnits) && <span className="block text-[11px] text-muted">Existing records only</span>}
                          {row.hasUnverifiedExternal && <span className="block text-[11px] text-muted">External teaching pending verification</span>}
                        </td>
                        <td className="font-mono">{formatWorkloadUnits(row.assignedWorkloadUnits)}</td>
                        <td className="font-mono">{row.classCount}</td>
                        <td className="font-mono">
                          {row.amount == null ? "Not priced" : `৳${formatTaka(row.amount)}`}
                          {row.rates.length > 1 && <span className="block text-[10.5px] text-muted">{row.rates.map(formatTaka).join(" / ")} by date</span>}
                        </td>
                        <td className="text-right">
                          <Link href={`/extra-load/teacher/${row.teacher.id}/print?from=${from}&to=${to}`} target="_blank" className="inline-flex items-center gap-1 text-[var(--color-pine)] hover:underline">
                            <FileText size={12} aria-hidden="true" /> Print
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-[11px] text-muted">
                {rate == null ? "Payments are not priced until a baseline policy is approved." : `Rate today: ৳${formatTaka(rate)} per class${multipleRates ? "; approved claims keep their frozen rate" : ""}.`} Signatures remain blank on print.
              </p>
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================
          TAB 4: MANUAL ENTRIES (review_extra_load ONLY — NOT accounts_officer)
         =================================================================== */}
      {activeTab === "manual" && canReview && (
        <section className="ruled rounded-lg">
          <header className="border-b border-[var(--color-line-soft)] px-4 py-3">
            <h2 className="font-display text-[15px] font-semibold">Manual top-sheet entries</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">
              For visiting or external teachers who keep their detailed sheet outside this portal. Submit a draft entry as a manual claim so a second reviewer approves it before Accounts pays it.
            </p>
          </header>
          <div className="grid gap-4 p-4 xl:grid-cols-[1fr_1.3fr]">
            <form
              ref={manualForm}
              className="grid grid-cols-2 gap-2.5"
              onSubmit={(event) => { event.preventDefault(); runForm(manualForm.current!, createManualTopSheetRowAction); }}
            >
              <label className="col-span-2"><span className="micro-label mb-1 block">Teacher name</span><input name="teacherName" placeholder="e.g. Visiting Faculty Name" className={control} required /></label>
              <label><span className="micro-label mb-1 block">Number of classes</span><input name="classCount" type="number" min="1" step="1" className={control} required /></label>
              <label><span className="micro-label mb-1 block">Rate override (optional)</span><input name="rateOverride" type="number" min="0" step="0.01" placeholder={rate == null ? "not recorded" : String(rate)} className={control} /></label>
              <label><span className="micro-label mb-1 block">Amount override</span><input name="amountOverride" type="number" min="0" step="0.01" placeholder="auto" className={control} /></label>
              <label><span className="micro-label mb-1 block">Note</span><input name="notes" placeholder="optional" className={control} /></label>
              <button disabled={pending} className="col-span-2 min-h-10 rounded-md border border-[var(--color-pine)] px-3 py-2 text-[12px] font-semibold text-[var(--color-pine)] hover:bg-pine-tint">
                Add manual entry
              </button>
            </form>
            <div className="space-y-2">
              {manualRows.length === 0 ? (
                <p className="rounded-md border border-dashed border-[var(--color-line)] p-4 text-center text-[12px] text-muted">No manual teachers added.</p>
              ) : manualRows.map((row) => (
                <div key={row.id} className="flex flex-wrap items-center gap-2.5 rounded-md border border-[var(--color-line-soft)] bg-white px-3 py-2.5 text-[12px]">
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold">{row.teacherName}</span>
                    <span className="ml-2 font-mono text-ink-2">{row.classCount} × class · {row.amount == null ? "Not priced" : `৳${formatTaka(row.amount)}`}</span>
                    {row.notes && <p className="text-[11px] text-muted">{row.notes}</p>}
                  </div>
                  {row.claim ? (
                    <Link href={`/extra-load/claims/${row.claim.id}`} className="hover:underline">
                      <ClaimStatusBadge status={row.claim.status} claimNumber={row.claim.claimNumber} />
                    </Link>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={pending || row.classCount < 1 || row.amount == null}
                        onClick={() => handleSubmitManualClaim(row)}
                        className="inline-flex min-h-8 items-center gap-1 rounded bg-[var(--color-pine)] px-2.5 text-[11.5px] font-semibold text-white disabled:opacity-50"
                      >
                        <Send size={11} aria-hidden="true" /> Submit claim
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove manual row for ${row.teacherName}`}
                        disabled={pending}
                        onClick={() => startTransition(async () => {
                          const res = await deleteManualTopSheetRowAction(row.id);
                          setResult(res);
                          if (res.ok) router.refresh();
                        })}
                        className="rounded p-1 text-[var(--color-clay)] hover:bg-clay-tint"
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

export { CLAIM_STATUS_LABELS };
