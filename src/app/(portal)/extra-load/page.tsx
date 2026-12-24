import Link from "next/link";
import { TermWriteProvider } from "@/components/term-write-context";
import { Badge, PageHeader, StatCard } from "@/components/ui";
import { ExtraLoadWorkspace, type ChangeClaim, type ExtraLoadTab } from "@/components/extra-load/extra-load-workspace";
import { db } from "@/db";
import { extraLoadClasses } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { loadClassChangeState } from "@/lib/class-change-store";
import { claimableChange } from "@/lib/class-changes";
import { getExtraLoadData } from "@/lib/academic-operations";
import { can, requireActor } from "@/lib/auth";
import { isExtraLoadEligible } from "@/lib/extra-load";
import { isFrozenClaimStatus } from "@/lib/extra-load-claims";
import { loadTermClaims, loadTermPaymentBatches } from "@/lib/extra-load-claim-store";
import { formatWorkloadUnits } from "@/lib/workload";
import { formatTaka, fromPaisa, rateTrace, toPaisa, versionLabel } from "@/lib/policy-versions";
import { dhakaToday } from "@/lib/calendar-records";

export const dynamic = "force-dynamic";

/** RUT-05B D-6: `?change=<id>` offers the signed-in teacher's make-up or covered class, locked to the change's class, date and time. */
async function changeClaim(raw: string | undefined, teacherId: number | null, data: Awaited<ReturnType<typeof getExtraLoadData>>["data"]): Promise<ChangeClaim | null> {
  if (raw == null || raw === "") return null;
  const changeId = Number(raw);
  if (!Number.isInteger(changeId) || changeId <= 0) return { ok: false, changeId: 0, reason: "That class change link is invalid." };
  if (teacherId == null) return { ok: false, changeId, reason: "Only the teacher who taught the class can record it as extra load." };
  const state = await loadClassChangeState(data);
  const recorded = await db.select({ classChangeId: extraLoadClasses.classChangeId, classDate: extraLoadClasses.classDate, startMinutes: extraLoadClasses.startMinutes, endMinutes: extraLoadClasses.endMinutes })
    .from(extraLoadClasses).where(eq(extraLoadClasses.teacherId, teacherId));
  const check = claimableChange(state.ctx, changeId, teacherId, state.today, recorded);
  if (!check.ok) return { ok: false, changeId, reason: check.reason };
  const teacher = data.teachers.find((row) => row.id === teacherId);
  return {
    ok: true, changeId, teacherId, teacherName: teacher ? `${teacher.shortCode} · ${teacher.fullName}` : "—",
    role: check.role === "makeup" ? "Make-up" : "Substitute", classDate: check.change.classDate,
    startMinutes: check.entry.startMinutes, endMinutes: check.entry.endMinutes,
    classLabel: `${check.entry.courseCode} · ${check.entry.courseTitle} · ${check.entry.audience}`,
  };
}

