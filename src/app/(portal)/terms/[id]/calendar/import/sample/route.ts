import { db } from "@/db";
import { getOptionalActor, hasCapability } from "@/lib/auth";
import { sampleCalendarCsv } from "@/lib/calendar-csv";
import { calendarInteger, readTermCalendar } from "@/lib/calendar-store";

export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const refuse = (status: number, message: string) =>
  new Response(message, { status, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" } });

/** CAL-01B (D-2): global manage_terms-gated sample CSV with valid dates inside the selected term. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getOptionalActor();
  if (!actor) return refuse(401, "Sign in to download the sample calendar CSV.");
  if (!hasCapability(actor, "manage_terms", null)) {
    return refuse(403, "Downloading the calendar import template requires a university-wide term management role.");
  }
  const { id } = await params;
  const termId = calendarInteger(id);
  if (!termId) return refuse(404, "Academic term not found.");
  const view = await readTermCalendar(db, termId);
  if (!view) return refuse(404, "Academic term not found.");

  return new Response(sampleCalendarCsv(view.term), {
    headers: {
      ...HEADERS,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="academic-calendar-sample-term-${view.term.id}.csv"`,
    },
  });
}

export async function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET", ...HEADERS } });
}
