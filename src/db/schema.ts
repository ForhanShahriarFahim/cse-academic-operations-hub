import {
  pgTable,
  foreignKey,
  primaryKey,
  serial,
  integer,
  smallint,
  text,
  boolean,
  numeric,
  date,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
  check,
  customType,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Pundra Academic Operations Portal — relational application schema.
 *
 * Implements the corrected v2.0 specification:
 * - Streams (HSC / Diploma) are explicit, never inferred.
 * - Shared classes are stored once (one meeting per physical event).
 * - Exact minute-based times are authoritative; slots are display conveniences.
 * - External (OD) commitments are structured records with completeness levels.
 * - Published versions are immutable snapshots.
 */

// ---------------------------------------------------------------------------
// Organization
// ---------------------------------------------------------------------------

export const departments = pgTable("departments", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
});

export const rooms = pgTable(
  "rooms",
  {
    id: serial("id").primaryKey(),
    code: text("code").notNull().unique(),
    building: text("building").notNull(),
    roomType: text("room_type").notNull().default("classroom"), // classroom | lab
    capabilities: jsonb("capabilities").$type<string[]>().notNull().default([]),
    capacity: integer("capacity"), // null = unknown (never treated as zero)
    owningDepartmentId: integer("owning_department_id").references(() => departments.id),
    isActive: boolean("is_active").notNull().default(true),
    isDraft: boolean("is_draft").notNull().default(false), // ROM-01B: only portal creation opts into never-assigned draft status.
    notes: text("notes"),
    revision: integer("revision").notNull().default(1),
  },
  (t) => [
    index("rooms_building_idx").on(t.building),
    uniqueIndex("rooms_code_canonical_uq").on(sql`upper(btrim(${t.code}))`),
    check("rooms_code_nonblank_ck", sql`btrim(${t.code}) <> ''`),
    check("rooms_building_nonblank_ck", sql`btrim(${t.building}) <> ''`),
    check("rooms_type_ck", sql`${t.roomType} in ('classroom', 'lab')`),
    check("rooms_capacity_ck", sql`${t.capacity} is null or ${t.capacity} > 0`),
    check("rooms_revision_ck", sql`${t.revision} > 0`),
  ],
);

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

/** ROM-01C: global finite outages; cancelled rows retain history and prevent room deletion. */
export const roomUnavailability = pgTable("room_unavailability", {
  id: serial("id").primaryKey(),
  roomId: integer("room_id").notNull().references(() => rooms.id),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  weekdays: integer("weekdays").array().notNull(),
  startMinutes: integer("start_minutes").notNull(),
  endMinutes: integer("end_minutes").notNull(),
  reason: text("reason").notNull(),
  cancelled: boolean("cancelled").notNull().default(false),
  revision: integer("revision").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("room_unavailability_room_dates_idx").on(t.roomId, t.startDate, t.endDate),
  check("room_unavailability_dates_ck", sql.raw("start_date >= DATE '0001-01-01' AND end_date <= DATE '9999-12-31' AND start_date <= end_date")),
  check("room_unavailability_weekdays_ck", sql.raw("array_ndims(weekdays) = 1 AND array_lower(weekdays, 1) = 1 AND cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[0,1,2,3,4,5,6] AND array_position(weekdays, NULL) IS NULL AND cardinality(weekdays) = (CASE WHEN 0 = ANY(weekdays) THEN 1 ELSE 0 END + CASE WHEN 1 = ANY(weekdays) THEN 1 ELSE 0 END + CASE WHEN 2 = ANY(weekdays) THEN 1 ELSE 0 END + CASE WHEN 3 = ANY(weekdays) THEN 1 ELSE 0 END + CASE WHEN 4 = ANY(weekdays) THEN 1 ELSE 0 END + CASE WHEN 5 = ANY(weekdays) THEN 1 ELSE 0 END + CASE WHEN 6 = ANY(weekdays) THEN 1 ELSE 0 END)")),
  check("room_unavailability_occurrence_ck", sql.raw("(0 = ANY(weekdays) AND ((0 - ((extract(isodow from start_date)::integer + 1) % 7) + 7) % 7) <= end_date - start_date) OR (1 = ANY(weekdays) AND ((1 - ((extract(isodow from start_date)::integer + 1) % 7) + 7) % 7) <= end_date - start_date) OR (2 = ANY(weekdays) AND ((2 - ((extract(isodow from start_date)::integer + 1) % 7) + 7) % 7) <= end_date - start_date) OR (3 = ANY(weekdays) AND ((3 - ((extract(isodow from start_date)::integer + 1) % 7) + 7) % 7) <= end_date - start_date) OR (4 = ANY(weekdays) AND ((4 - ((extract(isodow from start_date)::integer + 1) % 7) + 7) % 7) <= end_date - start_date) OR (5 = ANY(weekdays) AND ((5 - ((extract(isodow from start_date)::integer + 1) % 7) + 7) % 7) <= end_date - start_date) OR (6 = ANY(weekdays) AND ((6 - ((extract(isodow from start_date)::integer + 1) % 7) + 7) % 7) <= end_date - start_date)")),
  check("room_unavailability_minutes_ck", sql.raw("0 <= start_minutes AND start_minutes < end_minutes AND end_minutes <= 1440")),
  check("room_unavailability_reason_ck", sql.raw("char_length(btrim(reason)) >= 1 AND char_length(btrim(reason)) <= 300 AND reason = btrim(reason)")),
  check("room_unavailability_revision_ck", sql.raw("revision > 0")),
]);

export const teachers = pgTable(
  "teachers",
  {
    id: serial("id").primaryKey(),
    // Short codes are exact identifiers — never matched by substring (IM != IMN).
    shortCode: text("short_code").notNull().unique(),
    fullName: text("full_name").notNull(),
    designation: text("designation"),
    // full_time | part_time | guest; null only for placeholders (TCH-01)
    employmentType: text("employment_type").default("full_time"),
    homeDepartmentId: integer("home_department_id").references(() => departments.id),
    email: text("email"),
    phonePrivate: text("phone_private"), // restricted visibility
    // AUTH-01A (0036, D-4): opt-out flags for future public D-02 routine publications only.
    publishPhone: boolean("publish_phone").notNull().default(true),
    publishEmail: boolean("publish_email").notNull().default(true),
    // active | on_leave | inactive, or a placeholder: vacancy (UT) | unresolved (TCH-01)
    status: text("status").notNull().default("active"),
    notes: text("notes"),
    // Advisory workload limit in units; null means the department default (TCH-01).
    advisoryLoadUnits: numeric("advisory_load_units", { precision: 3, scale: 1 }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("teachers_dept_idx").on(t.homeDepartmentId),
    uniqueIndex("teachers_short_code_upper_uq").on(sql`upper(${t.shortCode})`),
    check("teachers_status_ck", sql`${t.status} in ('active', 'on_leave', 'inactive', 'vacancy', 'unresolved')`),
    check("teachers_employment_type_ck", sql`(${t.status} in ('vacancy', 'unresolved') and ${t.employmentType} is null) or (${t.status} not in ('vacancy', 'unresolved') and ${t.employmentType} in ('full_time', 'part_time', 'guest'))`),
    check("teachers_advisory_load_units_ck", sql`${t.advisoryLoadUnits} is null or (${t.advisoryLoadUnits} >= 1 and ${t.advisoryLoadUnits} <= 40 and ${t.advisoryLoadUnits} * 2 = trunc(${t.advisoryLoadUnits} * 2))`),
  ],
);

// Portal authorization is deliberately separate from academic teacher records.
// Better Auth owns auth_* identity/session tables; invitation and permissions
// remain application data so a provider change does not change academic roles.
export const portalUsers = pgTable("portal_users", {
  id: serial("id").primaryKey(),
  email: text("email").notNull().unique(),
  displayName: text("display_name").notNull(),
  status: text("status").notNull().default("invited"),
  teacherId: integer("teacher_id").references(() => teachers.id),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  // AUTH-02: sign-in methods the administrator allows; at least one stays on.
  passwordEnabled: boolean("password_enabled").notNull().default(false),
  googleEnabled: boolean("google_enabled").notNull().default(true),
  passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }),
  failedSignIns: integer("failed_sign_ins").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
}, (t) => [
  index("portal_users_teacher_idx").on(t.teacherId),
  check("portal_users_sign_in_method_ck", sql`${t.passwordEnabled} or ${t.googleEnabled}`),
]);

