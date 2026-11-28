import { can, getOptionalActor } from "@/lib/auth";
import { getPortalData } from "@/lib/data";
import { loadNotice, noticeCsv, noticeFilename } from "@/lib/class-change-notice";
import type { NoticeQuery } from "@/lib/class-changes";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const refuse = (status: number, message: string) => new Response(message, { status, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });

/** RUT-05B CSV of a change notice: the same rows as the screen and the A4 print (D-4). */
export async function GET(request: Request) {
  const actor = await getOptionalActor();
  if (!actor) return refuse(401, "Sign in to download the change notice.");
  if (!await can(actor, "view_internal_portal")) return refuse(403, "You do not have access to class changes.");
  const state = await loadNotice(await getPortalData(), Object.fromEntries(new URL(request.url).searchParams));
  if (!state.notice) return refuse(400, Object.values(state.errors).join(" ") || "Check the notice choices.");
  return new Response(noticeCsv(state.notice), { headers: {
    ...headers, "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${noticeFilename(state.query as NoticeQuery)}"`,
  } });
}

export async function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET", ...headers } });
}
