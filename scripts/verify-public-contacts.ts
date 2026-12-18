/**
 * AUTH-01A (AC-01): pure domain tests for D-02 source-bounded public contact projection.
 */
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

console.log("AUTH-01A public-contacts domain verification passed.");
