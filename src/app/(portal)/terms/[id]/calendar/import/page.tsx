import Link from "next/link";
import { notFound } from "next/navigation";
import { Notice, PageHeader } from "@/components/ui";
import { CalendarImportForm } from "@/components/calendar/calendar-import";
import { getTermCalendar, requireCalendarEditor } from "@/lib/calendar-data";

export const dynamic = "force-dynamic";

export default async function CalendarImportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireCalendarEditor(`/terms/${id}/calendar/import`);
  const data = await getTermCalendar(id);
  if (!data) notFound();
  const base = `/terms/${data.term.id}/calendar`;

  return (
    <div className="mx-auto min-w-0 max-w-[1080px]">
      <Link href={base} className="mb-3 inline-block text-sm underline">← Academic calendar</Link>
      <PageHeader
        context={`${data.term.name} / Academic calendar`}
        title="Import calendar from CSV"
        description="Preview every holiday, exam period or day swap from an approved CSV file before saving. Nothing is written until you review and confirm."
      />
      {!data.editable ? (
        <Notice title="Read-only calendar">
          {data.term.name} is {data.term.status}. Its calendar cannot be changed.
        </Notice>
      ) : (
        <CalendarImportForm term={data.term} returnHref={base} />
      )}
    </div>
  );
}
