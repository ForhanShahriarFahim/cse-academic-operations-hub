import { getOptionalActor } from "@/lib/auth";
import { auditedChange } from "@/lib/auth/audit";
import { dhakaToday } from "@/lib/calendar-records";
import { certificateRegisterCsv } from "@/lib/certificates";
import { canManageAnyCerts, certDepartments, loadBulkRunDetail } from "@/lib/certificate-store";

export const dynamic = "force-dynamic";

const BASE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

const refuse = (status: number, message: string) =>
  new Response(message, { status, headers: { ...BASE_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });

const dhakaStamp = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka", hour12: false }).format(new Date(iso));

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
 * CERT-01B: POST UTF-8 BOM CSV export of one bulk run's certificates (same-origin,
 * private/no-store, formula-safe, audited without raw PII).
 */
export async function POST(request: Request, { params }: { params: Promise<{ runId: string }> }) {
  if (!sameOriginAllowed(request)) return refuse(403, "Cross-site export request refused.");
  const actor = await getOptionalActor();
  if (!actor) return refuse(401, "Sign in to export this bulk run.");
  const depts = certDepartments(actor);
  if (!canManageAnyCerts(depts)) return refuse(403, "You do not have permission to export certificates.");

  const { runId: rawId } = await params;
  if (!/^[1-9]\d{0,9}$/.test(rawId)) return refuse(404, "Bulk run not found.");
  const run = await loadBulkRunDetail(Number(rawId), depts);
  if (!run) return refuse(404, "Bulk run not found.");

  await auditedChange("certificate.bulk_export", "certificate_bulk_run", async () => ({
    result: run.certificates.length,
    entityId: run.id,
    detail: {
      runId: run.id,
      rowCount: run.certificates.length,
      activeCount: run.activeCount,
      voidedCount: run.voidedCount,
    },
  }));

  const csv = certificateRegisterCsv(
    run.certificates.map((c) => ({
      serialNumber: c.serialNumber,
      status: c.status,
      templateName: run.templateName,
      versionNumber: run.versionNumber,
      category: run.templateCategory,
      recipientName: c.recipientName,
      recipientCode: c.recipientCode,
      issueDate: c.issueDate,
      issuedByName: c.issuedByName,
      issuedAtDhaka: dhakaStamp(c.issuedAt),
      reprintCount: c.reprintCount,
      voidReason: c.voidReason,
      replacesSerial: c.replacesSerial,
    })),
  );

  const filename = `certificate-run-${run.id}-${dhakaToday()}.csv`;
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
