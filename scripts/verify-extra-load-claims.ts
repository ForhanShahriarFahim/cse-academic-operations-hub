/**
 * GOV-01B pure domain tests: validators, separation of duties, fingerprints,
 * policy drift detection, approved Top Sheet projection and CSV encoding.
 */
import assert from "node:assert/strict";
import {
  batchPaymentFingerprint,
  buildApprovedTopSheet,
  canRevokeClaim,
  canReviewClaim,
  canSettleClaims,
  canWithdrawClaim,
  checkRecordedPolicyDrift,
  claimContentFingerprint,
  claimMatchesFilter,
  claimsLedgerCsv,
  isActiveClaimStatus,
  isFinalClaimStatus,
  isFrozenClaimStatus,
  isValidCivilDate,
  parseBatchTitle,
  parseOptionalNote,
  parsePaymentMethod,
  parsePaymentReference,
  parseRequiredNote,
  paymentBatchCsv,
  validatePaidDate,
} from "../src/lib/extra-load-claims";

// AUDIT-02 C8: the list and its CSV use one filter.
assert.deepEqual((["submitted", "approved", "in_payment", "paid", "rejected", "withdrawn", "revoked", "closed"] as const).filter((status) => claimMatchesFilter(status, "closed_group")), ["rejected", "withdrawn", "revoked", "closed"]);
assert.deepEqual([claimMatchesFilter("paid", "all"), claimMatchesFilter("paid", "paid"), claimMatchesFilter("paid", "approved")], [true, true, false]);

// Status classifications
assert.equal(isActiveClaimStatus("submitted"), true);
assert.equal(isActiveClaimStatus("approved"), true);
assert.equal(isActiveClaimStatus("in_payment"), true);
assert.equal(isActiveClaimStatus("paid"), true);
assert.equal(isActiveClaimStatus("rejected"), false);
assert.equal(isActiveClaimStatus("withdrawn"), false);
assert.equal(isActiveClaimStatus("revoked"), false);
assert.equal(isActiveClaimStatus("closed"), false);

assert.equal(isFrozenClaimStatus("submitted"), false);
assert.equal(isFrozenClaimStatus("approved"), true);
assert.equal(isFrozenClaimStatus("in_payment"), true);
assert.equal(isFrozenClaimStatus("paid"), true);
assert.equal(isFrozenClaimStatus("revoked"), false);

assert.equal(isFinalClaimStatus("paid"), true);
assert.equal(isFinalClaimStatus("rejected"), true);
assert.equal(isFinalClaimStatus("approved"), false);
assert.equal(isFinalClaimStatus("in_payment"), false);

// Validators
assert.equal(parseOptionalNote("   "), null);
assert.equal(parseOptionalNote(null), null);
assert.equal(parseOptionalNote("  Checked  "), "Checked");
assert.equal(parseOptionalNote("a".repeat(501)), undefined);
assert.equal(parseOptionalNote("bad\u0000note"), undefined);
assert.equal(parseRequiredNote("   "), undefined);
assert.equal(parseRequiredNote("Duplicate class"), "Duplicate class");

assert.equal(parseBatchTitle("A"), undefined);
assert.equal(parseBatchTitle("  July 2026 Batch  "), "July 2026 Batch");
assert.equal(parseBatchTitle("x".repeat(161)), undefined);

assert.equal(parsePaymentReference("  "), undefined);
assert.equal(parsePaymentReference("ACC-2026-0412"), "ACC-2026-0412");
assert.equal(parsePaymentReference("x".repeat(121)), undefined);

assert.equal(parsePaymentMethod("bank_transfer"), "bank_transfer");
assert.equal(parsePaymentMethod("cheque"), "cheque");
assert.equal(parsePaymentMethod("crypto"), undefined);

assert.equal(isValidCivilDate("2026-07-15"), true);
assert.equal(isValidCivilDate("2026-02-29"), false);
assert.equal(isValidCivilDate("2024-02-29"), true);
assert.equal(isValidCivilDate("1999-12-31"), false);
assert.equal(validatePaidDate("2026-07-15", "2026-07-15"), null);
assert.equal(validatePaidDate("2026-10-05", "2026-07-15"), null); // after term end is fine
assert.equal(validatePaidDate("2026-10-05", "2026-07-15", "2026-10-05"), null); // today is fine
assert.equal(validatePaidDate("2026-10-04", "2026-07-15", "2026-10-05"), null); // past date >= minApprovedDate is fine
assert.match(validatePaidDate("2026-10-06", "2026-07-15", "2026-10-05") ?? "", /cannot be after today/);
assert.match(validatePaidDate("2026-07-14", "2026-07-15") ?? "", /earlier than the latest claim approval date/);
assert.match(validatePaidDate("2026-02-30", "2026-02-01") ?? "", /valid payment date/);

