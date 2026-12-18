"use server";

/**
 * GOV-01A — submit, approve, reject, withdraw and publish routine versions
 * (spec D-1–D-5). Every write runs in the term-context transaction, takes the
 * BUG-25 publication lock, rechecks the request and the content fingerprint and
 * writes its audit event atomically. Nothing publishes without an approved,
 * unchanged request.
 */
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { classRepresentatives, departmentContacts, routinePublicationRequests } from "@/db/schema";
import { withActiveTermContext } from "./active-term";
import { auditedChange } from "./auth/audit";
import { actionActor, guardAnyAction } from "./auth/action-guard";
import { can, requireActor } from "./auth";
import { conflicted, denied, invalid, stale, succeeded, type ActionResult } from "./action-result";
import type { TermWriteContext } from "./term-context-value";
import { getActiveTerm, getPublicationData } from "./data";
import { blockedMessage, candidateFrom, cutVersion, latestVersion, latestVersionStale, lockPublication } from "./routine-publication";
import { loadOpenRequest, loadRequests, type RequestView } from "./publication-review-store";
import { CHANGED_SINCE_SUBMISSION, NOTE_LIMIT, parseNote, parseSummary, refusal, SUMMARY_MIN, type RequestCommand } from "./publication-review";

const refresh = () => revalidatePath("/", "layout");
const CHANGED_NOTE = "The routine changed after submission.";
const PAGE_STALE = "This request changed while the page was open. Nothing was saved. Refresh to see its current state.";
const OPEN = ["submitted", "approved"];

/** Close an open request whose content changed (D-3). Audited; the caller then returns stale. */
async function closeChanged(request: RequestView, termId: number, actor: import("./auth/policy").Actor, currentFingerprint: string) {
  const actorId = actor.id;
  await auditedChange("routine_request.close", "routine_publication_request", async (tx) => {
    const [after] = await tx.update(routinePublicationRequests).set({ status: "closed", closedAt: new Date(), closeNote: CHANGED_NOTE })
      .where(and(eq(routinePublicationRequests.id, request.id), inArray(routinePublicationRequests.status, OPEN))).returning();
    return { result: null, entityId: request.id, before: { status: request.status }, after,
      detail: { termId, reason: "changed", submittedFingerprint: request.fingerprint, currentFingerprint, noticedByUserId: actorId } };
  }, actor);
}

// ---------------------------------------------------------------------------
// Submit
// ---------------------------------------------------------------------------

export async function submitRoutineRequestAction(
  changeSummary: string,
  context?: TermWriteContext,
  options?: { includePublicContacts?: boolean },
): Promise<ActionResult> {
  return withActiveTermContext(() => submitInTerm(changeSummary, options?.includePublicContacts !== false), context, "exclusive");
}
async function submitInTerm(changeSummary: unknown, includePublicContacts: boolean): Promise<ActionResult> {
  const actor = await actionActor("manage_routine");
  if ("ok" in actor) return actor;
  const summary = parseSummary(changeSummary);
  if (summary === undefined) {
    const message = `Describe what changed and why in ${SUMMARY_MIN}–${NOTE_LIMIT} characters.`;
    return invalid(message, { changeSummary: [message] });
  }
  const term = await getActiveTerm();
  await lockPublication(term.id);
  const data = await getPublicationData();
  const candidate = candidateFrom(data, 0, includePublicContacts);
  if (candidate.blockers.length) return { ...conflicted(blockedMessage(candidate.blockers.length), candidate.blockers), issues: candidate.blockers };
  const open = await loadOpenRequest(term.id);
  if (open && open.fingerprint === candidate.fingerprint) {
    const message = open.status === "approved"
      ? "An approved request for this routine is waiting to be published. Publish or withdraw it first."
      : "This routine is already awaiting approval. Withdraw that request first, or wait for the decision.";
    return conflicted(message, [{ severity: "blocker", title: "One open request per term", detail: message }]);
  }
  if (open) await closeChanged(open, term.id, actor, candidate.fingerprint);
  const id = await auditedChange("routine_request.submit", "routine_publication_request", async (tx) => {
    const [row] = await tx.insert(routinePublicationRequests).values({
      termId: term.id, contentFingerprint: candidate.fingerprint, changeSummary: summary, digest: candidate.digest,
      includePublicContacts, submittedByUserId: actor.id,
    }).returning();
    return {
      result: row.id,
      entityId: row.id,
      after: row,
      detail: {
        termId: term.id,
        replacedRequestId: open?.id ?? null,
        digest: candidate.digest,
        includePublicContacts,
        publicContactsSummary: candidate.publicContactsSummary,
      },
    };
  }, actor);
  refresh();
  return succeeded("Submitted for approval. Nothing is public until another person approves it and it is published.", { entityId: id });
}

// ---------------------------------------------------------------------------
// Approve, reject, withdraw
// ---------------------------------------------------------------------------

export type RoutineDecision = { command: "approve" | "reject" | "withdraw"; note?: string | null; fingerprint?: string };

