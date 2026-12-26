/**
 * AUTH-01A (#1) adversarial runtime scenarios inside a pinned SAFE-01 child
 * against the real Better Auth provider and real Server Actions / Route Handlers.
 *
 * Covers AC-03, AC-05, AC-06:
 *  - Active, expired, revoked, tampered, suspended, disabled-method, unverified-Google,
 *    and ended/future role-date sessions.
 *  - Local Better Auth OAuth gate (`validateUserInfo`), `safeReturnPath` hostile URLs.
 *  - Direct-call adversarial denial across EVERY guarded mutation Server Action (all 30
 *    "use server" modules) and EVERY protected HTTP Route Handler (all 17 internal routes),
 *    including wrong-role, wrong-department, and wrong-teacher ownership, asserting ZERO
 *    database row writes on every denied call.
 *  - D-02 public contact projection end-to-end: legacy v5 redacted, v6 GOV-01A allowlist,
 *    opt-out fingerprint invalidation, v6 immutability across v7 opt-out publish, and v8
 *    redacted (`includePublicContacts: false`).
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { as, loadApp, RedirectSignal, signedCookie } from "./auth-runtime";
import type * as DbModule from "../../../src/db";
import type * as SchemaModule from "../../../src/db/schema";
import type * as AuthModule from "../../../src/lib/auth";
import type * as ProviderModule from "../../../src/lib/auth/provider";
import type * as SignInModule from "../../../src/lib/auth/password-sign-in";
import type * as StoreModule from "../../../src/lib/auth/account-store";
import type * as PolicyModule from "../../../src/lib/auth/account-policy";
import type * as PublicRoutineModule from "../../../src/lib/public-routine";
import type * as PublicationReviewModule from "../../../src/lib/publication-review-actions";
import type * as PublicationDataModule from "../../../src/lib/publication-review-data";
import type * as ContactActionsModule from "../../../src/lib/routine-contacts-actions";
import type * as ContactStoreModule from "../../../src/lib/routine-contacts-store";
import type * as TeacherActionsModule from "../../../src/lib/teacher-actions";
import type * as TermArchiveModule from "../../../src/lib/term-archive";
import type * as TermContextModule from "../../../src/lib/term-context";

const { db } = loadApp<typeof DbModule>("src/db/index.ts");
const schema = loadApp<typeof SchemaModule>("src/db/schema.ts");
const auth = loadApp<typeof AuthModule>("src/lib/auth/index.ts");
const { auth: provider } = loadApp<typeof ProviderModule>("src/lib/auth/provider.ts");
const { attemptPasswordSignIn } = loadApp<typeof SignInModule>("src/lib/auth/password-sign-in.ts");
const store = loadApp<typeof StoreModule>("src/lib/auth/account-store.ts");
const { safeReturnPath } = loadApp<typeof PolicyModule>("src/lib/auth/account-policy.ts");
const publicRoutine = loadApp<typeof PublicRoutineModule>("src/lib/public-routine.ts");
const pubReviewActions = loadApp<typeof PublicationReviewModule>("src/lib/publication-review-actions.ts");
const pubReviewData = loadApp<typeof PublicationDataModule>("src/lib/publication-review-data.ts");
const contactActions = loadApp<typeof ContactActionsModule>("src/lib/routine-contacts-actions.ts");
const contactStore = loadApp<typeof ContactStoreModule>("src/lib/routine-contacts-store.ts");
const teacherActions = loadApp<typeof TeacherActionsModule>("src/lib/teacher-actions.ts");
const termArchive = loadApp<typeof TermArchiveModule>("src/lib/term-archive.ts");
const termContext = loadApp<typeof TermContextModule>("src/lib/term-context.ts");

const PASSWORD = "auth01a synthetic passphrase 9";
const lines: string[] = [];

/** Full-database row fingerprint across every public table (ignores sequences). */
let cachedDigestSql: string | null = null;
async function dbDigest(): Promise<string> {
  if (!cachedDigestSql) {
    const { rows: tables } = await db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`,
    );
    cachedDigestSql = tables
      .map(({ table_name }) => `select '${table_name}' as table_name, md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as digest from "${table_name}" t`)
      .join(" union all ");
  }
  const { rows } = await db.execute<{ table_name: string; digest: string }>(sql.raw(cachedDigestSql));
  return rows.map((r) => `${r.table_name}:${r.digest}`).join(",");
}

async function expectZeroWrites<T>(label: string, work: () => Promise<T>): Promise<T> {
  const before = await dbDigest();
  const res = await work();
  const after = await dbDigest();
  assert.equal(after, before, `${label}: database rows changed on a denied call!`);
  return res;
}

function form(fields: Record<string, string | number | boolean> = {}): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== false) fd.set(k, v === true ? "on" : String(v));
  return fd;
}

async function createUser(
  email: string,
  displayName: string,
  opts: {
    role?: string | null;
    departmentId?: number | null;
    teacherId?: number | null;
    status?: string;
    password?: boolean;
    google?: boolean;
    activeFrom?: Date;
    activeTo?: Date | null;
  } = {},
) {
  const [user] = await db.insert(schema.portalUsers).values({
    email,
    displayName,
    status: opts.status ?? "active",
    teacherId: opts.teacherId ?? null,
    passwordEnabled: opts.password ?? true,
    googleEnabled: opts.google ?? false,
  }).returning();
  if (opts.role !== null) {
    await db.insert(schema.roleAssignments).values({
      userId: user.id,
      role: opts.role ?? "read_only_viewer",
      departmentId: opts.departmentId ?? null,
      activeFrom: opts.activeFrom ?? new Date(Date.now() - 60_000),
      activeTo: opts.activeTo ?? null,
    });
  }
  if (opts.password !== false) {
    const hash = await (await provider.$context).password.hash(PASSWORD);
    await db.transaction((tx) => store.storePasswordHash(tx as never, user, hash, new Date()));
  }
  return user;
}

async function signInCookie(email: string): Promise<{ cookie: string; token: string }> {
  const outcome = await as(null, () => attemptPasswordSignIn(email, PASSWORD, new Headers({ "user-agent": "AUTH-01A" })));
  assert.equal(outcome.ok, true, `signIn failed for ${email}: ${JSON.stringify(outcome)}`);
  const authUserId = await store.authUserIdFor(db as never, email);
  const [session] = await db.select().from(schema.authSession)
    .where(eq(schema.authSession.userId, authUserId!))
    .orderBy(desc(schema.authSession.createdAt)).limit(1);
  return { cookie: signedCookie(session.token), token: session.token };
}

async function createDirectSession(
  email: string,
  opts: { emailVerified?: boolean; signInMethod?: "google" | "password"; expiresAt?: Date } = {},
): Promise<{ cookie: string; token: string; sessionId: string }> {
  let authUserId = await store.authUserIdFor(db as never, email);
  if (!authUserId) {
    authUserId = `au_${randomBytes(8).toString("hex")}`;
    await db.insert(schema.authUser).values({
      id: authUserId,
      name: email,
      email,
      emailVerified: opts.emailVerified ?? true,
    });
  } else if (opts.emailVerified !== undefined) {
    await db.update(schema.authUser).set({ emailVerified: opts.emailVerified }).where(eq(schema.authUser.id, authUserId));
  }
  const token = randomBytes(24).toString("base64url");
  const sessionId = `as_${randomBytes(8).toString("hex")}`;
  await db.insert(schema.authSession).values({
    id: sessionId,
    token,
    userId: authUserId,
    expiresAt: opts.expiresAt ?? new Date(Date.now() + 3_600_000),
    signInMethod: opts.signInMethod ?? "google",
  });
  return { cookie: signedCookie(token), token, sessionId };
}

function isDeniedResult(value: unknown, expectUnauth: boolean): boolean {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  if (obj.ok === false) {
    const outcome = obj.outcome as { kind?: string; reason?: string } | undefined;
    if (outcome?.kind === "permission") {
      return expectUnauth ? outcome.reason === "unauthenticated" : outcome.reason === "forbidden";
    }
    // A stale, invalid or conflicting answer means that the permission check let the person through (AUDIT-02 E6).
    if (outcome) return false;
    const msg = String(obj.message ?? obj.error ?? "");
    return expectUnauth
      ? /sign in|unauth/i.test(msg)
      : /permission|denied|forbidden|not allowed|only|own|role|access|cannot/i.test(msg);
  }
  if (typeof obj.error === "string" && /sign in|permission|denied|forbidden|access/i.test(obj.error)) return true;
  if (obj.kind === "sign-in" && expectUnauth) return true;
  if (obj.kind === "denied" && !expectUnauth) return true;
  return false;
}

async function assertDeniedAction(
  label: string,
  cookie: string | null,
  expectUnauth: boolean,
  invoke: () => Promise<unknown>,
) {
  await expectZeroWrites(label, async () => {
    try {
      const result = await as(cookie, invoke);
      assert.ok(
        isDeniedResult(result, expectUnauth),
        `${label}: expected ${expectUnauth ? "unauthenticated" : "forbidden"} denial, got ${JSON.stringify(result)}`,
      );
    } catch (error) {
      if (error instanceof RedirectSignal) {
        assert.ok(
          expectUnauth ? error.location.startsWith("/login") : error.location === "/forbidden",
          `${label}: unexpected redirect ${error.location}`,
        );
        return;
      }
      if (expectUnauth && error instanceof auth.AuthenticationError) return;
      if (!expectUnauth && error instanceof auth.AuthorizationError) return;
      throw new Error(`${label}: unexpected error ${(error as Error)?.name}: ${(error as Error)?.message}`);
    }
  });
}

async function seedWorld() {
  const [cse] = await db.insert(schema.departments).values({ code: "CSE", name: "Computer Science & Engineering" }).returning();
  const [eee] = await db.insert(schema.departments).values({ code: "EEE", name: "Electrical & Electronic Engineering" }).returning();

  const [teacherA] = await db.insert(schema.teachers).values({
    shortCode: "FSF", fullName: "Synthetic Coordinator", designation: "Lecturer",
    homeDepartmentId: cse.id, email: "fsf@example.invalid", phonePrivate: "01700-111111", status: "active",
  }).returning();
  const [teacherB] = await db.insert(schema.teachers).values({
    shortCode: "MHR", fullName: "Synthetic Teacher Two", designation: "Lecturer",
    homeDepartmentId: cse.id, email: "mhr@example.invalid", phonePrivate: "01700-222222", status: "active",
  }).returning();
  const [teacherUT] = await db.insert(schema.teachers).values({
    shortCode: "UT", fullName: "Upcoming Teacher", designation: "Official Contact, CSE", employmentType: null,
    homeDepartmentId: cse.id, email: null, phonePrivate: "01700-999999", status: "vacancy",
  }).returning();
  await db.insert(schema.teachers).values({
    shortCode: "UNSCH", fullName: "Unscheduled Directory Teacher", designation: "Lecturer",
    homeDepartmentId: cse.id, email: "unsch@example.invalid", phonePrivate: "01700-888888", status: "active",
  });
  await db.insert(schema.teachers).values({
    shortCode: "SI", fullName: "Unresolved teacher (SI)", designation: null, employmentType: null,
    homeDepartmentId: cse.id, email: null, phonePrivate: "01700-777777", status: "unresolved",
  });

  const [room] = await db.insert(schema.rooms).values({
    code: "NB-501", building: "New Building", roomType: "classroom", capabilities: ["theory"], capacity: 50, owningDepartmentId: cse.id,
  }).returning();

  const [term] = await db.insert(schema.academicTerms).values({
    name: "Synthetic Auth Term", academicYear: 2026, startDate: "2026-05-01", endDate: "2026-10-31", effectiveFrom: "2026-08-14", status: "active",
  }).returning();
  await db.insert(schema.academicPolicies).values({
    termId: term.id, theoryCreditHours: "3.0", sessionalCreditHours: "2.0",
    extraLoadThresholdCredits: "15.0", extraClassRate: "200.00", theoryAttendanceMarks: "10.0", sessionalAttendanceMarks: "5.0",
  });

  const [batchHsc] = await db.insert(schema.batches).values({ stream: "HSC", label: "22B", intake: "HSC 22B", studentCount: 30, sortOrder: 100 }).returning();
  const [batchDip] = await db.insert(schema.batches).values({ stream: "DIPLOMA", label: "23B", intake: "Diploma 23B", studentCount: 25, sortOrder: 90 }).returning();
  await db.insert(schema.batchTermPlacements).values([
    { batchId: batchHsc.id, termId: term.id, semester: 8, studentCount: 30 },
    { batchId: batchDip.id, termId: term.id, semester: 1, studentCount: 25 },
  ]);

  await db.insert(schema.classRepresentatives).values({
    termId: term.id, batchId: batchHsc.id, fullName: "Synthetic CR One", phone: "01800-111111", isActive: true, sortOrder: 1,
  });
  await db.insert(schema.classRepresentatives).values({
    termId: term.id, batchId: batchDip.id, fullName: null, phone: null, isActive: true, sortOrder: 2,
  });
  await db.insert(schema.departmentContacts).values({
    termId: term.id, fullName: "Synthetic Query Coord", designation: "Course Coordinator, CSE",
    phone: "01700-333333", email: "private-query@example.invalid", purpose: "routine_query", sortOrder: 1,
  });

  const [course] = await db.insert(schema.courses).values({
    code: "CSE-1101", title: "Structured Programming", credits: "3.0", courseType: "theory", owningDepartmentId: cse.id, semester: 8,
  }).returning();
  const [offering] = await db.insert(schema.courseOfferings).values({ courseId: course.id, batchId: batchHsc.id, termId: term.id, status: "open" }).returning();
  const [group] = await db.insert(schema.teachingGroups).values({ termId: term.id, courseId: course.id, deliveryMode: "fixed" }).returning();
  await db.insert(schema.teachingGroupOfferings).values({ teachingGroupId: group.id, offeringId: offering.id });
  await db.insert(schema.teachingRequirements).values({ teachingGroupId: group.id, expectedWeeklyMinutes: 60, requiredMeetingsPerWeek: 1, status: "approved" });

  const [pattern] = await db.insert(schema.periodPatterns).values({
    termId: term.id, name: "Standard", periods: [{ start: 540, end: 600 }, { start: 600, end: 660 }], breaks: [],
  }).returning();
  await db.insert(schema.dayPlans).values({ termId: term.id, stream: "HSC", batchId: null, dayOfWeek: 0, patternId: pattern.id });
  await db.insert(schema.permittedWindows).values({ termId: term.id, stream: "HSC", dayOfWeek: 0, startMinutes: 540, endMinutes: 660 });

  const [meeting] = await db.insert(schema.meetings).values({
    teachingGroupId: group.id, dayOfWeek: 0, startMinutes: 540, endMinutes: 600, effectiveFrom: "2026-08-14", status: "active",
  }).returning();
  await db.insert(schema.meetingTeachers).values([
    { meetingId: meeting.id, teacherId: teacherA.id, role: "instructor" },
    { meetingId: meeting.id, teacherId: teacherUT.id, role: "co_teacher" },
  ]);
  await db.insert(schema.meetingRooms).values({ meetingId: meeting.id, roomId: room.id, roomRole: "primary" });
  await db.insert(schema.workloadAllocations).values({
    teacherId: teacherA.id, termId: term.id, teachingGroupId: group.id, units: "3.00", allocationMethod: "sole",
  });

  // Private student row (must NEVER leak into public routine!)
  const [student] = await db.insert(schema.students).values({
    studentCode: "PRIV-STU-001", fullName: "Private Directory Student", phone: "01999-888777", homeDepartmentId: cse.id, status: "active",
  }).returning();
  await db.insert(schema.courseEnrollments).values({ termId: term.id, teachingGroupId: group.id, studentId: student.id, audienceType: "local", status: "enrolled" });

  // Users across roles (created before leave/task rows that reference portal_users)
  const admin = await createUser("admin@example.invalid", "Synthetic Admin", { role: "system_administrator" });
  const coord = await createUser("coord@example.invalid", "Synthetic Coordinator", { role: "routine_coordinator", departmentId: cse.id, teacherId: teacherA.id });
  const approver = await createUser("approver@example.invalid", "Synthetic Approver", { role: "department_approver", departmentId: cse.id });
  const teacherAUser = await createUser("teacher-a@example.invalid", "Teacher A", { role: "teacher", departmentId: cse.id, teacherId: teacherA.id });
  const teacherBUser = await createUser("teacher-b@example.invalid", "Teacher B", { role: "teacher", departmentId: cse.id, teacherId: teacherB.id });
  const eeeCoord = await createUser("eee-coord@example.invalid", "EEE Coordinator", { role: "routine_coordinator", departmentId: eee.id });
  const accounts = await createUser("accounts@example.invalid", "Accounts Officer", { role: "accounts_officer", departmentId: cse.id });
  const viewer = await createUser("viewer@example.invalid", "Read-Only Viewer", { role: "read_only_viewer" });
  const suspended = await createUser("suspended@example.invalid", "Suspended Admin", { role: "system_administrator", status: "suspended" });
  const invitedGoogle = await createUser("google-invite@example.invalid", "Invited Google User", { role: "read_only_viewer", status: "invited", password: false, google: true });
  const noGoogle = await createUser("no-google@example.invalid", "Password Only User", { role: "read_only_viewer", status: "active", password: true, google: false });

  const [attSession] = await db.insert(schema.attendanceSessions).values({
    teachingGroupId: group.id, termId: term.id, classDate: "2026-08-15", teacherId: teacherA.id, status: "draft",
  }).returning();
  const [extraClass] = await db.insert(schema.extraLoadClasses).values({
    termId: term.id, teacherId: teacherA.id, teachingGroupId: group.id, classDate: "2026-08-15",
    startMinutes: 540, endMinutes: 600, courseCodeSnapshot: "CSE-1101", courseTitleSnapshot: "Structured Programming", batchLabelSnapshot: "HSC-22B",
  }).returning();
  const [leaveType] = await db.insert(schema.leaveTypes).values({
    departmentId: cse.id, name: "Casual", halfDays: false, status: "active",
  }).returning();
  await db.insert(schema.leaveAllowances).values({ leaveTypeId: leaveType.id, year: 2026, days: "10.0", setByUserId: admin.id });
  const [leaveReq] = await db.insert(schema.leaveRequests).values({
    departmentId: cse.id, teacherId: teacherA.id, leaveTypeId: leaveType.id,
    firstDate: "2026-08-16", lastDate: "2026-08-16", days: "1.0", status: "pending", reason: "Private medical note",
    applicantUserId: teacherAUser.id, recordedByUserId: teacherAUser.id,
  }).returning();
  const [teacherATask] = await db.insert(schema.personalTasks).values({
    userId: teacherAUser.id, title: "Owner private task", priority: "normal",
  }).returning();
  const [claim] = await db.insert(schema.extraLoadClaims).values({
    termId: term.id, claimNumber: 1, sourceKind: "recorded", teacherId: teacherA.id,
    teacherNameSnapshot: teacherA.fullName, teacherCodeSnapshot: teacherA.shortCode,
    periodFrom: "2026-08-15", periodTo: "2026-08-15", workloadUnitsSnapshot: "18.00",
    classCount: 1, totalAmount: "200.00", policyVersionSummary: "v1 · ৳200",
    contentFingerprint: "b".repeat(64), status: "submitted", submittedByUserId: teacherAUser.id,
  }).returning();
  const [leaveAtt] = await db.insert(schema.leaveAttachments).values({
    requestId: leaveReq.id, fileName: "note.pdf", contentType: "application/pdf",
    byteSize: 8, sha256: "c".repeat(64), content: Buffer.from("%PDF-1.4"), uploadedByUserId: teacherAUser.id,
  }).returning();

  return {
    cse, eee, term, teacherA, teacherB, teacherUT, room, batchHsc, batchDip,
    course, group, meeting, attSession, extraClass, leaveType, leaveReq, leaveAtt, claim, teacherATask,
    admin, coord, approver, teacherAUser, teacherBUser, eeeCoord, accounts, viewer, suspended, invitedGoogle, noGoogle,
  };
}

async function runAll() {
  const w = await seedWorld();

  // -------------------------------------------------------------------------
  // 1. Session lifecycle & local Better Auth OAuth gate + safeReturnPath
  // -------------------------------------------------------------------------
  const adminSess = await signInCookie(w.admin.email);
  const coordSess = await signInCookie(w.coord.email);
  const approverSess = await signInCookie(w.approver.email);
  const teacherBSess = await signInCookie(w.teacherBUser.email);
  const eeeCoordSess = await signInCookie(w.eeeCoord.email);
  const accountsSess = await signInCookie(w.accounts.email);
  const viewerSess = await signInCookie(w.viewer.email);

  // Active password session resolves
  assert.equal((await as(adminSess.cookie, () => auth.getOptionalActor()))?.id, w.admin.id);

  // Expired session resolves null
  const expired = await createDirectSession(w.admin.email, { signInMethod: "password", expiresAt: new Date(Date.now() - 60_000) });
  assert.equal(await as(expired.cookie, () => auth.getOptionalActor()), null, "expired session must resolve null");

  // Revoked (deleted) session resolves null
  const revoked = await createDirectSession(w.admin.email, { signInMethod: "password" });
  await db.delete(schema.authSession).where(eq(schema.authSession.id, revoked.sessionId));
  assert.equal(await as(revoked.cookie, () => auth.getOptionalActor()), null, "revoked session must resolve null");

  // Unknown token & tampered signature resolve null
  assert.equal(await as(signedCookie("unknown-session-token-12345"), () => auth.getOptionalActor()), null);
  assert.equal(await as(`${adminSess.token}.badsignature`, () => auth.getOptionalActor()), null);

  // Suspended user with valid non-expired session resolves null
  const suspendedSess = await createDirectSession(w.suspended.email, { signInMethod: "password" });
  assert.equal(await as(suspendedSess.cookie, () => auth.getOptionalActor()), null, "suspended account session must resolve null");

  // Unverified Google session resolves null
  const unverifiedGoogle = await createDirectSession(w.invitedGoogle.email, { emailVerified: false, signInMethod: "google" });
  assert.equal(await as(unverifiedGoogle.cookie, () => auth.getOptionalActor()), null, "unverified Google session must resolve null");

  // Disabled Google method on Google session resolves null
  const disabledGoogleMethod = await createDirectSession(w.noGoogle.email, { emailVerified: true, signInMethod: "google" });
  assert.equal(await as(disabledGoogleMethod.cookie, () => auth.getOptionalActor()), null, "google session with googleEnabled=false must resolve null");

  // Verified Google session for invited account activates atomically once with one user.activate audit
  const verifiedGoogle = await createDirectSession(w.invitedGoogle.email, { emailVerified: true, signInMethod: "google" });
  const activatedActor = await as(verifiedGoogle.cookie, () => auth.getOptionalActor());
  assert.equal(activatedActor?.id, w.invitedGoogle.id);
  const activateAudits = await db.select().from(schema.auditEvents).where(and(eq(schema.auditEvents.action, "user.activate"), eq(schema.auditEvents.entityId, w.invitedGoogle.id)));
  assert.equal(activateAudits.length, 1);

  // Local Better Auth validateUserInfo gate
  const validate = provider.options.user?.validateUserInfo as (arg: {
    user: { email?: string; emailVerified?: boolean };
    source: { method: string; oauth?: { providerId: string; profile?: Record<string, unknown> } };
  }) => Promise<{ error?: string } | undefined>;
  assert.equal((await validate({ user: { email: w.invitedGoogle.email }, source: { method: "oauth", oauth: { providerId: "github" } } }))?.error, "provider_not_allowed");
  assert.equal((await validate({ user: { email: "stranger@example.invalid", emailVerified: true }, source: { method: "oauth", oauth: { providerId: "google", profile: { email_verified: true } } } }))?.error, "account_not_invited");
  assert.equal((await validate({ user: { email: w.suspended.email, emailVerified: true }, source: { method: "oauth", oauth: { providerId: "google", profile: { email_verified: true } } } }))?.error, "account_not_invited");
  assert.equal((await validate({ user: { email: w.noGoogle.email, emailVerified: true }, source: { method: "oauth", oauth: { providerId: "google", profile: { email_verified: true } } } }))?.error, "method_not_allowed");
  assert.equal(await validate({ user: { email: w.invitedGoogle.email, emailVerified: true }, source: { method: "oauth", oauth: { providerId: "google", profile: { email_verified: true } } } }), undefined);
  assert.equal((await validate({ user: { email: w.invitedGoogle.email }, source: { method: "oauth", oauth: { providerId: "google" } } }))?.error, "email_not_verified");

  // safeReturnPath hostile URL matrix
  for (const good of ["/routine", "/routine?stream=HSC&day=0", "/attendance"]) assert.equal(safeReturnPath(good), good);
  for (const bad of ["", "https://evil.example/x", "//evil.example/x", "/\\evil.example", "/\t/evil.example", "/\r\n/evil.example", "/a\u0000b", "javascript:alert(1)"]) {
    assert.equal(safeReturnPath(bad), "/", `hostile return path ${JSON.stringify(bad)} must downgrade to /`);
  }

  // Ended / future role assignment immediately drops capability
  const [tempUser] = await db.insert(schema.portalUsers).values({
    email: "role-dates@example.invalid", displayName: "Role Dates", status: "active", passwordEnabled: true, googleEnabled: false,
  }).returning();
  const [roleRow] = await db.insert(schema.roleAssignments).values({
    userId: tempUser.id, role: "manage_routine" in schema ? "routine_coordinator" : "routine_coordinator",
    departmentId: w.cse.id, activeFrom: new Date(Date.now() - 60_000), activeTo: null,
  }).returning();
  const tempSess = await createDirectSession(tempUser.email, { signInMethod: "password" });
  const beforeEnd = await as(tempSess.cookie, () => auth.getOptionalActor());
  assert.equal(auth.hasCapability(beforeEnd!, "manage_routine", w.cse.id), true);
  await db.update(schema.roleAssignments).set({ activeTo: new Date(Date.now() - 1_000) }).where(eq(schema.roleAssignments.id, roleRow.id));
  const afterEnd = await as(tempSess.cookie, () => auth.getOptionalActor());
  assert.equal(auth.hasCapability(afterEnd!, "manage_routine", w.cse.id), false);

  lines.push("Session lifecycle & OAuth gate: active, expired, revoked, tampered, suspended, unverified-Google, disabled-method, ended-role, validateUserInfo, and safeReturnPath all verified");

  // -------------------------------------------------------------------------
  // 2. Complete direct-call adversarial denial matrix (every guarded Server Action)
  // -------------------------------------------------------------------------
  const academic = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/academic-actions.ts");
  const actions = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/actions.ts");
  const account = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/auth/account-actions.ts");
  const adminAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/auth/admin-actions.ts");
  const batchAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/batch-actions.ts");
  const calAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/calendar-actions.ts");
  const certAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/certificate-actions.ts");
  const certBulk = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/certificate-bulk-actions.ts");
  const ccAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/class-change-actions.ts");
  const cgAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/class-group-actions.ts");
  const commAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/commitment-actions.ts");
  const courseAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/course-actions.ts");
  const decAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/decision-register-actions.ts");
  const dutyAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/duty-actions.ts");
  const elClaimAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/extra-load-claim-actions.ts");
  const instAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/institution-actions.ts");
  const leaveAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/leave-actions.ts");
  const offerAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/offering-actions.ts");
  const polAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/policy-actions.ts");
  const pubAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/publication-review-actions.ts");
  const rollAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/rollover-actions.ts");
  const roomAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/room-actions.ts");
  const roomMaint = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/room-maintenance-actions.ts");
  const suggestions = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/routine-suggestion-actions.ts");
  const routineCarry = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/routine-carry-actions.ts");
  const bulkRoutine = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/routine-bulk-actions.ts");
  const stuDir = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/student-directory.ts");
  const stuRoster = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/student-roster-actions.ts");
  const taskAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/task-actions.ts");
  const teachAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/teacher-actions.ts");
  const termAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/term-actions.ts");
  const gridAct = loadApp<Record<string, (...args: unknown[]) => Promise<unknown>>>("src/lib/time-grid-actions.ts");

  // Read real active-term write context so direct-call attacks pass term-context checks and hit the real role/ownership guards!
  const tc = await termContext.readTermContext();
  assert.equal(tc.state.kind, "one");
  const ctx = { activeTermId: tc.state.term.id, generation: tc.generation };
  const tform = (fields: Record<string, string | number | boolean> = {}) =>
    form({ ...fields, _activeTermId: ctx.activeTermId, _termGeneration: ctx.generation });

  // Every guarded mutation action + its wrong-role cookie (default viewer, or accounts/teacher where needed)
  const guardedMutations: Array<{ name: string; call: () => Promise<unknown>; wrongRoleCookie?: string; allowAntiEnumMissing?: boolean }> = [
    // academic-actions.ts
    { name: "updateAcademicPolicyAction", call: () => academic.updateAcademicPolicyAction(tform({ theoryCreditHours: "3" }), ctx) },
    { name: "createExtraLoadClassAction", call: () => academic.createExtraLoadClassAction(tform({ teacherId: w.teacherA.id, teachingGroupId: w.group.id, classDate: "2026-08-15", hours: "1" }), ctx) },
    { name: "deleteExtraLoadClassAction", call: () => academic.deleteExtraLoadClassAction(w.extraClass.id, ctx) },
    { name: "createManualTopSheetRowAction", call: () => academic.createManualTopSheetRowAction(tform({ teacherId: w.teacherA.id, totalClasses: "1", totalAmount: "200" }), ctx) },
    { name: "deleteManualTopSheetRowAction", call: () => academic.deleteManualTopSheetRowAction(1, ctx) },
    { name: "upsertStudentAction", call: () => academic.upsertStudentAction(tform({ teachingGroupId: w.group.id, studentCode: "DENY-1", fullName: "Deny" }), ctx) },
    { name: "importStudentCsvAction", call: () => academic.importStudentCsvAction(tform({ teachingGroupId: w.group.id, csv: "student_code,full_name\nDENY-2,Deny" }), ctx) },
    { name: "deactivateStudentAction", call: () => academic.deactivateStudentAction(1, w.group.id, ctx) },
    { name: "createAttendanceSessionAction", call: () => academic.createAttendanceSessionAction(tform({ teachingGroupId: w.group.id, sessionDate: "2026-08-15" }), ctx) },
    { name: "saveAttendanceAction", call: () => academic.saveAttendanceAction(w.attSession.id, [], 1, ctx) },
    { name: "deleteAttendanceSessionAction", call: () => academic.deleteAttendanceSessionAction(w.attSession.id, 1, ctx) },
    { name: "changeAttendanceSessionAction", call: () => academic.changeAttendanceSessionAction(w.attSession.id, { command: "submit", revision: 1 }, ctx) },
    { name: "changeAttendanceDetailsAction", call: () => academic.changeAttendanceDetailsAction(w.attSession.id, { revision: 1, reason: "test" }, ctx) },
    { name: "lockSubmittedAttendanceAction", call: () => academic.lockSubmittedAttendanceAction(w.group.id, [w.attSession.id], null, ctx) },
    // actions.ts
    { name: "createMeetingAction", call: () => actions.createMeetingAction(tform({ teachingGroupId: w.group.id, dayOfWeek: 0, startMinutes: 600, endMinutes: 660 }), ctx) },
    { name: "moveMeetingAction", call: () => actions.moveMeetingAction(w.meeting.id, 0, 600, 660, 1, ctx) },
    { name: "updateMeetingAction", call: () => actions.updateMeetingAction(w.meeting.id, { dayOfWeek: 0, startMinutes: 600, endMinutes: 660, teacherIds: [w.teacherA.id], roomIds: [w.room.id] }, 1, ctx) },
    { name: "deleteMeetingAction", call: () => actions.deleteMeetingAction(w.meeting.id, 1, ctx) },
    { name: "deleteExternalAction", call: () => actions.deleteExternalAction(1, ctx) },
    // auth/account-actions.ts (authenticated self-service)
    { name: "changeOwnPasswordAction", call: () => account.changeOwnPasswordAction(null, form({ currentPassword: "x", password: "y", confirm: "y" })), wrongRoleCookie: undefined },
    { name: "signOutOtherSessionsAction", call: () => account.signOutOtherSessionsAction(null), wrongRoleCookie: undefined },
    // auth/admin-actions.ts
    { name: "createAccountAction", call: () => adminAct.createAccountAction(null, form({ email: "x@example.invalid", displayName: "X", role: "read_only_viewer" })) },
    { name: "updateDetailsAction", call: () => adminAct.updateDetailsAction(null, form({ userId: w.viewer.id, displayName: "X", email: w.viewer.email })) },
    { name: "setMethodsAction", call: () => adminAct.setMethodsAction(null, form({ userId: w.viewer.id, password: true })) },
    { name: "issueLinkAction", call: () => adminAct.issueLinkAction(null, form({ userId: w.viewer.id, purpose: "reset" })) },
    { name: "revokeLinkAction", call: () => adminAct.revokeLinkAction(null, form({ userId: w.viewer.id })) },
    { name: "clearLockAction", call: () => adminAct.clearLockAction(null, form({ userId: w.viewer.id })) },
    { name: "signOutEverywhereAction", call: () => adminAct.signOutEverywhereAction(null, form({ userId: w.viewer.id })) },
    { name: "setStatusAction", call: () => adminAct.setStatusAction(null, form({ userId: w.viewer.id, status: "suspended" })) },
    { name: "grantRoleAction", call: () => adminAct.grantRoleAction(null, form({ userId: w.viewer.id, role: "teacher" })) },
    { name: "endRoleAction", call: () => adminAct.endRoleAction(null, form({ userId: w.viewer.id, assignmentId: 1 })) },
    // batch-actions.ts
    { name: "saveBatchAction", call: () => batchAct.saveBatchAction(null, tform({ intent: "create", stream: "HSC", label: "99B" })) },
    // calendar-actions.ts
    { name: "changeCalendarAction", call: () => calAct.changeCalendarAction(null, tform({ intent: "add", termId: w.term.id })) },
    { name: "previewCalendarCsvAction", call: () => calAct.previewCalendarCsvAction(tform({ termId: w.term.id })) },
    { name: "commitCalendarCsvAction", call: () => calAct.commitCalendarCsvAction({ termId: w.term.id, rows: [], duplicatePolicy: "skip" }) },
    { name: "copyCalendarAction", call: () => calAct.copyCalendarAction({ targetTermId: w.term.id, sourceTermId: w.term.id, selectedKeys: [] }) },
    // certificate-actions.ts
    { name: "uploadSignatureAction", call: () => certAct.uploadSignatureAction(form()) },
    { name: "importInstitutionLogoToCertificatesAction", call: () => certAct.importInstitutionLogoToCertificatesAction(w.cse.id) },
    { name: "setSignatureStatusAction", call: () => certAct.setSignatureStatusAction({ id: 1, status: "retired" }) },
    { name: "deleteSignatureAction", call: () => certAct.deleteSignatureAction({ id: 1, confirmed: true }) },
    { name: "createTemplateAction", call: () => certAct.createTemplateAction(form()) },
    { name: "editTemplateDetailsAction", call: () => certAct.editTemplateDetailsAction({ id: 1, name: "X", expectedUpdatedAt: new Date().toISOString() }) },
    { name: "setTemplateArchiveAction", call: () => certAct.setTemplateArchiveAction({ id: 1, expectedUpdatedAt: new Date().toISOString(), archive: true }) },
    { name: "deleteTemplateAction", call: () => certAct.deleteTemplateAction({ id: 1, confirmed: true }) },
    { name: "createDraftVersionAction", call: () => certAct.createDraftVersionAction({ templateId: 1 }) },
    { name: "saveDraftVersionAction", call: () => certAct.saveDraftVersionAction({ versionId: 1, layout: {}, expectedUpdatedAt: new Date().toISOString() }) },
    { name: "replaceDraftBackgroundAction", call: () => certAct.replaceDraftBackgroundAction(form()) },
    { name: "activateVersionAction", call: () => certAct.activateVersionAction({ versionId: 1, expectedUpdatedAt: new Date().toISOString() }) },
    { name: "discardDraftVersionAction", call: () => certAct.discardDraftVersionAction({ versionId: 1, confirmed: true }) },
    { name: "issueCertificateAction", call: () => certAct.issueCertificateAction({ templateId: 1, values: {} }) },
    { name: "recordReprintAction", call: () => certAct.recordReprintAction({ certificateId: 1 }) },
    { name: "voidCertificateAction", call: () => certAct.voidCertificateAction({ certificateId: 1, reason: "test" }) },
    // certificate-bulk-actions.ts
    { name: "inspectCertificateSpreadsheetAction", call: () => certBulk.inspectCertificateSpreadsheetAction(form()) },
    { name: "parseCertificateSpreadsheetAction", call: () => certBulk.parseCertificateSpreadsheetAction(form()) },
    { name: "previewBulkCertificatesAction", call: () => certBulk.previewBulkCertificatesAction({ templateId: 1, rows: [] }) },
    { name: "commitBulkCertificatesAction", call: () => certBulk.commitBulkCertificatesAction({ templateId: 1, rows: [] }) },
    { name: "recordBulkReprintAction", call: () => certBulk.recordBulkReprintAction({ runId: 1 }) },
    { name: "recordBulkZipDownloadAction", call: () => certBulk.recordBulkZipDownloadAction({ runId: 1 }) },
    { name: "voidBulkRunRemainingAction", call: () => certBulk.voidBulkRunRemainingAction({ runId: 1, reason: "test" }) },
    // class-change-actions.ts
    { name: "checkClassChangeAction", call: () => ccAct.checkClassChangeAction({ kind: "cancel", classDate: "2026-08-15", meetingId: w.meeting.id }) },
    { name: "recordClassChangeAction", call: () => ccAct.recordClassChangeAction({ kind: "cancel", classDate: "2026-08-15", meetingId: w.meeting.id, reason: "test" }, ctx) },
    { name: "withdrawClassChangeAction", call: () => ccAct.withdrawClassChangeAction(1, "test", ctx) },
    // class-group-actions.ts
    { name: "changeClassGroupAction", call: () => cgAct.changeClassGroupAction(null, tform({ intent: "create" })) },
    { name: "startClassGroupsAction", call: () => cgAct.startClassGroupsAction(tform()) },
    // commitment-actions.ts
    { name: "createExternalAction", call: () => commAct.createExternalAction(tform({ kind: "room_reservation", counterpartDepartment: "EEE" }), ctx) },
    { name: "editExternalAction", call: () => commAct.editExternalAction(1, tform(), ctx) },
    { name: "verifyExternalAction", call: () => commAct.verifyExternalAction(1, tform(), ctx) },
    { name: "returnExternalAction", call: () => commAct.returnExternalAction(1, tform(), ctx) },
    { name: "archiveExternalAction", call: () => commAct.archiveExternalAction(1, tform(), ctx) },
    { name: "reactivateExternalAction", call: () => commAct.reactivateExternalAction(1, tform(), ctx) },
    { name: "setExternalLinkAction", call: () => commAct.setExternalLinkAction(1, tform(), ctx) },
    // course-actions.ts
    { name: "saveCourseAction", call: () => courseAct.saveCourseAction(null, tform({ intent: "create", code: "CSE-9999", title: "X" })) },
    // duty-actions.ts
    { name: "createDutyAction", call: () => dutyAct.createDutyAction({ departmentId: w.cse.id, title: "X", teacherIds: [w.teacherA.id] }) },
    { name: "editDutyAction", call: () => dutyAct.editDutyAction({ id: 1, title: "X" }) },
    { name: "addAssigneesAction", call: () => dutyAct.addAssigneesAction(1, [w.teacherA.id]) },
    { name: "removeAssigneeAction", call: () => dutyAct.removeAssigneeAction(1, w.teacherA.id) },
    { name: "setDutyDoneAction", call: () => dutyAct.setDutyDoneAction(1, w.teacherA.id, true) },
    { name: "setDutyStatusAction", call: () => dutyAct.setDutyStatusAction(1, "closed") },
    // extra-load-claim-actions.ts
    { name: "submitRecordedClaimAction", call: () => elClaimAct.submitRecordedClaimAction({ teacherId: w.teacherA.id, classIds: [w.extraClass.id] }, ctx) },
    { name: "submitManualClaimAction", call: () => elClaimAct.submitManualClaimAction({ teacherId: w.teacherA.id, classCount: 1, amount: 200, reason: "test" }, ctx) },
    { name: "withdrawClaimAction", call: () => elClaimAct.withdrawClaimAction(w.claim.id, "test", ctx) },
    { name: "decideClaimAction", call: () => elClaimAct.decideClaimAction(1, { command: "approve" }, ctx) },
    { name: "createPaymentBatchAction", call: () => elClaimAct.createPaymentBatchAction({ claimIds: [1], title: "Batch" }) },
    { name: "updatePaymentBatchAction", call: () => elClaimAct.updatePaymentBatchAction({ batchId: 1, title: "Batch" }) },
    { name: "markPaymentBatchPaidAction", call: () => elClaimAct.markPaymentBatchPaidAction({ batchId: 1, paidDate: "2026-08-20" }) },
    { name: "cancelPaymentBatchAction", call: () => elClaimAct.cancelPaymentBatchAction({ batchId: 1, reason: "test" }) },
    // leave-actions.ts
    { name: "saveLeaveTypeAction", call: () => leaveAct.saveLeaveTypeAction({ departmentId: w.cse.id, name: "Medical", days: 10 }) },
    { name: "setLeaveTypeStatusAction", call: () => leaveAct.setLeaveTypeStatusAction(w.leaveType.id, "retired") },
    { name: "previewLeaveAction", call: () => leaveAct.previewLeaveAction({ teacherId: w.teacherA.id, leaveTypeId: w.leaveType.id, startDate: "2026-08-18", endDate: "2026-08-18" }) },
    {
      name: "addLeaveAttachmentsAction",
      call: () => {
        const fd = form({ requestId: w.leaveReq.id });
        fd.append("files", new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], "note.pdf", { type: "application/pdf" }));
        return leaveAct.addLeaveAttachmentsAction(fd);
      },
    },
    { name: "removeLeaveAttachmentAction", call: () => leaveAct.removeLeaveAttachmentAction(w.leaveAtt.id, w.leaveReq.updatedAt.toISOString()) },
    { name: "applyLeaveAction", call: () => leaveAct.applyLeaveAction({ teacherId: w.teacherA.id, leaveTypeId: w.leaveType.id, startDate: "2026-08-18", endDate: "2026-08-18", reason: "test" }) },
    { name: "decideLeaveAction", call: () => leaveAct.decideLeaveAction(w.leaveReq.id, "approve", "ok", new Date().toISOString()) },
    { name: "withdrawLeaveAction", call: () => leaveAct.withdrawLeaveAction(w.leaveReq.id, new Date().toISOString()) },
    { name: "cancelLeaveAction", call: () => leaveAct.cancelLeaveAction(w.leaveReq.id, "reason", new Date().toISOString()) },
    // offering-actions.ts
    { name: "changeOfferingsAction", call: () => offerAct.changeOfferingsAction(null, tform({ intent: "add" })) },
    // policy-actions.ts
    { name: "proposePolicyChangeAction", call: () => polAct.proposePolicyChangeAction(tform(), ctx) },
    { name: "previewPolicyChangeAction", call: () => polAct.previewPolicyChangeAction(tform(), ctx) },
    { name: "decidePolicyChangeAction", call: () => polAct.decidePolicyChangeAction(1, { command: "approve" }, ctx) },
    // institution-actions.ts
    { name: "updateInstitutionProfileAction", call: () => instAct.updateInstitutionProfileAction({ universityName: "Deny", departmentName: "Deny", departmentShortName: "Deny", programmeName: "Deny", portalTitle: "Deny", expectedRevision: 1 }) },
    { name: "uploadInstitutionLogoAction", call: () => instAct.uploadInstitutionLogoAction(form({ expectedRevision: "1" })) },
    { name: "removeInstitutionLogoAction", call: () => instAct.removeInstitutionLogoAction({ expectedRevision: 1 }) },
    // decision-register-actions.ts
    { name: "createDecisionAction", call: () => decAct.createDecisionAction({ code: "DENY-1", category: "blocking", title: "Deny decision" }) },
    { name: "updateDecisionAction", call: () => decAct.updateDecisionAction({ id: 1, expectedRevision: 1, category: "blocking", title: "Deny decision", status: "open" }) },
    { name: "setDecisionArchiveAction", call: () => decAct.setDecisionArchiveAction({ id: 1, archive: true, reason: "Deny", expectedRevision: 1 }) },
    // publication-review-actions.ts
    { name: "submitRoutineRequestAction", call: () => pubAct.submitRoutineRequestAction("Routine change summary", ctx) },
    { name: "decideRoutineRequestAction", call: () => pubAct.decideRoutineRequestAction(1, { command: "approve" }, ctx) },
    { name: "publishRoutineRequestAction", call: () => pubAct.publishRoutineRequestAction(1, { fingerprint: "a".repeat(64), expectedLatestVersionId: null }, ctx) },
    // routine-contacts-actions.ts
    { name: "saveRoutineContactsAction", call: () => contactActions.saveRoutineContactsAction({ representatives: [], contacts: [], fingerprint: "a".repeat(64) }, ctx) },
    // rollover-actions.ts
    { name: "prepareRolloverAction", call: () => rollAct.prepareRolloverAction(null, tform()) },
    // room-actions.ts & room-maintenance-actions.ts
    { name: "lifecycleRoomAction", call: () => roomAct.lifecycleRoomAction(null, tform({ roomId: w.room.id, action: "deactivate", reason: "x", revision: 1 })) },
    { name: "saveRoomAction", call: () => roomAct.saveRoomAction(null, tform({ code: "NB-999" })) },
    { name: "saveMaintenanceAction", call: () => roomMaint.saveMaintenanceAction(null, tform({ roomId: w.room.id })) },
    // routine-bulk-actions.ts
    { name: "copyRoutinePatternAction", call: () => bulkRoutine.copyRoutinePatternAction({ stream: "HSC", sourceDay: 0, targetDay: 1, mode: "period_position", selections: [] }, ctx) },
    { name: "bulkMoveMeetingsAction", call: () => bulkRoutine.bulkMoveMeetingsAction({ items: [], targetDay: 1, shiftSlots: 0 }, ctx) },
    { name: "undoCopiedMeetingsAction", call: () => bulkRoutine.undoCopiedMeetingsAction({ items: [] }, ctx) },
    // routine-carry-actions.ts
    { name: "carryClassTimesAction", call: () => routineCarry.carryClassTimesAction({ sourceTermId: 1, fingerprint: "x", reason: "Deny", classIds: [1] }, ctx) },
    { name: "undoCarryAction", call: () => routineCarry.undoCarryAction(1, ctx) },
    // routine-suggestion-actions.ts
    { name: "placeSuggestionsAction", call: () => suggestions.placeSuggestionsAction({ fingerprint: "x", reason: "Deny", keys: ["1-0"] }, ctx) },
    { name: "undoSuggestionsAction", call: () => suggestions.undoSuggestionsAction(1, ctx) },
    // student-directory.ts & student-roster-actions.ts
    { name: "changeStudent", call: () => stuDir.changeStudent(form({ operation: "create", studentCode: "DENY", fullName: "Deny" })) },
    { name: "addRosterStudent", call: () => stuRoster.addRosterStudent(tform({ teachingGroupId: w.group.id, studentCode: "DENY", fullName: "Deny" }), ctx) },
    { name: "changeRosterEnrollment", call: () => stuRoster.changeRosterEnrollment(tform({ teachingGroupId: w.group.id, studentId: 1, operation: "remove" }), ctx) },
    { name: "reviewStudentCsv", call: () => stuRoster.reviewStudentCsv(tform({ mode: "roster", teachingGroupId: w.group.id })) },
    { name: "reviewBatchEnrollment", call: () => stuRoster.reviewBatchEnrollment(tform({ teachingGroupId: w.group.id, batchId: w.batchHsc.id, audienceType: "local", operation: "preview" })) },
    // task-actions.ts (own-user tasks: test anonymous/expired/revoked/suspended + wrong user anti-enumeration missing on existing task)
    { name: "saveTaskAction", call: () => taskAct.saveTaskAction({ title: "Deny" }), wrongRoleCookie: undefined },
    { name: "setTaskDoneAction", call: () => taskAct.setTaskDoneAction(w.teacherATask.id, true), wrongRoleCookie: teacherBSess.cookie, allowAntiEnumMissing: true },
    { name: "setChecklistItemAction", call: () => taskAct.setChecklistItemAction(w.teacherATask.id, 0, true), wrongRoleCookie: teacherBSess.cookie, allowAntiEnumMissing: true },
    { name: "deleteTaskAction", call: () => taskAct.deleteTaskAction(w.teacherATask.id, false), wrongRoleCookie: teacherBSess.cookie, allowAntiEnumMissing: true },
    // teacher-actions.ts
    { name: "saveTeacherAction", call: () => teachAct.saveTeacherAction(null, tform({ shortCode: "DENY", fullName: "Deny" })) },
    { name: "setTeacherStatusAction", call: () => teachAct.setTeacherStatusAction(null, tform({ teacherId: w.teacherA.id, action: "set_on_leave" })) },
    { name: "deleteTeacherAction", call: () => teachAct.deleteTeacherAction(null, tform({ teacherId: w.teacherA.id })) },
    // term-actions.ts
    { name: "createTermAction", call: () => termAct.createTermAction(null, tform({ name: "Fall 2026" })) },
    { name: "editTermAction", call: () => termAct.editTermAction(null, tform({ termId: w.term.id, name: "X" })) },
    { name: "saveStartingPolicyAction", call: () => termAct.saveStartingPolicyAction(null, tform({ termId: w.term.id })) },
    { name: "activateTermAction", call: () => termAct.activateTermAction(null, tform({ termId: w.term.id })) },
    // time-grid-actions.ts
    { name: "savePatternAction", call: () => gridAct.savePatternAction({ name: "X", periods: [{ start: 540, end: 600 }], breaks: [] }, ctx) },
    { name: "deletePatternAction", call: () => gridAct.deletePatternAction(1, new Date().toISOString(), ctx) },
    { name: "setDayPlanAction", call: () => gridAct.setDayPlanAction({ stream: "HSC", dayOfWeek: 0, patternId: null }, ctx) },
    { name: "removeExceptionAction", call: () => gridAct.removeExceptionAction(1, new Date().toISOString(), ctx) },
    { name: "copyGridFromTermAction", call: () => gridAct.copyGridFromTermAction(w.term.id, 1, ctx) },
  ];

  // Run every single mutation under anonymous + expired + revoked + suspended + wrong-role,
  // collecting any unexpected outcomes so one run audits all 135+ mutations completely.
  const matrixFailures: string[] = [];
  const assertDeniedNoDigest = async (
    label: string,
    cookie: string | null,
    expectUnauth: boolean,
    invoke: () => Promise<unknown>,
    allowAntiEnumMissing = false,
  ) => {
    try {
      if (allowAntiEnumMissing && !expectUnauth) {
        const res = await as(cookie, invoke) as { ok?: boolean; outcome?: { kind?: string; reason?: string } } | null;
        assert.ok(
          res?.ok === false && (isDeniedResult(res, false) || (res.outcome?.kind === "stale" && res.outcome?.reason === "missing")),
          `${label}: expected forbidden or anti-enumeration missing, got ${JSON.stringify(res)}`,
        );
        return;
      }
      const result = await as(cookie, invoke);
      assert.ok(
        isDeniedResult(result, expectUnauth),
        `${label}: expected ${expectUnauth ? "unauthenticated" : "forbidden"} denial, got ${JSON.stringify(result)}`,
      );
    } catch (error) {
      if (error instanceof RedirectSignal) {
        assert.ok(
          expectUnauth ? error.location.startsWith("/login") : error.location === "/forbidden",
          `${label}: unexpected redirect ${error.location}`,
        );
        return;
      }
      if (expectUnauth && error instanceof auth.AuthenticationError) return;
      if (!expectUnauth && error instanceof auth.AuthorizationError) return;
      matrixFailures.push(`${label}: ${(error as Error)?.message ?? String(error)}`.slice(0, 160));
    }
  };
  let matrixDigest = await dbDigest();
  for (const item of guardedMutations) {
    await assertDeniedNoDigest(`${item.name}[anon]`, null, true, item.call);
    await assertDeniedNoDigest(`${item.name}[expired]`, expired.cookie, true, item.call);
    await assertDeniedNoDigest(`${item.name}[revoked]`, revoked.cookie, true, item.call);
    await assertDeniedNoDigest(`${item.name}[suspended]`, suspendedSess.cookie, true, item.call);
    if ("wrongRoleCookie" in item) {
      if (item.wrongRoleCookie) await assertDeniedNoDigest(`${item.name}[wrong-owner]`, item.wrongRoleCookie, false, item.call, item.allowAntiEnumMissing);
    } else {
      await assertDeniedNoDigest(`${item.name}[viewer]`, viewerSess.cookie, false, item.call);
    }
    const after = await dbDigest();
    if (after !== matrixDigest) {
      matrixFailures.push(`${item.name}: database rows changed on a denied call!`);
      matrixDigest = after;
    }
  }
  if (matrixFailures.length) {
    throw new Error(`Matrix failures (${matrixFailures.length}):\n${matrixFailures.join("\n")}`);
  }

  // Wrong-department & wrong-teacher ownership & cross-capability checks
  await assertDeniedAction("moveMeeting[eee-coord-wrong-dept]", eeeCoordSess.cookie, false, () => actions.moveMeetingAction(w.meeting.id, 0, 600, 660, 1, ctx));
  await assertDeniedAction("submitRoutine[accounts-officer]", accountsSess.cookie, false, () => pubAct.submitRoutineRequestAction("Accounts cannot submit", ctx));
  await assertDeniedAction("createPaymentBatch[coord]", coordSess.cookie, false, () => elClaimAct.createPaymentBatchAction({ claimIds: [1], title: "Coord cannot batch" }));
  await assertDeniedAction("saveAttendance[teacher-b-wrong-group]", teacherBSess.cookie, false, () => academic.saveAttendanceAction(w.attSession.id, [], 1, ctx));
  await assertDeniedAction("deleteExtraLoad[teacher-b-wrong-teacher]", teacherBSess.cookie, false, () => academic.deleteExtraLoadClassAction(w.extraClass.id, ctx));
  await assertDeniedAction("prepareBulkZipDownload[anon]", null, true, () => certBulk.prepareBulkZipDownloadAction({ runId: 1 }));
  await assertDeniedAction("prepareBulkZipDownload[viewer]", viewerSess.cookie, false, () => certBulk.prepareBulkZipDownloadAction({ runId: 1 }));
  await assertDeniedAction("applyLeave[teacher-b-for-teacher-a]", teacherBSess.cookie, false, () => leaveAct.applyLeaveAction({ teacherId: w.teacherA.id, leaveTypeId: w.leaveType.id, startDate: "2026-08-18", endDate: "2026-08-18", reason: "not mine" }));

  lines.push(`Server Action denial matrix: ${guardedMutations.length} guarded mutations × (anon, expired, revoked, suspended, wrong-role/owner) + 6 wrong-dept/teacher/cross-role probes all denied with 0 DB row writes`);

  // -------------------------------------------------------------------------
  // 3. Direct-call denial across ALL 17 protected HTTP Route Handlers
  // -------------------------------------------------------------------------
  const baseUrl = process.env.BETTER_AUTH_URL!;
  const protectedRoutes: Array<{
    name: string;
    path: string;
    method?: "GET" | "POST";
    url: string;
    params?: Record<string, string>;
    viewerStatuses?: number[];
  }> = [
    { name: "attendance/ledger/export", path: "src/app/(portal)/attendance/ledger/export/route.ts", url: `${baseUrl}/attendance/ledger/export?term=${w.term.id}&group=${w.group.id}`, viewerStatuses: [403, 404] },
    { name: "attendance/roster/export", path: "src/app/(portal)/attendance/roster/export/route.ts", url: `${baseUrl}/attendance/roster/export?term=${w.term.id}&group=${w.group.id}&generation=${ctx.generation}&format=csv`, viewerStatuses: [403] },
    { name: "certificates/bulk/sample", path: "src/app/(portal)/certificates/bulk/sample/route.ts", url: `${baseUrl}/certificates/bulk/sample?templateId=1&format=csv`, viewerStatuses: [403] },
    { name: "certificates/bulk/[runId]/export", path: "src/app/(portal)/certificates/bulk/[runId]/export/route.ts", method: "POST", url: `${baseUrl}/certificates/bulk/1/export`, params: { runId: "1" }, viewerStatuses: [403] },
    { name: "certificates/files/[fileId]", path: "src/app/(portal)/certificates/files/[fileId]/route.ts", url: `${baseUrl}/certificates/files/1`, params: { fileId: "1" }, viewerStatuses: [403, 404] },
    { name: "certificates/register/export", path: "src/app/(portal)/certificates/register/export/route.ts", method: "POST", url: `${baseUrl}/certificates/register/export`, viewerStatuses: [403] },
    { name: "extra-load/batches/[id]/export", path: "src/app/(portal)/extra-load/batches/[id]/export/route.ts", method: "POST", url: `${baseUrl}/extra-load/batches/1/export`, params: { id: "1" }, viewerStatuses: [403] },
    { name: "extra-load/export", path: "src/app/(portal)/extra-load/export/route.ts", method: "POST", url: `${baseUrl}/extra-load/export`, viewerStatuses: [403] },
    { name: "leave/balances/export", path: "src/app/(portal)/leave/balances/export/route.ts", url: `${baseUrl}/leave/balances/export` },
    { name: "leave/[id]/attachments/[attachmentId]", path: "src/app/(portal)/leave/[id]/attachments/[attachmentId]/route.ts", url: `${baseUrl}/leave/${w.leaveReq.id}/attachments/${w.leaveAtt.id}`, params: { id: String(w.leaveReq.id), attachmentId: String(w.leaveAtt.id) }, viewerStatuses: [403, 404] },
    { name: "routine/changes/notice/export", path: "src/app/(portal)/routine/changes/notice/export/route.ts", url: `${baseUrl}/routine/changes/notice/export` },
    { name: "routine/export", path: "src/app/(portal)/routine/export/route.ts", url: `${baseUrl}/routine/export` },
    { name: "students/import-sample", path: "src/app/(portal)/students/import-sample/route.ts", url: `${baseUrl}/students/import-sample`, viewerStatuses: [403] },
    { name: "terms/[id]/calendar/expected/export", path: "src/app/(portal)/terms/[id]/calendar/expected/export/route.ts", url: `${baseUrl}/terms/${w.term.id}/calendar/expected/export`, params: { id: String(w.term.id) } },
    { name: "terms/[id]/calendar/export", path: "src/app/(portal)/terms/[id]/calendar/export/route.ts", url: `${baseUrl}/terms/${w.term.id}/calendar/export`, params: { id: String(w.term.id) } },
    { name: "terms/[id]/calendar/import/sample", path: "src/app/(portal)/terms/[id]/calendar/import/sample/route.ts", url: `${baseUrl}/terms/${w.term.id}/calendar/import/sample`, params: { id: String(w.term.id) }, viewerStatuses: [403] },
    { name: "terms/[id]/publications/[versionId]/export", path: "src/app/(portal)/terms/[id]/publications/[versionId]/export/route.ts", url: `${baseUrl}/terms/${w.term.id}/publications/1/export`, params: { id: String(w.term.id), versionId: "1" } },
  ];

  const routeFailures: string[] = [];
  for (const r of protectedRoutes) {
    const mod = loadApp<Record<string, (req: Request, ctx?: { params: Promise<Record<string, string>> }) => Promise<Response>>>(r.path);
    const handler = mod[r.method ?? "GET"];
    assert.equal(typeof handler, "function", `missing ${r.method ?? "GET"} handler in ${r.path}`);
    const makeReq = () => new Request(r.url, {
      method: r.method ?? "GET",
      headers: { origin: baseUrl, host: new URL(baseUrl).host },
    });
    const ctx = r.params ? { params: Promise.resolve(r.params) } : undefined;
    for (const [label, cookie] of [["anon", null], ["expired", expired.cookie], ["revoked", revoked.cookie], ["suspended", suspendedSess.cookie]] as const) {
      try {
        await expectZeroWrites(`route:${r.name}[${label}]`, async () => {
          const res = await as(cookie, () => handler(makeReq(), ctx));
          assert.equal(res.status, 401, `route ${r.name}[${label}] expected 401, got ${res.status}`);
        });
      } catch (e) { routeFailures.push((e as Error).message.slice(0, 160)); }
    }
    if (r.viewerStatuses) {
      try {
        await expectZeroWrites(`route:${r.name}[viewer]`, async () => {
          const res = await as(viewerSess.cookie, () => handler(makeReq(), ctx));
          assert.ok(r.viewerStatuses!.includes(res.status), `route ${r.name}[viewer] expected ${r.viewerStatuses!.join("/")}, got ${res.status}`);
        });
      } catch (e) { routeFailures.push((e as Error).message.slice(0, 160)); }
    }
  }
  if (routeFailures.length) throw new Error(`Route failures (${routeFailures.length}):\n${routeFailures.join("\n")}`);
  lines.push(`HTTP route handler matrix: all ${protectedRoutes.length} protected routes returned 401 for anon/expired/revoked/suspended and 403 for unauthorized roles with 0 DB row writes`);

  // -------------------------------------------------------------------------
  // 4. D-02 Public Contacts, Legacy v5 Redaction & Opt-Out Immutability
  // -------------------------------------------------------------------------
  // Insert a legacy v5 published snapshot containing private phones/emails & verify it stays redacted!
  const legacyV5 = {
    schemaVersion: 5,
    generatedAt: "2026-08-14T09:00:00.000Z",
    term: { id: w.term.id, name: w.term.name, academicYear: 2026, effectiveFrom: "2026-08-14" },
    versionNumber: 1,
    meetings: [],
    batches: [{ id: w.batchHsc.id, stream: "HSC", label: "22B", semester: 8, studentCount: 30, sortOrder: 100 }],
    breaks: [],
    externalCommitments: [],
    issues: [],
    timeGrid: { patterns: [{ id: 1, name: "Standard", periods: [{ start: 540, end: 600 }], breaks: [], updatedAt: null }], dayPlans: [{ id: 1, stream: "HSC", batchId: null, dayOfWeek: 0, patternId: 1, reason: null, updatedAt: null }] },
    metadata: {
      teachers: [{ shortCode: "FSF", fullName: "Synthetic Coordinator", designation: "Lecturer", departmentCode: "CSE", phone: "01700-111111", email: "fsf@example.invalid", status: "active" }],
      courses: [],
      classRepresentatives: [{ stream: "HSC", batchLabel: "22B", fullName: "Synthetic CR One", phone: "01800-111111", sortOrder: 1 }],
      queryContacts: [{ fullName: "Synthetic Query Coord", designation: "Course Coordinator, CSE", phone: "01700-333333", email: "private-query@example.invalid", sortOrder: 1 }],
      sourceReconciliations: [{ detail: "internal", status: "open", sourceLabel: "src" }],
    },
  };
  const [v1Row] = await db.insert(schema.scheduleVersions).values({
    termId: w.term.id, versionNumber: 1, state: "published", effectiveFrom: "2026-08-14",
    publishedAt: new Date("2026-08-14T09:00:00Z"), publishedBy: "Legacy", changeSummary: "Legacy v5", snapshot: legacyV5,
  }).returning();

  publicRoutine.clearPublicRoutineCache();
  const pubV1 = await publicRoutine.getPublicRoutineData();
  assert.ok(pubV1);
  assert.equal(Object.isFrozen(pubV1), true, "cached public routine object is frozen");
  assert.deepEqual(publicRoutine.publicRoutineCacheStats(), { hits: 0, misses: 1, size: 1 }, "v1 cold miss");
  const pubV1Hit = await publicRoutine.getPublicRoutineData();
  assert.equal(pubV1Hit, pubV1, "repeated v1 read serves frozen cached snapshot");
  assert.deepEqual(publicRoutine.publicRoutineCacheStats(), { hits: 1, misses: 1, size: 1 }, "v1 warm cache hit");
  assert.equal(pubV1.metadata.contactsRedacted, true, "legacy v5 must stay redacted");
  assert.equal(pubV1.metadata.teachers[0].phone, null);
  assert.equal(pubV1.metadata.teachers[0].email, null);
  assert.equal(pubV1.metadata.classRepresentatives[0].phone, null);
  assert.equal(pubV1.metadata.queryContacts[0].phone, "");
  assert.equal(pubV1.metadata.queryContacts[0].email, null);
  assert.deepEqual(pubV1.metadata.sourceReconciliations, []);

  // Publish v2 (schemaVersion 6, D-02 enabled) through GOV-01A two-person flow
  const sub1 = await as(coordSess.cookie, () => pubReviewActions.submitRoutineRequestAction("Initial D-02 publication", ctx, { includePublicContacts: true }));
  assert.equal(sub1.ok, true, JSON.stringify(sub1));
  const rev1 = await as(approverSess.cookie, () => pubReviewData.getPublicationReview());
  assert.ok(rev1.open && rev1.open.includePublicContacts === true);
  assert.equal(rev1.draft?.publicContactsSummary.teacherCount, 1); // FSF only (UT excluded as vacancy, UNSCH excluded, SI excluded)
  assert.deepEqual(rev1.draft?.publicContactsSummary.vacancyCodes, ["UT"]);
  const app1 = await as(approverSess.cookie, () => pubReviewActions.decideRoutineRequestAction(rev1.open!.id, { command: "approve", note: "Verified D-02", fingerprint: rev1.open!.fingerprint }, ctx));
  assert.equal(app1.ok, true, JSON.stringify(app1));
  const pubRes1 = await as(coordSess.cookie, () => pubReviewActions.publishRoutineRequestAction(rev1.open!.id, { fingerprint: rev1.open!.fingerprint, expectedLatestVersionId: v1Row.id }, ctx));
  assert.equal(pubRes1.ok, true, JSON.stringify(pubRes1));

  const pubV2 = await publicRoutine.getPublicRoutineData();
  assert.ok(pubV2);
  assert.equal(pubV2.source.versionNumber, 2);
  assert.deepEqual(publicRoutine.publicRoutineCacheStats(), { hits: 1, misses: 2, size: 2 }, "publishing v2 immediately misses cache");
  assert.equal(await publicRoutine.getPublicRoutineData(), pubV2, "repeated v2 read hits cache");
  assert.deepEqual(publicRoutine.publicRoutineCacheStats(), { hits: 2, misses: 2, size: 2 }, "v2 warm cache hit");
  assert.equal(pubV2.metadata.contactsRedacted, false);
  assert.deepEqual(pubV2.metadata.teachers.map((t) => t.shortCode), ["FSF"]);
  assert.equal(pubV2.metadata.teachers[0].phone, "01700-111111");
  assert.equal(pubV2.metadata.teachers[0].email, "fsf@example.invalid");
  assert.deepEqual(pubV2.metadata.vacancyCodes, ["UT"]);
  assert.equal(pubV2.metadata.classRepresentatives.find((r) => r.batchLabel === "22B")?.phone, "01800-111111");
  assert.equal(pubV2.metadata.classRepresentatives.find((r) => r.batchLabel === "23B")?.fullName, null);
  assert.equal(pubV2.metadata.queryContacts[0].phone, "01700-333333");
  assert.equal(pubV2.metadata.queryContacts[0].email, null, "query contact email must never appear in public projection");
  assert.equal(JSON.stringify(pubV2).includes("PRIV-STU-001"), false, "student directory must never leak");
  assert.equal(JSON.stringify(pubV2).includes("UNSCH"), false, "unscheduled teachers must never leak");
  assert.equal(JSON.stringify(pubV2).includes("01700-999999"), false, "UT placeholder phone must never leak");

  // Submit another request, then opt out contacts -> verify fingerprint invalidates request AND v2 stays unchanged!
  const [v2Row] = await db.select().from(schema.scheduleVersions).where(and(eq(schema.scheduleVersions.termId, w.term.id), eq(schema.scheduleVersions.versionNumber, 2)));
  const subBeforeOptOut = await as(coordSess.cookie, () => pubReviewActions.submitRoutineRequestAction("Draft before opt-out", ctx, { includePublicContacts: true }));
  assert.equal(subBeforeOptOut.ok, true);

  // Opt out FSF phone + email, CR phone, and query contact phone
  const freshTeacher = (await db.select().from(schema.teachers).where(eq(schema.teachers.id, w.teacherA.id)))[0];
  const optTeacher = await as(coordSess.cookie, () => teacherActions.saveTeacherAction(null, tform({
    teacherId: w.teacherA.id,
    expectedUpdatedAt: freshTeacher.updatedAt.toISOString(),
    shortCode: freshTeacher.shortCode,
    fullName: freshTeacher.fullName,
    designation: freshTeacher.designation ?? "",
    employmentType: freshTeacher.employmentType ?? "full_time",
    homeDepartmentId: freshTeacher.homeDepartmentId ?? w.cse.id,
    email: freshTeacher.email ?? "",
    phonePrivate: freshTeacher.phonePrivate ?? "",
    publicContactFields: "1",
    // publishPhone and publishEmail omitted => opted out (false)
  })));
  assert.equal(optTeacher.ok, true, JSON.stringify(optTeacher));
  const optContacts = await as(coordSess.cookie, async () => {
    const { rows, fingerprint } = await contactStore.getRoutineContactsPage();
    const hidden = <T extends { publishPhone: boolean }>(row: T) => ({ ...row, publishPhone: false });
    return contactActions.saveRoutineContactsAction({ representatives: rows.representatives.map(hidden), contacts: rows.contacts.map(hidden), fingerprint }, ctx);
  });
  assert.equal(optContacts.ok, true, JSON.stringify(optContacts));

  // Existing published v2 is UNCHANGED!
  const pubV2AfterOptOut = await publicRoutine.getPublicRoutineData();
  assert.equal(pubV2AfterOptOut?.metadata.teachers[0].phone, "01700-111111", "v2 must remain immutable after opt-out");
  assert.equal(pubV2AfterOptOut?.metadata.classRepresentatives[0].phone, "01800-111111");

  // FIX-02 D-5: Draft publicationMetadata hides opted-out teacher phone/email to match the published routine, while v2 archive stays intact.
  const draftAfterOptOut = await as(coordSess.cookie, () => pubReviewData.getPublicationReview());
  const draftFsf = draftAfterOptOut.data.publicationMetadata.teachers.find((t) => t.shortCode === "FSF");
  assert.equal(draftFsf?.phone, null, "draft official routine hides opted-out teacher mobile");
  assert.equal(draftFsf?.email, null, "draft official routine hides opted-out teacher email");
  assert.equal(draftAfterOptOut.defaultIncludePublicContacts, true, "open opted-in request keeps checkbox default true");

  // Open request before opt-out is now invalidated (`changed === true`)
  const revInvalidated = await as(approverSess.cookie, () => pubReviewData.getPublicationReview());
  assert.equal(revInvalidated.open?.changed, true, "opt-out must invalidate open approval request fingerprint");

  // Re-submit, approve, and publish v3 -> opted-out contacts are now hidden in v3, while v2 archive stays intact!
  const sub2 = await as(coordSess.cookie, () => pubReviewActions.submitRoutineRequestAction("Publish v3 with opt-outs", ctx, { includePublicContacts: true }));
  assert.equal(sub2.ok, true);
  const rev2 = await as(approverSess.cookie, () => pubReviewData.getPublicationReview());
  const app2 = await as(approverSess.cookie, () => pubReviewActions.decideRoutineRequestAction(rev2.open!.id, { command: "approve", note: "Approved opt-outs", fingerprint: rev2.open!.fingerprint }, ctx));
  assert.equal(app2.ok, true);
  const pubRes2 = await as(coordSess.cookie, () => pubReviewActions.publishRoutineRequestAction(rev2.open!.id, { fingerprint: rev2.open!.fingerprint, expectedLatestVersionId: v2Row.id }, ctx));
  assert.equal(pubRes2.ok, true);

  const pubV3 = await publicRoutine.getPublicRoutineData();
  assert.equal(pubV3?.source.versionNumber, 3);
  assert.equal(pubV3?.metadata.teachers[0].phone, null);
  assert.equal(pubV3?.metadata.teachers[0].email, null);
  assert.equal(pubV3?.metadata.classRepresentatives[0].phone, null);
  assert.equal(pubV3?.metadata.queryContacts[0].phone, "");

  // Historical archive of v2 still preserves v2's frozen contacts
  const archivedV2 = await as(viewerSess.cookie, () => termArchive.getTermPublication(w.term.id, v2Row.id));
  assert.equal(archivedV2?.metadata.teachers[0].phone, "01700-111111", "archived v2 preserves its frozen contacts");

  // Publish v4 with includePublicContacts: false -> contactsRedacted = true
  const [v3Row] = await db.select().from(schema.scheduleVersions).where(and(eq(schema.scheduleVersions.termId, w.term.id), eq(schema.scheduleVersions.versionNumber, 3)));
  const sub3 = await as(coordSess.cookie, () => pubReviewActions.submitRoutineRequestAction("Publish redacted v4", ctx, { includePublicContacts: false }));
  assert.equal(sub3.ok, true);
  const rev3 = await as(approverSess.cookie, () => pubReviewData.getPublicationReview());
  assert.equal(rev3.open?.includePublicContacts, false);
  const app3 = await as(approverSess.cookie, () => pubReviewActions.decideRoutineRequestAction(rev3.open!.id, { command: "approve", note: "Redacted ok", fingerprint: rev3.open!.fingerprint }, ctx));
  assert.equal(app3.ok, true);
  const pubRes3 = await as(coordSess.cookie, () => pubReviewActions.publishRoutineRequestAction(rev3.open!.id, { fingerprint: rev3.open!.fingerprint, expectedLatestVersionId: v3Row.id }, ctx));
  assert.equal(pubRes3.ok, true);

  const pubV4 = await publicRoutine.getPublicRoutineData();
  assert.equal(pubV4?.source.versionNumber, 4);
  assert.equal(pubV4?.metadata.contactsRedacted, true);
  assert.equal(publicRoutine.publicRoutineCacheStats().misses, 4, "v3 and v4 each missed immediately on publish");
  assert.equal(publicRoutine.publicRoutineCacheStats().size, 4, "bounded cache retains up to 4 versions");

  // WEB-POLISH-01 D-4 (AC-04): direct SQL snapshot change immediately invalidates via snapshotHash (md5),
  // LRU stays capped at 4 entries, and switching active term to `none` returns null instead of cached data.
  const [v4Row] = await db.select().from(schema.scheduleVersions).where(and(eq(schema.scheduleVersions.termId, w.term.id), eq(schema.scheduleVersions.versionNumber, 4)));
  const origV4Snapshot = v4Row.snapshot as Record<string, unknown>;
  const mutatedSnapshot = { ...origV4Snapshot, generatedAt: "2026-12-31T23:59:59.000Z" };
  await db.update(schema.scheduleVersions).set({ snapshot: mutatedSnapshot }).where(eq(schema.scheduleVersions.id, v4Row.id));
  const pubV4Mutated = await publicRoutine.getPublicRoutineData();
  assert.equal(pubV4Mutated?.source.generatedAt, "2026-12-31T23:59:59.000Z", "direct SQL snapshot edit immediately misses cache via md5 hash");
  assert.equal(publicRoutine.publicRoutineCacheStats().misses, 5, "mutated v4 recorded cache miss");
  assert.equal(publicRoutine.publicRoutineCacheStats().size, 4, "LRU cache stays capped at 4 entries after 5th key");
  await db.update(schema.scheduleVersions).set({ snapshot: origV4Snapshot }).where(eq(schema.scheduleVersions.id, v4Row.id));

  await db.update(schema.academicTerms).set({ status: "completed" }).where(eq(schema.academicTerms.id, w.term.id));
  assert.equal(await publicRoutine.getPublicRoutineData(), null, "switching active term to none immediately returns null without serving cached snapshot");
  await db.update(schema.academicTerms).set({ status: "active" }).where(eq(schema.academicTerms.id, w.term.id));

  // FIX-02 D-2 (AUDIT-02 Q2): after publishing a redacted version, the next submission defaults the public-contacts checkbox to unchecked.
  const revAfterV4 = await as(coordSess.cookie, () => pubReviewData.getPublicationReview());
  assert.equal(revAfterV4.open, null);
  assert.equal(revAfterV4.defaultIncludePublicContacts, false, "remembered false after redacted publication");

  lines.push("D-02 public contacts end-to-end: legacy v5 stayed redacted, v6 GOV-01A projected exact allowlist (UT/unscheduled/students/query email excluded), opt-outs invalidated open request without altering v2 and hid opted-out teacher contacts on the draft sheet, v3 applied opt-outs, v4 respected includePublicContacts=false and defaulted the next submission unchecked");
  console.log(JSON.stringify({ lines }));
}

runAll().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