/** AUTH-02: one-time setup and reset links. Only the token's SHA-256 hash is stored. */
export const accountLinks = pgTable("account_links", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => portalUsers.id),
  purpose: text("purpose").notNull(), // setup | reset
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  issuedByUserId: integer("issued_by_user_id").references(() => portalUsers.id), // null: operator command
  issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (t) => [
  index("account_links_user_idx").on(t.userId),
  uniqueIndex("account_links_one_open_uq").on(t.userId).where(sql`${t.usedAt} is null and ${t.revokedAt} is null`),
  check("account_links_purpose_check", sql`${t.purpose} in ('setup', 'reset')`),
]);

export const roleAssignments = pgTable("role_assignments", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => portalUsers.id),
  role: text("role").notNull(),
  departmentId: integer("department_id").references(() => departments.id),
  activeFrom: timestamp("active_from", { withTimezone: true }).notNull().defaultNow(),
  activeTo: timestamp("active_to", { withTimezone: true }),
  grantedByUserId: integer("granted_by_user_id").references(() => portalUsers.id),
  grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("role_assignments_user_idx").on(t.userId)]);

export const authUser = pgTable("auth_user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const authSession = pgTable("auth_session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => authUser.id),
  signInMethod: text("sign_in_method"), // AUTH-02: password | google; null before AUTH-02 (Google only)
}, (t) => [
  index("auth_session_user_idx").on(t.userId),
  check("auth_session_sign_in_method_check", sql`${t.signInMethod} in ('password', 'google')`),
]);