export async function decideRoutineRequestAction(requestId: number, decision: RoutineDecision, context?: TermWriteContext): Promise<ActionResult> {
  return withActiveTermContext(() => decideInTerm(requestId, decision), context, "exclusive");
}
async function decideInTerm(requestId: unknown, decision: RoutineDecision): Promise<ActionResult> {
  const command = decision?.command;
  if (typeof requestId !== "number" || !Number.isSafeInteger(requestId) || requestId < 1 || !["approve", "reject", "withdraw"].includes(command)) return invalid("Routine request is invalid.");
  const capabilityDenied = command === "withdraw" ? null : await guardAnyAction(["approve_publication"]);
  if (capabilityDenied) return capabilityDenied;
  const actor = await requireActor();
  const note = parseNote(decision.note, command === "reject");
  if (note === undefined) {
    const message = command === "reject" ? `Enter a note of 1–${NOTE_LIMIT} characters explaining the rejection.` : `Keep the note to ${NOTE_LIMIT} characters or fewer.`;
    return invalid(message, { note: [message] });
  }
  const term = await getActiveTerm();
  await lockPublication(term.id);
  const request = (await loadRequests(term.id)).find((r) => r.id === requestId);
  if (!request) return stale("That request is not part of the active term. Refresh the page.", "missing");
  if (command !== "withdraw" && decision.fingerprint !== request.fingerprint) return stale(PAGE_STALE);
  let current: string | null = null;
  if (command === "approve" && request.status === "submitted") current = candidateFrom(await getPublicationData(), 0, request.includePublicContacts).fingerprint;
  const reason = refusal(command, { status: request.status, submittedById: request.submittedById, changed: current != null && current !== request.fingerprint },
    { id: actor.id, canManage: await can(actor, "manage_routine"), canApprove: await can(actor, "approve_publication") });
  if (reason === CHANGED_SINCE_SUBMISSION) { await closeChanged(request, term.id, actor, current!); refresh(); return stale(reason); }
  if (reason) return /permission|Only the person|another person/.test(reason) ? denied(reason, "forbidden") : stale(`${reason} Refresh to see its current state.`);
  const status = command === "approve" ? "approved" : command === "reject" ? "rejected" : "withdrawn";
  const values = command === "withdraw"
    ? { status, closedAt: new Date(), closedByUserId: actor.id, closeNote: note }
    : { status, decidedAt: new Date(), decidedByUserId: actor.id, decisionNote: note };
  await auditedChange(`routine_request.${command}`, "routine_publication_request", async (tx) => {
    const [after] = await tx.update(routinePublicationRequests).set(values)
      .where(and(eq(routinePublicationRequests.id, request.id), eq(routinePublicationRequests.status, request.status))).returning();
    if (!after) throw new Error("Routine request changed under the publication lock.");
    return { result: null, entityId: request.id, before: { status: request.status }, after, detail: { termId: term.id, note, fingerprint: request.fingerprint } };
  }, actor);
  refresh();
  if (command === "approve") return succeeded("Approved. A coordinator or approver can now publish it.", { entityId: request.id });
  if (command === "reject") return succeeded("Rejected. The coordinator can see your note and submit again.", { entityId: request.id });
  return succeeded("Request withdrawn. The published routine is unchanged.", { entityId: request.id });
}

// ---------------------------------------------------------------------------
// Publish
// ---------------------------------------------------------------------------

export async function publishRoutineRequestAction(requestId: number, page: { fingerprint?: string; expectedLatestVersionId?: number | null }, context?: TermWriteContext): Promise<ActionResult> {
  return withActiveTermContext(() => publishInTerm(requestId, page), context, "exclusive");
}
async function publishInTerm(requestId: unknown, page: { fingerprint?: string; expectedLatestVersionId?: number | null }): Promise<ActionResult> {
  if (typeof requestId !== "number" || !Number.isSafeInteger(requestId) || requestId < 1) return invalid("Routine request is invalid.");
  const capabilityDenied = await guardAnyAction(["manage_routine", "approve_publication"]);
  if (capabilityDenied) return capabilityDenied;
  const actor = await requireActor();
  const term = await getActiveTerm();
  await lockPublication(term.id);
  const latest = await latestVersion(term.id);
  const versionStale = latestVersionStale(latest, page?.expectedLatestVersionId);
  if (versionStale) return versionStale;
  const request = (await loadRequests(term.id)).find((r) => r.id === requestId);
  if (!request) return stale("That request is not part of the active term. Refresh the page.", "missing");
  if (page?.fingerprint !== request.fingerprint) return stale(PAGE_STALE);
  const data = await getPublicationData();
  const candidate = candidateFrom(data, 0, request.includePublicContacts);
  const reason = refusal("publish" satisfies RequestCommand, { status: request.status, submittedById: request.submittedById, changed: candidate.fingerprint !== request.fingerprint },
    { id: actor.id, canManage: await can(actor, "manage_routine"), canApprove: await can(actor, "approve_publication") });
  if (reason === CHANGED_SINCE_SUBMISSION) { await closeChanged(request, term.id, actor, candidate.fingerprint); refresh(); return stale(reason); }
  if (reason) return /permission/.test(reason) ? denied(reason, "forbidden") : stale(`${reason} Refresh to see its current state.`);
  // The fingerprint includes the issues, so an unchanged request has no blockers; keep the gate explicit.
  if (candidate.blockers.length) return { ...conflicted(blockedMessage(candidate.blockers.length), candidate.blockers), issues: candidate.blockers };
  const result = await cutVersion({
    actor, data, candidate, latest, changeSummary: request.changeSummary, requestId: request.id,
    link: async (tx, versionId) => {
      const [after] = await tx.update(routinePublicationRequests).set({ status: "published", publishedVersionId: versionId, publishedByUserId: actor.id, publishedAt: new Date() })
        .where(and(eq(routinePublicationRequests.id, request.id), eq(routinePublicationRequests.status, "approved"))).returning();
      if (!after) throw new Error("Routine request changed under the publication lock.");
    },
  });
  if (!("versionNumber" in result)) return result;
  refresh();
  return succeeded(`Version ${result.versionNumber} published (${data.meetings.length} classes, ${candidate.issues.length} advisory warning(s) acknowledged).`, { entityId: request.id });
}

