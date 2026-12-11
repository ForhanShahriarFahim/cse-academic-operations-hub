import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/account/styles";
import { Notice, PageHeader } from "@/components/ui";
import { CalendarCopyForm } from "@/components/calendar/calendar-copy";
import { getCalendarCopyData, requireCalendarEditor } from "@/lib/calendar-data";

export const dynamic = "force-dynamic";

export default async function CalendarCopyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const search = await searchParams;
  await requireCalendarEditor(`/terms/${id}/calendar/copy`);
  const requestedSource = typeof search.source === "string" ? search.source : null;
  const data = await getCalendarCopyData(id, requestedSource);
  if (!data) notFound();
  const base = `/terms/${data.target.term.id}/calendar`;

  return (
    <div className="mx-auto min-w-0 max-w-[1080px]">
      <Link href={base} className="mb-3 inline-block text-sm underline">← Academic calendar</Link>
      <PageHeader
        context={`${data.target.term.name} / Academic calendar`}
        title="Copy calendar from a previous term"
        description="Reuse holiday and exam titles from an earlier term while confirming each date and entering a fresh source notice for this term."
      />
      {!data.canEdit ? (
        <Notice title="Read-only calendar">
          {data.target.term.name} is {data.target.term.status}. Its calendar cannot be changed.
        </Notice>
      ) : !data.selectedSource || !data.sourceCalendar || !data.proposal ? (
        <div className="ruled rounded-lg p-5">
          <p className="text-sm">No other academic term has a recorded calendar to copy from yet.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link className={buttonClass.primary} href={`${base}/new`}>Add calendar entry</Link>
            <Link className={buttonClass.secondary} href={`${base}/import`}>Import CSV</Link>
            <Link className={buttonClass.secondary} href={base}>Back to calendar</Link>
          </div>
        </div>
      ) : (
        <CalendarCopyForm
          key={`${data.selectedSource.id}:${data.target.revision}`}
          targetTerm={data.target.term}
          revision={data.target.revision}
          sources={data.sources}
          selectedSource={data.selectedSource}
          sourceTeaching={data.sourceCalendar.teaching}
          proposalItems={data.proposal.items}
          excludedDaySwapsCount={data.proposal.excludedDaySwapsCount}
          returnHref={base}
        />
      )}
    </div>
  );
}
