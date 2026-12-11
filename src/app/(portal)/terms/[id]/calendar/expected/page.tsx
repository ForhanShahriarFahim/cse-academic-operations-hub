import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { ExpectedClassCountsView } from "@/components/calendar/calendar-expected-view";
import { getExpectedClassCountsData } from "@/lib/calendar-data";

export const dynamic = "force-dynamic";

export default async function ExpectedClassCountsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const search = await searchParams;
  const data = await getExpectedClassCountsData(id, search);
  if (!data) notFound();
  const base = `/terms/${data.report.term.id}/calendar`;

  return (
    <div className="mx-auto min-w-0 max-w-[1180px]">
      <Link href={base} className="mb-3 inline-block text-sm underline">← Academic calendar</Link>
      <PageHeader
        context={`Terms / ${data.report.term.name} · ${data.report.term.status}`}
        title="Expected class counts"
        description="Expected class occurrences per canonical course group over the term's recorded regular teaching dates, accounting for calendar closures, day swaps and dated class changes."
      />
      <ExpectedClassCountsView
        report={data.report}
        filters={data.filters}
        rows={data.filteredRows}
        totals={data.filteredTotals}
        canEdit={data.canEdit}
      />
    </div>
  );
}
