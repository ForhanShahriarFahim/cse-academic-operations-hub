import { TermWriteProvider } from "@/components/term-write-context";
import Link from "next/link";
import { INSTITUTION } from "@/lib/constants";
import { analyzeSchedule } from "@/lib/conflicts";
import { fmtDate } from "@/lib/time";
import { getPublicationReview } from "@/lib/publication-review-data";
import { statusWord } from "@/lib/publication-review";
import { PageHeader, Badge, Panel, StatCard, EmptyNote } from "@/components/ui";
import { RoutineRequestPanel } from "@/components/routine-request-panel";
import { PublicContactOptOuts } from "@/components/public-contact-opt-outs";
import { Eye, History } from "lucide-react";

export const dynamic = "force-dynamic";

const stamp = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: INSTITUTION.timeZone }) : null;

function Person({ name, at, note }: { name: string | null; at: string | null; note?: string | null }) {
  if (!name) return <span className="text-muted">—</span>;
  return <>
    {name}
    {at && <span className="block text-[10.5px] text-muted">{stamp(at)}</span>}
    {note && <span className="mt-0.5 block text-[10.5px] italic text-muted">“{note}”</span>}
  </>;
}

export default async function PublicationsPage() {
  const review = await getPublicationReview();
  const { data } = review;
  const issues = analyzeSchedule({
    meetings: data.meetings,
    externals: data.externals,
    breaks: data.breaks,
    grid: data.timeGrid,
    maintenance: data.maintenance,
    windows: data.windows,
  });
  const blockers = issues.filter((i) => i.severity === "blocker").length;
  const warnings = issues.filter((i) => i.severity === "warning").length;
  const published = data.versions.find((v) => v.state === "published");
  // The server compares this with the latest version under its publication lock (BUG-25).
  const latest = data.versions.reduce<(typeof data.versions)[number] | null>((top, v) => !top || v.versionNumber > top.versionNumber || (v.versionNumber === top.versionNumber && v.id > top.id) ? v : top, null);
  const draftMeetingCount = data.meetings.length;
  const deltas = published ? draftMeetingCount - published.meetingCount : 0;
  const requestByVersion = new Map(review.history.filter((r) => r.publishedVersionId != null).map((r) => [r.publishedVersionId!, r]));
  const unpublished = review.history.filter((r) => ["rejected", "withdrawn", "closed"].includes(r.status));
  const open = review.open;
  const requestStat = !open ? { value: "None", sub: "No draft is awaiting approval", tone: "default" as const }
    : open.changed ? { value: "Changed", sub: "Edited after submission; submit again", tone: "bad" as const }
    : open.status === "approved" ? { value: "Approved", sub: `By ${open.decidedBy}; ready to publish`, tone: "good" as const }
    : { value: "Awaiting", sub: `Submitted by ${open.submittedBy}`, tone: "default" as const };

  return <TermWriteProvider value={data.writeContext}>{(
    <div>
      <PageHeader
        context="Routine"
        title="Publications"
        description="A coordinator submits the working draft, a different person approves it, and then it is published as a new version. Published versions never change; to correct one, publish a new version."
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Published version" value={published ? `v${published.versionNumber}` : "None yet"}
          sub={published ? `In effect from ${fmtDate(published.effectiveFrom)} · ${published.meetingCount} meetings` : "No routine has been published for this term"} tone={published ? "good" : "default"} />
        <StatCard label="Working draft" value={`${draftMeetingCount} meetings`}
          sub={!published ? "Not yet published" : deltas === 0 ? "Same number of meetings as the published version" : `${deltas > 0 ? "+" : ""}${deltas} meetings compared with the published version`} />
        <StatCard label="Blocking conflicts" value={blockers} tone={blockers ? "bad" : "good"} sub={blockers ? `Must be fixed before submitting · ${warnings} warning(s)` : `Nothing blocks submission · ${warnings} warning(s)`} />
        <StatCard label="Approval request" value={requestStat.value} sub={requestStat.sub} tone={requestStat.tone} />
      </div>

      <div className="mt-5">
        <RoutineRequestPanel
          canManage={review.canManage} canApprove={review.canApprove} actorId={review.actorId}
          open={review.open} last={review.last} draft={review.draft} otherApprovers={review.otherApprovers}
          latestVersionId={latest?.id ?? null} nextVersion={(latest?.versionNumber ?? 0) + 1}
        />
      </div>

      {review.canManage && (
        <div className="mt-4">
          <PublicContactOptOuts
            classRepresentatives={data.classRepresentatives}
            queryContacts={data.queryContacts}
          />
        </div>
      )}

      <div className="mt-5 grid gap-4 xl:grid-cols-5">
        <div className="space-y-4 xl:col-span-3">
          <Panel title="Version history" sub="Superseded versions remain in the archive — history is never deleted">
            <div role="region" aria-label="Version history" tabIndex={0} className="table-region overflow-x-auto"><table className="w-full min-w-[640px] text-[12.5px]">
              <thead>
                <tr className="border-b border-[var(--color-line-soft)] text-left">
                  <th className="pb-1.5 pr-3"><span className="micro-label">Version</span></th>
                  <th className="pb-1.5 pr-3"><span className="micro-label">State</span></th>
                  <th className="pb-1.5 pr-3"><span className="micro-label">Effective</span></th>
                  <th className="pb-1.5 pr-3"><span className="micro-label">Meetings</span></th>
                  <th className="pb-1.5 pr-3"><span className="micro-label">Submitted</span></th>
                  <th className="pb-1.5 pr-3"><span className="micro-label">Approved</span></th>
                  <th className="pb-1.5 pr-3"><span className="micro-label">Published</span></th>
                  <th className="pb-1.5 pr-3"><span className="micro-label">Summary</span></th>
                </tr>
              </thead>
              <tbody>
                {data.versions.map((v) => {
                  const request = requestByVersion.get(v.id);
                  return (
                    <tr key={v.id} className="border-b border-[var(--color-line-soft)]/60 align-top">
                      <td className="py-2 pr-3 font-mono font-bold text-[var(--color-pine)]">v{v.versionNumber}</td>
                      <td className="py-2 pr-3">
                        <Badge tone={v.state === "published" ? "pine" : v.state === "superseded" ? "neutral" : "gold"}>
                          {v.state === "superseded" && <History size={9} />}
                          {v.state}
                        </Badge>
                      </td>
                      <td className="py-2 pr-3 text-[11.5px]">{fmtDate(v.effectiveFrom)}{v.effectiveTo ? ` → ${fmtDate(v.effectiveTo)}` : " →"}</td>
                      <td className="py-2 pr-3 font-mono">{v.meetingCount || "—"}</td>
                      {request ? <>
                        <td className="py-2 pr-3 text-[11px]"><Person name={request.submittedBy} at={request.submittedAt} /></td>
                        <td className="py-2 pr-3 text-[11px]"><Person name={request.decidedBy} at={request.decidedAt} note={request.decisionNote} /></td>
                      </> : <td colSpan={2} className="py-2 pr-3 text-[11px] text-muted">Approval not recorded</td>}
                      <td className="py-2 pr-3 text-[11px]"><Person name={v.publishedBy} at={v.publishedAt} /></td>
                      <td className="max-w-[220px] py-2 pr-3 text-[11px] leading-snug text-muted">{v.changeSummary}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
            <Link href="/public/routine" target="_blank"
              className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-[var(--color-pine)]/30 bg-[var(--color-pine)]/5 px-3 py-2 pr-3 text-[12px] font-semibold text-[var(--color-pine)] hover:bg-[var(--color-pine)]/10">
              <Eye size={13} /> Open public viewer (published data only)
            </Link>
          </Panel>

          {unpublished.length > 0 && (
            <Panel title="Requests not published" sub="Rejected, withdrawn and closed requests stay on record">
              <div role="region" aria-label="Requests not published" tabIndex={0} className="table-region overflow-x-auto"><table className="w-full min-w-[560px] text-[12.5px]">
                <thead>
                  <tr className="border-b border-[var(--color-line-soft)] text-left">
                    <th className="pb-1.5 pr-3"><span className="micro-label">Submitted</span></th>
                    <th className="pb-1.5 pr-3"><span className="micro-label">Outcome</span></th>
                    <th className="pb-1.5 pr-3"><span className="micro-label">By</span></th>
                    <th className="pb-1.5 pr-3"><span className="micro-label">Summary and note</span></th>
                  </tr>
                </thead>
                <tbody>
                  {unpublished.map((r) => (
                    <tr key={r.id} className="border-b border-[var(--color-line-soft)]/60 align-top">
                      <td className="py-2 pr-3 text-[11px]"><Person name={r.submittedBy} at={r.submittedAt} /></td>
                      <td className="py-2 pr-3"><Badge tone={r.status === "rejected" ? "clay" : "neutral"}>{statusWord(r.status)}</Badge></td>
                      <td className="py-2 pr-3 text-[11px]">{r.status === "rejected" ? <Person name={r.decidedBy} at={r.decidedAt} /> : <Person name={r.closedBy ?? "Automatically"} at={r.closedAt} />}</td>
                      <td className="max-w-[260px] py-2 pr-3 text-[11px] leading-snug text-muted">{r.changeSummary}{(r.decisionNote ?? r.closeNote) && <span className="mt-0.5 block italic">“{r.decisionNote ?? r.closeNote}”</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </Panel>
          )}
        </div>

        <div className="space-y-4 xl:col-span-2">
          <Panel title="Publication guarantees">
            <ul className="space-y-1.5 text-[12px] leading-relaxed text-ink-2">
              <li>• Nothing is published without a request approved by someone other than the person who submitted it.</li>
              <li>• Approval covers exactly what was submitted. Any later change to the routine means submitting again.</li>
              <li>• Validation re-runs against the latest teacher, room, break and OD data before the version is cut.</li>
              <li>• Snapshots are immutable JSON of the canonical meetings — exports always match the selected version.</li>
              <li>• A failed publish leaves no half-published state; past versions stay superseded, not deleted.</li>
            </ul>
          </Panel>
          <EmptyNote>
            Coordinators submit; department approvers approve or reject; either may publish an approved request. Every step is recorded in the audit log with who did it, when and their note.
          </EmptyNote>
        </div>
      </div>
    </div>
  )}</TermWriteProvider>;
}
