/**
 * AUTH-01A (AC-01): pure domain tests for D-02 source-bounded public contact projection.
 */
import { fillFrom, parseContacts, renamed, representativesOfTerm, withoutNumber } from "../src/lib/routine-contacts";
import assert from "node:assert/strict";
import {
  PUBLIC_CONTACTS_POLICY_VERSION,
  projectPublicContacts,
  summarizePublicContacts,
  vacancyPlaceholderNote,
  validatePublicContacts,
  type ProjectPublicContactsInput,
} from "../src/lib/public-contacts";

const baseInput: ProjectPublicContactsInput = {
  enabled: true,
  sourceLabel: "CSE Summer-2026 Class Routine v1.6",
  scheduledTeacherCodes: ["FSF", "DD", "AHS", "UT", "SI", "FSF"],
  publishedBatches: [
    { stream: "HSC", label: "22B" },
    { stream: "DIPLOMA", label: "23B" },
  ],
  teachers: [
    {
      shortCode: "FSF",
      fullName: "Md. Forhan Shahriar Fahim",
      designation: "Lecturer",
      phone: "01318-486103",
      email: "forhan.shahriar.fahim@gmail.com",
      status: "active",
      publishPhone: true,
      publishEmail: true,
    },
    {
      shortCode: "DD",
      fullName: "Prof. Dr. Dipankar Das",
      designation: "Adjunct Faculty",
      phone: null,
      email: "dipankar@ru.ac.bd",
      status: "active",
    },
    {
      shortCode: "AHS",
      fullName: "Anamul Haque Sayem",
      designation: "EEE",
      phone: "01775-670665",
      email: null,
      status: "active",
    },
    {
      shortCode: "UT",
      fullName: "Upcoming Teacher",
      designation: "Official Contact, CSE",
      phone: "01313-377063",
      email: null,
      status: "vacancy",
    },
    {
      shortCode: "SI",
      fullName: "Unresolved teacher (SI)",
      designation: null,
      phone: "01700-999999",
      email: "should-not-leak@example.invalid",
      status: "unresolved",
    },
    {
      shortCode: "UNSCHED",
      fullName: "Unscheduled Directory Teacher",
      designation: "Lecturer",
      phone: "01700-888888",
      email: "unscheduled@example.invalid",
      status: "active",
    },
    {
      shortCode: "OLD",
      fullName: "Inactive Teacher",
      designation: "Former",
      phone: "01700-777777",
      email: "inactive@example.invalid",
      status: "inactive",
    },
  ],
  classRepresentatives: [
    { stream: "HSC", batchLabel: "22B", fullName: "Md. Akash Islam", phone: "01886-966475", sortOrder: 1, isActive: true, publishPhone: true },
    { stream: "DIPLOMA", batchLabel: "23B", fullName: null, phone: "01999-000000", sortOrder: 2, isActive: true, publishPhone: true },
    { stream: "HSC", batchLabel: "99B", fullName: "Unpublished Batch CR", phone: "01700-666666", sortOrder: 3, isActive: true },
    { stream: "HSC", batchLabel: "22B", fullName: "Inactive CR", phone: "01700-555555", sortOrder: 0, isActive: false },
  ],
  queryContacts: [
    { fullName: "Mst. Sahela Rahman", designation: "Lecturer & Course-Coordinator, Dept. of CSE, PUB", phone: "01780784770", sortOrder: 1, purpose: "routine_query", publishPhone: true },
    { fullName: "Internal Billing Desk", designation: "Accounts", phone: "01700-444444", sortOrder: 2, purpose: "internal_only", publishPhone: true },
  ],
};

// 1. Exact D-02 allowlist & exclusions
const projected = projectPublicContacts(baseInput);
assert.equal(projected.policyVersion, PUBLIC_CONTACTS_POLICY_VERSION);
assert.equal(projected.enabled, true);
assert.deepEqual(projected.teachers.map((t) => t.shortCode), ["AHS", "DD", "FSF"]);
assert.deepEqual(projected.vacancyCodes, ["UT"]);
assert.equal(projected.teachers.find((t) => t.shortCode === "DD")?.phone, null);
assert.equal(projected.teachers.find((t) => t.shortCode === "AHS")?.email, null);
assert.deepEqual(Object.keys(projected.teachers[0]).sort(), ["designation", "email", "fullName", "phone", "shortCode"]);