export const authAccount = pgTable("auth_account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => authUser.id),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("auth_account_provider_uq").on(t.providerId, t.accountId)]);

export const authVerification = pgTable("auth_verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("auth_verification_identifier_idx").on(t.identifier)]);

// ---------------------------------------------------------------------------
// Academic structure
// ---------------------------------------------------------------------------

export const academicTerms = pgTable("academic_terms", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(), // e.g. "Summer 2026" — an academic term, not semester #6
  academicYear: integer("academic_year").notNull(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  effectiveFrom: date("effective_from"), // printed routine effective date
  status: text("status").notNull().default("draft"),
  revision: integer("revision").notNull().default(1),
  managedSetup: boolean("managed_setup").notNull().default(false),
}, (t) => [uniqueIndex("academic_terms_one_active_uq").on(t.status).where(sql`${t.status} = 'active'`)]);

/** Lock this singleton before any term-dependent decision or domain row lock. */
export const termContext = pgTable("term_context", {
  id: integer("id").primaryKey().default(1),
  generation: integer("generation").notNull().default(1),
}, (t) => [check("term_context_singleton", sql`${t.id} = 1`), check("term_context_positive", sql`${t.generation} > 0`)]);

// Policy values are term-scoped so Spring/Summer sessions can change without
// rewriting historical marks or payment calculations.
export const academicPolicies = pgTable(
  "academic_policies",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    theoryCreditHours: numeric("theory_credit_hours", { precision: 4, scale: 1 }).notNull().default("3.0"),
    sessionalCreditHours: numeric("sessional_credit_hours", { precision: 4, scale: 1 }).notNull().default("2.0"),
    extraLoadThresholdCredits: numeric("extra_load_threshold_credits", { precision: 4, scale: 1 }).notNull().default("15.0"),
    extraClassRate: numeric("extra_class_rate", { precision: 10, scale: 2 }).notNull().default("200.00"),
    theoryAttendanceMarks: numeric("theory_attendance_marks", { precision: 4, scale: 1 }).notNull().default("10.0"),
    sessionalAttendanceMarks: numeric("sessional_attendance_marks", { precision: 4, scale: 1 }).notNull().default("5.0"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("academic_policies_term_uq").on(t.termId)],
);

// SET-01B: the policy row above is a term's baseline (version 1, effective from
// its start date). Later changes are proposed, decided by a second person and
// kept here append-only; decided rows are immutable (trigger in migration 0021).
export const academicPolicyVersions = pgTable(
  "academic_policy_versions",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    version: integer("version"), // assigned on approval only
    status: text("status").notNull().default("proposed"), // proposed | approved | rejected | withdrawn | stale
    effectiveFrom: date("effective_from").notNull(),
    extraLoadThresholdCredits: numeric("extra_load_threshold_credits", { precision: 4, scale: 1 }).notNull(),
    extraClassRate: numeric("extra_class_rate", { precision: 10, scale: 2 }).notNull(),
    theoryAttendanceMarks: numeric("theory_attendance_marks", { precision: 4, scale: 1 }).notNull(),
    sessionalAttendanceMarks: numeric("sessional_attendance_marks", { precision: 4, scale: 1 }).notNull(),
    reason: text("reason").notNull(),
    proposedByUserId: integer("proposed_by_user_id").notNull().references(() => portalUsers.id),
    proposedAt: timestamp("proposed_at", { withTimezone: true }).notNull().defaultNow(),
    proposalFingerprint: text("proposal_fingerprint").notNull(),
    decidedByUserId: integer("decided_by_user_id").references(() => portalUsers.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    decisionFingerprint: text("decision_fingerprint"),
  },
  (t) => [
    index("academic_policy_versions_term_idx").on(t.termId, t.effectiveFrom),
    uniqueIndex("academic_policy_versions_open_uq").on(t.termId).where(sql`${t.status} = 'proposed'`),
    uniqueIndex("academic_policy_versions_date_uq").on(t.termId, t.effectiveFrom).where(sql`${t.status} = 'approved'`),
    uniqueIndex("academic_policy_versions_number_uq").on(t.termId, t.version),
  ],
);

export const batches = pgTable(
  "batches",
  {
    id: serial("id").primaryKey(),
    stream: text("stream").notNull(), // HSC | DIPLOMA
    label: text("label").notNull(), // e.g. "22B" — same number can exist in both streams
    intake: text("intake"),
    status: text("status").notNull().default("active"),
    studentCount: integer("student_count"), // null = unknown, unknown is not zero
    sortOrder: integer("sort_order").notNull().default(0),
    revision: integer("revision").notNull().default(1),
    isDraft: boolean("is_draft").notNull().default(false), // only new unused mistakes may be deleted
  },
  (t) => [uniqueIndex("batches_stream_label_uq").on(t.stream, t.label)],
);

export const batchTermPlacements = pgTable(
  "batch_term_placements",
  {
    id: serial("id").primaryKey(),
    batchId: integer("batch_id").notNull().references(() => batches.id),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    semester: integer("semester").notNull(), // 1..8, historical — never overwritten
    studentCount: integer("student_count"),
    countSource: text("count_source"),
    countOrigin: text("count_origin").notNull().default("manual"),
    countVerifiedAt: timestamp("count_verified_at", { withTimezone: true }),
    countVerifiedBy: integer("count_verified_by").references(() => portalUsers.id),
    revision: integer("revision").notNull().default(1),
  },
  (t) => [uniqueIndex("btp_uq").on(t.batchId, t.termId)],
);

/** One atomic BAT-01B preparation per destination; no fake placements for holds. */
export const termRollovers = pgTable("term_rollovers", {
  id: serial("id").primaryKey(),
  sourceTermId: integer("source_term_id").notNull().references(() => academicTerms.id),
  targetTermId: integer("target_term_id").notNull().unique().references(() => academicTerms.id),
  actorUserId: integer("actor_user_id").notNull().references(() => portalUsers.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  reason: text("reason").notNull(),
  summary: jsonb("summary").$type<import("@/lib/rollover").RolloverReview>().notNull(),
}, t => [check("term_rollovers_different_terms_ck", sql`${t.sourceTermId} <> ${t.targetTermId}`)]);

export const classRepresentatives = pgTable(
  "class_representatives",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    batchId: integer("batch_id").notNull().references(() => batches.id),
    fullName: text("full_name"),
    phone: text("phone"),
    publishPhone: boolean("publish_phone").notNull().default(true),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [uniqueIndex("class_representatives_term_batch_uq").on(t.termId, t.batchId)],
);

export const departmentContacts = pgTable(
  "department_contacts",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    fullName: text("full_name").notNull(),
    designation: text("designation").notNull(),
    phone: text("phone").notNull(),
    email: text("email"),
    publishPhone: boolean("publish_phone").notNull().default(true),
    purpose: text("purpose").notNull().default("routine_query"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("department_contacts_term_idx").on(t.termId)],
);

export const routineSourceReconciliations = pgTable(
  "routine_source_reconciliations",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    sourceLabel: text("source_label").notNull(),
    detail: text("detail").notNull(),
    status: text("status").notNull().default("open"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("routine_source_reconciliations_term_idx").on(t.termId)],
);

export const courses = pgTable("courses", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(), // e.g. CSE-1101, CSE-4000(A) — suffixes preserved
  title: text("title").notNull(),
  credits: numeric("credits", { precision: 4, scale: 1 }).notNull(),
  courseType: text("course_type").notNull().default("theory"), // theory | sessional | thesis
  owningDepartmentId: integer("owning_department_id").references(() => departments.id),
  semester: integer("semester").notNull(), // curriculum placement, not derived from code digits
  needsLab: boolean("needs_lab").notNull().default(false),
  requiredRoomCapability: text("required_room_capability"),
  isActive: boolean("is_active").notNull().default(true),
  revision: integer("revision").notNull().default(1),
}, (t) => [index("courses_canonical_code_idx").on(sql`upper(btrim(${t.code}))`), check("courses_revision_positive", sql`${t.revision} > 0`)]);

// ---------------------------------------------------------------------------
// Course offerings and teaching groups
// ---------------------------------------------------------------------------

export const courseOfferings = pgTable(
  "course_offerings",
  {
    id: serial("id").primaryKey(),
    courseId: integer("course_id").notNull().references(() => courses.id),
    batchId: integer("batch_id").notNull().references(() => batches.id),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    status: text("status").notNull().default("open"), // planned | open | cancelled | completed
  },
  (t) => [uniqueIndex("offerings_uq").on(t.courseId, t.batchId, t.termId)],
);

export const teachingGroups = pgTable(
  "teaching_groups",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    courseId: integer("course_id").notNull().references(() => courses.id),
    deliveryMode: text("delivery_mode").notNull().default("fixed"), // fixed | teacher_managed
    // External audience label (e.g. "EEE-22B") when students from another dept attend.
    externalAudienceLabel: text("external_audience_label"),
    externalStudentCount: integer("external_student_count"), // null = unknown
    pendingReconciliation: boolean("pending_reconciliation").notNull().default(false),
    notes: text("notes"),
  },
  (t) => [index("tg_term_idx").on(t.termId), uniqueIndex("tg_term_id_uq").on(t.termId, t.id)],
);

// A teaching group can serve several offerings (merged classes across
// streams/batches/departments). Membership is relational, never derived
// from display labels.
export const teachingGroupOfferings = pgTable(
  "teaching_group_offerings",
  {
    id: serial("id").primaryKey(),
    teachingGroupId: integer("teaching_group_id").notNull().references(() => teachingGroups.id),
    offeringId: integer("offering_id").notNull().references(() => courseOfferings.id),
  },
  (t) => [
    uniqueIndex("tgo_uq").on(t.teachingGroupId, t.offeringId),
    index("tgo_offering_idx").on(t.offeringId),
  ],
);

export const teachingRequirements = pgTable("teaching_requirements", {
  id: serial("id").primaryKey(),
  teachingGroupId: integer("teaching_group_id").notNull().references(() => teachingGroups.id),
  expectedWeeklyMinutes: integer("expected_weekly_minutes"), // null for teacher-managed
  requiredMeetingsPerWeek: integer("required_meetings_per_week").notNull().default(2),
  status: text("status").notNull().default("approved"), // approved | provisional
  notes: text("notes"),
});

// ---------------------------------------------------------------------------
// Meetings (the canonical physical class events)
// ---------------------------------------------------------------------------

export const meetings = pgTable(
  "meetings",
  {
    id: serial("id").primaryKey(),
    teachingGroupId: integer("teaching_group_id").notNull().references(() => teachingGroups.id),
    dayOfWeek: integer("day_of_week").notNull(), // 0=Saturday ... 6=Friday (BD academic week)
    startMinutes: integer("start_minutes").notNull(), // minutes since midnight, authoritative
    endMinutes: integer("end_minutes").notNull(),
    effectiveFrom: date("effective_from"), // null = whole term
    effectiveTo: date("effective_to"),
    isException: boolean("is_exception").notNull().default(false), // approved window exception
    exceptionNote: text("exception_note"),
    customTimeLabel: text("custom_time_label"), // e.g. "10:00–11:15 AM*" — display only
    highlightColor: text("highlight_color"), // source highlight preserved; meaning unconfirmed
    status: text("status").notNull().default("active"),
    revision: integer("revision").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("meetings_day_idx").on(t.dayOfWeek),
    index("meetings_tg_idx").on(t.teachingGroupId),
    check("meetings_revision_ck", sql`${t.revision} > 0`),
  ],
);

export const meetingTeachers = pgTable(
  "meeting_teachers",
  {
    id: serial("id").primaryKey(),
    meetingId: integer("meeting_id").notNull().references(() => meetings.id),
    teacherId: integer("teacher_id").notNull().references(() => teachers.id),
    role: text("role").notNull().default("instructor"), // instructor | co_teacher | substitute
  },
  (t) => [
    uniqueIndex("mt_uq").on(t.meetingId, t.teacherId, t.role),
    index("mt_teacher_idx").on(t.teacherId),
  ],
);

export const meetingRooms = pgTable(
  "meeting_rooms",
  {
    id: serial("id").primaryKey(),
    meetingId: integer("meeting_id").notNull().references(() => meetings.id),
    roomId: integer("room_id").notNull().references(() => rooms.id),
    roomRole: text("room_role").notNull().default("primary"), // primary | alternative | segment
  },
  (t) => [
    uniqueIndex("mr_uq").on(t.meetingId, t.roomId),
    index("mr_room_idx").on(t.roomId),
  ],
);

// ---------------------------------------------------------------------------
// Time policy
// ---------------------------------------------------------------------------

export const breakRules = pgTable("break_rules", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  scope: text("scope").notNull().default("institution"), // institution | stream
  stream: text("stream"), // required when scope = stream
  dayOfWeek: integer("day_of_week"), // null = every day
  startMinutes: integer("start_minutes").notNull(),
  endMinutes: integer("end_minutes").notNull(),
});

// Term time grids (RUT-04). A pattern is a named list of periods and breaks;
// a day plan says which pattern a stream, or one batch, uses on a day. Class
// hours stay in permitted_windows. break_rules is kept only as history: terms
// read breaks from their patterns.
export const periodPatterns = pgTable(
  "period_patterns",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    name: text("name").notNull(),
    periods: jsonb("periods").$type<Array<{ start: number; end: number }>>().notNull().default([]),
    breaks: jsonb("breaks").$type<Array<{ name: string; start: number; end: number; blocksClasses: boolean }>>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("period_patterns_term_name_uq").on(t.termId, t.name)],
);

export const dayPlans = pgTable(
  "day_plans",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    stream: text("stream").notNull(), // HSC | DIPLOMA
    batchId: integer("batch_id").references(() => batches.id), // null = the stream's own plan
    dayOfWeek: integer("day_of_week").notNull(),
    patternId: integer("pattern_id").references(() => periodPatterns.id), // null = no classes (batch only)
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("day_plans_term_idx").on(t.termId)],
);

