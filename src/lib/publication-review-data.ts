/** GOV-01A: what the Publications and Overview pages show about routine requests. */
import { and, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
import { db } from "@/db";
import { portalUsers, roleAssignments } from "@/db/schema";
import { can, getOptionalActor } from "./auth";
import { ROLE_CAPABILITIES, type Role } from "./auth/policy";
import { getPortalData, getPublicationData, type PortalData } from "./data";
import { candidateFrom, publicContactsInputFrom } from "./routine-publication";
import { loadRequests, type RequestView } from "./publication-review-store";
import type { RoutineComparison, RequestDigest } from "./publication-review";
import { summarizePublicContacts, type PublicContactsSummary } from "./public-contacts";

export interface PublicationReview {
  data: PortalData;
  actorId: number | null;
  canManage: boolean;
  canApprove: boolean;
  /** The draft as it would be published now; null for people who cannot submit, approve or publish. */
  draft: {
    fingerprint: string;
    blockers: number;
    digest: RequestDigest;
    comparison: RoutineComparison;
    publicContactsSummary: PublicContactsSummary;
    /** What the ticked box of a new submission would publish, whatever the open request chose. */
    includedContactsSummary: PublicContactsSummary;
  } | null;
  open: (RequestView & { changed: boolean }) | null;
  /** Latest final request when no request is open (for example a rejection to read). */
  last: RequestView | null;
  history: RequestView[];
  /** People other than the open request's submitter who can approve. */
  otherApprovers: number;
  /** Default for the "Include approved public contacts" checkbox on a new submission (FIX-02 D-2). */
  defaultIncludePublicContacts: boolean;
}

const APPROVER_ROLES = (Object.keys(ROLE_CAPABILITIES) as Role[]).filter((role) => (ROLE_CAPABILITIES[role] as readonly string[]).includes("approve_publication"));

async function approverIds(): Promise<number[]> {
  const now = new Date();
  const rows = await db.selectDistinct({ id: roleAssignments.userId }).from(roleAssignments)
    .innerJoin(portalUsers, eq(portalUsers.id, roleAssignments.userId))
    .where(and(inArray(roleAssignments.role, APPROVER_ROLES), lte(roleAssignments.activeFrom, now),
      or(isNull(roleAssignments.activeTo), gt(roleAssignments.activeTo, now)), eq(portalUsers.status, "active")));
  return rows.map((row) => row.id);
}

export async function getPublicationReview(): Promise<PublicationReview> {
  const actor = await getOptionalActor();
  const canManage = !!actor && await can(actor, "manage_routine");
  const canApprove = !!actor && await can(actor, "approve_publication");
  const data = canManage || canApprove ? await getPublicationData() : await getPortalData();
  const history = await loadRequests(data.term.id);
  const openRow = history.find((r) => r.status === "submitted" || r.status === "approved") ?? null;
  const candidate = canManage || canApprove ? candidateFrom(data, 0, openRow ? openRow.includePublicContacts : true) : null;
  const open = openRow ? { ...openRow, changed: !!candidate && candidate.fingerprint !== openRow.fingerprint } : null;
  const approvers = open ? await approverIds() : [];
  const defaultIncludePublicContacts = openRow
    ? openRow.includePublicContacts
    : history[0]
      ? history[0].includePublicContacts
      : data.publishedSnapshot?.schemaVersion === 6 && data.publishedSnapshot.publicContacts
        ? data.publishedSnapshot.publicContacts.enabled
        : true;
  return {
    data, actorId: actor?.id ?? null, canManage, canApprove,
    draft: candidate
      ? {
          fingerprint: candidate.fingerprint,
          blockers: candidate.blockers.length,
          digest: candidate.digest,
          comparison: candidate.comparison,
          publicContactsSummary: candidate.publicContactsSummary,
          includedContactsSummary: summarizePublicContacts(publicContactsInputFrom(data, true)),
        }
      : null,
    open, last: open ? null : history[0] ?? null, history,
    otherApprovers: open ? approvers.filter((id) => id !== open.submittedById).length : 0,
    defaultIncludePublicContacts,
  };
}

/** Overview notice (D-6): only for people who can act on the open request now. */
export function overviewNotice(review: PublicationReview): { kind: "approve" | "publish"; request: RequestView } | null {
  const { open } = review;
  if (!open || open.changed) return null;
  if (open.status === "submitted" && review.canApprove && open.submittedById !== review.actorId) return { kind: "approve", request: open };
  if (open.status === "approved" && (review.canManage || review.canApprove)) return { kind: "publish", request: open };
  return null;
}