// 2. Unlisted CR never leaks a phone; inactive or non-published batch CR excluded
assert.equal(projected.classRepresentatives.length, 2);
assert.deepEqual(projected.classRepresentatives[0], {
  stream: "HSC", batchLabel: "22B", fullName: "Md. Akash Islam", phone: "01886-966475", sortOrder: 1,
});
assert.deepEqual(projected.classRepresentatives[1], {
  stream: "DIPLOMA", batchLabel: "23B", fullName: null, phone: null, sortOrder: 2,
});

// 3. Query contacts keep only routine_query, with no email property
assert.equal(projected.queryContacts.length, 1);
assert.deepEqual(Object.keys(projected.queryContacts[0]).sort(), ["designation", "fullName", "phone", "sortOrder"]);

// 4. Per-contact opt-outs
const optedOut = projectPublicContacts({
  ...baseInput,
  teachers: baseInput.teachers.map((t) => (t.shortCode === "FSF" ? { ...t, publishPhone: false, publishEmail: false } : t)),
  classRepresentatives: baseInput.classRepresentatives.map((r) => (r.batchLabel === "22B" && r.isActive ? { ...r, publishPhone: false } : r)),
  queryContacts: baseInput.queryContacts.map((q) => ({ ...q, publishPhone: false })),
});
assert.equal(optedOut.teachers.find((t) => t.shortCode === "FSF")?.phone, null);
assert.equal(optedOut.teachers.find((t) => t.shortCode === "FSF")?.email, null);
assert.equal(optedOut.classRepresentatives[0].phone, null);
assert.equal(optedOut.queryContacts[0].phone, null);

// 5. enabled=false redacts every phone and email while keeping teacher/CR/query identities
const disabled = projectPublicContacts({ ...baseInput, enabled: false });
assert.equal(disabled.enabled, false);
assert.ok(disabled.teachers.every((t) => t.phone === null && t.email === null));
assert.ok(disabled.classRepresentatives.every((r) => r.phone === null));
assert.ok(disabled.queryContacts.every((q) => q.phone === null));

// 6. Summary counts for coordinator & approver review
const summary = summarizePublicContacts({
  ...baseInput,
  teachers: baseInput.teachers.map((t) => (t.shortCode === "FSF" ? { ...t, publishPhone: false } : t)),
  queryContacts: baseInput.queryContacts.map((q) => ({ ...q, publishPhone: false })),
});
assert.equal(summary.teacherCount, 3);
assert.equal(summary.teachersWithPhone, 1); // AHS only (DD absent, FSF opted out)
assert.equal(summary.teachersWithEmail, 2); // DD, FSF
assert.equal(summary.teachersOptedOutPhone, 1);
assert.equal(summary.excludedUnresolvedCount, 1);
assert.equal(summary.excludedUnscheduledCount, 2);
assert.deepEqual(summary.vacancyCodes, ["UT"]);
assert.equal(summary.unlistedRepresentativeCount, 1);
assert.equal(summary.queryContactsOptedOutPhone, 1);

// 7. Footnote text
assert.equal(vacancyPlaceholderNote([]), null);
assert.match(vacancyPlaceholderNote(["UT"]) ?? "", /UT = Upcoming Teacher/);
assert.match(vacancyPlaceholderNote(["UT", "TBA"]) ?? "", /UT, TBA/);

// 8. Strict runtime validator strips extra keys, enforces enabled=false redaction, rejects malformed payloads
const contaminated = {
  ...projected,
  extraSecret: "leak",
  teachers: [{ ...projected.teachers[0], notes: "private note", id: 999 }],
  queryContacts: [{ ...projected.queryContacts[0], email: "private@example.invalid" }],
};
const validated = validatePublicContacts(contaminated);
assert.ok(validated);
assert.equal("extraSecret" in (validated as unknown as Record<string, unknown>), false);
assert.equal("notes" in (validated.teachers[0] as unknown as Record<string, unknown>), false);
assert.equal("email" in (validated.queryContacts[0] as unknown as Record<string, unknown>), false);

const tamperedDisabled = validatePublicContacts({ ...projected, enabled: false });
assert.ok(tamperedDisabled);
assert.ok(tamperedDisabled.teachers.every((t) => t.phone === null && t.email === null));
assert.ok(tamperedDisabled.classRepresentatives.every((r) => r.phone === null));
assert.ok(tamperedDisabled.queryContacts.every((q) => q.phone === null));

assert.equal(validatePublicContacts(null), null);
assert.equal(validatePublicContacts({ ...projected, policyVersion: "wrong" }), null);
assert.equal(validatePublicContacts({ ...projected, teachers: [{ shortCode: 123 }] }), null);