export const permittedWindows = pgTable("permitted_windows", {
  id: serial("id").primaryKey(),
  termId: integer("term_id").references(() => academicTerms.id),
  batchId: integer("batch_id").references(() => batches.id),
  stream: text("stream").notNull(), // HSC | DIPLOMA
  dayOfWeek: integer("day_of_week").notNull(),
  startMinutes: integer("start_minutes").notNull(),
  endMinutes: integer("end_minutes").notNull(),
  requiresExceptionNote: text("requires_exception_note"), // e.g. HSC Friday policy pending
});

// ---------------------------------------------------------------------------
// Student enrollment and attendance
// ---------------------------------------------------------------------------

export const students = pgTable(
  "students",
  {
    id: serial("id").primaryKey(),
    studentCode: text("student_code").notNull().unique(),
    fullName: text("full_name").notNull(),
    phone: text("phone"),
    homeDepartmentId: integer("home_department_id").references(() => departments.id),
    homeDepartmentLabel: text("home_department_label"),
    homeBatchId: integer("home_batch_id").references(() => batches.id),
    status: text("status").notNull().default("active"), // active | inactive
    notes: text("notes"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("students_name_idx").on(t.fullName)],
);

// Enrollment is independent of a student's home department/batch. This is
// the seam that supports merged classes and students from other departments.
export const courseEnrollments = pgTable(
  "course_enrollments",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    teachingGroupId: integer("teaching_group_id").notNull().references(() => teachingGroups.id),
    studentId: integer("student_id").notNull().references(() => students.id),
    audienceType: text("audience_type").notNull().default("local"), // local | external | merged
    status: text("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("course_enrollments_uq").on(t.termId, t.teachingGroupId, t.studentId),
    index("course_enrollments_group_idx").on(t.teachingGroupId),
  ],
);

export const attendanceSessions = pgTable(
  "attendance_sessions",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    teachingGroupId: integer("teaching_group_id").notNull().references(() => teachingGroups.id),
    teacherId: integer("teacher_id").references(() => teachers.id),
    meetingId: integer("meeting_id").references(() => meetings.id),
    classDate: date("class_date").notNull(),
    phase: text("phase").notNull().default("midterm"), // midterm | final
    startMinutes: integer("start_minutes"),
    endMinutes: integer("end_minutes"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // ATT-03A lifecycle (0020). Current actors only; the full history is in audit_events.
    status: text("status").notNull().default("draft"), // draft | submitted | reopened | locked | voided
    revision: integer("revision").notNull().default(0),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    submittedByUserId: integer("submitted_by_user_id").references(() => portalUsers.id),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedByUserId: integer("locked_by_user_id").references(() => portalUsers.id),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedByUserId: integer("voided_by_user_id").references(() => portalUsers.id),
    voidReason: text("void_reason"),
    // ATT-03B schedule basis (0024): routine (meeting_id) | unscheduled (kind + reason) | unrecorded (pre-ATT-03B rows).
    scheduleBasis: text("schedule_basis").notNull().default("unrecorded"),
    unscheduledKind: text("unscheduled_kind"), // makeup | extra | moved | other
    unscheduledReason: text("unscheduled_reason"),
    // RUT-05A (0026): the make-up (basis class_change) or covering substitute (basis routine) this session was held under.
    classChangeId: integer("class_change_id").references((): AnyPgColumn => classChanges.id),
  },
  (t) => [
    index("attendance_sessions_group_date_idx").on(t.teachingGroupId, t.classDate),
    index("attendance_sessions_class_change_idx").on(t.classChangeId),
  ],
);

export const attendanceRecords = pgTable(
  "attendance_records",
  {
    id: serial("id").primaryKey(),
    sessionId: integer("session_id").notNull().references(() => attendanceSessions.id),
    studentId: integer("student_id").notNull().references(() => students.id),
    status: text("status").notNull().default("absent"), // present | absent | late | excused
    note: text("note"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("attendance_records_uq").on(t.sessionId, t.studentId),
    index("attendance_records_student_idx").on(t.studentId),
  ],
);

// ---------------------------------------------------------------------------
// Extra class load and honorarium
// ---------------------------------------------------------------------------

export const extraLoadClasses = pgTable(
  "extra_load_classes",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    teacherId: integer("teacher_id").notNull().references(() => teachers.id),
    teachingGroupId: integer("teaching_group_id").references(() => teachingGroups.id),
    classDate: date("class_date").notNull(),
    startMinutes: integer("start_minutes").notNull(),
    endMinutes: integer("end_minutes").notNull(),
    courseCodeSnapshot: text("course_code_snapshot").notNull(),
    courseTitleSnapshot: text("course_title_snapshot").notNull(),
    batchLabelSnapshot: text("batch_label_snapshot").notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // RUT-05B (0027): the make-up or covered class this record came from; null for records entered by hand.
    classChangeId: integer("class_change_id").references((): AnyPgColumn => classChanges.id),
  },
  (t) => [
    index("extra_load_classes_teacher_date_idx").on(t.teacherId, t.classDate),
    index("extra_load_classes_term_idx").on(t.termId),
    uniqueIndex("extra_load_classes_change_teacher_uq").on(t.classChangeId, t.teacherId).where(sql`${t.classChangeId} is not null`),
  ],
);

// Manual summaries are deliberately separate from app-recorded classes. They
// allow top-sheet inclusion without inventing teacher accounts or attendance.
export const extraLoadManualSummaries = pgTable(
  "extra_load_manual_summaries",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    teacherName: text("teacher_name").notNull(),
    classCount: integer("class_count").notNull(),
    rateOverride: numeric("rate_override", { precision: 10, scale: 2 }),
    amountOverride: numeric("amount_override", { precision: 12, scale: 2 }),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("extra_load_manual_term_idx").on(t.termId)],
);

