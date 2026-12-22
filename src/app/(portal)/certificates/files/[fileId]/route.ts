import { getOptionalActor } from "@/lib/auth";
import { certDepartments, loadCertificateFileBytes } from "@/lib/certificate-store";

export const dynamic = "force-dynamic";

const BASE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
};

const refuse = (status: number, message: string) =>
  new Response(message, { status, headers: { ...BASE_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });

const parseId = (raw: string) => (/^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : null);

function inlineDisposition(name: string) {
  const ascii = name.replace(/[^A-Za-z0-9._ -]/g, "_").replace(/^\.+/, "_") || "image";
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** Sent in parts, because a host may limit a whole response to 4.5 MB and older backgrounds can be 5 MB (DEP-01A D-5). */
function inParts(content: Uint8Array, size = 256 * 1024) {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset < content.byteLength) controller.enqueue(new Uint8Array(content.subarray(offset, offset += size)));
      if (offset >= content.byteLength) controller.close();
    },
  });
}

/**
 * CERT-01A: serve stored PNG/JPEG certificate backgrounds and signature overlays
 * strictly to holders of `manage_certificates` for the file's department.
 * Unauthorized or missing IDs both return 404 so existence is not revealed.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ fileId: string }> }) {
  const actor = await getOptionalActor();
  if (!actor) return refuse(401, "Sign in to view this certificate asset.");
  const { fileId: rawId } = await params;
  const fileId = parseId(rawId);
  if (fileId == null) return refuse(404, "File not found.");

  const file = await loadCertificateFileBytes(fileId, certDepartments(actor));
  if (!file) return refuse(404, "File not found.");

  return new Response(inParts(file.content), {
    headers: {
      ...BASE_HEADERS,
      "Content-Type": file.contentType,
      "Content-Disposition": inlineDisposition(file.fileName),
    },
  });
}

export async function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET", ...BASE_HEADERS } });
}
