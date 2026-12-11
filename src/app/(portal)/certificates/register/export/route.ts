import { getOptionalActor } from "@/lib/auth";
import { auditedChange } from "@/lib/auth/audit";
import { dhakaToday } from "@/lib/calendar-records";
import { certificateRegisterCsv, type CertCategory } from "@/lib/certificates";
import { canManageAnyCerts, certDepartments, searchIssuedCertificates, type RegisterFilter } from "@/lib/certificate-store";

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
 * CERT-01A: POST CSV export of the filtered Issue register (keeps recipient
 * search terms out of GET URLs, writes a UTF-8 BOM for Bangla in Excel, and
 * records an audit event without raw PII).
 */
export async function POST(request: Request) {
  if (!sameOriginAllowed(request)) return refuse(403, "Cross-site export request refused.");
  const actor = await getOptionalActor();
  if (!actor) return refuse(401, "Sign in to export the certificate register.");
  const depts = certDepartments(actor);
  if (!canManageAnyCerts(depts)) return refuse(403, "You do not have permission to export the certificate register.");

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return refuse(400, "Invalid export request.");
  }

  const rawTemplate = String(form.get("templateId") ?? "").trim();
  const templateId = /^[1-9]\d{0,9}$/.test(rawTemplate) ? Number(rawTemplate) : null;
  const rawBulkRun = String(form.get("bulkRunId") ?? "").trim();
  const bulkRunId = /^[1-9]\d{0,9}$/.test(rawBulkRun) ? Number(rawBulkRun) : null;
  const rawCategory = String(form.get("category") ?? "").trim();
  const category = ["participation", "completion", "appreciation", "achievement", "academic", "other"].includes(rawCategory)
    ? (rawCategory as CertCategory)
    : null;
  const rawStatus = String(form.get("status") ?? "all").trim();
  const status: RegisterFilter["status"] = rawStatus === "issued" || rawStatus === "voided" ? rawStatus : "all";
  const fromDate = String(form.get("fromDate") ?? "").trim() || null;
  const toDate = String(form.get("toDate") ?? "").trim() || null;
  const query = String(form.get("query") ?? "").trim().slice(0, 160);

  const { rows } = await searchIssuedCertificates(depts, {
    query,
    templateId,
    bulkRunId,
    category,
    status,
    fromDate,
    toDate,
    page: 1,
    pageSize: 5000,
  });

  await auditedChange("certificate.register_export", "issued_certificate", async () => ({
    result: rows.length,
    entityId: null,
    detail: {
      rowCount: rows.length,
      templateId,
      bulkRunId,
      category,
      status,
      fromDate,
      toDate,
      hasSearchQuery: Boolean(query),
    },
  }));

  const csv = certificateRegisterCsv(
    rows.map((r) => ({
      serialNumber: r.serialNumber,
      status: r.status,
      templateName: r.templateName,
      versionNumber: r.versionNumber,
      category: r.templateCategory,
      recipientName: r.recipientName,
      recipientCode: r.recipientCode,
      issueDate: r.issueDate,
      issuedByName: r.issuedByName,
      issuedAtDhaka: dhakaStamp(r.issuedAt),
      reprintCount: r.reprintCount,
      voidReason: r.voidReason,
      replacesSerial: r.replacesSerial,
    })),
  );

  const filename = `certificate-register-${dhakaToday()}.csv`;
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