// Separation of duties (D-2)
const submitted = { status: "submitted" as const, submittedByUserId: 10, teacherId: 5, paymentBatchId: null };
const approver = { id: 20, teacherId: 9, canReview: true, canRecordPayments: false };
assert.deepEqual(canReviewClaim(submitted, approver), { ok: true });
assert.equal(canReviewClaim(submitted, { ...approver, id: 10 }).ok, false, "submitter cannot review own submission");
assert.equal(canReviewClaim(submitted, { ...approver, teacherId: 5 }).ok, false, "linked teacher cannot review own claim even if submitted by admin");
assert.equal(canReviewClaim(submitted, { ...approver, canReview: false }).ok, false, "accounts officer without review_extra_load refused");

// Withdraw
assert.equal(canWithdrawClaim(submitted, { id: 10, teacherId: null }).ok, true, "submitter withdraws");
assert.equal(canWithdrawClaim(submitted, { id: 99, teacherId: 5 }).ok, true, "claimed teacher withdraws");
assert.equal(canWithdrawClaim(submitted, { id: 20, teacherId: 9 }).ok, false, "other user cannot withdraw");
assert.equal(canWithdrawClaim({ ...submitted, status: "approved" }, { id: 10, teacherId: 5 }).ok, false);

// Revoke unpaid approval (D-3)
const approved = { status: "approved" as const, submittedByUserId: 10, teacherId: 5, paymentBatchId: null };
assert.equal(canRevokeClaim(approved, approver).ok, true);
assert.equal(canRevokeClaim(approved, { ...approver, teacherId: 5 }).ok, false, "teacher cannot revoke own claim");
assert.equal(canRevokeClaim({ ...approved, status: "in_payment", paymentBatchId: 3 }, approver).ok, false, "batched claim cannot be revoked");
assert.equal(canRevokeClaim({ ...approved, status: "paid", paymentBatchId: 3 }, approver).ok, false, "paid claim cannot be revoked");

// Payment settlement guard
const accounts = { teacherId: 9, canRecordPayments: true };
assert.equal(canSettleClaims([{ id: 1, claimNumber: 1, teacherId: 5, teacherNameSnapshot: "Dr. A" }], accounts).ok, true);
assert.equal(canSettleClaims([{ id: 1, claimNumber: 1, teacherId: 9, teacherNameSnapshot: "Self" }], accounts).ok, false, "cannot pay own teacher record");
assert.equal(canSettleClaims([{ id: 1, claimNumber: 1, teacherId: 5, teacherNameSnapshot: "Dr. A" }], { teacherId: null, canRecordPayments: false }).ok, false);

// Fingerprints & policy drift
const itemA = { extraLoadClassId: 11, classDate: "2026-07-04", startMinutes: 540, endMinutes: 600, courseCode: "CSE-2101", batchLabel: "HSC-27B", classChangeId: null, rate: 200, policyVersion: 1 };
const itemB = { extraLoadClassId: 12, classDate: "2026-07-10", startMinutes: 840, endMinutes: 915, courseCode: "CSE-2101", batchLabel: "HSC-27B", classChangeId: 4, rate: 250, policyVersion: 2 };
const fp1 = claimContentFingerprint({ termId: 1, sourceKind: "recorded", teacherId: 5, items: [itemA, itemB], totalAmount: 450 });
const fp2 = claimContentFingerprint({ termId: 1, sourceKind: "recorded", teacherId: 5, items: [itemB, itemA], totalAmount: 450 });
const fp3 = claimContentFingerprint({ termId: 1, sourceKind: "recorded", teacherId: 5, items: [itemA, { ...itemB, rate: 300 }], totalAmount: 500 });
assert.equal(fp1, fp2, "canonical ordering produces identical fingerprint");
assert.notEqual(fp1, fp3, "rate change alters fingerprint");
assert.equal(fp1.length, 64);

