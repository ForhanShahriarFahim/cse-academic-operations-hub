/** GOV-01A: the real submit, approve, reject, withdraw and publish actions; only the request/provider boundary is stubbed. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { asc, eq } from "drizzle-orm";
import { loadApp, report, signInAs } from "./controlled-runtime";
import type { ActionResult } from "../../../src/lib/action-result";
import type { TermWriteContext } from "../../../src/lib/term-context-value";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const context = loadApp<typeof import("../../../src/lib/term-context")>("src/lib/term-context.ts");
const review = loadApp<typeof import("../../../src/lib/publication-review-actions")>("src/lib/publication-review-actions.ts");
const routine = loadApp<typeof import("../../../src/lib/actions")>("src/lib/actions.ts");
const reviewData = loadApp<typeof import("../../../src/lib/publication-review-data")>("src/lib/publication-review-data.ts");
const terms = loadApp<typeof import("../../../src/lib/term-actions")>("src/lib/term-actions.ts");
const termData = loadApp<typeof import("../../../src/lib/term-data")>("src/lib/term-data.ts");
const records = loadApp<typeof import("../../../src/lib/term-records")>("src/lib/term-records.ts");

const ADMIN = "admin@example.invalid", COORDINATOR = "coordinator@example.invalid", APPROVER = "approver@example.invalid", VIEWER = "viewer@example.invalid";
const form = (values: Record<string, unknown>) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, String(v)); return f; };
const ok = (r: ActionResult) => { assert.equal(r.ok, true, `${r.message} ${JSON.stringify(r.outcome)}`); return r; };
const kind = (r: ActionResult) => r.outcome?.kind;
const as = async <T>(email: string, work: () => Promise<T>) => { signInAs(email); try { return await work(); } finally { signInAs(ADMIN); } };

async function activate(name: string, year: number) {
  const created = ok(await terms.createTermAction(null, form({ name, academicYear: year, startDate: `${year}-01-01`, endDate: `${year}-06-30` })));
  const id = created.outcome?.kind === "success" ? created.outcome.entityId! : 0;
  ok(await terms.saveStartingPolicyAction(null, form({ termId: id, revision: 1, ...Object.fromEntries(records.POLICY_FIELDS.map((k) => [k, k === "extraClassRate" ? 200 : 1])) })));
  const evidence = (await termData.activationEvidence(id))!;
  ok(await terms.activateTermAction(null, form({ termId: id, revision: evidence.target.term.revision, generation: evidence.context.generation, previousActiveId: evidence.active?.term.id ?? "", fingerprint: evidence.fingerprint, reason: "Synthetic review checks", acknowledge: "on", ...(evidence.unprepared ? { withoutBatches: "on" } : {}) })));
  return id;
}

async function main() {
  const lines: string[] = [];
  signInAs(ADMIN);
  const [admin] = await db.select().from(s.portalUsers).where(eq(s.portalUsers.email, ADMIN));
  const people: Record<string, number> = {};
  for (const [email, role] of [[COORDINATOR, "routine_coordinator"], [APPROVER, "department_approver"], [VIEWER, "read_only_viewer"]] as const) {
    const [user] = await db.insert(s.portalUsers).values({ email, displayName: `Synthetic ${role}`, status: "active" }).returning();
    await db.insert(s.roleAssignments).values({ userId: user.id, role, grantedByUserId: admin.id });
    people[email] = user.id;
  }
  const termId = await activate("GOV-01A review", 2047);
  let token: TermWriteContext = (await context.captureActiveContext()).writeContext;
  const requests = () => db.select().from(s.routinePublicationRequests).where(eq(s.routinePublicationRequests.termId, termId)).orderBy(asc(s.routinePublicationRequests.id));
  const versions = () => db.select().from(s.scheduleVersions).where(eq(s.scheduleVersions.termId, termId)).orderBy(asc(s.scheduleVersions.id));
  const audits = () => db.select().from(s.auditEvents).orderBy(asc(s.auditEvents.id));
  const snapshot = async () => JSON.stringify([await requests(), await versions(), await audits()]);
  const noWrite = async (work: () => Promise<ActionResult>) => { const before = await snapshot(); const r = await work(); assert.equal(await snapshot(), before, `wrote despite ${r.message}`); return r; };
  const latestId = async () => (await versions()).at(-1)?.id ?? null;
  const submit = (summary: string) => review.submitRoutineRequestAction(summary, token);
  const decide = (id: number, command: "approve" | "reject" | "withdraw", extra: { note?: string; fingerprint?: string } = {}) =>
    review.decideRoutineRequestAction(id, { command, note: extra.note, fingerprint: extra.fingerprint }, token);
  const publish = async (id: number, fingerprint: string) => review.publishRoutineRequestAction(id, { fingerprint, expectedLatestVersionId: await latestId() }, token);

  // AC-03: no server path other than the reviewed request publishes.
  assert.equal("publishAction" in routine, false, "the direct publish action is gone");
  const lib = path.resolve(__dirname, "..", "..", "..", "src", "lib");
  const writers = readdirSync(lib).filter((f) => f.endsWith(".ts")).filter((f) => /insert\(scheduleVersions\)/.test(readFileSync(path.join(lib, f), "utf8")));
  assert.deepEqual(writers, ["routine-publication.ts"], "only the publication core inserts versions");
  assert.doesNotMatch(readFileSync(path.join(lib, "routine-publication.ts"), "utf8"), /^"use server"/, "the core is not a Server Action module");
  lines.push("No Server Action publishes directly: the old publishAction is removed and only the non-action publication core inserts versions.");

  // AC-01: submission.
  assert.equal(kind(await as(VIEWER, () => noWrite(() => submit("Viewer submission")))), "permission");
  assert.equal(kind(await as(APPROVER, () => noWrite(() => submit("Approver submission")))), "permission");
  for (const bad of ["", "ab", "x".repeat(501)]) assert.equal(kind(await as(COORDINATOR, () => noWrite(() => submit(bad)))), "validation");
  const auditStart = (await audits()).length;
  ok(await as(COORDINATOR, () => submit("  Synthetic first routine  ")));
  let [request] = await requests();
  assert.deepEqual([request.status, request.changeSummary, request.submittedByUserId], ["submitted", "Synthetic first routine", people[COORDINATOR]]);
  assert.match(request.contentFingerprint, /^[0-9a-f]{64}$/);
  assert.deepEqual((await audits()).slice(auditStart).map((a) => a.action), ["routine_request.submit"]);
  assert.equal((await versions()).length, 0, "submitting publishes nothing");
  assert.equal(kind(await as(ADMIN, () => noWrite(() => submit("Second open request")))), "conflict");
  lines.push("Only manage_routine holders submit; empty, short and long summaries are refused; a valid submission stores the trimmed summary, fingerprint and submitter with one audit event and no version; a second open request is refused.");

  // AC-02: decisions and separation of duties.
  assert.equal(kind(await as(COORDINATOR, () => noWrite(() => decide(request.id, "approve", { fingerprint: request.contentFingerprint })))), "permission");
  assert.equal(kind(await as(APPROVER, () => noWrite(() => decide(request.id, "approve", { fingerprint: "0".repeat(64) })))), "stale");
  assert.equal(kind(await as(APPROVER, () => noWrite(() => decide(request.id, "reject", { fingerprint: request.contentFingerprint })))), "validation");
  assert.equal(kind(await as(APPROVER, () => noWrite(() => decide(request.id, "withdraw")))), "permission");
  ok(await as(APPROVER, () => decide(request.id, "reject", { fingerprint: request.contentFingerprint, note: "Room clash on Monday" })));
  [request] = await requests();
  assert.deepEqual([request.status, request.decidedByUserId, request.decisionNote], ["rejected", people[APPROVER], "Room clash on Monday"]);
  assert.equal(kind(await as(APPROVER, () => noWrite(() => decide(request.id, "approve", { fingerprint: request.contentFingerprint })))), "stale");
  // The administrator holds both capabilities but cannot approve a request they submitted.
  ok(await submit("Administrator submission"));
  let open = (await requests()).at(-1)!;
  assert.equal(kind(await noWrite(() => decide(open.id, "approve", { fingerprint: open.contentFingerprint }))), "permission");
  assert.equal(kind(await noWrite(() => decide(open.id, "reject", { fingerprint: open.contentFingerprint, note: "Self" }))), "permission");
  const single = await reviewData.getPublicationReview();
  assert.equal(single.open?.id, open.id); assert.equal(single.otherApprovers, 1, "the approver is the only other person who can approve");
  ok(await decide(open.id, "withdraw", { note: "Submitted too early" }));
  open = (await requests()).at(-1)!;
  assert.deepEqual([open.status, open.closedByUserId, open.closeNote], ["withdrawn", admin.id, "Submitted too early"]);
  const trail = (await audits()).slice(auditStart).map((a) => a.action);
  assert.deepEqual(trail, ["routine_request.submit", "routine_request.reject", "routine_request.submit", "routine_request.withdraw"]);
  lines.push("Only approve_publication holders decide; the submitter is refused even with both capabilities; a wrong fingerprint is stale; rejection needs a note; only the submitter withdraws; decided requests cannot be decided again; each transition writes one audit event.");

  // AC-03: publication of an approved, unchanged request.
  ok(await as(COORDINATOR, () => submit("Synthetic routine for publication")));
  open = (await requests()).at(-1)!;
  assert.equal(kind(await as(COORDINATOR, () => noWrite(() => publish(open.id, open.contentFingerprint)))), "stale", "an unapproved request cannot be published");
  ok(await as(APPROVER, () => decide(open.id, "approve", { fingerprint: open.contentFingerprint, note: "Fine" })));
  const notice = await as(COORDINATOR, async () => reviewData.overviewNotice(await reviewData.getPublicationReview()));
  assert.equal(notice?.kind, "publish", "the coordinator is told the approved routine is ready");
  assert.equal(kind(await as(VIEWER, () => noWrite(() => publish(open.id, open.contentFingerprint)))), "permission");
  assert.equal(kind(await as(COORDINATOR, () => noWrite(() => publish(open.id, "f".repeat(64))))), "stale");
  assert.equal(kind(await as(COORDINATOR, () => noWrite(() => review.publishRoutineRequestAction(open.id, { fingerprint: open.contentFingerprint, expectedLatestVersionId: 999999 }, token)))), "stale");
  ok(await as(COORDINATOR, () => publish(open.id, open.contentFingerprint)));
  open = (await requests()).at(-1)!;
  const [v1] = await versions();
  assert.deepEqual([open.status, open.publishedVersionId, open.publishedByUserId, v1.state, v1.versionNumber, v1.changeSummary], ["published", v1.id, people[COORDINATOR], "published", 1, "Synthetic routine for publication"]);
  const publishAudit = (await audits()).at(-1)!;
  assert.equal(publishAudit.action, "publish"); assert.equal((publishAudit.detail as { requestId: number }).requestId, open.id);
  assert.equal(kind(await as(APPROVER, () => noWrite(() => publish(open.id, open.contentFingerprint)))), "stale", "a published request cannot be published again");
  lines.push("Only an approved, unchanged request is published, by the submitter-coordinator here; viewers, wrong fingerprints and stale version lists are refused; the version links to its request and the publish audit names the request.");

  // AC-04: a change after submission closes the request at the next action.
  ok(await as(COORDINATOR, () => submit("Synthetic second version")));
  open = (await requests()).at(-1)!;
  await db.update(s.academicTerms).set({ name: "GOV-01A review (renamed)" }).where(eq(s.academicTerms.id, termId));
  token = (await context.captureActiveContext()).writeContext;
  const page = await reviewData.getPublicationReview();
  assert.equal(page.open?.changed, true, "the page shows the change");
  assert.equal(reviewData.overviewNotice(page), null, "no notice for a request nobody can act on");
  const changed = await as(APPROVER, () => decide(open.id, "approve", { fingerprint: open.contentFingerprint }));
  assert.equal(kind(changed), "stale"); assert.match(changed.message, /changed after this request was submitted/);
  open = (await requests()).at(-1)!;
  assert.deepEqual([open.status, open.closeNote, (await audits()).at(-1)!.action], ["closed", "The routine changed after submission.", "routine_request.close"]);
  ok(await as(COORDINATOR, () => submit("Synthetic resubmission")));
  open = (await requests()).at(-1)!;
  ok(await as(APPROVER, () => decide(open.id, "approve", { fingerprint: open.contentFingerprint })));
  await db.update(s.academicTerms).set({ name: "GOV-01A review" }).where(eq(s.academicTerms.id, termId));
  const late = await as(COORDINATOR, () => publish(open.id, open.contentFingerprint));
  assert.equal(kind(late), "stale"); assert.equal((await requests()).at(-1)!.status, "closed");
  assert.equal((await versions()).length, 1, "nothing was published from a changed request");
  // A change made while a request is open is replaced by the next submission.
  ok(await as(COORDINATOR, () => submit("Synthetic third")));
  await db.update(s.academicTerms).set({ name: "GOV-01A review (again)" }).where(eq(s.academicTerms.id, termId));
  ok(await as(COORDINATOR, () => submit("Synthetic third, resubmitted")));
  const [replaced, current] = (await requests()).slice(-2);
  assert.deepEqual([replaced.status, current.status], ["closed", "submitted"]);
  lines.push("Any change to the published content after submission shows on the page, refuses approval and publication as changed, closes the request with an audit event, and a new submission replaces a changed open request.");

  // D-6/AC-04: a term switch closes the open request of the outgoing term.
  await activate("GOV-01A next", 2048);
  assert.deepEqual([(await requests()).at(-1)!.status, (await requests()).at(-1)!.closeNote], ["closed", "The active term changed before publication."]);
  lines.push("Activating another term closes the outgoing term's open request and keeps it in history.");

  // Database backstop: separation of duties holds even for a direct write.
  token = (await context.captureActiveContext()).writeContext;
  ok(await as(COORDINATOR, () => submit("Synthetic backstop")));
  const backstop = (await db.select().from(s.routinePublicationRequests).orderBy(asc(s.routinePublicationRequests.id))).at(-1)!;
  await assert.rejects(db.update(s.routinePublicationRequests).set({ status: "approved", decidedAt: new Date(), decidedByUserId: backstop.submittedByUserId }).where(eq(s.routinePublicationRequests.id, backstop.id)));
  await assert.rejects(db.delete(s.routinePublicationRequests).where(eq(s.routinePublicationRequests.id, backstop.id)));
  lines.push("Direct writes cannot approve a request as its submitter or delete a request.");

  report({ lines });
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
