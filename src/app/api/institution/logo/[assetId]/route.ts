import { can, getOptionalActor } from "@/lib/auth";
import { loadInstitutionLogoBytes } from "@/lib/institution-store";

export const dynamic = "force-dynamic";

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
};

const refuse = (status: number, message: string) =>
  new Response(message, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "Cache-Control": "private, no-store, max-age=0",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });

const parseId = (raw: string) => (/^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : null);

function inlineDisposition(name: string) {
  const ascii = name.replace(/[^A-Za-z0-9._ -]/g, "_").replace(/^\.+/, "_") || "logo";
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/**
 * SET-01C (D-2): serve stored PNG/JPEG institution logo assets.
 * Active logo and logos frozen in published routine snapshots are publicly readable
 * (so /public/routine, /public/routine/official and /login render cleanly); retired
 * unreferenced assets require `view_internal_portal` and return 404 unauthenticated.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ assetId: string }> }) {
  const { assetId: rawId } = await params;
  const assetId = parseId(rawId);
  if (assetId == null) return refuse(404, "Logo not found.");

  const actor = await getOptionalActor();
  const authenticatedInternal = actor != null && await can(actor, "view_internal_portal");

  const asset = await loadInstitutionLogoBytes(assetId, authenticatedInternal);
  if (!asset) return refuse(404, "Logo not found.");

  return new Response(new Uint8Array(asset.content), {
    headers: {
      ...SECURITY_HEADERS,
      "Content-Type": asset.contentType,
      "Content-Length": String(asset.content.byteLength),
      "Content-Disposition": inlineDisposition(asset.fileName),
      "Cache-Control": asset.isPublicAsset
        ? "public, max-age=31536000, immutable"
        : "private, no-store, max-age=0",
    },
  });
}

export async function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET", ...SECURITY_HEADERS, "Cache-Control": "private, no-store, max-age=0" } });
}