assert.equal(batchPaymentFingerprint(2, [3, 1], 1700), batchPaymentFingerprint(2, [1, 3], 1700));
assert.notEqual(batchPaymentFingerprint(2, [1, 3], 1700), batchPaymentFingerprint(2, [1, 3], 1700.01));

const noDrift = checkRecordedPolicyDrift([itemA, itemB], (d) => (d < "2026-07-05" ? { rate: 200, policyVersion: 1 } : { rate: 250, policyVersion: 2 }));
assert.deepEqual(noDrift, { drifted: false, submittedTotal: 450, liveTotal: 450, changedDates: [] });
const drifted = checkRecordedPolicyDrift([itemA, itemB], (d) => (d < "2026-07-05" ? { rate: 200, policyVersion: 1 } : { rate: 325, policyVersion: 3 }));
assert.deepEqual(drifted, { drifted: true, submittedTotal: 450, liveTotal: 525, changedDates: ["2026-07-10"] });

// Approved Top Sheet projection (excludes submitted/rejected, groups teacher claims in paisa)
const sheet = buildApprovedTopSheet([
  { id: 1, claimNumber: 1, sourceKind: "recorded", teacherId: 5, teacherNameSnapshot: "Dr. Farhana", classCount: 2, totalAmount: 400.25, policyVersionSummary: "Version 1", status: "approved" },
  { id: 2, claimNumber: 2, sourceKind: "recorded", teacherId: 5, teacherNameSnapshot: "Dr. Farhana", classCount: 1, totalAmount: 250.75, policyVersionSummary: "Version 2", status: "paid" },
  { id: 3, claimNumber: 3, sourceKind: "recorded", teacherId: 6, teacherNameSnapshot: "Unapproved Teacher", classCount: 5, totalAmount: 1000, policyVersionSummary: "Version 1", status: "submitted" },
  { id: 4, claimNumber: 4, sourceKind: "manual", teacherId: null, teacherNameSnapshot: "Visiting Faculty", classCount: 4, totalAmount: 1000, policyVersionSummary: "Manual override", status: "in_payment" },
]);
assert.equal(sheet.rows.length, 2);
assert.equal(sheet.totalClasses, 7);
assert.equal(sheet.totalAmount, 1651);
assert.deepEqual(sheet.rows[0], { key: "teacher:5", teacherName: "Dr. Farhana", classCount: 3, amount: 651, claimNumbers: [1, 2], sourceKind: "recorded" });

// CSV encoding & formula safety
const csv = claimsLedgerCsv([{
  termName: "Summer 2026", claimNumber: 1, sourceKind: "manual", teacherCode: null, teacherName: "=HYPERLINK(\"http://bad\")",
  periodFrom: null, periodTo: null, classCount: 2, totalAmount: 500, policyVersionSummary: "Version 1",
  status: "paid", submittedByName: "Admin", submittedAtDhaka: "11 Dec 2026, 10:00", reviewedByName: "Head", reviewedAtDhaka: "11 Dec 2026, 11:00",
  batchNumber: 1, paymentReference: "+ACC-01", paidDate: "2026-12-12",
}]);
assert.ok(csv.startsWith("\uFEFF"), "UTF-8 BOM");
assert.ok(csv.includes("\"'=HYPERLINK"), "formula neutralized");
assert.ok(csv.includes("\"'+ACC-01\""), "plus prefix neutralized");

const bCsv = paymentBatchCsv(
  { termName: "Summer 2026", batchNumber: 1, title: "July Batch", status: "paid", paidDate: "2026-08-05", paymentMethod: "bank_transfer", paymentReference: "ACC-1" },
  [{ termName: "Summer 2026", claimNumber: 1, sourceKind: "recorded", teacherCode: "FR", teacherName: "Dr. Farhana", periodFrom: "2026-07-04", periodTo: "2026-07-10", classCount: 2, totalAmount: 450, policyVersionSummary: "V1, V2", status: "paid", submittedByName: "Dr. Farhana", submittedAtDhaka: "11 Jul", reviewedByName: "Head", reviewedAtDhaka: "12 Jul", batchNumber: 1, paymentReference: "ACC-1", paidDate: "2026-08-05" }],
);
assert.ok(bCsv.startsWith("\uFEFF"));
assert.ok(bCsv.includes("\"Bank transfer\""));
assert.ok(bCsv.includes("\"450.00\""));

console.log("GOV-01B extra-load claims domain verification passed: statuses, validators, separation of duties, fingerprints, policy drift, Top Sheet projection and formula-safe CSV.");
