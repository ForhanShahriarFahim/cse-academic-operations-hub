import { databaseReadiness } from "@/db/readiness";

export const dynamic = "force-dynamic";

/** DEP-01A D-6: 200 only when the database answers and its migrations match this app. No detail beyond the status. */
export async function GET() {
  const status = await databaseReadiness();
  return Response.json({ ok: status === "ready", status }, {
    status: status === "ready" ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
