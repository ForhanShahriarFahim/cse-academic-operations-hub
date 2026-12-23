/** TERM-01: the facts file for the next term is read strictly, and nothing missing is filled in. No database. */
import assert from "node:assert/strict";
import { readFacts } from "./safety/next-term-facts";

const facts = {
  name: "Example Term", academicYear: 2030, startDate: "2030-01-01", endDate: "2030-06-30",
  policy: { theoryCreditHours: "3", sessionalCreditHours: "2", extraLoadThresholdCredits: "15", extraClassRate: "200", theoryAttendanceMarks: "10", sessionalAttendanceMarks: "5" },
  batches: { "HSC-1B": "graduate", "DIPLOMA-2B": "repeat" }, newBatches: ["HSC-9B"],
};
const problems = (change: Record<string, unknown>) => { const read = readFacts(JSON.stringify({ ...facts, ...change })); return "problems" in read ? read.problems : []; };

assert.deepEqual(readFacts(JSON.stringify(facts)), { facts });
assert.deepEqual(problems({ effectiveFrom: "2030-01-10" }), []);
assert.ok("problems" in readFacts("not json") && "problems" in readFacts("[]") && "problems" in readFacts("null"));
// A field that was left empty on the sheet is reported, each of them.
for (const key of Object.keys(facts)) assert.equal(problems({ [key]: undefined }).length, 1, key);
assert.equal(problems({ name: "", endDate: "" }).length, 2);
assert.equal(problems({ endDate: "2029-12-31" }).length, 1);
assert.equal(problems({ policy: { ...facts.policy, extraClassRate: "" } }).length, 1);
assert.equal(problems({ batches: { "HSC-1B": "finished" } }).length, 1);
assert.equal(problems({ batches: { "1B": "hold" } }).length, 1);
assert.equal(problems({ newBatches: ["HSC-9B", "HSC-9B"] }).length, 1);
assert.deepEqual(problems({ endDay: "2030-06-30" }), ['"endDay" is not a known fact.']);
console.log("Next-term facts: complete facts are accepted; missing, wrong and unknown ones are named.");