// ---------------------------------------------------------------------------
// Public contact opt-outs (AUTH-01A D-4)
// ---------------------------------------------------------------------------

export type PublicContactOptOutInput = {
  kind: "class_representative" | "query_contact";
  id: number;
  publishPhone: boolean;
};

/** Toggle whether a term class representative or query contact's mobile appears in future public routines. */
export async function setPublicContactOptOutAction(
  input: PublicContactOptOutInput,
  context?: TermWriteContext,
): Promise<ActionResult> {
  return withActiveTermContext(() => setPublicContactOptOutInTerm(input), context, "share");
}

async function setPublicContactOptOutInTerm(raw: unknown): Promise<ActionResult> {
  const actor = await actionActor("manage_routine");
  if ("ok" in actor) return actor;
  const input = raw as Partial<PublicContactOptOutInput> | null;
  if (
    !input
    || (input.kind !== "class_representative" && input.kind !== "query_contact")
    || typeof input.id !== "number"
    || !Number.isSafeInteger(input.id)
    || input.id < 1
    || typeof input.publishPhone !== "boolean"
  ) {
    return invalid("Choose a valid contact entry and visibility option.");
  }
  const term = await getActiveTerm();
  if (input.kind === "class_representative") {
    const [existing] = await db.select().from(classRepresentatives)
      .where(and(eq(classRepresentatives.id, input.id), eq(classRepresentatives.termId, term.id))).limit(1);
    if (!existing) return stale("That class representative is not part of the active term. Refresh the page.", "missing");
    if (existing.publishPhone === input.publishPhone) return succeeded("Nothing changed.", { entityId: existing.id });
    await auditedChange("public_contact.opt_out", "class_representative", async (tx) => {
      const [updated] = await tx.update(classRepresentatives)
        .set({ publishPhone: input.publishPhone })
        .where(and(eq(classRepresentatives.id, existing.id), eq(classRepresentatives.termId, term.id)))
        .returning({ id: classRepresentatives.id, publishPhone: classRepresentatives.publishPhone });
      return {
        result: updated?.id ?? existing.id,
        entityId: existing.id,
        before: { publishPhone: existing.publishPhone },
        after: { publishPhone: input.publishPhone },
        detail: { termId: term.id, kind: "class_representative", fullName: existing.fullName },
      };
    }, actor);
    refresh();
    return succeeded(
      input.publishPhone
        ? "Class representative mobile will be included in future approved public routines."
        : "Class representative mobile opted out of future public routines. Existing published versions are unchanged.",
      { entityId: existing.id },
    );
  }
  const [existing] = await db.select().from(departmentContacts)
    .where(and(eq(departmentContacts.id, input.id), eq(departmentContacts.termId, term.id))).limit(1);
  if (!existing) return stale("That query contact is not part of the active term. Refresh the page.", "missing");
  if (existing.publishPhone === input.publishPhone) return succeeded("Nothing changed.", { entityId: existing.id });
  await auditedChange("public_contact.opt_out", "department_contact", async (tx) => {
    const [updated] = await tx.update(departmentContacts)
      .set({ publishPhone: input.publishPhone })
      .where(and(eq(departmentContacts.id, existing.id), eq(departmentContacts.termId, term.id)))
      .returning({ id: departmentContacts.id, publishPhone: departmentContacts.publishPhone });
    return {
      result: updated?.id ?? existing.id,
      entityId: existing.id,
      before: { publishPhone: existing.publishPhone },
      after: { publishPhone: input.publishPhone },
      detail: { termId: term.id, kind: "query_contact", fullName: existing.fullName },
    };
  }, actor);
  refresh();
  return succeeded(
    input.publishPhone
      ? "Query contact mobile will be included in future approved public routines."
      : "Query contact mobile opted out of future public routines. Existing published versions are unchanged.",
    { entityId: existing.id },
  );
}
