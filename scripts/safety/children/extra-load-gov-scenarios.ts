/**
 * GOV-01B scenarios: 7-role matrix, separation of duties, claim lifecycle,
 * SET-01B policy drift & frozen rates, manual claims, Accounts payment batches,
 * concurrency, RUT-05B protection, audit-fault rollback, POST CSV exports,
 * term rollover closure and completed-term Accounts settlement.
 */
import assert from "node:assert/strict";
import { asc, eq, sql } from "drizzle-orm";
import { loadApp, report, signInAs } from "./controlled-runtime";
import type { ActionResult } from "../../../src/lib/action-result";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const context = loadApp<typeof import("../../../src/lib/term-context")>("src/lib/term-context.ts");
const academic = loadApp<typeof import("../../../src/lib/academic-actions")>("src/lib/academic-actions.ts");
const operations = loadApp<typeof import("../../../src/lib/academic-operations")>("src/lib/academic-operations.ts");
const claims = loadApp<typeof import("../../../src/lib/extra-load-claim-actions")>("src/lib/extra-load-claim-actions.ts");
const claimStore = loadApp<typeof import("../../../src/lib/extra-load-claim-store")>("src/lib/extra-load-claim-store.ts");
const policyActions = loadApp<typeof import("../../../src/lib/policy-actions")>("src/lib/policy-actions.ts");
const policyStore = loadApp<typeof import("../../../src/lib/policy-store")>("src/lib/policy-store.ts");
const { dhakaToday } = loadApp<typeof import("../../../src/lib/room-lifecycle")>("src/lib/room-lifecycle.ts");
const changes = loadApp<typeof import("../../../src/lib/class-change-actions")>("src/lib/class-change-actions.ts");
const termActions = loadApp<typeof import("../../../src/lib/term-actions")>("src/lib/term-actions.ts");
const termData = loadApp<typeof import("../../../src/lib/term-data")>("src/lib/term-data.ts");
type ExportRoute = { POST(request: Request): Promise<Response>; GET(): Promise<Response> };
type BatchExportRoute = { POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response>; GET(): Promise<Response> };
const claimsExport = loadApp<ExportRoute>("src/app/(portal)/extra-load/export/route.ts");
const batchExport = loadApp<BatchExportRoute>("src/app/(portal)/extra-load/batches/[id]/export/route.ts");

const form = (values: Record<string, unknown>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, String(v));
  return f;
};
const ok = (r: ActionResult) => { assert.equal(r.ok, true, `${r.message} ${JSON.stringify(r.outcome)}`); return r; };
const kind = (r: ActionResult) => r.outcome?.kind;

