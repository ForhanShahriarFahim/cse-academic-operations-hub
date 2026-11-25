/**
 * GOV-01A: publish through the real reviewed flow — submit as the signed-in
 * user, approve as a separate synthetic department approver, then publish as
 * the signed-in user. Earlier scenarios used the removed direct publishAction;
 * this keeps their publication semantics with the approval step in between.
 */
import { asc, desc, eq, inArray } from "drizzle-orm";
import { currentSignIn, loadApp, signInAs } from "./controlled-runtime";
import type { ActionResult } from "../../../src/lib/action-result";
import type { TermWriteContext } from "../../../src/lib/term-context-value";

export const ROUTINE_APPROVER = "routine-approver@example.invalid";

const modules = () => ({
  db: loadApp<typeof import("../../../src/db")>("src/db/index.ts").db,
  s: loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts"),
  context: loadApp<typeof import("../../../src/lib/term-context")>("src/lib/term-context.ts"),
  review: loadApp<typeof import("../../../src/lib/publication-review-actions")>("src/lib/publication-review-actions.ts"),
});

/** A separate active user holding department_approver, created once. */
export async function ensureRoutineApprover(): Promise<number> {
  const { db, s } = modules();
  const [existing] = await db.select().from(s.portalUsers).where(eq(s.portalUsers.email, ROUTINE_APPROVER));
  if (existing) return existing.id;
  const [granter] = await db.select().from(s.portalUsers).orderBy(asc(s.portalUsers.id)).limit(1);
  const [user] = await db.insert(s.portalUsers).values({ email: ROUTINE_APPROVER, displayName: "Synthetic Routine Approver", status: "active" }).returning();
  await db.insert(s.roleAssignments).values({ userId: user.id, role: "department_approver", grantedByUserId: granter?.id ?? null });
  return user.id;
}

export async function openRequest(termId: number) {
  const { db, s } = modules();
  const [row] = await db.select().from(s.routinePublicationRequests)
    .where(eq(s.routinePublicationRequests.termId, termId)).orderBy(desc(s.routinePublicationRequests.id)).limit(1);
  return row && ["submitted", "approved"].includes(row.status) ? row : null;
}

export async function latestVersionId(termId: number): Promise<number | null> {
  const { db, s } = modules();
  return (await db.select({ id: s.scheduleVersions.id }).from(s.scheduleVersions).where(eq(s.scheduleVersions.termId, termId))
    .orderBy(desc(s.scheduleVersions.versionNumber), desc(s.scheduleVersions.id)).limit(1))[0]?.id ?? null;
}

/** Submit and approve the current draft; returns the request id, or the refusing result. */
export async function approvedRequest(summary: string, token?: TermWriteContext): Promise<{ id: number; fingerprint: string; token: TermWriteContext } | ActionResult> {
  const { db, s, context, review } = modules();
  const write = token ?? (await context.captureActiveContext()).writeContext;
  await ensureRoutineApprover();
  const me = currentSignIn();
  // A request left open by an earlier step of the same scenario is withdrawn first.
  const stale = await openRequest(write.activeTermId);
  if (stale) await db.update(s.routinePublicationRequests).set({ status: "closed", closedAt: new Date(), closeNote: "Synthetic scenario reset." })
    .where(inArray(s.routinePublicationRequests.id, [stale.id]));
  const submitted = await review.submitRoutineRequestAction(summary, write);
  if (!submitted.ok) return submitted;
  const request = (await openRequest(write.activeTermId))!;
  try {
    signInAs(ROUTINE_APPROVER);
    const approved = await review.decideRoutineRequestAction(request.id, { command: "approve", fingerprint: request.contentFingerprint }, write);
    if (!approved.ok) return approved;
  } finally { signInAs(me.email, me.method); }
  return { id: request.id, fingerprint: request.contentFingerprint, token: write };
}

/**
 * Drop-in for the removed publishAction(summary, token?, expectedLatestVersionId?):
 * the request is submitted and approved first, then published by the caller.
 */
export async function reviewedPublish(summary: string, token?: TermWriteContext, expectedLatestVersionId?: number | null): Promise<ActionResult> {
  const { review } = modules();
  const request = await approvedRequest(summary, token);
  if ("ok" in request) return request;
  const expected = expectedLatestVersionId === undefined ? await latestVersionId(request.token.activeTermId) : expectedLatestVersionId;
  return review.publishRoutineRequestAction(request.id, { fingerprint: request.fingerprint, expectedLatestVersionId: expected }, request.token);
}
