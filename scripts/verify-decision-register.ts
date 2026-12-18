/**
 * SET-01C (#14) pure domain verification: Actionable Decision Register validation,
 * decision completeness, reopen/archive reasons, filtering, and summary counts (AC-01).
 */
import assert from "node:assert/strict";
import {
  decisionHasChanges,
  filterDecisions,
  parseDecisionFilters,
  parseSettingsTab,
  summarizeDecisions,
  validateArchiveDecision,
  validateDecisionCreate,
  validateDecisionUpdate,
  type DecisionRowView,
} from "../src/lib/decision-register";

// Create validation
const created = validateDecisionCreate({
  code: " dec-13 ",
  category: "blocking",
  title: "Confirm lab capacity for NB-508",
  status: "open",
  affectedModules: ["routine", "rooms", "routine"],
});
assert.equal(created.ok, true);
if (created.ok) {
  assert.equal(created.value.code, "DEC-13");
  assert.deepEqual(created.value.affectedModules, ["routine", "rooms"]);
  assert.equal(created.value.ownerName, null);
}

// Bad code, bad category, bad module, Decided without owner/evidence/decision
const badCreate = validateDecisionCreate({
  code: "bad code!",
  category: "other",
  title: "Hi",
  status: "decided",
  affectedModules: ["unknown_module"],
});
assert.equal(badCreate.ok, false);
if (!badCreate.ok) {
  assert.ok(badCreate.errors.code);
  assert.ok(badCreate.errors.category);
  assert.ok(badCreate.errors.title);
  assert.ok(badCreate.errors.affectedModules);
  assert.ok(badCreate.errors.ownerName);
  assert.ok(badCreate.errors.evidence);
  assert.ok(badCreate.errors.decisionText);
}

// Complete Decided create passes
const decidedCreate = validateDecisionCreate({
  code: "OPS-10",
  category: "operational",
  title: "Confirm official backup schedule",
  status: "decided",
  ownerName: "Department Head",
  evidence: "Academic Council minutes #12",
  decisionText: "Daily encrypted backups retained for 30 days.",
  effectiveTermId: "1",
  affectedModules: ["deployment"],
});
assert.equal(decidedCreate.ok, true);
if (decidedCreate.ok) assert.equal(decidedCreate.value.effectiveTermId, 1);

// Reopening a Decided item requires a changeReason (D-4)
const reopenNoReason = validateDecisionUpdate({
  id: 5,
  expectedRevision: 2,
  category: "blocking",
  title: "Approved acronym",
  status: "in_review",
  ownerName: "Registrar",
  evidence: "Memo 1",
  decisionText: "Keep PUST",
}, "decided");
assert.equal(reopenNoReason.ok, false);
if (!reopenNoReason.ok) assert.ok(reopenNoReason.errors.changeReason);

const reopenWithReason = validateDecisionUpdate({
  id: 5,
  expectedRevision: 2,
  category: "blocking",
  title: "Approved acronym",
  status: "in_review",
  ownerName: "Registrar",
  evidence: "Memo 1",
  decisionText: "Keep PUST",
  changeReason: "Registrar requested a second review of the branding acronym.",
}, "decided");
assert.equal(reopenWithReason.ok, true);

// Archive requires reason; reactivate does not
assert.equal(validateArchiveDecision({ id: 1, archive: true, reason: "  ", expectedRevision: 1 }).ok, false);
assert.equal(validateArchiveDecision({ id: 1, archive: true, reason: "Superseded by DEC-14", expectedRevision: 1 }).ok, true);
assert.equal(validateArchiveDecision({ id: 1, archive: false, reason: "", expectedRevision: 2 }).ok, true);

// Filtering, summary, no-op diff & tab parsing
const rows: DecisionRowView[] = [
  {
    id: 1, code: "DEC-01", category: "blocking", title: "Acronym branding", status: "open",
    ownerName: null, currentAssumption: "PUST provisional", evidence: null, decisionText: null,
    effectiveTermId: null, effectiveTermName: null, affectedModules: ["settings", "publications"],
    decidedByName: null, decidedAt: null, sortOrder: 1, revision: 1, archivedAt: null, archivedByName: null,
    updatedAt: "2026-12-18T00:00:00Z", updatedByName: null,
  },
  {
    id: 2, code: "OPS-01", category: "operational", title: "Public viewer scope", status: "decided",
    ownerName: "Dept Head", currentAssumption: null, evidence: "Minutes", decisionText: "Snapshots only",
    effectiveTermId: 1, effectiveTermName: "Summer 2026", affectedModules: ["publications"],
    decidedByName: "Admin", decidedAt: "2026-12-18T00:00:00Z", sortOrder: 101, revision: 2, archivedAt: null, archivedByName: null,
    updatedAt: "2026-12-18T00:00:00Z", updatedByName: "Admin",
  },
  {
    id: 3, code: "OPS-09", category: "operational", title: "Old archived item", status: "deferred",
    ownerName: null, currentAssumption: null, evidence: null, decisionText: null,
    effectiveTermId: null, effectiveTermName: null, affectedModules: ["deployment"],
    decidedByName: null, decidedAt: null, sortOrder: 109, revision: 2, archivedAt: "2026-12-18T00:00:00Z", archivedByName: "Admin",
    updatedAt: "2026-12-18T00:00:00Z", updatedByName: "Admin",
  },
];

assert.equal(decisionHasChanges(rows[0], {
  category: "blocking", title: "Acronym branding", status: "open", ownerName: null,
  currentAssumption: "PUST provisional", evidence: null, decisionText: null, effectiveTermId: null,
  affectedModules: ["settings", "publications"],
}), false);

assert.deepEqual(summarizeDecisions(rows), {
  activeTotal: 2, archivedTotal: 1, openBlocking: 1, openOperational: 0, inReview: 0, decided: 1, deferred: 0,
});
assert.equal(filterDecisions(rows, parseDecisionFilters({})).length, 2, "archived hidden by default");
assert.equal(filterDecisions(rows, parseDecisionFilters({ archived: "1" })).length, 3);
assert.equal(filterDecisions(rows, parseDecisionFilters({ cat: "blocking", mod: "settings", q: "pust" })).length, 1);
assert.equal(filterDecisions(rows, parseDecisionFilters({ status: "decided" })).map((r) => r.code).join(","), "OPS-01");
assert.equal(parseSettingsTab("decisions"), "decisions");
assert.equal(parseSettingsTab("invalid"), "profile");

console.log("SET-01C decision register domain verification passed: lifecycle, completeness, reopen/archive reasons, filters and summaries.");