export default async function ExtraLoadPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const source = await getExtraLoadData();
  const actor = await requireActor();
  const params = await searchParams;
  const changeParam = params.change;
  const tabParam = typeof params.tab === "string" ? params.tab : undefined;

  const [canReview, canViewReports, canRecordPayments] = await Promise.all([
    can(actor, "review_extra_load"),
    can(actor, "view_payment_reports"),
    can(actor, "record_extra_load_payments"),
  ]);
  const submitAny = actor.assignments.some((assignment) => assignment.role === "system_administrator");
  const canSubmit = (actor.teacherId != null && await can(actor, "submit_extra_load", { kind: "teacher", teacherId: actor.teacherId }))
    || submitAny;
  const isBroadViewer = canReview || canViewReports || canRecordPayments;

  const [allClaims, batches, claim] = await Promise.all([
    loadTermClaims(source.data.term.id),
    isBroadViewer ? loadTermPaymentBatches(source.data.term.id) : Promise.resolve([]),
    canSubmit ? changeClaim(typeof changeParam === "string" ? changeParam : undefined, actor.teacherId, source.data) : Promise.resolve(null),
  ]);

  const visibleClaims = isBroadViewer
    ? allClaims
    : allClaims.filter((c) => actor.teacherId != null && c.teacherId === actor.teacherId);

  const defaultTab: ExtraLoadTab = claim
    ? "classes"
    : canRecordPayments && !canReview && !canSubmit
      ? "payments"
      : canReview && !canSubmit
        ? "claims"
        : "classes";

  const requestedTab: ExtraLoadTab = tabParam === "classes" || tabParam === "claims" || tabParam === "payments" || tabParam === "manual"
    ? tabParam
    : defaultTab;

  const activeTab: ExtraLoadTab =
    requestedTab === "manual" && !canReview ? defaultTab
    : requestedTab === "payments" && !isBroadViewer ? defaultTab
    : requestedTab;

  const threshold = source.policy?.extraLoadThresholdCredits ?? null;
  const eligibleCount = threshold == null ? 0 : source.teacherSummaries.filter((row) => isExtraLoadEligible(row.assignedWorkloadUnits, threshold)).length;
  const awaitingReviewCount = visibleClaims.filter((c) => c.status === "submitted").length;
  const approvedClaims = visibleClaims.filter((c) => isFrozenClaimStatus(c.status));
  const approvedTotal = fromPaisa(approvedClaims.reduce((sum, c) => sum + toPaisa(c.totalAmount), 0));
  const paidCount = visibleClaims.filter((c) => c.status === "paid").length;

  return (
    <TermWriteProvider value={source.data.writeContext}>
      <div>
        <PageHeader
          context={`${source.data.term.name} · Classes`}
          title="Extra class load"
          description="Record extra classes above the workload credit-hours threshold, submit claims for second-person review, and track Accounts payment batches and official Top Sheets."
          actions={
            source.policy
              ? <Badge tone="gold">{formatTaka(source.policy.extraClassRate)} Tk / class today · {versionLabel(source.policyVersion!)}</Badge>
              : <Badge tone="clay">Payment policy not recorded</Badge>
          }
        />

        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Eligible teachers"
            value={eligibleCount}
            sub={threshold == null ? "threshold not recorded" : `workload credit-hours > ${formatWorkloadUnits(threshold)} today`}
          />
          <StatCard
            label="Recorded classes"
            value={source.classes.length}
            sub={`${source.classes.filter((c) => c.claim == null).length} unclaimed · ${source.classes.filter((c) => c.claim != null).length} in claims`}
          />
          <StatCard
            label="Claims awaiting review"
            value={awaitingReviewCount}
            sub={`${visibleClaims.length} total claim${visibleClaims.length === 1 ? "" : "s"} this term`}
            tone={awaitingReviewCount > 0 ? "warn" : "default"}
          />
          <StatCard
            label="Approved / paid total"
            value={`৳${formatTaka(approvedTotal)}`}
            sub={`${approvedClaims.length} approved (${paidCount} paid)`}
            tone="good"
          />
        </div>

        {source.policyMissing && (
          <p role="status" className="mb-4 rounded-md border border-[var(--color-clay)]/40 bg-clay-tint px-4 py-3 text-[12.5px]">
            This term has no approved payment policy, so nothing is priced and new extra classes or claims cannot be submitted. An administrator can propose the baseline on{" "}
            <Link href="/settings#policy" className="font-semibold underline underline-offset-2">Settings</Link>; a second administrator approves it.
          </p>
        )}
        {source.versionsUsed.length > 1 && (
          <p className="mb-4 text-[12px] text-muted">Rates applied by class date: {rateTrace(source.versionsUsed)}.</p>
        )}

        <ExtraLoadWorkspace
          termId={source.data.term.id}
          termName={source.data.term.name}
          termStart={source.data.term.startDate}
          termEnd={source.data.term.endDate}
          today={dhakaToday()}
          activeTab={activeTab}
          actorId={actor.id}
          actorTeacherId={actor.teacherId}
          canSubmit={canSubmit}
          submitAny={submitAny}
          canReview={canReview}
          canViewReports={canViewReports}
          canRecordPayments={canRecordPayments}
          policyMissing={source.policyMissing}
          threshold={threshold}
          rate={source.policy?.extraClassRate ?? null}
          multipleRates={source.versionsUsed.length > 1}
          claim={claim}
          groups={source.groups}
          entries={source.classes}
          summaries={source.teacherSummaries}
          manualRows={source.manualSummaries}
          claims={visibleClaims}
          batches={batches}
        />
      </div>
    </TermWriteProvider>
  );
}