// GOV-01B (0033): extra-load payment batches, claims and frozen claim items.
export const extraLoadPaymentBatches = pgTable(
  "extra_load_payment_batches",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    batchNumber: integer("batch_number").notNull(),
    title: text("title").notNull(),
    status: text("status").notNull().default("prepared"), // prepared | paid | cancelled
    claimCount: integer("claim_count").notNull().default(0),
    totalClasses: integer("total_classes").notNull().default(0),
    totalAmount: numeric("total_amount", { precision: 12, scale: 2 }).notNull().default("0.00"),
    createdByUserId: integer("created_by_user_id").notNull().references((): AnyPgColumn => portalUsers.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    paidDate: date("paid_date"),
    paymentMethod: text("payment_method"), // bank_transfer | cheque | cash | other
    paymentReference: text("payment_reference"),
    paymentNote: text("payment_note"),
    paidByUserId: integer("paid_by_user_id").references((): AnyPgColumn => portalUsers.id),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    cancelledByUserId: integer("cancelled_by_user_id").references((): AnyPgColumn => portalUsers.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    revision: integer("revision").notNull().default(1),
  },
  (t) => [
    uniqueIndex("extra_load_payment_batches_term_number_uq").on(t.termId, t.batchNumber),
    index("extra_load_payment_batches_term_status_idx").on(t.termId, t.status),
  ],
);

export const extraLoadClaims = pgTable(
  "extra_load_claims",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    claimNumber: integer("claim_number").notNull(),
    sourceKind: text("source_kind").notNull(), // recorded | manual
    teacherId: integer("teacher_id").references(() => teachers.id),
    manualSummaryId: integer("manual_summary_id").references(() => extraLoadManualSummaries.id, { onDelete: "set null" }),
    isActive: boolean("is_active").notNull().default(true),
    teacherNameSnapshot: text("teacher_name_snapshot").notNull(),
    teacherCodeSnapshot: text("teacher_code_snapshot"),
    teacherDesignationSnapshot: text("teacher_designation_snapshot"),
    periodFrom: date("period_from"),
    periodTo: date("period_to"),
    classCount: integer("class_count").notNull(),
    totalAmount: numeric("total_amount", { precision: 12, scale: 2 }).notNull(),
    policyVersionSummary: text("policy_version_summary").notNull(),
    workloadUnitsSnapshot: numeric("workload_units_snapshot", { precision: 6, scale: 2 }),
    hasUnverifiedExternal: boolean("has_unverified_external").notNull().default(false),
    contentFingerprint: text("content_fingerprint").notNull(),
    status: text("status").notNull().default("submitted"), // submitted | approved | rejected | withdrawn | revoked | closed | in_payment | paid
    submittedByUserId: integer("submitted_by_user_id").notNull().references((): AnyPgColumn => portalUsers.id),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    submissionNote: text("submission_note"),
    reviewedByUserId: integer("reviewed_by_user_id").references((): AnyPgColumn => portalUsers.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedFingerprint: text("approved_fingerprint"),
    closedByUserId: integer("closed_by_user_id").references((): AnyPgColumn => portalUsers.id),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closeNote: text("close_note"),
    paymentBatchId: integer("payment_batch_id").references(() => extraLoadPaymentBatches.id),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    revision: integer("revision").notNull().default(1),
  },
  (t) => [
    uniqueIndex("extra_load_claims_term_number_uq").on(t.termId, t.claimNumber),
    uniqueIndex("extra_load_claims_active_manual_uq").on(t.manualSummaryId).where(sql`${t.isActive} = true and ${t.manualSummaryId} is not null`),
    index("extra_load_claims_term_status_idx").on(t.termId, t.status),
    index("extra_load_claims_teacher_idx").on(t.teacherId),
    index("extra_load_claims_batch_idx").on(t.paymentBatchId),
  ],
);

export const extraLoadClaimItems = pgTable(
  "extra_load_claim_items",
  {
    id: serial("id").primaryKey(),
    claimId: integer("claim_id").notNull().references(() => extraLoadClaims.id),
    extraLoadClassId: integer("extra_load_class_id").references(() => extraLoadClasses.id, { onDelete: "set null" }),
    isActive: boolean("is_active").notNull().default(true),
    classDate: date("class_date").notNull(),
    startMinutes: integer("start_minutes").notNull(),
    endMinutes: integer("end_minutes").notNull(),
    courseCodeSnapshot: text("course_code_snapshot").notNull(),
    courseTitleSnapshot: text("course_title_snapshot").notNull(),
    batchLabelSnapshot: text("batch_label_snapshot").notNull(),
    classChangeId: integer("class_change_id"),
    changeKind: text("change_kind"), // Make-up | Substitute
    notes: text("notes"),
    rate: numeric("rate", { precision: 10, scale: 2 }).notNull(),
    policyVersion: integer("policy_version").notNull(),
  },
  (t) => [
    uniqueIndex("extra_load_claim_items_claim_class_uq").on(t.claimId, t.extraLoadClassId).where(sql`${t.extraLoadClassId} is not null`),
    uniqueIndex("extra_load_claim_items_active_class_uq").on(t.extraLoadClassId).where(sql`${t.isActive} = true and ${t.extraLoadClassId} is not null`),
    index("extra_load_claim_items_claim_idx").on(t.claimId),
  ],
);

// ---------------------------------------------------------------------------
// External commitments (the OD row data model)
// ---------------------------------------------------------------------------

export const externalCommitments = pgTable(
  "external_commitments",
  {
    id: serial("id").primaryKey(),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    // teaching | room_reservation | combined | unresolved_note
    kind: text("kind").notNull(),
    completenessLevel: text("completeness_level").notNull().default("D"), // A | B | C | D
    counterpartDepartment: text("counterpart_department").notNull(),
    teacherId: integer("teacher_id").references(() => teachers.id), // null when unknown
    roomId: integer("room_id").references(() => rooms.id), // null when unknown
    courseLabel: text("course_label"),
    audienceLabel: text("audience_label"),
    dayOfWeek: integer("day_of_week"), // null for unresolved notes
    startMinutes: integer("start_minutes"),
    endMinutes: integer("end_minutes"),
    credits: numeric("credits", { precision: 4, scale: 1 }),
    verificationStatus: text("verification_status").notNull().default("pending"), // pending | verified
    source: text("source"),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
    notes: text("notes"),
    // OD-01A (migration 0022): active | archived, independent of verification.
    lifecycleStatus: text("lifecycle_status").notNull().default("active"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archiveReason: text("archive_reason"),
    verificationNote: text("verification_note"),
    revision: integer("revision").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    effectiveFrom: date("effective_from"),
    effectiveTo: date("effective_to"),
    linkedTeachingGroupId: integer("linked_teaching_group_id"),
    carriedFromTermId: integer("carried_from_term_id").references(() => academicTerms.id),
    carriedFromCommitmentId: integer("carried_from_commitment_id"),
  },
  (t) => [
    index("ec_term_idx").on(t.termId),
    index("ec_linked_group_idx").on(t.termId, t.linkedTeachingGroupId),
    uniqueIndex("ec_carry_origin_uq").on(t.termId, t.carriedFromCommitmentId),
    foreignKey({ name: "ec_linked_group_fk", columns: [t.termId, t.linkedTeachingGroupId], foreignColumns: [teachingGroups.termId, teachingGroups.id] }).onDelete("restrict"),
  ],
);

// Workload is an explicit allocation record — never computed by summing
// timetable cells or course credits ad hoc.
export const workloadAllocations = pgTable(
  "workload_allocations",
  {
    id: serial("id").primaryKey(),
    teacherId: integer("teacher_id").notNull().references(() => teachers.id),
    termId: integer("term_id").notNull().references(() => academicTerms.id),
    teachingGroupId: integer("teaching_group_id").references(() => teachingGroups.id),
    externalCommitmentId: integer("external_commitment_id").references(() => externalCommitments.id),
    units: numeric("units", { precision: 5, scale: 2 }).notNull(),
    allocationMethod: text("allocation_method").notNull().default("sole"), // sole | shared_policy | split | external
    policyNote: text("policy_note"),
  },
  (t) => [index("wa_teacher_idx").on(t.teacherId)],
);

// ---------------------------------------------------------------------------
// Publication governance
// ---------------------------------------------------------------------------

export const scheduleVersions = pgTable("schedule_versions", {
  id: serial("id").primaryKey(),
  termId: integer("term_id").notNull().references(() => academicTerms.id),
  versionNumber: integer("version_number").notNull(),
  state: text("state").notNull().default("draft"), // draft | published | superseded
  effectiveFrom: date("effective_from"),
  effectiveTo: date("effective_to"),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  publishedBy: text("published_by"),
  changeSummary: text("change_summary"),
  snapshot: jsonb("snapshot"), // immutable meeting snapshot when published
}, (t) => [
  // BUG-25: one number per term, and at most one published version per term.
  uniqueIndex("schedule_versions_term_version_uq").on(t.termId, t.versionNumber),
  uniqueIndex("schedule_versions_one_published_uq").on(t.termId).where(sql`${t.state} = 'published'`),
]);

/**
 * GOV-01A: a routine draft submitted for approval (migration 0025). The submitter
 * and the decider must differ; only an approved, unchanged request is published.
 * Rows are append-only and move forward only (guard trigger in 0025).
 */
export const routinePublicationRequests = pgTable("routine_publication_requests", {
  id: serial("id").primaryKey(),
  termId: integer("term_id").notNull().references(() => academicTerms.id),
  status: text("status").notNull().default("submitted"), // submitted | approved | published | rejected | withdrawn | closed
  contentFingerprint: text("content_fingerprint").notNull(),
  changeSummary: text("change_summary").notNull(),
  digest: jsonb("digest").notNull(),
  includePublicContacts: boolean("include_public_contacts").notNull().default(true),
  submittedByUserId: integer("submitted_by_user_id").notNull().references(() => portalUsers.id),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  decidedByUserId: integer("decided_by_user_id").references(() => portalUsers.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  decisionNote: text("decision_note"),
  publishedVersionId: integer("published_version_id").references(() => scheduleVersions.id),
  publishedByUserId: integer("published_by_user_id").references(() => portalUsers.id),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  closedByUserId: integer("closed_by_user_id").references(() => portalUsers.id),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  closeNote: text("close_note"),
}, (t) => [
  index("routine_publication_requests_term_idx").on(t.termId, t.submittedAt),
  uniqueIndex("routine_publication_requests_open_uq").on(t.termId).where(sql`${t.status} IN ('submitted', 'approved')`),
  uniqueIndex("routine_publication_requests_version_uq").on(t.publishedVersionId),
]);

// LEAVE-01A (0028): leave types with yearly allowances (D-1, D-2) and leave applications. Check constraints live in the migration.
export const leaveTypes = pgTable("leave_types", {
  id: serial("id").primaryKey(),
  departmentId: integer("department_id").notNull().references(() => departments.id),
  name: text("name").notNull(),
  halfDays: boolean("half_days").notNull().default(false),
  status: text("status").notNull().default("active"), // active | retired
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("leave_types_department_name_uq").on(t.departmentId, sql`lower(${t.name})`)]);

export const leaveAllowances = pgTable("leave_allowances", {
  id: serial("id").primaryKey(),
  leaveTypeId: integer("leave_type_id").notNull().references(() => leaveTypes.id),
  year: integer("year").notNull(),
  days: numeric("days", { precision: 4, scale: 1 }), // null = no limit
  setByUserId: integer("set_by_user_id").notNull().references(() => portalUsers.id),
  setAt: timestamp("set_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("leave_allowances_type_year_uq").on(t.leaveTypeId, t.year)]);

export const leaveRequests = pgTable("leave_requests", {
  id: serial("id").primaryKey(),
  teacherId: integer("teacher_id").notNull().references(() => teachers.id),
  departmentId: integer("department_id").references(() => departments.id),
  leaveTypeId: integer("leave_type_id").notNull().references(() => leaveTypes.id),
  firstDate: date("first_date").notNull(),
  lastDate: date("last_date").notNull(),
  half: text("half"), // null | first | second
  days: numeric("days", { precision: 4, scale: 1 }).notNull(),
  reason: text("reason").notNull(),
  arrangements: text("arrangements"),
  status: text("status").notNull().default("pending"), // pending | approved | rejected | withdrawn | cancelled
  applicantUserId: integer("applicant_user_id").references(() => portalUsers.id),
  recordedByUserId: integer("recorded_by_user_id").notNull().references(() => portalUsers.id),
  decidedByUserId: integer("decided_by_user_id").references(() => portalUsers.id),
  decisionComment: text("decision_comment"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  cancelReason: text("cancel_reason"),
  cancelledByUserId: integer("cancelled_by_user_id").references(() => portalUsers.id),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("leave_requests_teacher_dates_idx").on(t.teacherId, t.firstDate),
  index("leave_requests_status_idx").on(t.status, t.firstDate),
]);

// LEAVE-01B (0029): private attachments of leave applications (D-1–D-3). Bytes live in the database so every backup includes them.
// node-postgres returns a Buffer and PGlite a Uint8Array; both are read back as a plain Uint8Array.
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value.buffer, value.byteOffset, value.byteLength),
  fromDriver: (value) => new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
});
export const leaveAttachments = pgTable("leave_attachments", {
  id: serial("id").primaryKey(),
  requestId: integer("request_id").notNull().references(() => leaveRequests.id),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(), // application/pdf | image/jpeg | image/png
  byteSize: integer("byte_size").notNull(),
  sha256: text("sha256").notNull(),
  content: bytea("content").notNull(),
  uploadedByUserId: integer("uploaded_by_user_id").notNull().references(() => portalUsers.id),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  removedByUserId: integer("removed_by_user_id").references(() => portalUsers.id),
  removedAt: timestamp("removed_at", { withTimezone: true }),
}, (t) => [index("leave_attachments_request_idx").on(t.requestId, t.uploadedAt)]);

// TASK-01B (0030): personal tasks, private to their account (D-2, D-3), with a checklist, one link (D-4) and a repeat (D-5).
export const personalTasks = pgTable("personal_tasks", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => portalUsers.id),
  title: text("title").notNull(),
  notes: text("notes"),
  dueDate: date("due_date"),
  dueMinutes: integer("due_minutes"), // minutes after midnight, Asia/Dhaka; needs a date
  priority: text("priority").notNull().default("normal"), // high | normal | low
  linkKind: text("link_kind"), // null | course | batch | class
  teachingGroupId: integer("teaching_group_id").references(() => teachingGroups.id),
  batchId: integer("batch_id").references(() => batches.id),
  classDate: date("class_date"),
  slotKey: text("slot_key"), // the Attendance slot key of the linked class
  repeatKind: text("repeat_kind"), // null | daily | weekly | monthly | before_class
  repeatWeekdays: integer("repeat_weekdays"), // weekly: bit 0 Saturday … bit 6 Friday
  repeatDay: integer("repeat_day"), // monthly: the day of the month it falls on (1–31)
  repeatUntil: date("repeat_until"),
  seriesId: integer("series_id"), // the first task of a repeating series
  doneAt: timestamp("done_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("personal_tasks_user_due_idx").on(t.userId, t.dueDate), index("personal_tasks_user_done_idx").on(t.userId, t.doneAt)]);

export const personalTaskItems = pgTable("personal_task_items", {
  id: serial("id").primaryKey(),
  taskId: integer("task_id").notNull().references(() => personalTasks.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  text: text("text").notNull(),
  done: boolean("done").notNull().default(false),
}, (t) => [uniqueIndex("personal_task_items_task_position_uq").on(t.taskId, t.position)]);

// TASK-01B (0030): department duties assigned to teachers (D-6, D-7). Never deleted; every change is audited.
export const duties = pgTable("duties", {
  id: serial("id").primaryKey(),
  departmentId: integer("department_id").notNull().references(() => departments.id),
  termId: integer("term_id").references(() => academicTerms.id),
  title: text("title").notNull(),
  description: text("description"),
  dueDate: date("due_date").notNull(),
  dueMinutes: integer("due_minutes"),
  linkKind: text("link_kind"), // null | course | batch
  teachingGroupId: integer("teaching_group_id").references(() => teachingGroups.id),
  batchId: integer("batch_id").references(() => batches.id),
  status: text("status").notNull().default("open"), // open | closed | cancelled
  cancelReason: text("cancel_reason"),
  createdByUserId: integer("created_by_user_id").notNull().references(() => portalUsers.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  changedAt: timestamp("changed_at", { withTimezone: true }), // last edit of title, description, due or link
  endedAt: timestamp("ended_at", { withTimezone: true }), // closed or cancelled
}, (t) => [index("duties_department_due_idx").on(t.departmentId, t.status, t.dueDate)]);

export const dutyAssignees = pgTable("duty_assignees", {
  id: serial("id").primaryKey(),
  dutyId: integer("duty_id").notNull().references(() => duties.id),
  teacherId: integer("teacher_id").notNull().references(() => teachers.id),
  doneAt: timestamp("done_at", { withTimezone: true }),
  doneByUserId: integer("done_by_user_id").references(() => portalUsers.id),
  note: text("note"),
  addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("duty_assignees_duty_teacher_uq").on(t.dutyId, t.teacherId), index("duty_assignees_teacher_idx").on(t.teacherId, t.doneAt)]);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: serial("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actor: text("actor").notNull().default("coordinator"),
    actorUserId: integer("actor_user_id").references(() => portalUsers.id),
    actorDisplayName: text("actor_display_name"),
    actorKind: text("actor_kind").notNull().default("system"),
    requestId: text("request_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: integer("entity_id"),
    detail: jsonb("detail"),
  },
  (t) => [index("audit_at_idx").on(t.at)],
);

/** CAL-01: one optional calendar per term. A missing row means nothing is recorded. */
export const termCalendars = pgTable("term_calendars", {
  termId: integer("term_id").primaryKey().references(() => academicTerms.id),
  teachingStart: date("teaching_start"),
  teachingEnd: date("teaching_end"),
  teachingSource: text("teaching_source"),
  teachingSourceUrl: text("teaching_source_url"),
  revision: integer("revision").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, () => [
  check("term_calendars_teaching_pair_ck", sql.raw(`(teaching_start IS NULL AND teaching_end IS NULL AND teaching_source IS NULL AND teaching_source_url IS NULL) OR (teaching_start IS NOT NULL AND teaching_end IS NOT NULL AND teaching_source IS NOT NULL AND teaching_start <= teaching_end)`)),
  check("term_calendars_source_ck", sql.raw("teaching_source IS NULL OR (char_length(teaching_source) >= 1 AND char_length(teaching_source) <= 300 AND teaching_source = btrim(teaching_source))")),
  check("term_calendars_url_ck", sql.raw("teaching_source_url IS NULL OR (char_length(teaching_source_url) <= 500 AND teaching_source_url ~ '^https?://[^[:space:]]+$')")),
  check("term_calendars_revision_ck", sql.raw("revision > 0")),
]);

/** CAL-01 / CAL-01B dated calendar facts. Exam periods carry regular_classes; day_swap carries follows_weekday (0 = Sat … 6 = Fri). */
export const termCalendarEntries = pgTable("term_calendar_entries", {
  id: serial("id").primaryKey(),
  termId: integer("term_id").notNull().references(() => termCalendars.termId),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  regularClasses: text("regular_classes"),
  followsWeekday: smallint("follows_weekday"),
  source: text("source").notNull(),
  sourceUrl: text("source_url"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("term_calendar_entries_identity_uq").on(t.termId, t.kind, t.startDate, t.endDate, sql`lower(${t.title})`),
  uniqueIndex("term_calendar_entries_day_swap_uq").on(t.termId, t.startDate).where(sql`${t.kind} = 'day_swap'`),
  index("term_calendar_entries_term_dates_idx").on(t.termId, t.startDate, t.endDate),
  check("term_calendar_entries_kind_ck", sql.raw("kind IN ('public_holiday', 'university_holiday', 'class_suspension', 'midterm', 'final', 'day_swap')")),
  check("term_calendar_entries_dates_ck", sql.raw("start_date <= end_date")),
  check("term_calendar_entries_effect_ck", sql.raw("(kind IN ('midterm', 'final') AND regular_classes IS NOT NULL AND regular_classes IN ('continue', 'suspended')) OR (kind NOT IN ('midterm', 'final') AND regular_classes IS NULL)")),
  check("term_calendar_entries_day_swap_ck", sql.raw("(kind = 'day_swap' AND start_date = end_date AND follows_weekday IS NOT NULL AND follows_weekday >= 0 AND follows_weekday <= 6) OR (kind <> 'day_swap' AND follows_weekday IS NULL)")),
  check("term_calendar_entries_title_ck", sql.raw("char_length(title) >= 1 AND char_length(title) <= 120 AND title = btrim(title)")),
  check("term_calendar_entries_source_ck", sql.raw("char_length(source) >= 1 AND char_length(source) <= 300 AND source = btrim(source)")),
  check("term_calendar_entries_url_ck", sql.raw("source_url IS NULL OR (char_length(source_url) <= 500 AND source_url ~ '^https?://[^[:space:]]+$')")),
]);

/**
 * RUT-05A dated class changes (migration 0026): cancel or substitute one routine
 * occurrence (meeting id + date, with a copy of the class as recorded), or add a
 * make-up. Rows are never edited or deleted; they are withdrawn (guard trigger).
 * meeting_id is not a foreign key so a change never blocks routine editing.
 */
export const classChanges = pgTable("class_changes", {
  id: serial("id").primaryKey(),
  termId: integer("term_id").notNull().references(() => academicTerms.id),
  kind: text("kind").notNull(), // cancel | makeup | substitute
  status: text("status").notNull().default("active"), // active | withdrawn
  classDate: date("class_date").notNull(),
  teachingGroupId: integer("teaching_group_id").notNull().references(() => teachingGroups.id),
  meetingId: integer("meeting_id"),
  startMinutes: integer("start_minutes").notNull(),
  endMinutes: integer("end_minutes").notNull(),
  routineCopy: jsonb("routine_copy"),
  substituteTeacherId: integer("substitute_teacher_id").references(() => teachers.id),
  replacesChangeId: integer("replaces_change_id").references((): AnyPgColumn => classChanges.id),
  reasonCategory: text("reason_category"),
  note: text("note"),
  recordedByUserId: integer("recorded_by_user_id").notNull().references(() => portalUsers.id),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  withdrawnByUserId: integer("withdrawn_by_user_id").references(() => portalUsers.id),
  withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  withdrawReason: text("withdraw_reason"),
  // LEAVE-01A (0028): the leave this change was made for (D-7); null for changes made without one.
  leaveRequestId: integer("leave_request_id").references((): AnyPgColumn => leaveRequests.id),
}, (t) => [
  index("class_changes_term_date_idx").on(t.termId, t.classDate),
  uniqueIndex("class_changes_active_cancel_uq").on(t.meetingId, t.classDate).where(sql`${t.status} = 'active' AND ${t.kind} = 'cancel'`),
  uniqueIndex("class_changes_active_substitute_uq").on(t.meetingId, t.classDate).where(sql`${t.status} = 'active' AND ${t.kind} = 'substitute'`),
  uniqueIndex("class_changes_active_replacement_uq").on(t.replacesChangeId).where(sql`${t.status} = 'active' AND ${t.kind} = 'makeup'`),
]);

export const classChangeRooms = pgTable("class_change_rooms", {
  id: serial("id").primaryKey(),
  changeId: integer("change_id").notNull().references(() => classChanges.id),
  roomId: integer("room_id").notNull().references(() => rooms.id),
}, (t) => [uniqueIndex("class_change_rooms_uq").on(t.changeId, t.roomId), index("class_change_rooms_room_idx").on(t.roomId)]);

export const classChangeTeachers = pgTable("class_change_teachers", {
  id: serial("id").primaryKey(),
  changeId: integer("change_id").notNull().references(() => classChanges.id),
  teacherId: integer("teacher_id").notNull().references(() => teachers.id),
}, (t) => [uniqueIndex("class_change_teachers_uq").on(t.changeId, t.teacherId), index("class_change_teachers_teacher_idx").on(t.teacherId)]);

// ---------------------------------------------------------------------------
// Certificates (CERT-01A, migration 0031)
// ---------------------------------------------------------------------------

export const certificateFiles = pgTable("certificate_files", {
  id: serial("id").primaryKey(),
  departmentId: integer("department_id").notNull().references(() => departments.id),
  kind: text("kind").notNull(), // background | signature
  label: text("label").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(), // image/png | image/jpeg
  byteSize: integer("byte_size").notNull(),
  widthPx: integer("width_px").notNull(),
  heightPx: integer("height_px").notNull(),
  sha256: text("sha256").notNull(),
  content: bytea("content").notNull(),
  status: text("status").notNull().default("active"), // active | retired
  uploadedByUserId: integer("uploaded_by_user_id").notNull().references(() => portalUsers.id),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  retiredByUserId: integer("retired_by_user_id").references(() => portalUsers.id),
  retiredAt: timestamp("retired_at", { withTimezone: true }),
}, (t) => [index("certificate_files_dept_kind_idx").on(t.departmentId, t.kind, t.status)]);

export const certificateTemplates = pgTable("certificate_templates", {
  id: serial("id").primaryKey(),
  departmentId: integer("department_id").notNull().references(() => departments.id),
  name: text("name").notNull(),
  category: text("category").notNull(), // participation | completion | appreciation | achievement | academic | other
  serialPrefix: text("serial_prefix").notNull(),
  description: text("description"),
  status: text("status").notNull().default("active"), // active | archived
  createdByUserId: integer("created_by_user_id").notNull().references(() => portalUsers.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  archivedByUserId: integer("archived_by_user_id").references(() => portalUsers.id),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("certificate_templates_dept_name_uq").on(t.departmentId, sql`lower(${t.name})`),
  index("certificate_templates_dept_status_idx").on(t.departmentId, t.status),
]);

export const certificateTemplateVersions = pgTable("certificate_template_versions", {
  id: serial("id").primaryKey(),
  templateId: integer("template_id").notNull().references(() => certificateTemplates.id),
  versionNumber: integer("version_number").notNull(),
  status: text("status").notNull().default("draft"), // draft | active | superseded
  pageSize: text("page_size").notNull().default("a4"), // a4 | letter
  orientation: text("orientation").notNull().default("landscape"), // landscape | portrait
  backgroundFileId: integer("background_file_id").notNull().references(() => certificateFiles.id),
  layout: jsonb("layout").notNull(),
  changeNote: text("change_note"),
  createdByUserId: integer("created_by_user_id").notNull().references(() => portalUsers.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  activatedByUserId: integer("activated_by_user_id").references(() => portalUsers.id),
  activatedAt: timestamp("activated_at", { withTimezone: true }),
  supersededAt: timestamp("superseded_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("certificate_template_versions_number_uq").on(t.templateId, t.versionNumber),
  uniqueIndex("certificate_template_versions_one_active_uq").on(t.templateId).where(sql`${t.status} = 'active'`),
  uniqueIndex("certificate_template_versions_one_draft_uq").on(t.templateId).where(sql`${t.status} = 'draft'`),
]);

export const certificateSerialCounters = pgTable("certificate_serial_counters", {
  departmentId: integer("department_id").notNull().references(() => departments.id),
  serialPrefix: text("serial_prefix").notNull(),
  issueYear: integer("issue_year").notNull(),
  lastNumber: integer("last_number").notNull(),
}, (t) => [primaryKey({ columns: [t.departmentId, t.serialPrefix, t.issueYear] })]);

export const certificateBulkRuns = pgTable("certificate_bulk_runs", {
  id: serial("id").primaryKey(),
  departmentId: integer("department_id").notNull().references(() => departments.id),
  templateId: integer("template_id").notNull().references(() => certificateTemplates.id),
  templateVersionId: integer("template_version_id").notNull().references(() => certificateTemplateVersions.id),
  title: text("title").notNull(),
  sourceKind: text("source_kind").notNull(), // batch | course | csv | xlsx
  sourceLabel: text("source_label").notNull(),
  sourceBatchId: integer("source_batch_id").references(() => batches.id),
  sourceTeachingGroupId: integer("source_teaching_group_id").references(() => teachingGroups.id),
  termId: integer("term_id").references(() => academicTerms.id),
  issueDate: date("issue_date").notNull(),
  issuedCount: integer("issued_count").notNull(),
  firstSerial: text("first_serial").notNull(),
  lastSerial: text("last_serial").notNull(),
  reviewDigest: text("review_digest").notNull(),
  createdByUserId: integer("created_by_user_id").notNull().references(() => portalUsers.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("certificate_bulk_runs_review_digest_uq").on(t.reviewDigest),
  index("certificate_bulk_runs_dept_created_idx").on(t.departmentId, t.createdAt),
  index("certificate_bulk_runs_template_idx").on(t.templateId),
]);

export const issuedCertificates = pgTable("issued_certificates", {
  id: serial("id").primaryKey(),
  departmentId: integer("department_id").notNull().references(() => departments.id),
  templateId: integer("template_id").notNull().references(() => certificateTemplates.id),
  templateVersionId: integer("template_version_id").notNull().references(() => certificateTemplateVersions.id),
  serialNumber: text("serial_number").notNull(),
  recipientName: text("recipient_name").notNull(),
  recipientCode: text("recipient_code"),
  studentId: integer("student_id").references(() => students.id),
  termId: integer("term_id").references(() => academicTerms.id),
  issueDate: date("issue_date").notNull(),
  fieldValues: jsonb("field_values").$type<Record<string, string>>().notNull(),
  status: text("status").notNull().default("issued"), // issued | voided
  issuedByUserId: integer("issued_by_user_id").notNull().references(() => portalUsers.id),
  issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
  voidedByUserId: integer("voided_by_user_id").references(() => portalUsers.id),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  voidReason: text("void_reason"),
  replacesCertificateId: integer("replaces_certificate_id").references((): AnyPgColumn => issuedCertificates.id),
  bulkRunId: integer("bulk_run_id").references(() => certificateBulkRuns.id),
}, (t) => [
  uniqueIndex("issued_certificates_serial_uq").on(t.serialNumber),
  index("issued_certificates_dept_issued_idx").on(t.departmentId, t.issuedAt),
  index("issued_certificates_template_idx").on(t.templateId, t.status),
  index("issued_certificates_student_idx").on(t.studentId),
  index("issued_certificates_bulk_run_idx").on(t.bulkRunId),
]);

export const certificateReprints = pgTable("certificate_reprints", {
  id: serial("id").primaryKey(),
  certificateId: integer("certificate_id").notNull().references(() => issuedCertificates.id),
  reprintedByUserId: integer("reprinted_by_user_id").notNull().references(() => portalUsers.id),
  reprintedAt: timestamp("reprinted_at", { withTimezone: true }).notNull().defaultNow(),
  note: text("note"),
}, (t) => [index("certificate_reprints_cert_idx").on(t.certificateId, t.reprintedAt)]);

// ---------------------------------------------------------------------------
// SET-01C (#14): Institution profile, append-only logo assets & Decision register
// ---------------------------------------------------------------------------

export const institutionLogoAssets = pgTable("institution_logo_assets", {
  id: serial("id").primaryKey(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(), // image/png | image/jpeg
  byteSize: integer("byte_size").notNull(),
  widthPx: integer("width_px").notNull(),
  heightPx: integer("height_px").notNull(),
  sha256: text("sha256").notNull(),
  content: bytea("content").notNull(),
  uploadedByUserId: integer("uploaded_by_user_id").references(() => portalUsers.id),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  retiredByUserId: integer("retired_by_user_id").references(() => portalUsers.id),
  retiredAt: timestamp("retired_at", { withTimezone: true }),
}, (t) => [index("institution_logo_assets_uploaded_idx").on(t.uploadedAt)]);

export const institutionProfile = pgTable("institution_profile", {
  id: integer("id").primaryKey().default(1),
  universityName: text("university_name").notNull(),
  departmentName: text("department_name").notNull(),
  departmentShortName: text("department_short_name").notNull(),
  programmeName: text("programme_name").notNull(),
  campusLocation: text("campus_location"),
  acronym: text("acronym"),
  acronymConfirmed: boolean("acronym_confirmed").notNull().default(false),
  portalTitle: text("portal_title").notNull(),
  timeZone: text("time_zone").notNull().default("Asia/Dhaka"),
  logoFileId: integer("logo_file_id").references(() => institutionLogoAssets.id),
  revision: integer("revision").notNull().default(1),
  updatedByUserId: integer("updated_by_user_id").references(() => portalUsers.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const institutionalDecisions = pgTable("institutional_decisions", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),
  category: text("category").notNull(), // blocking | operational
  title: text("title").notNull(),
  status: text("status").notNull().default("open"), // open | in_review | decided | deferred
  ownerName: text("owner_name"),
  currentAssumption: text("current_assumption"),
  evidence: text("evidence"),
  decisionText: text("decision_text"),
  effectiveTermId: integer("effective_term_id").references(() => academicTerms.id),
  affectedModules: text("affected_modules").array().notNull().default(sql`ARRAY[]::text[]`),
  decidedByUserId: integer("decided_by_user_id").references(() => portalUsers.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  sortOrder: integer("sort_order").notNull().default(100),
  revision: integer("revision").notNull().default(1),
  archivedByUserId: integer("archived_by_user_id").references(() => portalUsers.id),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdByUserId: integer("created_by_user_id").references(() => portalUsers.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedByUserId: integer("updated_by_user_id").references(() => portalUsers.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("institutional_decisions_code_uq").on(t.code),
  index("institutional_decisions_cat_status_idx").on(t.category, t.status, t.archivedAt),
  index("institutional_decisions_term_idx").on(t.effectiveTermId),
]);