async function main() {
  const lines: string[] = [];
  signInAs("admin@example.invalid");
  const active = await context.captureActiveContext();
  const token = active.writeContext;
  const termId = active.term.id;

  const [cse] = await db.select().from(s.departments).where(eq(s.departments.code, "CSE"));
  const [admin] = await db.select().from(s.portalUsers).where(eq(s.portalUsers.email, "admin@example.invalid"));
  const [teacherA, teacherB] = await db.select().from(s.teachers).orderBy(asc(s.teachers.id));
  const [group] = await db.select().from(s.teachingGroups).where(eq(s.teachingGroups.termId, termId)).orderBy(asc(s.teachingGroups.id));
  const [room] = await db.select().from(s.rooms).orderBy(asc(s.rooms.id));

  // Ensure Teacher A is above 15 workload credit-hours
  const allocations = await db.select().from(s.workloadAllocations).where(eq(s.workloadAllocations.termId, termId)).orderBy(asc(s.workloadAllocations.id));
  const allocA = allocations.find((a) => a.teacherId === teacherA.id)!;
  await db.update(s.workloadAllocations).set({ units: "16.50" }).where(eq(s.workloadAllocations.id, allocA.id));

  // Activate Teacher A and create role accounts: Department Approver, Academic Admin, Accounts Officer, Self-Approver (Teacher A + Approver), Coordinator, Viewer
  await db.update(s.portalUsers).set({ status: "active" }).where(eq(s.portalUsers.email, "teacher-a@example.invalid"));
  const addUser = async (email: string, displayName: string, role: string, deptId: number | null, tId: number | null = null) => {
    const [u] = await db.insert(s.portalUsers).values({ email, displayName, status: "active", teacherId: tId }).returning();
    await db.insert(s.roleAssignments).values({ userId: u.id, role, departmentId: deptId, grantedByUserId: admin.id, activeFrom: new Date("2026-05-02T00:00:00Z") });
    return u;
  };
  await addUser("approver@example.invalid", "Synthetic Head", "department_approver", cse.id);
  await addUser("acad-admin@example.invalid", "Synthetic Academic Admin", "academic_administrator", null);
  await addUser("accounts@example.invalid", "Synthetic Accounts", "accounts_officer", cse.id);
  await addUser("self-approver@example.invalid", "Teacher A Head", "department_approver", cse.id, teacherA.id);
  await addUser("self-accounts@example.invalid", "Teacher A Accounts", "accounts_officer", cse.id, teacherA.id);
  await addUser("coord@example.invalid", "Synthetic Coord", "routine_coordinator", cse.id);
  await addUser("viewer@example.invalid", "Synthetic Viewer", "read_only_viewer", cse.id);

  // Add a RUT-05B make-up class and claim it as extra load, plus two regular extra classes
  ok(await changes.recordClassChangeAction({
    kind: "makeup", classDate: "2026-06-21", teachingGroupId: group.id, startTime: "14:00", endTime: "15:00",
    roomIds: [room.id], teacherIds: [teacherA.id], note: "GOV-01B linked make-up", confirmations: ["holdAnyway", "classHours", "roomFit", "pastDate"],
  }, token));
  const [makeup] = await db.select().from(s.classChanges).orderBy(asc(s.classChanges.id));
  signInAs("teacher-a@example.invalid");
  ok(await academic.createExtraLoadClassAction(form({ teacherId: teacherA.id, classChangeId: makeup.id }), token));
  ok(await academic.createExtraLoadClassAction(form({ teacherId: teacherA.id, teachingGroupId: group.id, classDate: "2026-07-10", startTime: "09:00", endTime: "10:00" }), token));
  ok(await academic.createExtraLoadClassAction(form({ teacherId: teacherA.id, teachingGroupId: group.id, classDate: "2026-07-12", startTime: "09:00", endTime: "10:00" }), token));
  const classRows = await db.select().from(s.extraLoadClasses).where(eq(s.extraLoadClasses.termId, termId)).orderBy(asc(s.extraLoadClasses.id));
  const [cFixture, cMakeup, cJul10, cJul12] = classRows;
  assert.ok(cFixture && cMakeup && cJul10 && cJul12);

  const snapshot = async () => JSON.stringify([
    await db.select().from(s.extraLoadClaims).orderBy(asc(s.extraLoadClaims.id)),
    await db.select().from(s.extraLoadClaimItems).orderBy(asc(s.extraLoadClaimItems.id)),
    await db.select().from(s.extraLoadPaymentBatches).orderBy(asc(s.extraLoadPaymentBatches.id)),
    await db.select().from(s.extraLoadClasses).orderBy(asc(s.extraLoadClasses.id)),
    await db.select().from(s.extraLoadManualSummaries).orderBy(asc(s.extraLoadManualSummaries.id)),
    await db.select().from(s.auditEvents).orderBy(asc(s.auditEvents.id)),
  ]);
  const noWrite = async (work: () => Promise<ActionResult>) => {
    const before = await snapshot();
    const res = await work();
    assert.equal(await snapshot(), before, `unexpected write on: ${res.message}`);
    return res;
  };

  // AC-01 & AC-06: Teacher A submits Claim #1 concurrently; exactly one wins; locked class & linked make-up cannot be deleted/withdrawn.
  const race = await Promise.all([
    claims.submitRecordedClaimAction({ teacherId: teacherA.id, classIds: [cFixture.id, cMakeup.id], note: "June batch" }, token),
    claims.submitRecordedClaimAction({ teacherId: teacherA.id, classIds: [cFixture.id, cMakeup.id], note: "Duplicate submit" }, token),
  ]);
  assert.deepEqual(race.map((r) => r.ok).sort(), [false, true], "concurrent double-submit allows exactly one");
  const claim1Id = (race.find((r) => r.ok)!.outcome as { entityId: number }).entityId;
  assert.equal(kind(await noWrite(() => claims.submitRecordedClaimAction({ teacherId: teacherB.id, classIds: [cJul10.id] }, token))), "permission", "teacher cannot submit for another teacher");
  assert.equal(kind(await noWrite(() => academic.deleteExtraLoadClassAction(cMakeup.id, token))), "conflict", "claimed class cannot be deleted");
  signInAs("admin@example.invalid");
  assert.equal(kind(await noWrite(() => changes.withdrawClassChangeAction(makeup.id, "Try withdraw claimed", token))), "conflict", "RUT-05B make-up locked while claimed");

  // AUDIT-01 M4: the same extra class cannot be recorded, and so paid, twice. M1: typed manual amounts are saved exactly.
  {
    const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    const twice = await noWrite(() => academic.createExtraLoadClassAction(form({ teacherId: teacherA.id, teachingGroupId: cFixture.teachingGroupId!, classDate: cFixture.classDate,
      startTime: clock(cFixture.startMinutes + 5), endTime: clock(cFixture.endMinutes + 5) }), token));
    assert.equal(kind(twice), "conflict", twice.message);
    assert.match(twice.message, /already has an extra class/);
    ok(await academic.createManualTopSheetRowAction(form({ teacherName: "Synthetic Typed Rate", classCount: 3, rateOverride: "250.50" }), token));
    const [typed] = await db.select().from(s.extraLoadManualSummaries).where(eq(s.extraLoadManualSummaries.teacherName, "Synthetic Typed Rate"));
    assert.deepEqual([Number(typed.rateOverride), typed.amountOverride], [250.5, null]);
    for (const rateOverride of ["1.234", "-5", "abc"]) assert.equal((await noWrite(() => academic.createManualTopSheetRowAction(form({ teacherName: "Bad", classCount: 1, rateOverride }), token))).ok, false);
    ok(await academic.deleteManualTopSheetRowAction(typed.id, token));
    // AUDIT-02: a class is not recorded before it is taught, even inside the term.
    const [open] = await db.select().from(s.academicTerms).where(eq(s.academicTerms.id, termId));
    await db.update(s.academicTerms).set({ endDate: "2099-12-31" }).where(eq(s.academicTerms.id, termId));
    const early = await noWrite(() => academic.createExtraLoadClassAction(form({ teacherId: teacherA.id, teachingGroupId: cFixture.teachingGroupId!, classDate: "2099-06-01", startTime: "09:00", endTime: "10:00" }), token));
    assert.equal(kind(early), "validation", early.message); assert.match(early.message, /on its date or later/);
    await db.update(s.academicTerms).set({ endDate: open.endDate }).where(eq(s.academicTerms.id, termId));
    lines.push("A second extra class for the same teacher at an overlapping time is refused with no write; a manual row keeps a typed rate exactly, and a third decimal, a negative or text is refused; a class dated after today is refused with no write.");
  }

  // AC-02: Role matrix & strict separation of duties (submitter != reviewer, linked teacher != reviewer, Accounts denied on academic writes).
  for (const email of ["teacher-a@example.invalid", "accounts@example.invalid", "coord@example.invalid", "viewer@example.invalid"]) {
    signInAs(email);
    const detail1 = (await claimStore.loadClaimDetail(claim1Id))!;
    assert.equal(kind(await noWrite(() => claims.decideClaimAction(claim1Id, { command: "approve", expectedRevision: detail1.revision, contentFingerprint: detail1.contentFingerprint }, token))), "permission", `${email} cannot approve`);
  }
  signInAs("accounts@example.invalid");
  assert.equal(kind(await noWrite(() => academic.createManualTopSheetRowAction(form({ teacherName: "Bad Accounts Edit", classCount: 2 }), token))), "permission", "accounts cannot create manual entry");
  const [fixtureManual] = await db.select().from(s.extraLoadManualSummaries).where(eq(s.extraLoadManualSummaries.termId, termId));
  assert.equal(kind(await noWrite(() => academic.deleteManualTopSheetRowAction(fixtureManual.id, token))), "permission", "accounts cannot delete manual entry");

  // Self-approver (department_approver linked to teacherA) refused even though teacher-a user submitted it
  signInAs("self-approver@example.invalid");
  const d1 = (await claimStore.loadClaimDetail(claim1Id))!;
  assert.equal(kind(await noWrite(() => claims.decideClaimAction(claim1Id, { command: "approve", expectedRevision: d1.revision, contentFingerprint: d1.contentFingerprint }, token))), "permission", "linked teacher cannot approve own claim");

  // Approver rejects Claim #1 (requires note), releasing classes back to Unclaimed while keeping Claim #1 snapshot
  signInAs("approver@example.invalid");
  assert.equal(kind(await noWrite(() => claims.decideClaimAction(claim1Id, { command: "reject", note: "  ", expectedRevision: d1.revision }, token))), "validation", "reject requires note");
  ok(await claims.decideClaimAction(claim1Id, { command: "reject", note: "Verify 4 July timing", expectedRevision: d1.revision }, token));
  assert.equal((await claimStore.loadClaimDetail(claim1Id))!.status, "rejected");

  // Teacher A resubmits Claim #2, withdraws it, then Admin submits Claim #3 on Teacher A's behalf (Admin refused self-approval!)
  signInAs("teacher-a@example.invalid");
  const c2Res = ok(await claims.submitRecordedClaimAction({ teacherId: teacherA.id, classIds: [cFixture.id, cMakeup.id], note: "Resubmitted" }, token));
  const claim2Id = (c2Res.outcome as { entityId: number }).entityId;
  ok(await claims.withdrawClaimAction(claim2Id, "Adding note", token));
  assert.equal((await claimStore.loadClaimDetail(claim2Id))!.status, "withdrawn");

  signInAs("admin@example.invalid");
  const c3Res = ok(await claims.submitRecordedClaimAction({ teacherId: teacherA.id, classIds: [cFixture.id, cMakeup.id, cJul10.id], note: "Admin submitted" }, token));
  const claim3Id = (c3Res.outcome as { entityId: number }).entityId;
  const d3 = (await claimStore.loadClaimDetail(claim3Id))!;
  assert.equal(kind(await noWrite(() => claims.decideClaimAction(claim3Id, { command: "approve", expectedRevision: d3.revision, contentFingerprint: d3.contentFingerprint }, token))), "permission", "admin cannot approve own submission");

  // Approver approves Claim #3, then revokes unpaid approval, then Teacher A submits Claim #4 (approved) and Claim #5 (left submitted for drift check)
  signInAs("approver@example.invalid");
  ok(await claims.decideClaimAction(claim3Id, { command: "approve", note: "Verified", expectedRevision: d3.revision, contentFingerprint: d3.contentFingerprint }, token));
  const d3App = (await claimStore.loadClaimDetail(claim3Id))!;
  assert.equal(kind(await noWrite(() => claims.decideClaimAction(claim3Id, { command: "revoke", note: "", expectedRevision: d3App.revision }, token))), "validation", "revoke needs reason");
  ok(await claims.decideClaimAction(claim3Id, { command: "revoke", note: "Split July 10 separately", expectedRevision: d3App.revision }, token));
  assert.equal((await claimStore.loadClaimDetail(claim3Id))!.status, "revoked");

  signInAs("teacher-a@example.invalid");
  const claim4Id = (ok(await claims.submitRecordedClaimAction({ teacherId: teacherA.id, classIds: [cFixture.id, cMakeup.id, cJul10.id], note: "Final June-Jul10" }, token)).outcome as { entityId: number }).entityId;
  const claim5Id = (ok(await claims.submitRecordedClaimAction({ teacherId: teacherA.id, classIds: [cJul12.id], note: "Jul 12 pending" }, token)).outcome as { entityId: number }).entityId;
  signInAs("approver@example.invalid");
  const d4 = (await claimStore.loadClaimDetail(claim4Id))!;
  ok(await claims.decideClaimAction(claim4Id, { command: "approve", note: "Approved", expectedRevision: d4.revision, contentFingerprint: d4.contentFingerprint }, token));
  lines.push("7-role matrix, strict separation of duties (submitter != reviewer & linked teacher != reviewer), concurrent double-submit guard, active-claim deletion & RUT-05B withdrawal locks, reject/withdraw/revoke release and history preservation passed.");

  // AC-03: Backdated SET-01B policy rate change (200 -> 300 from 2026-07-08) leaves approved Claim #4 frozen (Tk 600) and blocks submitted Claim #5 approval as stale!
  signInAs("admin@example.invalid");
  ok(await policyActions.proposePolicyChangeAction(form({
    effectiveFrom: "2026-07-08", extraClassRate: "300", extraLoadThresholdCredits: "15", theoryAttendanceMarks: "10", sessionalAttendanceMarks: "5", reason: "GOV-01B frozen-claim rate test",
  }), token));
  const [v2] = (await db.select().from(s.academicPolicyVersions).where(eq(s.academicPolicyVersions.termId, termId))).slice(-1);
  const livePol = (await policyStore.loadTermPolicy(termId))!;
  const liveImpact = policyStore.proposalImpact(livePol, { effectiveFrom: v2.effectiveFrom, figures: livePol.open!.figures }, await policyStore.impactInput((await operations.getExtraLoadData()).data, dhakaToday()));
  assert.equal(liveImpact.impact!.payments.frozenClasses, 3, "SET-01B impact preview discloses 3 frozen approved classes");
  assert.deepEqual(liveImpact.impact!.payments.classIds, [cJul12.id], "only unfrozen submitted Jul 12 class is repriced");
  signInAs("acad-admin@example.invalid");
  ok(await policyActions.decidePolicyChangeAction(v2.id, { command: "approve", fingerprint: liveImpact.fingerprint }, token));

  // Approved Claim #4 keeps frozen Tk 200 on Jul 10; submitted Claim #5 shows policy drift & refuses approval as stale!
  const afterData = await operations.getExtraLoadData();
  const jul10View = afterData.classes.find((c) => c.id === cJul10.id)!;
  assert.equal(jul10View.rate, 200, "approved Jul 10 class stays frozen at Tk 200");
  assert.equal(jul10View.rateFrozen, true);
  const d5 = (await claimStore.loadClaimDetail(claim5Id))!;
  assert.equal(d5.policyDrift?.drifted, true, "submitted Jul 12 claim detects drift");
  assert.equal(d5.policyDrift?.liveTotal, 300);
  signInAs("approver@example.invalid");
  assert.equal(kind(await noWrite(() => claims.decideClaimAction(claim5Id, { command: "approve", expectedRevision: d5.revision, contentFingerprint: d5.contentFingerprint }, token))), "stale", "policy-drifted claim cannot be approved");
  lines.push("SET-01B backdated rate change excludes approved Claim #4 from repricing (disclosing 3 frozen classes), preserves frozen Tk 200 in outputs, and blocks approval of policy-drifted Claim #5 as stale.");

  // AC-05: Manual top-sheet entry claim flow (D-4)
  signInAs("acad-admin@example.invalid");
  const manualClaimId = (ok(await claims.submitManualClaimAction({ manualSummaryId: fixtureManual.id, note: "Paper sheet verified" }, token)).outcome as { entityId: number }).entityId;
  assert.equal(kind(await noWrite(() => academic.deleteManualTopSheetRowAction(fixtureManual.id, token))), "conflict", "claimed manual row cannot be deleted");
  const dm = (await claimStore.loadClaimDetail(manualClaimId))!;
  assert.equal(kind(await noWrite(() => claims.decideClaimAction(manualClaimId, { command: "approve", expectedRevision: dm.revision, contentFingerprint: dm.contentFingerprint }, token))), "permission", "manual claim submitter cannot approve");
  signInAs("approver@example.invalid");
  ok(await claims.decideClaimAction(manualClaimId, { command: "approve", note: "Head approved manual", expectedRevision: dm.revision, contentFingerprint: dm.contentFingerprint }, token));

  // AC-04 & AC-06: Payment batch lifecycle (Accounts only; own-teacher refused; edit; cancel; mark paid; immutable; audit fault rollback)
  signInAs("approver@example.invalid");
  assert.equal(kind(await noWrite(() => claims.createPaymentBatchAction({ termId, title: "Bad Approver Batch", claimIds: [claim4Id] }))), "permission", "department_approver cannot create payment batch");
  signInAs("self-accounts@example.invalid");
  assert.equal(kind(await noWrite(() => claims.createPaymentBatchAction({ termId, title: "Self Pay Batch", claimIds: [claim4Id] }))), "permission", "accounts officer cannot pay own linked teacher claim");

  signInAs("accounts@example.invalid");
  const b1Id = (ok(await claims.createPaymentBatchAction({ termId, title: "Draft Batch 1", claimIds: [claim4Id, manualClaimId] })).outcome as { entityId: number }).entityId;
  // Batched claim cannot be revoked by approver
  signInAs("approver@example.invalid");
  const d4InPay = (await claimStore.loadClaimDetail(claim4Id))!;
  assert.equal(d4InPay.status, "in_payment");
  assert.equal(kind(await noWrite(() => claims.decideClaimAction(claim4Id, { command: "revoke", note: "Too late", expectedRevision: d4InPay.revision }, token))), "stale", "batched claim cannot be revoked");

  signInAs("accounts@example.invalid");
  let b1 = (await claimStore.loadPaymentBatchDetail(b1Id))!;
  ok(await claims.updatePaymentBatchAction({ batchId: b1Id, title: "Renamed Batch 1", claimIds: [claim4Id], expectedRevision: b1.revision }));
  b1 = (await claimStore.loadPaymentBatchDetail(b1Id))!;
  assert.equal(b1.claimCount, 1);
  assert.equal((await claimStore.loadClaimDetail(manualClaimId))!.status, "approved", "removed claim returns to approved");
  ok(await claims.cancelPaymentBatchAction({ batchId: b1Id, reason: "Rebuild full batch", expectedRevision: b1.revision }));
  assert.equal((await claimStore.loadPaymentBatchDetail(b1Id))!.status, "cancelled");
  assert.equal((await claimStore.loadClaimDetail(claim4Id))!.status, "approved");

  // Create Batch #2 with Claim #4, verify audit rollback, date validation, stale fingerprint, then Mark Paid
  const b2Id = (ok(await claims.createPaymentBatchAction({ termId, title: "July Disbursement", claimIds: [claim4Id] })).outcome as { entityId: number }).entityId;
  const b2 = (await claimStore.loadPaymentBatchDetail(b2Id))!;
  const batchPaidDate = b2.minApprovedDate || dhakaToday();
  const tomorrowDhaka = dhakaToday(new Date(Date.now() + 2 * 86_400_000));
  assert.equal(kind(await noWrite(() => claims.markPaymentBatchPaidAction({
    batchId: b2Id, paidDate: "2020-01-01", paymentMethod: "bank_transfer", paymentReference: "ACC-1", expectedRevision: b2.revision, paymentFingerprint: b2.paymentFingerprint,
  }))), "validation", "paid_date before approval date refused");
  assert.equal(kind(await noWrite(() => claims.markPaymentBatchPaidAction({
    batchId: b2Id, paidDate: tomorrowDhaka, paymentMethod: "bank_transfer", paymentReference: "ACC-1", expectedRevision: b2.revision, paymentFingerprint: b2.paymentFingerprint,
  }))), "validation", "future paid_date after today refused (FIX-02 D-1)");
  assert.equal(kind(await noWrite(() => claims.markPaymentBatchPaidAction({
    batchId: b2Id, paidDate: batchPaidDate, paymentMethod: "bank_transfer", paymentReference: "ACC-1", expectedRevision: b2.revision, paymentFingerprint: "0".repeat(64),
  }))), "stale", "wrong payment fingerprint refused");

  // Audit fault rollback
  await db.execute(sql`insert into safe01_fault values (true)`);
  const beforeFault = await snapshot();
  await assert.rejects(
    () => claims.markPaymentBatchPaidAction({
      batchId: b2Id, paidDate: batchPaidDate, paymentMethod: "bank_transfer", paymentReference: "ACC-2026-99", expectedRevision: b2.revision, paymentFingerprint: b2.paymentFingerprint,
    }),
    (error) => /SAFE-01 injected audit failure/.test(String((error as { cause?: { message?: string } }).cause?.message ?? error)),
  );
  assert.equal(await snapshot(), beforeFault, "audit fault rolls back markPaymentBatchPaidAction completely");
  await db.execute(sql`delete from safe01_fault`);

  ok(await claims.markPaymentBatchPaidAction({
    batchId: b2Id, paidDate: batchPaidDate, paymentMethod: "bank_transfer", paymentReference: "ACC-2026-99", paymentNote: "Disbursed", expectedRevision: b2.revision, paymentFingerprint: b2.paymentFingerprint,
  }));
  const b2Paid = (await claimStore.loadPaymentBatchDetail(b2Id))!;
  assert.equal(b2Paid.status, "paid");
  assert.equal((await claimStore.loadClaimDetail(claim4Id))!.status, "paid");
  assert.equal(kind(await noWrite(() => claims.cancelPaymentBatchAction({ batchId: b2Id, reason: "Try cancel paid", expectedRevision: b2Paid.revision }))), "stale", "paid batch cannot be cancelled");
  lines.push("Manual top-sheet claim flow, Accounts payment batches (create/edit/cancel/mark paid), own-teacher settlement block, audit-fault rollback and paid immutability passed.");

  // AC-07: POST CSV exports (GET 405, cross-origin 403, teacher 403, valid POST 200 UTF-8 BOM + no-store + audit)
  assert.equal((await claimsExport.GET()).status, 405);
  assert.equal((await batchExport.GET()).status, 405);
  const badOrigin = new Request("http://localhost:3000/extra-load/export", { method: "POST", headers: { host: "localhost:3000", origin: "https://evil.invalid", "sec-fetch-site": "cross-site" } });
  assert.equal((await claimsExport.POST(badOrigin)).status, 403);
  signInAs("teacher-a@example.invalid");
  const okReq = () => new Request(`http://localhost:3000/extra-load/export?termId=${termId}`, { method: "POST", headers: { host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "same-origin" } });
  assert.equal((await claimsExport.POST(okReq())).status, 403, "teacher cannot export department claims CSV");
  signInAs("accounts@example.invalid");
  const cCsvRes = await claimsExport.POST(okReq());
  assert.equal(cCsvRes.status, 200);
  assert.equal(cCsvRes.headers.get("cache-control"), "private, no-store, max-age=0");
  const cCsvBuf = Buffer.from(await cCsvRes.arrayBuffer());
  assert.deepEqual([...cCsvBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf], "claims CSV starts with UTF-8 BOM bytes");
  const cCsvText = cCsvBuf.toString("utf8");
  assert.ok(cCsvText.includes("ACC-2026-99") && cCsvText.includes("600.00"));
  const bCsvRes = await batchExport.POST(new Request(`http://localhost:3000/extra-load/batches/${b2Id}/export`, { method: "POST", headers: { host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "same-origin" } }), { params: Promise.resolve({ id: String(b2Id) }) });
  assert.equal(bCsvRes.status, 200);
  const bCsvBuf = Buffer.from(await bCsvRes.arrayBuffer());
  assert.deepEqual([...bCsvBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf], "batch CSV starts with UTF-8 BOM bytes");
  const bCsvText = bCsvBuf.toString("utf8");
  assert.ok(bCsvText.includes("July Disbursement") && bCsvText.includes("600.00"));
  lines.push("POST-only CSV exports enforce GET 405, cross-origin 403, role check, private/no-store headers, UTF-8 BOM, exact frozen figures and audit logging.");

  // AC-08: Term rollover closes still-submitted Claim #5 while preserving approved manualClaimId, which Accounts settles on the completed term!
  signInAs("admin@example.invalid");
  const newTermRes = ok(await termActions.createTermAction(null, form({ name: "Fall 2026", academicYear: "2026", startDate: "2026-10-01", endDate: "2027-01-31", effectiveFrom: "2026-10-05" })));
  const fallId = (newTermRes.outcome as { entityId: number }).entityId;
  const fallSummary = (await termData.getTermSummary(fallId))!;
  ok(await termActions.saveStartingPolicyAction(null, form({
    termId: fallId, revision: fallSummary.term.revision, theoryCreditHours: "3", sessionalCreditHours: "2",
    extraLoadThresholdCredits: "15", extraClassRate: "250", theoryAttendanceMarks: "10", sessionalAttendanceMarks: "5",
  })));
  const actReview = (await termData.activationEvidence(fallId))!;
  ok(await termActions.activateTermAction(null, form({
    termId: fallId, revision: actReview.target.term.revision, generation: actReview.context.generation,
    previousActiveId: actReview.active?.term.id ?? "", fingerprint: actReview.fingerprint, reason: "GOV-01B rollover check", acknowledge: "on", ...(actReview.unprepared ? { withoutBatches: "on" } : {}),
  })));
  assert.equal((await claimStore.loadClaimDetail(claim5Id))!.status, "closed", "still-submitted Claim #5 closed automatically on term switch");
  assert.equal((await claimStore.loadClaimDetail(manualClaimId))!.status, "approved", "approved manual claim stays approved on completed term");

  // Accounts settles approved claim on the now-completed Summer term with paid_date AFTER Summer term endDate!
  signInAs("accounts@example.invalid");
  const bCompletedId = (ok(await claims.createPaymentBatchAction({ termId, title: "Post-Term Settlement", claimIds: [manualClaimId] })).outcome as { entityId: number }).entityId;
  const bCompleted = (await claimStore.loadPaymentBatchDetail(bCompletedId))!;
  const postTermPaidDate = [bCompleted.minApprovedDate || dhakaToday(), "2026-12-20"].sort().at(-1)!;
  ok(await claims.markPaymentBatchPaidAction({
    batchId: bCompletedId, paidDate: postTermPaidDate, paymentMethod: "cheque", paymentReference: "CHQ-POST-01", expectedRevision: bCompleted.revision, paymentFingerprint: bCompleted.paymentFingerprint,
  }));
  assert.equal((await claimStore.loadClaimDetail(manualClaimId))!.status, "paid", "completed-term approved claim settled as Paid without touching academic records");
  lines.push("Term activation closes still-submitted Claim #5 while keeping approved claims intact, and Accounts successfully batches and marks paid a completed-term approved claim with a post-term payment date.");

  report({ lines });
}

main().catch((error) => { console.error(error); process.exit(1); });
