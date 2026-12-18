import assert from "node:assert/strict";
import { hasCapability, type Actor } from "../src/lib/auth/policy";

const now = new Date("2026-09-25T00:00:00Z");
const base: Actor = { id: 1, email: "teacher@example.edu", displayName: "Example Teacher", teacherId: 10, assignments: [] };
const teacher: Actor = { ...base, assignments: [{ role: "teacher", departmentId: 2, activeFrom: new Date("2026-01-01"), activeTo: null }] };
assert.equal(hasCapability(teacher, "take_attendance", 2, now), true);
assert.equal(hasCapability(teacher, "manage_routine", 2, now), false);
assert.equal(hasCapability(teacher, "take_attendance", 3, now), false);

const combined: Actor = { ...teacher, assignments: [...teacher.assignments, { role: "routine_coordinator", departmentId: 2, activeFrom: new Date("2026-01-01"), activeTo: null }] };
assert.equal(hasCapability(combined, "manage_routine", 2, now), true);
assert.equal(hasCapability(combined, "approve_publication", 2, now), false);

const expired: Actor = { ...base, assignments: [{ role: "system_administrator", departmentId: null, activeFrom: new Date("2025-01-01"), activeTo: new Date("2026-01-01") }] };
assert.equal(hasCapability(expired, "manage_users", 2, now), false);
const future: Actor = { ...base, assignments: [{ role: "system_administrator", departmentId: null, activeFrom: new Date("2027-01-01"), activeTo: null }] };
assert.equal(hasCapability(future, "manage_users", 2, now), false);

const admin: Actor = { ...base, assignments: [{ role: "system_administrator", departmentId: null, activeFrom: new Date("2026-01-01"), activeTo: null }] };
assert.equal(hasCapability(admin, "manage_users", 2, now), true);
assert.equal(hasCapability(admin, "manage_users", 99, now), true);
assert.equal(hasCapability(admin, "manage_institution_profile", null, now), true);
assert.equal(hasCapability(admin, "manage_institution_profile", 2, now), true);
assert.equal(hasCapability(admin, "record_extra_load_payments", 2, now), true);

const scopedAdmin: Actor = { ...base, assignments: [{ role: "system_administrator", departmentId: 2, activeFrom: new Date("2026-01-01"), activeTo: null }] };
assert.equal(hasCapability(scopedAdmin, "manage_institution_profile", null, now), false, "manage_institution_profile requires global scope");
assert.equal(hasCapability(scopedAdmin, "manage_institution_profile", 2, now), false, "manage_institution_profile requires global scope even in same department");

const academicAdmin: Actor = { ...base, assignments: [{ role: "academic_administrator", departmentId: null, activeFrom: new Date("2026-01-01"), activeTo: null }] };
assert.equal(hasCapability(academicAdmin, "manage_policy", 2, now), true);
assert.equal(hasCapability(academicAdmin, "manage_institution_profile", null, now), false, "academic administrator cannot edit institution profile");

const approver: Actor = { ...base, assignments: [{ role: "department_approver", departmentId: 2, activeFrom: new Date("2026-01-01"), activeTo: null }] };
assert.equal(hasCapability(approver, "review_extra_load", 2, now), true);
assert.equal(hasCapability(approver, "view_payment_reports", 2, now), true);
assert.equal(hasCapability(approver, "record_extra_load_payments", 2, now), false);

const accounts: Actor = { ...base, assignments: [{ role: "accounts_officer", departmentId: 2, activeFrom: new Date("2026-01-01"), activeTo: null }] };
assert.equal(hasCapability(accounts, "view_payment_reports", 2, now), true);
assert.equal(hasCapability(accounts, "record_extra_load_payments", 2, now), true);
assert.equal(hasCapability(accounts, "review_extra_load", 2, now), false);

console.log("Auth policy verification passed: roles, multi-role union, department scope, time bounds, GOV-01B capabilities.");
