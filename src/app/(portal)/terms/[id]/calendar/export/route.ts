import { db } from "@/db";
import { can, getOptionalActor } from "@/lib/auth";
import { calendarCsvFilename, exportCalendarCsv } from "@/lib/calendar-csv";
import { calendarInteger, readTermCalendar } from "@/lib/calendar-store";

export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const refuse = (status: number, message: string) =>
  new Response(message, { status, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" } });

/** CAL-01B (D-2): authenticated CSV export matching the screen and A4 calendar projection. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getOptionalActor();
  if (!actor) return refuse(401, "Sign in to download the academic calendar.");
  if (!await can(actor, "view_internal_portal")) return refuse(403, "You do not have access to this academic calendar.");
  const { id } = await params;
  const termId = calendarInteger(id);
  if (!termId) return refuse(404, "Academic term not found.");
  const view = await readTermCalendar(db, termId);
  if (!view) return refuse(404, "Academic term not found.");

  return new Response(exportCalendarCsv(view.teaching, view.entries), {
    headers: {
      ...HEADERS,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${calendarCsvFilename(view.term)}"`,
    },
  });
}

export async function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET", ...HEADERS } });
}
