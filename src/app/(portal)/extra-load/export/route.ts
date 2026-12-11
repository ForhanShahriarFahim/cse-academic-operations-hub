import { can, getOptionalActor } from "@/lib/auth";
import { auditedChange } from "@/lib/auth/audit";
import { dhakaToday } from "@/lib/calendar-records";
import { getActiveTerm } from "@/lib/data";
import { claimsLedgerCsv, type ClaimStatus } from "@/lib/extra-load-claims";
import { loadTermClaims } from "@/lib/extra-load-claim-store";

export const dynamic = "force-dynamic";

const BASE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

const refuse = (status: number, message: string) =>
  new Response(message, { status, headers: { ...BASE_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });

const dhakaStamp = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka", hour12: false }).format(new Date(iso))
    : null;

function sameOriginAllowed(request: Request): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * GOV-01B D-5: POST UTF-8 BOM formula-safe CSV export of extra-load claims
 * for a term (same-origin, private/no-store, audited; GET returns 405).
 */
export async function POST(request: Request) {
  if (!sameOriginAllowed(request)) return refuse(403, "Cross-site export request refused.");
  const actor = await getOptionalActor();
  if (!actor) return refuse(401, "Sign in to export extra-load claims.");
  const allowed = await can(actor, "view_payment_reports") || await can(actor, "review_extra_load");
  if (!allowed) return refuse(403, "You do not have permission to export extra-load claims.");

  const url = new URL(request.url);
  const rawTermId = url.searchParams.get("termId");
  const statusFilter = url.searchParams.get("status") as ClaimStatus | "all" | null;
  let termId: number;
  if (rawTermId) {
    if (!/^[1-9]\d{0,9}$/.test(rawTermId)) return refuse(400, "Invalid term.");
    termId = Number(rawTermId);
  } else {
    termId = (await getActiveTerm()).id;
  }

  const all = await loadTermClaims(termId);
  const rows = statusFilter && statusFilter !== "all" ? all.filter((c) => c.status === statusFilter) : all;

  await auditedChange("extra_load_claim.export", "extra_load_claim", async () => ({
    result: rows.length,
    entityId: termId,
    detail: { termId, statusFilter: statusFilter ?? "all", rowCount: rows.length },
  }));

  const csv = claimsLedgerCsv(
    rows.map((c) => ({
      termName: c.termName,
      claimNumber: c.claimNumber,
      sourceKind: c.sourceKind,
      teacherCode: c.teacherCodeSnapshot,
      teacherName: c.teacherNameSnapshot,
      periodFrom: c.periodFrom,
      periodTo: c.periodTo,
      classCount: c.classCount,
      totalAmount: c.totalAmount,
      policyVersionSummary: c.policyVersionSummary,
      status: c.status,
      submittedByName: c.submittedByName,
      submittedAtDhaka: dhakaStamp(c.submittedAt) ?? "",
      reviewedByName: c.reviewedByName,
      reviewedAtDhaka: dhakaStamp(c.reviewedAt),
      batchNumber: c.paymentBatchNumber,
      paymentReference: c.paymentReference,
      paidDate: c.paidDate,
    })),
  );

  const filename = `extra-load-claims-term-${termId}-${dhakaToday()}.csv`;
  return new Response(csv, {
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

export async function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST", ...BASE_HEADERS } });
}
