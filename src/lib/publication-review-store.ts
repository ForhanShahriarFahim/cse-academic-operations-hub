/** GOV-01A: reads of routine publication requests with the names of the people involved. */
import { desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { portalUsers, routinePublicationRequests } from "@/db/schema";
import type { RequestDigest } from "./publication-review";

export interface RequestView {
  id: number;
  status: string;
  fingerprint: string;
  changeSummary: string;
  digest: RequestDigest;
  includePublicContacts: boolean;
  submittedById: number; submittedBy: string; submittedAt: string;
  decidedById: number | null; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null;
  publishedVersionId: number | null; publishedBy: string | null; publishedAt: string | null;
  closedBy: string | null; closedAt: string | null; closeNote: string | null;
}

/** Every request of a term, newest first. */
export async function loadRequests(termId: number): Promise<RequestView[]> {
  const rows = await db.select().from(routinePublicationRequests)
    .where(eq(routinePublicationRequests.termId, termId))
    .orderBy(desc(routinePublicationRequests.submittedAt), desc(routinePublicationRequests.id));
  const ids = [...new Set(rows.flatMap((r) => [r.submittedByUserId, r.decidedByUserId, r.publishedByUserId, r.closedByUserId]).filter((id): id is number => id != null))];
  const users = ids.length ? await db.select({ id: portalUsers.id, name: portalUsers.displayName }).from(portalUsers).where(inArray(portalUsers.id, ids)) : [];
  const name = (id: number | null) => (id == null ? null : users.find((u) => u.id === id)?.name ?? "Unknown user");
  const iso = (value: Date | null) => (value ? value.toISOString() : null);
  return rows.map((r) => ({
    id: r.id, status: r.status, fingerprint: r.contentFingerprint, changeSummary: r.changeSummary, digest: r.digest as RequestDigest,
    includePublicContacts: r.includePublicContacts,
    submittedById: r.submittedByUserId, submittedBy: name(r.submittedByUserId)!, submittedAt: r.submittedAt.toISOString(),
    decidedById: r.decidedByUserId, decidedBy: name(r.decidedByUserId), decidedAt: iso(r.decidedAt), decisionNote: r.decisionNote,
    publishedVersionId: r.publishedVersionId, publishedBy: name(r.publishedByUserId), publishedAt: iso(r.publishedAt),
    closedBy: name(r.closedByUserId), closedAt: iso(r.closedAt), closeNote: r.closeNote,
  }));
}

/** The term's request that is awaiting approval or approved, if any. */
export async function loadOpenRequest(termId: number): Promise<RequestView | null> {
  return (await loadRequests(termId)).find((r) => r.status === "submitted" || r.status === "approved") ?? null;
}
