import Link from "next/link";
import { ArrowRight, Globe, ShieldAlert, FileCheck2 } from "lucide-react";
import { getPublicationReview, overviewNotice } from "@/lib/publication-review-data";
import { analyzeSchedule } from "@/lib/conflicts";
import { batchesOfTerm } from "@/lib/routine-projection";
import { fmtDate, fmtRange, DAY_NAMES } from "@/lib/time";
import { todayIndex } from "@/lib/teacher-routine-data";
import { dhakaToday } from "@/lib/calendar-records";
import { weeklyMinutesPlaced } from "@/lib/workload";
import { sharingLabel, type MeetingView } from "@/lib/serialize";
import { dashboardLeave } from "@/lib/leave-data";
import { loadExtraLoadCues } from "@/lib/extra-load-claim-store";
import { formatTaka } from "@/lib/policy-versions";
import { ActiveTermUnavailable } from "@/lib/term-state";
import type { Actor } from "@/lib/auth";
import { PageHeader, Panel, Badge, EmptyNote, StatusText } from "@/components/ui";

const linkClass = "inline-flex items-center gap-1 text-[13px] font-medium text-[var(--color-pine)] underline-offset-2 hover:underline";

export async function DashboardView({ actor }: { actor: Actor }) {
  let review;
  try {
    review = await getPublicationReview();
  } catch (error) {
    if (error instanceof ActiveTermUnavailable) {
      return (
        <p className="text-[13.5px] text-ink-2">
          <Link href="/terms" className={linkClass}>
            Open Academic terms <ArrowRight size={13} aria-hidden="true" />
          </Link>
        </p>
      );
    }
    throw error;
  }
  const { data } = review;
  const notice = overviewNotice(review);
  const leave = await dashboardLeave();
  const linkedTeacher = actor.teacherId != null;
  const extraCues = await loadExtraLoadCues(actor, data.term.id);
  const issues = analyzeSchedule({
    meetings: data.meetings,
    externals: data.externals,
    breaks: data.breaks,
    grid: data.timeGrid,
    maintenance: data.maintenance,
    windows: data.windows,
  });
  const blockers = issues.filter((i) => i.severity === "blocker");
  const warnings = issues.filter((i) => i.severity === "warning");

  const termBatches = batchesOfTerm(data);
  const streamCount = (stream: "HSC" | "DIPLOMA") => termBatches.filter((batch) => batch.stream === stream).length;
  const vacancies = data.coverage.filter((c) => c.status === "vacancy");
  const partial = data.coverage.filter((c) => c.status === "partial" || c.status === "unscheduled");
  const { expected: expectedMinutes, placed: placedMinutes, percent: coveragePct } = weeklyMinutesPlaced(data.coverage);
  const pendingExternal = data.externals.filter((e) => e.verificationStatus === "pending");

  // Only a version in the published state counts; a draft never implies publication (#30).
  const publishedVersion = data.versions.find((v) => v.state === "published") ?? null;
  const snapshotMeetings: MeetingView[] = data.publishedSnapshot?.meetings ?? [];
  const todayIdx = todayIndex();
  const todaysClasses = snapshotMeetings
    .filter((m) => m.dayOfWeek === todayIdx)
    .sort((a, b) => a.startMinutes - b.startMinutes);
  const term = data.term.name;

  const headline = publishedVersion
    ? `Version ${publishedVersion.versionNumber} of the ${term} routine is published`
    : blockers.length
      ? `The ${term} routine is not published yet`
      : `The ${term} routine is ready to publish`;
  const draftSentence = blockers.length
    ? `${blockers.length} blocking ${blockers.length === 1 ? "conflict" : "conflicts"} in the working draft must be resolved before ${publishedVersion ? "a new version" : "the routine"} can be published.`
    : `The working draft has no blocking conflicts and can be reviewed for publication.`;
  const publicSentence = publishedVersion
    ? `${!publishedVersion.effectiveFrom ? "" : publishedVersion.effectiveFrom > dhakaToday() ? `It takes effect on ${fmtDate(publishedVersion.effectiveFrom)}. ` : `It has been in effect since ${fmtDate(publishedVersion.effectiveFrom)}. `}It is what students and teachers see on the public page.`
    : "Until then, students and teachers see no routine on the public page.";

  const figures = [
    { label: "Active batches", value: termBatches.length, sub: `${streamCount("HSC")} HSC · ${streamCount("DIPLOMA")} Diploma` },
    { label: "Teaching groups", value: data.coverage.length, sub: `${data.coverage.filter((c) => c.audience.includes("+")).length} merged or shared` },
    { label: "Weekly minutes placed", value: `${coveragePct}%`, sub: `${placedMinutes.toLocaleString("en-US")} of ${expectedMinutes.toLocaleString("en-US")}` },
    { label: "Unassigned teaching groups", value: vacancies.length, sub: vacancies.map((v) => v.courseCode).join(", ") || "Every group has a teacher" },
    { label: "External bookings to confirm", value: pendingExternal.length, sub: `${data.externals.length} on record` },
  ];

  return (
    <div>
      <PageHeader
        context={term}
        title="Dashboard"
        actions={
          <>
            <Link href="/public/routine" target="_blank" className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-sheet px-3.5 text-[13.5px] font-medium">
              <Globe size={15} strokeWidth={1.8} aria-hidden="true" /> Public view<span className="sr-only"> (opens in a new tab)</span>
            </Link>
            {blockers.length ? (
              <Link href="/conflicts" className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-3.5 text-[13.5px] font-semibold text-white">
                <ShieldAlert size={15} strokeWidth={1.8} aria-hidden="true" /> Resolve blockers
              </Link>
            ) : (
              <Link href="/publications" className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-3.5 text-[13.5px] font-semibold text-white">
                <FileCheck2 size={15} strokeWidth={1.8} aria-hidden="true" /> Submit or review
              </Link>
            )}
          </>
        }
      />

      {notice && (
        <div role="status" className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-l-[5px] px-4 py-3 ${notice.kind === "approve" ? "border-[var(--color-gold)] bg-gold-tint" : "border-[var(--color-pine)] bg-wash"}`}>
          <div className="min-w-0">
            <p className="text-[14px] font-semibold">{notice.kind === "approve" ? "Routine draft awaits your approval" : "Approved routine ready to publish"}</p>
            <p className="text-[12.5px] text-ink-2">{notice.kind === "approve"
              ? `Submitted by ${notice.request.submittedBy}: ${notice.request.changeSummary}`
              : `Approved by ${notice.request.decidedBy}. Publishing makes it the public routine.`}</p>
          </div>
          <Link href="/publications" className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-[var(--color-pine)] px-3.5 text-[13.5px] font-semibold text-white">
            {notice.kind === "approve" ? "Review" : "Open"} <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      )}

      {(leave.toDecide > 0 || leave.next) && (
        <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-l-[5px] border-[var(--color-line)] border-l-[var(--color-gold)] bg-sheet px-4 py-3">
          <div className="min-w-0">
            {leave.toDecide > 0 && <p className="text-[14px] font-semibold">{leave.toDecide} leave {leave.toDecide === 1 ? "application" : "applications"} to decide</p>}
            {leave.next && <p className="text-[13px] text-ink-2">Your {leave.next.status === "pending" ? "pending" : "approved"} {leave.next.typeName ?? "leave"}: {leave.next.dates}</p>}
          </div>
          <Link href={leave.toDecide > 0 ? "/leave/decide" : `/leave/${leave.next!.id}`} className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3.5 text-[13.5px] font-semibold text-[var(--color-pine)]">
            {leave.toDecide > 0 ? "Decide" : "Open"} <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      )}

      {(extraCues.reviewClaims.length > 0 || extraCues.approvedUnbatchedCount > 0 || extraCues.preparedBatchCount > 0) && (
        <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-l-[5px] border-[var(--color-line)] border-l-[var(--color-pine)] bg-sheet px-4 py-3">
          <div className="min-w-0">
            {extraCues.reviewClaims.length > 0 && (
              <p className="text-[14px] font-semibold">
                {extraCues.reviewClaims.length} extra-load {extraCues.reviewClaims.length === 1 ? "claim awaits" : "claims await"} your review
              </p>
            )}
            {(extraCues.approvedUnbatchedCount > 0 || extraCues.preparedBatchCount > 0) && (
              <p className="text-[13px] text-ink-2">
                {extraCues.approvedUnbatchedCount > 0 ? `${extraCues.approvedUnbatchedCount} approved claim(s) (৳${formatTaka(extraCues.approvedUnbatchedAmount)}) ready for batching` : ""}
                {extraCues.approvedUnbatchedCount > 0 && extraCues.preparedBatchCount > 0 ? " · " : ""}
                {extraCues.preparedBatchCount > 0 ? `${extraCues.preparedBatchCount} prepared batch(es) (৳${formatTaka(extraCues.preparedBatchAmount)}) awaiting disbursement` : ""}
              </p>
            )}
          </div>
          <Link
            href={extraCues.reviewClaims.length > 0 ? "/extra-load?tab=claims" : "/extra-load?tab=payments"}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[var(--color-pine)] bg-white px-3.5 text-[13.5px] font-semibold text-[var(--color-pine)]"
          >
            {extraCues.reviewClaims.length > 0 ? "Review claims" : "Open payments"} <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      )}

      <section aria-labelledby="readiness-heading" className="grid gap-6 rounded-lg border border-[var(--color-line)] bg-sheet px-5 py-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div>
          <h2 id="readiness-heading" className="font-display text-[21px] font-semibold leading-snug">{headline}</h2>
          <p className="mt-1.5 max-w-[62ch] text-[14px] leading-relaxed text-ink-2">
            {publishedVersion ? `${publicSentence} ${draftSentence}` : `${draftSentence} ${publicSentence}`}
          </p>
        </div>
        <ul aria-label="Publication checklist" className="space-y-2 text-[13.5px]">
          <ChecklistRow tone={coveragePct >= 100 ? "ok" : "warn"} label="Required weekly minutes placed" value={`${coveragePct}%`} />
          <ChecklistRow tone={blockers.length ? "block" : "ok"} label="Blocking conflicts" value={blockers.length} />
          <ChecklistRow tone={warnings.length ? "warn" : "ok"} label="Warnings published with the routine" value={warnings.length} />
          <ChecklistRow tone={vacancies.length ? "block" : "ok"} label="Unassigned teaching groups" value={vacancies.length} />
        </ul>
      </section>

      <dl className="my-6 grid grid-cols-2 border-y border-[var(--color-line)] sm:grid-cols-3 xl:grid-cols-5">
        {figures.map((figure) => (
          <div key={figure.label} className="border-[var(--color-line-soft)] px-1 py-3.5 sm:px-4 xl:border-l xl:first:border-l-0 xl:first:pl-0">
            <dt className="text-[12.5px] text-muted">{figure.label}</dt>
            <dd className="mt-0.5">
              <span className="font-display tabular block text-[26px] font-semibold leading-tight">{figure.value}</span>
              <span className="block text-[12px] leading-snug text-muted">{figure.sub}</span>
            </dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Panel
          title={blockers.length ? "Blocking conflicts" : "Warnings"}
          sub={`${blockers.length} blocking · ${warnings.length} warnings in the working draft`}
          actions={<Link href="/conflicts" className={linkClass}>Open Validation <ArrowRight size={13} aria-hidden="true" /></Link>}
        >
          {issues.length === 0 ? (
            <EmptyNote>No clashes: teachers, rooms and batches are each booked once at a time, and breaks and class windows are respected.</EmptyNote>
          ) : (
            <ul className="-my-2 divide-y divide-[var(--color-line-soft)]">
              {(blockers.length ? blockers : warnings).slice(0, 6).map((issue) => (
                <li key={issue.id} className="py-2.5">
                  <p className="text-[13.5px] font-medium">{issue.title}</p>
                  <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">{issue.detail}</p>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <div className="space-y-5">
          <Panel
            title={`Today · ${DAY_NAMES[todayIdx]}`}
            sub={publishedVersion ? `From published version ${publishedVersion.versionNumber}` : undefined}
            actions={linkedTeacher ? <Link href="/my-day" className={linkClass}>Your classes in My day <ArrowRight size={13} aria-hidden="true" /></Link> : undefined}
          >
            {!publishedVersion ? (
              <EmptyNote>No published classes today, because no routine has been published. <Link href="/routine" className={linkClass}>Open the working draft</Link></EmptyNote>
            ) : todaysClasses.length === 0 ? (
              <EmptyNote>No classes are scheduled today in the published routine.</EmptyNote>
            ) : (
              <ul className="-my-2 divide-y divide-[var(--color-line-soft)]">
                {todaysClasses.map((m) => (
                  <li key={m.id} className="py-2.5 text-[13px]">
                    <p className="flex flex-wrap items-baseline gap-x-3">
                      <span className="font-mono text-[12.5px] text-ink-2">{fmtRange(m.startMinutes, m.endMinutes)}</span>
                      <span className="font-mono font-semibold">{m.courseCode}</span>
                      <span className="font-mono text-[12.5px] text-ink-2">{m.rooms.map((r) => r.code).join("/") || "No room"}</span>
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted">
                      {m.teachers.map((t) => t.shortCode).join(", ") || "Teacher to be assigned"}
                      <Badge tone="sage">{m.audiences.map((a) => `${a.stream === "HSC" ? "HSC" : "Diploma"}-${a.batchLabel}`).join(" + ")}</Badge>
                      {sharingLabel(m) ? <Badge tone="gold">{sharingLabel(m)}</Badge> : null}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Scheduling gaps" actions={<Link href="/courses" className={linkClass}>Courses <ArrowRight size={13} aria-hidden="true" /></Link>}>
            {vacancies.length + partial.length === 0 ? (
              <EmptyNote>Every required class is fully scheduled and has a teacher.</EmptyNote>
            ) : (
              <ul className="space-y-2 text-[13px]">
                {[...vacancies, ...partial].slice(0, 6).map((c) => (
                  <li key={c.teachingGroupId} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="font-mono font-semibold">{c.courseCode}</span>
                    <span className="text-ink-2">{c.audience}</span>
                    <StatusText tone={c.status === "vacancy" ? "block" : "warn"}>
                      {c.status === "vacancy" ? "No teacher assigned" : `${c.scheduledMinutes} of ${c.expectedWeeklyMinutes} minutes placed`}
                    </StatusText>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Cross-department commitments" actions={<Link href="/od" className={linkClass}>Register <ArrowRight size={13} aria-hidden="true" /></Link>}>
            <p className="text-[13px] leading-relaxed text-ink-2">
              {pendingExternal.length
                ? `${pendingExternal.length} of ${data.externals.length} bookings by other departments still need confirming. Until they are confirmed, the portal cannot say that a room or teacher is free at those times.`
                : `All ${data.externals.length} bookings by other departments are confirmed.`}
            </p>
            <dl className="mt-3 grid grid-cols-4 gap-2 text-center">
              {(["A", "B", "C", "D"] as const).map((level) => (
                <div key={level} className="rounded-md border border-[var(--color-line-soft)] bg-wash px-2 py-2">
                  <dt className="text-[12px] text-muted">Level {level}</dt>
                  <dd className="font-display tabular text-[20px] font-semibold">{data.externals.filter((e) => e.completenessLevel === level).length}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-[12px] text-muted">Level A records are complete; level D records are unresolved notes.</p>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function ChecklistRow({ tone, label, value }: { tone: "ok" | "warn" | "block"; label: string; value: string | number }) {
  const word = tone === "ok" ? "Done" : tone === "warn" ? "Check" : "Needs action";
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-2.5">
      <StatusText tone={tone} className="w-[7.5rem]">{word}</StatusText>
      <span>{label}</span>
      <span className="tabular font-semibold">{value}</span>
    </li>
  );
}