// 9. CON-01: the lines of the term, filling in, replacing a person, and what is refused
const termBatches = [{ id: 4, stream: "DIPLOMA" as const, label: "9B" }, { id: 3, stream: "DIPLOMA" as const, label: "10B" }, { id: 2, stream: "HSC" as const, label: "30B" }, { id: 1, stream: "HSC" as const, label: "29B" }];
const entry = { fullName: "Synthetic One", phone: "01000-000001", publishPhone: true, isActive: true };
assert.deepEqual(representativesOfTerm(termBatches, [{ batchId: 2, ...entry }, { batchId: 9, ...entry }, { batchId: 3, ...entry, isActive: false }]).map((r) => [r.batchId, r.fullName, r.phone, r.publishPhone, r.sortOrder]),
  [[1, null, null, false, 0], [2, "Synthetic One", "01000-000001", true, 1], [4, null, null, false, 2], [3, null, null, false, 3]], "one line per batch of the term in print order, and none for batch 9");

const blank = (batchId: number) => ({ batchId, fullName: "", phone: "", publishPhone: false });
const old = { representatives: [{ batchId: 1, fullName: "Old One", phone: "01000-000002", publishPhone: false }, { batchId: 2, fullName: "Old Two", phone: "01000-000003", publishPhone: true }], contacts: [{ id: 7, fullName: "Old Contact", designation: "Head", phone: "01000-000004", publishPhone: true }] };
const kept = { batchId: 2, fullName: "Typed", phone: "", publishPhone: false };
const filledRows = fillFrom({ representatives: [blank(1), kept, blank(3)], contacts: [] }, old);
assert.deepEqual(filledRows.representatives, [old.representatives[0], kept, blank(3)], "only empty rows are filled, with their earlier setting");
assert.deepEqual(filledRows.contacts, [{ ...old.contacts[0], id: null }], "an earlier contact becomes a new entry");
const typedContact = [{ id: null, fullName: "Typed", designation: "", phone: "", publishPhone: false }];
assert.equal(fillFrom({ representatives: [], contacts: typedContact }, old).contacts, typedContact);
assert.equal(renamed(old.representatives[1], "New Person").publishPhone, false);
assert.equal(renamed(old.representatives[1], "Old Two ").publishPhone, true);

const good = { representatives: [{ batchId: 1, fullName: "  A   B ", phone: " +880 1000-000005 ", publishPhone: true }, { batchId: 2, fullName: "No Number", phone: "", publishPhone: true }], contacts: old.contacts };
const parsedRows = parseContacts(good);
assert.ok(parsedRows && "rows" in parsedRows);
assert.deepEqual(parsedRows.rows.representatives, [{ batchId: 1, fullName: "A B", phone: "+880 1000-000005", publishPhone: true }, { batchId: 2, fullName: "No Number", phone: "", publishPhone: false }]);
const refusedKeys = (input: unknown) => { const outcome = parseContacts(input); assert.ok(outcome && "errors" in outcome); return Object.keys(outcome.errors).sort(); };
assert.deepEqual(refusedKeys({ representatives: [{ ...blank(1), phone: "01000-000001" }, { ...blank(2), fullName: "x".repeat(121), phone: "phone" }], contacts: [] }), ["representative-1-fullName", "representative-2-fullName", "representative-2-phone"]);
assert.deepEqual(refusedKeys({ representatives: [], contacts: [{ id: null, fullName: " ", designation: "", phone: "", publishPhone: false }] }), ["contact-0-designation", "contact-0-fullName", "contact-0-phone"]);
for (const junk of [null, [], { representatives: [] }, { representatives: [blank(1), blank(1)], contacts: [] }, { representatives: [{ ...blank(1), batchId: "1" }], contacts: [] }, { representatives: [], contacts: [old.contacts[0], old.contacts[0]] }, { representatives: [], contacts: Array(13).fill({ ...old.contacts[0], id: null }) }]) assert.equal(parseContacts(junk), null);
assert.equal(JSON.stringify(withoutNumber(old.contacts[0])).includes("01000"), false);
const lacking = summarizePublicContacts({ ...baseInput, classRepresentatives: [{ stream: "HSC", batchLabel: "22B", fullName: null, phone: null, sortOrder: 0 }], queryContacts: [] });
assert.deepEqual([lacking.unlistedBatches, lacking.queryContactCount], [["HSC-22B"], 0]);

console.log("AUTH-01A and CON-01 public-contacts domain verification passed.");
