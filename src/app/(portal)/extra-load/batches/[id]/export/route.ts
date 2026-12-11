import { can, getOptionalActor } from "@/lib/auth";
import { auditedChange } from "@/lib/auth/audit";
import { dhakaToday } from "@/lib/calendar-records";
import { paymentBatchCsv } from "@/lib/extra-load-claims";
import { loadPaymentBatchDetail } from "@/lib/extra-load-claim-store";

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
 * GOV-01B D-5: POST UTF-8 BOM formula-safe CSV export of one payment batch
 * (same-origin, private/no-store, audited; GET returns 405).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOriginAllowed(request)) return refuse(403, "Cross-site export request refused.");
  const actor = await getOptionalActor();
  if (!actor) return refuse(401, "Sign in to export this payment batch.");
  const allowed = await can(actor, "view_payment_reports") || await can(actor, "record_extra_load_payments");
  if (!allowed) return refuse(403, "You do not have permission to export payment batches.");

  const { id: rawId } = await params;
  if (!/^[1-9]\d{0,9}$/.test(rawId)) return refuse(404, "Payment batch not found.");
  const batch = await loadPaymentBatchDetail(Number(rawId));
  if (!batch) return refuse(404, "Payment batch not found.");

  await auditedChange("extra_load_payment_batch.export", "extra_load_payment_batch", async () => ({
    result: batch.claims.length,
    entityId: batch.id,
    detail: { termId: batch.termId, batchNumber: batch.batchNumber, status: batch.status, claimCount: batch.claims.length, totalAmount: batch.totalAmount },
  }));

  const csv = paymentBatchCsv(
    {
      termName: batch.termName,
      batchNumber: batch.batchNumber,
      title: batch.title,
      status: batch.status,
      paidDate: batch.paidDate,
      paymentMethod: batch.paymentMethod,
      paymentReference: batch.paymentReference,
    },
    batch.claims.map((c) => ({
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
      batchNumber: batch.batchNumber,
      paymentReference: batch.paymentReference,
      paidDate: batch.paidDate,
    })),
  );

  const filename = `extra-load-batch-${batch.batchNumber}-${dhakaToday()}.csv`;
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
