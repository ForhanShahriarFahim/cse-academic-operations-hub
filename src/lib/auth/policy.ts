export const ROLE_CAPABILITIES = {
  system_administrator: ["view_internal_portal", "view_private_contacts", "manage_catalog", "manage_offerings", "manage_class_groups", "manage_batches", "manage_teachers", "manage_rooms", "manage_terms", "manage_users", "manage_institution_profile", "manage_policy", "approve_policy", "manage_routine", "approve_publication", "manage_external_commitments", "run_auto_schedule", "manage_students", "manage_rosters", "take_attendance", "review_attendance", "submit_extra_load", "review_extra_load", "view_payment_reports", "record_extra_load_payments", "apply_leave", "approve_leave", "manage_leave", "assign_duties", "manage_certificates"],
  academic_administrator: ["view_internal_portal", "view_private_contacts", "manage_catalog", "manage_offerings", "manage_class_groups", "manage_batches", "manage_teachers", "manage_rooms", "manage_terms", "manage_policy", "approve_policy", "manage_students", "manage_rosters", "take_attendance", "review_attendance", "review_extra_load", "view_payment_reports", "manage_leave", "assign_duties", "manage_certificates"],
  routine_coordinator: ["view_internal_portal", "view_private_contacts", "manage_teachers", "manage_rooms", "manage_class_groups", "manage_routine", "manage_external_commitments", "run_auto_schedule", "assign_duties"],
  department_approver: ["view_internal_portal", "view_private_contacts", "approve_publication", "review_extra_load", "view_payment_reports", "approve_leave", "assign_duties", "manage_certificates"],
  teacher: ["view_internal_portal", "take_attendance", "submit_extra_load", "apply_leave"],
  accounts_officer: ["view_internal_portal", "view_payment_reports", "record_extra_load_payments"],
  read_only_viewer: ["view_internal_portal"],
} as const;

export type Role = keyof typeof ROLE_CAPABILITIES;
export type Capability = (typeof ROLE_CAPABILITIES)[Role][number];
export const ROLES = Object.keys(ROLE_CAPABILITIES) as Role[];

export interface Assignment {
  role: Role;
  departmentId: number | null;
  activeFrom: Date;
  activeTo: Date | null;
}

export interface Actor {
  id: number;
  email: string;
  displayName: string;
  teacherId: number | null;
  assignments: Assignment[];
}

export function isRole(value: string): value is Role {
  return Object.prototype.hasOwnProperty.call(ROLE_CAPABILITIES, value);
}

export function hasCapability(actor: Actor, capability: Capability, departmentId: number | null, now = new Date()): boolean {
  return actor.assignments.some((assignment) =>
    assignment.activeFrom <= now
    && (assignment.activeTo == null || assignment.activeTo > now)
    && ((capability !== "manage_students" && capability !== "manage_institution_profile") || assignment.departmentId == null)
    && (assignment.departmentId == null || departmentId != null && assignment.departmentId === departmentId)
    && (ROLE_CAPABILITIES[assignment.role] as readonly string[]).includes(capability)
  );
}
