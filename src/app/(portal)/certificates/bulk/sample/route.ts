import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { certificateTemplates, certificateTemplateVersions } from "@/db/schema";
import { getOptionalActor } from "@/lib/auth";
import { dhakaToday } from "@/lib/calendar-records";
import type { CertificateLayout } from "@/lib/certificates";
import { buildBulkSampleCsv, buildBulkSampleRows } from "@/lib/certificates-bulk";
import { CERT_XLSX_CONTENT_TYPE, writeCertificateSampleWorkbook } from "@/lib/certificate-workbook";
import { canManageAnyCerts, canManageCertsIn, certDepartments } from "@/lib/certificate-store";

export const dynamic = "force-dynamic";

const BASE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

const refuse = (status: number, message: string) =>
  new Response(message, { status, headers: { ...BASE_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });

/**
 * CERT-01B: download a template-specific UTF-8 CSV or text-cell `.xlsx` sample
 * tailored to the active version's placed fields (D-2).
 */
export async function GET(request: Request) {
  const actor = await getOptionalActor();
  if (!actor) return refuse(401, "Sign in to download a certificate sample file.");
  const depts = certDepartments(actor);
  if (!canManageAnyCerts(depts)) return refuse(403, "You do not have permission to manage certificates.");

  const url = new URL(request.url);
  const rawTemplate = (url.searchParams.get("templateId") ?? "").trim();
  const format = (url.searchParams.get("format") ?? "csv").trim().toLowerCase();
  if (!/^[1-9]\d{0,9}$/.test(rawTemplate)) return refuse(400, "Choose a valid template.");
  if (format !== "csv" && format !== "xlsx") return refuse(400, "Choose csv or xlsx format.");

  const templateId = Number(rawTemplate);
  const [tpl] = await db.select().from(certificateTemplates).where(eq(certificateTemplates.id, templateId)).limit(1);
  if (!tpl || !canManageCertsIn(depts, tpl.departmentId)) return refuse(404, "Template not found.");

  const [activeVer] = await db.select().from(certificateTemplateVersions)
    .where(and(eq(certificateTemplateVersions.templateId, tpl.id), eq(certificateTemplateVersions.status, "active")))
    .limit(1);
  if (!activeVer) return refuse(400, "Activate a version of this template before downloading a bulk sample.");

  const layout = activeVer.layout as CertificateLayout;
  const today = dhakaToday();
  const safePrefix = tpl.serialPrefix.toLowerCase().replace(/[^a-z0-9-]/g, "");

  if (format === "xlsx") {
    const rows = buildBulkSampleRows(layout, today);
    const bytes = writeCertificateSampleWorkbook(rows);
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...BASE_HEADERS,
        "Content-Type": CERT_XLSX_CONTENT_TYPE,
        "Content-Disposition": `attachment; filename="${safePrefix}-v${activeVer.versionNumber}-sample.xlsx"`,
      },
    });
  }

  const csv = buildBulkSampleCsv(layout, today);
  return new Response(csv, {
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safePrefix}-v${activeVer.versionNumber}-sample.csv"`,
    },
  });
}
