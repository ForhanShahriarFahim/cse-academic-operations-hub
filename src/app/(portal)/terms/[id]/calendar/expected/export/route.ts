import { can, getOptionalActor } from "@/lib/auth";
import { loadExpectedClassCounts } from "@/lib/calendar-data";
import { expectedCountsCsv, expectedCsvFilename } from "@/lib/calendar-expected";
import { calendarInteger } from "@/lib/calendar-store";

export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const refuse = (status: number, message: string) =>
  new Response(message, { status, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" } });

/** CAL-01B (D-6): authenticated CSV export of filtered expected class counts (screen/print parity). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getOptionalActor();
  if (!actor) return refuse(401, "Sign in to download expected class counts.");
  if (!await can(actor, "view_internal_portal")) return refuse(403, "You do not have access to expected class counts.");
  const { id } = await params;
  const termId = calendarInteger(id);
  if (!termId) return refuse(404, "Academic term not found.");

  const search = Object.fromEntries(new URL(request.url).searchParams);
  const loaded = await loadExpectedClassCounts(termId, search);
  if (!loaded) return refuse(404, "Academic term not found.");
  if (!loaded.report.ready) {
    return refuse(409, "Regular teaching dates have not been recorded for this term yet. Record teaching dates before exporting expected class counts.");
  }

  return new Response(expectedCountsCsv(loaded.report, loaded.filteredRows), {
    headers: {
      ...HEADERS,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${expectedCsvFilename(loaded.report.term)}"`,
    },
  });
}

export async function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET", ...HEADERS } });
}
