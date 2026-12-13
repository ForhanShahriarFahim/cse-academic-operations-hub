import assert from "node:assert/strict";
import {
  extractAuditRevision,
  formatDhakaTime,
  formatPlacementSummary,
  parseExpectedRevision,
  placementChanges,
  placementsDiffer,
  staleMeetingMessage,
  type PlacementLookups,
  type PlacementSnapshot,
} from "../src/lib/meeting-revision";

// 1. parseExpectedRevision
assert.equal(parseExpectedRevision(1), 1);
assert.equal(parseExpectedRevision(42), 42);
for (const bad of [0, -1, 1.5, NaN, Infinity, "1", null, undefined, {}, []]) {
  assert.equal(parseExpectedRevision(bad), null, `expected null for ${String(bad)}`);
}

// 2. extractAuditRevision
assert.equal(extractAuditRevision({ revision: 3, dayOfWeek: 0 }), 3);
assert.equal(extractAuditRevision({ revision: 0 }), null);
assert.equal(extractAuditRevision({ dayOfWeek: 0 }), null);
assert.equal(extractAuditRevision(null), null);
assert.equal(extractAuditRevision([]), null);

// 3. formatDhakaTime (UTC+06:00)
assert.equal(formatDhakaTime("2026-12-13T08:14:00.000Z"), "2:14 PM");
assert.equal(formatDhakaTime("2026-12-13T03:30:00.000Z"), "9:30 AM");
assert.equal(formatDhakaTime("not-a-date"), "");

// 4. staleMeetingMessage variants + TermWriteProvider invariant (must never match /term|context/i)
const actor = { displayName: "MHR (Routine coordinator)", at: "2026-12-13T08:14:00.000Z" };
const messages = [
  staleMeetingMessage({ kind: "invalid" }),
  staleMeetingMessage({ kind: "changed", actor }),
  staleMeetingMessage({ kind: "changed" }),
  staleMeetingMessage({ kind: "changed", actor, intent: "undo" }),
  staleMeetingMessage({ kind: "changed", intent: "undo" }),
  staleMeetingMessage({ kind: "missing", actor }),
  staleMeetingMessage({ kind: "missing" }),
  staleMeetingMessage({ kind: "missing", actor, intent: "undo" }),
  staleMeetingMessage({ kind: "missing", intent: "undo" }),
];
for (const message of messages) {
  assert.ok(message.length > 10);
  assert.equal(/term|context/i.test(message), false, `message must not trigger TermWriteProvider banner: ${message}`);
}
assert.equal(messages[0], "Reload the Routine builder before changing this class.");
assert.equal(messages[1], "MHR (Routine coordinator) changed this class at 2:14 PM. Nothing was saved.");
assert.match(messages[2], /class periods/);
assert.equal(messages[3], "MHR (Routine coordinator) changed this class at 2:14 PM after your edit. Their change is kept.");
assert.equal(messages[5], "This class was removed from the working draft by MHR (Routine coordinator) at 2:14 PM. Nothing was saved.");
assert.equal(messages[6], "This class was removed from the working draft. Nothing was saved.");

// 5. placementChanges & placementsDiffer
const lookups: PlacementLookups = {
  teachers: [
    { id: 1, shortCode: "AKS" },
    { id: 2, shortCode: "MHR" },
    { id: 3, shortCode: "FSF" },
  ],
  rooms: [
    { id: 10, code: "NB-504" },
    { id: 11, code: "NB-506" },
  ],
};

const saved: PlacementSnapshot = {
  dayOfWeek: 0,
  startMinutes: 570,
  endMinutes: 645,
  teacherIds: [2],
  roomIds: [10],
  isException: false,
  exceptionNote: null,
};

const mine: PlacementSnapshot = {
  dayOfWeek: 0,
  startMinutes: 570,
  endMinutes: 645,
  teacherIds: [1],
  roomIds: [11],
  isException: false,
  exceptionNote: null,
};

const diffs = placementChanges(saved, mine, lookups);
assert.equal(diffs.length, 4);
assert.equal(diffs.find((d) => d.key === "schedule")?.changed, false);
assert.equal(diffs.find((d) => d.key === "teachers")?.changed, true);
assert.equal(diffs.find((d) => d.key === "teachers")?.saved, "MHR");
assert.equal(diffs.find((d) => d.key === "teachers")?.mine, "AKS");
assert.equal(diffs.find((d) => d.key === "rooms")?.changed, true);
assert.equal(diffs.find((d) => d.key === "rooms")?.saved, "NB-504");
assert.equal(diffs.find((d) => d.key === "rooms")?.mine, "NB-506");
assert.equal(diffs.find((d) => d.key === "exception")?.changed, false);
assert.equal(placementsDiffer(saved, mine), true);

// Order-insensitive teacher/room sets and non-exception notes
const reordered: PlacementSnapshot = {
  dayOfWeek: 0,
  startMinutes: 570,
  endMinutes: 645,
  teacherIds: [3, 1],
  roomIds: [11, 10],
  isException: false,
  exceptionNote: "ignored when not exception",
};
const sameSet: PlacementSnapshot = {
  dayOfWeek: 0,
  startMinutes: 570,
  endMinutes: 645,
  teacherIds: [1, 3],
  roomIds: [10, 11],
  isException: false,
  exceptionNote: null,
};
assert.equal(placementsDiffer(reordered, sameSet), false);
assert.equal(placementChanges(reordered, sameSet, lookups).some((d) => d.changed), false);

// Exception note change detected
const withException: PlacementSnapshot = { ...saved, isException: true, exceptionNote: "Chair approved" };
assert.equal(placementsDiffer(saved, withException), true);
assert.equal(placementChanges(saved, withException, lookups).find((d) => d.key === "exception")?.changed, true);
assert.equal(placementChanges(saved, withException, lookups).find((d) => d.key === "exception")?.mine, "Yes — Chair approved");

// Summary formatting
assert.equal(formatPlacementSummary(mine, lookups), "Saturday 9:30 – 10:45 AM · AKS · NB-506");
assert.equal(formatPlacementSummary(withException, lookups), "Saturday 9:30 – 10:45 AM · MHR · NB-504 · Exception: Chair approved");

console.log("RB-02B meeting-revision pure domain tests passed.");
