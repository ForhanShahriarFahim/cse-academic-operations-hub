import { eq } from "drizzle-orm";
import { db } from "@/db";
import { leaveRequests } from "@/db/schema";
import { getOptionalActor } from "@/lib/auth";
import { audienceFor } from "@/lib/leave";
import { seesAttachments } from "@/lib/leave-files";
import { attachmentContent, leaveActorFor, requestOf } from "@/lib/leave-store";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" };
const refuse = (status: number, message: string) => new Response(message, { status, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
const id = (value: string) => /^[1-9]\d{0,9}$/.test(value) ? Number(value) : null;

/** RFC 6266 disposition: an ASCII fallback plus the exact UTF-8 name. Always a download, never shown inline (D-3). */
function disposition(name: string) {
  const ascii = name.replace(/[^A-Za-z0-9._ -]/g, "_").replace(/^\.+/, "_") || "attachment";
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** LEAVE-01B: one attachment, to the application's full audience only. Everyone else gets "not found", so existence is not revealed. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; attachmentId: string }> }) {
  const actor = await getOptionalActor();
  if (!actor) return refuse(401, "Sign in to download this file.");
  const { id: rawRequest, attachmentId: rawAttachment } = await params;
  const requestId = id(rawRequest), attachmentId = id(rawAttachment);
  const notFound = () => refuse(404, "File not found.");
  if (requestId == null || attachmentId == null) return notFound();
  const [row] = await db.select().from(leaveRequests).where(eq(leaveRequests.id, requestId));
  if (!row || !seesAttachments(audienceFor(leaveActorFor(actor), requestOf(row), false))) return notFound();
  const found = await attachmentContent(requestId, attachmentId);
  if (!found) return notFound();
  return new Response(new Uint8Array(found.content), { headers: {
    ...headers, "Content-Type": found.attachment.contentType, "Content-Length": String(found.content.byteLength),
    "Content-Disposition": disposition(found.attachment.fileName), "Content-Security-Policy": "default-src 'none'; sandbox",
  } });
}

export async function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET", ...headers } });
}
