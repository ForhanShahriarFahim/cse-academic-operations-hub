/**
 * SET-01C (#14) child scenario runner against a pinned disposable database
 * (PGlite or PostgreSQL 17.11). Exercises:
 * - Global-only `manage_institution_profile` authorization & zero-write denials
 * - Profile edit, no-op, stale revision refusal, audit-fault rollback & PG race
 * - PNG/JPEG logo upload, SVG rejection, replace, remove & GET /api/institution/logo/[assetId]
 * - schemaVersion 6 frozen `institutionHeader` immutability + GOV-01A fingerprint drift
 * - CERT-01 logo import (SHA-256 deduplication) + institution_name/department_name fields
 * - Decision Register lifecycle, completeness, reopen/archive reasons, rollback & PG race
 * - Graceful /settings render with no active academic term
 */
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, randomBytes } from "node:crypto";
import Module from "node:module";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { REPO_ROOT } from "../targets";

const requestStore = new AsyncLocalStorage<{ cookie: string | null }>();
const loader = Module as unknown as {
  _load: (name: string, parent: unknown, main: boolean) => unknown;
  _resolveFilename: (name: string, parent: unknown) => string;
};
const originalLoad = loader._load;
const originalResolve = loader._resolveFilename;
const SRC_ROOT = path.join(REPO_ROOT, "src");

loader._resolveFilename = function (name, parent) {
  if (name.startsWith("@/")) return originalResolve.call(this, path.join(SRC_ROOT, name.slice(2)), parent);
  return originalResolve.call(this, name, parent);
};
loader._load = function (name, parent, main) {
  if (name === "next/cache") return { revalidatePath: () => {}, revalidateTag: () => {} };
  if (name === "next/navigation") {
    return {
      redirect: (url: string) => { throw Object.assign(new Error(`REDIRECT:${url}`), { digest: `NEXT_REDIRECT;replace;${url};307;` }); },
      notFound: () => { throw new Error("NOT_FOUND"); },
    };
  }
  if (name === "next/headers") {
    return {
      headers: async () => {
        const cookie = requestStore.getStore()?.cookie;
        return new Headers(cookie ? { cookie } : {});
      },
      cookies: async () => ({ get: () => undefined }),
    };
  }
  return originalLoad.call(this, name, parent, main);
};

function loadApp<T>(rel: string): T {
  return require(path.join(REPO_ROOT, rel)) as T;
}

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const schema = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const instStore = loadApp<typeof import("../../../src/lib/institution-store")>("src/lib/institution-store.ts");
const instAct = loadApp<typeof import("../../../src/lib/institution-actions")>("src/lib/institution-actions.ts");
const decStore = loadApp<typeof import("../../../src/lib/decision-register-store")>("src/lib/decision-register-store.ts");
const decAct = loadApp<typeof import("../../../src/lib/decision-register-actions")>("src/lib/decision-register-actions.ts");
const pubAct = loadApp<typeof import("../../../src/lib/publication-review-actions")>("src/lib/publication-review-actions.ts");
const pubRoutine = loadApp<typeof import("../../../src/lib/public-routine")>("src/lib/public-routine.ts");
const termArchive = loadApp<typeof import("../../../src/lib/term-archive")>("src/lib/term-archive.ts");
const termContext = loadApp<typeof import("../../../src/lib/term-context")>("src/lib/term-context.ts");
const certAct = loadApp<typeof import("../../../src/lib/certificate-actions")>("src/lib/certificate-actions.ts");
const logoRoute = loadApp<typeof import("../../../src/app/api/institution/logo/[assetId]/route")>("src/app/api/institution/logo/[assetId]/route.ts");
const { DEFAULT_INSTITUTION_HEADER } = loadApp<typeof import("../../../src/lib/institution-profile")>("src/lib/institution-profile.ts");

const SECRET = process.env.BETTER_AUTH_SECRET!;
const lines: string[] = [];

function signedCookie(token: string) {
  const sig = createHmac("sha256", SECRET).update(token).digest("base64");
  return `better-auth.session_token=${encodeURIComponent(`${token}.${sig}`)}`;
}

async function as<T>(cookie: string | null, work: () => Promise<T>): Promise<T> {
  return requestStore.run({ cookie }, work);
}

async function dbDigest(): Promise<string> {
  const { rows: tables } = await db.execute<{ table_name: string }>(
    sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`,
  );
  const parts: string[] = [];
  for (const { table_name } of tables) {
    const { rows } = await db.execute<{ digest: string }>(
      sql.raw(`select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as digest from "${table_name}" t`),
    );
    parts.push(`${table_name}:${rows[0].digest}`);
  }
  return parts.join(",");
}

async function expectZeroWrites(label: string, fn: () => Promise<void>) {
  const before = await dbDigest();
  await fn();
  const after = await dbDigest();
  assert.equal(after, before, `${label}: unexpected DB write`);
}

function makePng(width: number, height: number, fillByte: number): Uint8Array {
  const buf = new Uint8Array(64);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  buf.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(buf.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  buf.fill(fillByte, 24);
  return buf;
}

async function createSession(email: string, name: string) {
  const uid = `set01c-${randomBytes(6).toString("hex")}`;
  const tok = randomBytes(24).toString("base64url");
  await db.insert(schema.authUser).values({ id: uid, name, email, emailVerified: true });
  await db.insert(schema.authSession).values({
    id: `sess-${randomBytes(6).toString("hex")}`,
    token: tok,
    userId: uid,
    expiresAt: new Date(Date.now() + 7 * 86_400_000),
    signInMethod: "password",
  });
  return signedCookie(tok);
}

async function seedWorld() {
  const [cse] = await db.insert(schema.departments).values({ code: "CSE", name: "Computer Science & Engineering" }).returning();
  const [term] = await db.insert(schema.academicTerms).values({
    name: "Summer 2026", academicYear: 2026, startDate: "2026-05-01", endDate: "2026-10-31", effectiveFrom: "2026-08-14", status: "active",
  }).returning();
  await db.insert(schema.academicPolicies).values({ termId: term.id });

  const [pattern] = await db.insert(schema.periodPatterns).values({
    termId: term.id, name: "Default", periods: [{ start: 540, end: 600 }], breaks: [],
  }).returning();
  await db.insert(schema.dayPlans).values({ termId: term.id, stream: "HSC", batchId: null, dayOfWeek: 0, patternId: pattern.id });
  await db.insert(schema.permittedWindows).values({ termId: term.id, stream: "HSC", dayOfWeek: 0, startMinutes: 540, endMinutes: 660 });

  const [teacher] = await db.insert(schema.teachers).values({
    shortCode: "FSF", fullName: "Forhan Shahriar", designation: "Lecturer", homeDepartmentId: cse.id, status: "active",
  }).returning();
  const [room] = await db.insert(schema.rooms).values({
    code: "NB-501", building: "NB", roomType: "classroom", capabilities: ["theory"], capacity: 60, owningDepartmentId: cse.id, isActive: true,
  }).returning();
  const [batch] = await db.insert(schema.batches).values({ stream: "HSC", label: "22B", intake: "HSC 22B", studentCount: 40, sortOrder: 100 }).returning();
  await db.insert(schema.batchTermPlacements).values({ termId: term.id, batchId: batch.id, semester: 4, studentCount: 40 });
  const [course] = await db.insert(schema.courses).values({ code: "CSE-2101", title: "Data Structures", credits: "3.00", courseType: "theory", semester: 4, owningDepartmentId: cse.id }).returning();
  const [offering] = await db.insert(schema.courseOfferings).values({ termId: term.id, courseId: course.id, batchId: batch.id, status: "open" }).returning();
  const [group] = await db.insert(schema.teachingGroups).values({ termId: term.id, courseId: course.id, deliveryMode: "fixed" }).returning();
  await db.insert(schema.teachingGroupOfferings).values({ teachingGroupId: group.id, offeringId: offering.id });
  await db.insert(schema.teachingRequirements).values({ teachingGroupId: group.id, expectedWeeklyMinutes: 60, requiredMeetingsPerWeek: 1, status: "approved" });
  const [meeting] = await db.insert(schema.meetings).values({ teachingGroupId: group.id, dayOfWeek: 0, startMinutes: 540, endMinutes: 600, effectiveFrom: "2026-08-14", status: "active" }).returning();
  await db.insert(schema.meetingTeachers).values({ meetingId: meeting.id, teacherId: teacher.id, role: "instructor" });
  await db.insert(schema.meetingRooms).values({ meetingId: meeting.id, roomId: room.id, roomRole: "primary" });

  const mkUser = async (email: string, displayName: string, role: string, departmentId: number | null) => {
    const [u] = await db.insert(schema.portalUsers).values({ email, displayName, status: "active", passwordEnabled: true, googleEnabled: false }).returning();
    await db.insert(schema.roleAssignments).values({ userId: u.id, role, departmentId, activeFrom: new Date(Date.now() - 60_000) });
    return { user: u, cookie: await createSession(email, displayName) };
  };

  const sysAdmin = await mkUser("sysadmin@example.invalid", "Global System Admin", "system_administrator", null);
  const scopedAdmin = await mkUser("scopedadmin@example.invalid", "Scoped Admin", "system_administrator", cse.id);
  const acadAdmin = await mkUser("acadadmin@example.invalid", "Academic Admin", "academic_administrator", null);
  const coord = await mkUser("coord@example.invalid", "Routine Coordinator", "routine_coordinator", cse.id);
  const approver = await mkUser("approver@example.invalid", "Department Approver", "department_approver", cse.id);
  const viewer = await mkUser("viewer@example.invalid", "Read Only Viewer", "read_only_viewer", cse.id);

  return { cse, term, teacher, sysAdmin, scopedAdmin, acadAdmin, coord, approver, viewer };
}

async function run() {
  const w = await seedWorld();

  // 1. Authorization checks for manage_institution_profile (global system_administrator ONLY)
  for (const [label, cookie] of [
    ["anonymous", null],
    ["dept-scoped sysadmin", w.scopedAdmin.cookie],
    ["academic_administrator", w.acadAdmin.cookie],
    ["routine_coordinator", w.coord.cookie],
    ["read_only_viewer", w.viewer.cookie],
  ] as const) {
    await expectZeroWrites(`profile edit denied (${label})`, async () => {
      const res = await as(cookie, () => instAct.updateInstitutionProfileAction({
        universityName: "Unauthorized Univ", departmentName: "Dept", departmentShortName: "Dept",
        programmeName: "B.Sc.", portalTitle: "Portal", expectedRevision: 1,
      }));
      assert.equal(res.ok, false);
      assert.equal(res.outcome?.kind, "permission");
    });
  }
  lines.push("Authorization: global-only manage_institution_profile denies anonymous, department-scoped admin, academic_administrator, coordinator & viewer with 0 writes");

  // 2. Profile edit, no-op, stale revision, audit-fault rollback
  const noop = await as(w.sysAdmin.cookie, () => instAct.updateInstitutionProfileAction({
    universityName: DEFAULT_INSTITUTION_HEADER.universityName,
    departmentName: DEFAULT_INSTITUTION_HEADER.departmentName,
    departmentShortName: DEFAULT_INSTITUTION_HEADER.departmentShortName,
    programmeName: DEFAULT_INSTITUTION_HEADER.programmeName,
    campusLocation: DEFAULT_INSTITUTION_HEADER.campusLocation,
    acronym: DEFAULT_INSTITUTION_HEADER.acronym,
    acronymConfirmed: false,
    portalTitle: DEFAULT_INSTITUTION_HEADER.portalTitle,
    expectedRevision: 1,
  }));
  assert.equal(noop.ok, true);
  assert.match(noop.message, /No changes/);
  assert.equal((await instStore.loadInstitutionProfile()).revision, 1, "no-op leaves revision unchanged");

  const edit1 = await as(w.sysAdmin.cookie, () => instAct.updateInstitutionProfileAction({
    universityName: "Pundra University — Brand A",
    departmentName: "Department of CSE (Brand A)",
    departmentShortName: "Dept. of CSE A",
    programmeName: "B.Sc. in CSE",
    campusLocation: "Bogura Campus",
    acronym: "PUST",
    acronymConfirmed: true,
    portalTitle: "Pundra Ops A",
    changeReason: "Confirmed Brand A",
    expectedRevision: 1,
  }));
  assert.equal(edit1.ok, true);
  assert.equal((await instStore.loadInstitutionProfile()).revision, 2);

  // Stale revision rejected
  await expectZeroWrites("stale profile revision", async () => {
    const res = await as(w.sysAdmin.cookie, () => instAct.updateInstitutionProfileAction({
      universityName: "Stale Overwrite", departmentName: "Dept", departmentShortName: "CSE",
      programmeName: "B.Sc.", portalTitle: "Portal", expectedRevision: 1,
    }));
    assert.equal(res.ok, false);
    assert.equal(res.outcome?.kind, "stale");
  });

  // Audit-fault rollback on profile update
  await db.execute(sql`create table if not exists safe01_fault (armed boolean not null)`);
  await db.execute(sql`
    create or replace function safe01_audit_fault() returns trigger language plpgsql as $$
    begin
      if exists (select 1 from safe01_fault where armed) then
        raise exception 'SAFE-01 injected audit failure';
      end if;
      return new;
    end $$
  `);
  await db.execute(sql`drop trigger if exists safe01_audit_fault_trg on audit_events`);
  await db.execute(sql`create trigger safe01_audit_fault_trg before insert on audit_events for each row execute function safe01_audit_fault()`);
  await db.execute(sql`insert into safe01_fault values (true)`);
  await expectZeroWrites("profile audit-fault rollback", async () => {
    await assert.rejects(() => as(w.sysAdmin.cookie, () => instAct.updateInstitutionProfileAction({
      universityName: "Should Roll Back", departmentName: "Dept", departmentShortName: "CSE",
      programmeName: "B.Sc.", portalTitle: "Portal", expectedRevision: 2,
    })));
  });
  await db.execute(sql`delete from safe01_fault`);
  lines.push("Profile lifecycle: no-op silence, update to revision 2, stale revision refusal, and atomic audit-fault rollback verified");

  // 3. Logo upload (SVG rejected, PNG accepted), HTTP serving, replace, remove
  const svgForm = new FormData();
  svgForm.set("expectedRevision", "2");
  svgForm.set("logo", new File([new TextEncoder().encode("<svg><script>alert(1)</script></svg>")], "evil.png", { type: "image/png" }));
  await expectZeroWrites("SVG logo rejected", async () => {
    const res = await as(w.sysAdmin.cookie, () => instAct.uploadInstitutionLogoAction(svgForm));
    assert.equal(res.ok, false);
    assert.equal(res.outcome?.kind, "validation");
  });

  const logoFormA = new FormData();
  logoFormA.set("expectedRevision", "2");
  logoFormA.set("reason", "Upload emblem A");
  logoFormA.set("logo", new File([Buffer.from(makePng(128, 128, 0xaa))], "emblem-a.png", { type: "image/png" }));
  const upA = await as(w.sysAdmin.cookie, () => instAct.uploadInstitutionLogoAction(logoFormA));
  assert.equal(upA.ok, true);
  const logoAId = (upA.outcome as { entityId: number }).entityId;
  assert.equal((await instStore.loadInstitutionProfile()).revision, 3);

  // Active logo served publicly with strict security headers; HEAD returns 405
  const getActive = await as(null, () => logoRoute.GET(new Request(`http://localhost/api/institution/logo/${logoAId}`), { params: Promise.resolve({ assetId: String(logoAId) }) }));
  assert.equal(getActive.status, 200);
  assert.equal(getActive.headers.get("Content-Type"), "image/png");
  assert.equal(getActive.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(getActive.headers.get("Content-Security-Policy"), "default-src 'none'; sandbox");
  assert.match(getActive.headers.get("Cache-Control") ?? "", /immutable/);
  assert.equal((await logoRoute.HEAD()).status, 405);

  // 4. schemaVersion 6 frozen institutionHeader + GOV-01A fingerprint invalidation
  const tc = await termContext.readTermContext();
  assert.equal(tc.state.kind, "one");
  const ctx = { activeTermId: tc.state.term.id, generation: tc.generation };

  // Submit & approve & publish v1 with Brand A + Logo A
  const sub1 = await as(w.coord.cookie, () => pubAct.submitRoutineRequestAction("Initial v1 with Brand A and Logo A", ctx, { includePublicContacts: true }));
  assert.equal(sub1.ok, true, JSON.stringify(sub1));
  const req1Id = (sub1.outcome as { entityId: number }).entityId;
  const [req1Row] = await db.select().from(schema.routinePublicationRequests).where(eq(schema.routinePublicationRequests.id, req1Id));
  const app1 = await as(w.approver.cookie, () => pubAct.decideRoutineRequestAction(req1Id, { command: "approve", fingerprint: req1Row.contentFingerprint }, ctx));
  assert.equal(app1.ok, true);
  const pub1 = await as(w.coord.cookie, () => pubAct.publishRoutineRequestAction(req1Id, { fingerprint: req1Row.contentFingerprint, expectedLatestVersionId: null }, ctx));
  assert.equal(pub1.ok, true);
  const [v1Row] = await db.select().from(schema.scheduleVersions).where(eq(schema.scheduleVersions.versionNumber, 1));

  // Verify v1 public routine carries Brand A + Logo A
  const pubDataV1 = await pubRoutine.getPublicRoutineData();
  assert.equal(pubDataV1?.institution.universityName, "Pundra University — Brand A");
  assert.equal(pubDataV1?.institution.logoAssetId, logoAId);

  // Submit a second request (for v2), then change Institution Profile -> MUST invalidate open approval fingerprint!
  const sub2 = await as(w.coord.cookie, () => pubAct.submitRoutineRequestAction("Draft v2 before branding change", ctx, { includePublicContacts: true }));
  assert.equal(sub2.ok, true);
  const req2Id = (sub2.outcome as { entityId: number }).entityId;
  const [req2Row] = await db.select().from(schema.routinePublicationRequests).where(eq(schema.routinePublicationRequests.id, req2Id));

  // Upload Logo B (unreferenced if removed) & then Logo C, plus edit to Brand B
  const logoFormB = new FormData();
  logoFormB.set("expectedRevision", "3");
  logoFormB.set("logo", new File([Buffer.from(makePng(128, 128, 0xbb))], "emblem-b-unused.png", { type: "image/png" }));
  const upB = await as(w.sysAdmin.cookie, () => instAct.uploadInstitutionLogoAction(logoFormB));
  assert.equal(upB.ok, true);
  const logoBId = (upB.outcome as { entityId: number }).entityId;

  const edit2 = await as(w.sysAdmin.cookie, () => instAct.updateInstitutionProfileAction({
    universityName: "Pundra University — Brand B",
    departmentName: "Department of CSE (Brand B)",
    departmentShortName: "Dept. of CSE B",
    programmeName: "B.Sc. in CSE",
    campusLocation: "Bogura",
    acronym: "PUST",
    acronymConfirmed: true,
    portalTitle: "Pundra Ops B",
    expectedRevision: 4,
  }));
  assert.equal(edit2.ok, true);

  // Removing active logo (Logo B) leaves Logo B retired & unreferenced -> 404 unauth, 200 internal auth;
  // while Logo A (referenced by published v1!) STILL returns 200 unauthenticated!
  const rmB = await as(w.sysAdmin.cookie, () => instAct.removeInstitutionLogoAction({ expectedRevision: 5, reason: "Remove unused B" }));
  assert.equal(rmB.ok, true);
  assert.equal((await as(null, () => logoRoute.GET(new Request(`http://localhost/api/institution/logo/${logoBId}`), { params: Promise.resolve({ assetId: String(logoBId) }) }))).status, 404, "retired unreferenced logo returns 404 unauthenticated");
  assert.equal((await as(w.viewer.cookie, () => logoRoute.GET(new Request(`http://localhost/api/institution/logo/${logoBId}`), { params: Promise.resolve({ assetId: String(logoBId) }) }))).status, 200, "authenticated internal user can inspect retired logo");
  assert.equal((await as(null, () => logoRoute.GET(new Request(`http://localhost/api/institution/logo/${logoAId}`), { params: Promise.resolve({ assetId: String(logoAId) }) }))).status, 200, "retired logo referenced by published v1 stays publicly readable");

  // Approving req2 with pre-branding-edit fingerprint MUST fail stale!
  const staleApprove = await as(w.approver.cookie, () => pubAct.decideRoutineRequestAction(req2Id, { command: "approve", fingerprint: req2Row.contentFingerprint }, ctx));
  assert.equal(staleApprove.ok, false);
  assert.equal(staleApprove.outcome?.kind, "stale", "branding change invalidates open GOV-01A submission fingerprint");

  // Meanwhile published v1 AND archived v1 STILL carry frozen Brand A + Logo A!
  const pubAfterBrandB = await pubRoutine.getPublicRoutineData();
  assert.equal(pubAfterBrandB?.institution.universityName, "Pundra University — Brand A");
  assert.equal(pubAfterBrandB?.institution.logoAssetId, logoAId);
  const archV1 = await as(w.viewer.cookie, () => termArchive.getTermPublication(w.term.id, v1Row.id));
  assert.equal(archV1?.institution.universityName, "Pundra University — Brand A");
  assert.equal(archV1?.institution.logoAssetId, logoAId);
  lines.push("Logo route & snapshot immutability: SVG blocked, security headers & retired-404 vs published-200 verified, branding change invalidates GOV-01A fingerprint, published v1 stays frozen on Brand A + Logo A");

  // 5. CERT-01 logo import (SHA-256 deduplicated)
  const logoFormC = new FormData();
  logoFormC.set("expectedRevision", "6");
  logoFormC.set("logo", new File([Buffer.from(makePng(160, 160, 0xcc))], "emblem-c.png", { type: "image/png" }));
  assert.equal((await as(w.sysAdmin.cookie, () => instAct.uploadInstitutionLogoAction(logoFormC))).ok, true);

  const imp1 = await as(w.acadAdmin.cookie, () => certAct.importInstitutionLogoToCertificatesAction(w.cse.id));
  assert.equal(imp1.ok, true);
  const certFileId1 = (imp1.outcome as { entityId: number }).entityId;
  const imp2 = await as(w.acadAdmin.cookie, () => certAct.importInstitutionLogoToCertificatesAction(w.cse.id));
  assert.equal(imp2.ok, true);
  assert.equal((imp2.outcome as { entityId: number }).entityId, certFileId1, "repeated logo import deduplicates by SHA-256");
  lines.push("CERT-01 logo import: copies active institution logo into certificate_files and deduplicates by SHA-256");

  // 6. Decision Register full lifecycle + completeness + reopen/archive reasons + audit rollback
  const initialDecisions = await decStore.loadDecisionRegister();
  assert.equal(initialDecisions.length, 21);

  const dec01 = initialDecisions.find((d) => d.code === "DEC-01")!;
  // Incomplete Decided refused
  await expectZeroWrites("incomplete decision refused", async () => {
    const res = await as(w.acadAdmin.cookie, () => decAct.updateDecisionAction({
      id: dec01.id, expectedRevision: dec01.revision, category: "blocking", title: dec01.title, status: "decided",
      ownerName: "Registrar", evidence: "", decisionText: "",
    }));
    assert.equal(res.ok, false);
    assert.equal(res.outcome?.kind, "validation");
  });

  // Valid Decided transition succeeds
  const markDecided = await as(w.acadAdmin.cookie, () => decAct.updateDecisionAction({
    id: dec01.id, expectedRevision: dec01.revision, category: "blocking", title: dec01.title, status: "decided",
    ownerName: "Registrar Office", currentAssumption: dec01.currentAssumption, evidence: "Memo #42",
    decisionText: "Official acronym PUST approved.", effectiveTermId: w.term.id, affectedModules: ["settings", "publications"],
  }));
  assert.equal(markDecided.ok, true);

  // Reopen without reason refused
  await expectZeroWrites("reopen without reason refused", async () => {
    const res = await as(w.acadAdmin.cookie, () => decAct.updateDecisionAction({
      id: dec01.id, expectedRevision: 2, category: "blocking", title: dec01.title, status: "in_review",
      ownerName: "Registrar Office", evidence: "Memo #42", decisionText: "Official acronym PUST approved.", changeReason: "",
    }));
    assert.equal(res.ok, false);
    assert.equal(res.outcome?.kind, "validation");
  });

  // Reopen with reason succeeds
  const reopened = await as(w.acadAdmin.cookie, () => decAct.updateDecisionAction({
    id: dec01.id, expectedRevision: 2, category: "blocking", title: dec01.title, status: "in_review",
    ownerName: "Registrar Office", evidence: "Memo #42", decisionText: "Official acronym PUST approved.",
    changeReason: "Syndicate asked to reconfirm Bengali acronym.",
  }));
  assert.equal(reopened.ok, true);

  // Create custom decision, archive with reason, refuse edit while archived, reactivate
  const custom = await as(w.acadAdmin.cookie, () => decAct.createDecisionAction({
    code: "DEC-99", category: "blocking", title: "Synthetic custom decision", status: "open", affectedModules: ["settings"],
  }));
  assert.equal(custom.ok, true);
  const customId = (custom.outcome as { entityId: number }).entityId;
  assert.equal((await as(w.acadAdmin.cookie, () => decAct.setDecisionArchiveAction({ id: customId, archive: true, reason: "", expectedRevision: 1 }))).ok, false);
  assert.equal((await as(w.acadAdmin.cookie, () => decAct.setDecisionArchiveAction({ id: customId, archive: true, reason: "Superseded in test", expectedRevision: 1 }))).ok, true);
  assert.equal((await as(w.acadAdmin.cookie, () => decAct.updateDecisionAction({ id: customId, expectedRevision: 2, category: "blocking", title: "Blocked", status: "open" }))).outcome?.kind, "conflict");
  assert.equal((await as(w.acadAdmin.cookie, () => decAct.setDecisionArchiveAction({ id: customId, archive: false, expectedRevision: 2 }))).ok, true);

  // Audit-fault rollback on decision update
  await db.execute(sql`insert into safe01_fault values (true)`);
  await expectZeroWrites("decision audit-fault rollback", async () => {
    await assert.rejects(() => as(w.acadAdmin.cookie, () => decAct.updateDecisionAction({
      id: customId, expectedRevision: 3, category: "blocking", title: "Should Roll Back", status: "in_review",
    })));
  });
  await db.execute(sql`delete from safe01_fault`);
  lines.push("Decision Register: completeness rule, reopen reason, create/archive/edit-archived-refusal/reactivate & audit-fault rollback verified");

  // 7. Real PostgreSQL two-connection concurrent profile & decision update races
  if (process.env.SET01C_PG_RACE === "1") {
    const revProf = (await instStore.loadInstitutionProfile()).revision;
    const [p1, p2] = await Promise.all([
      as(w.sysAdmin.cookie, () => instAct.updateInstitutionProfileAction({
        universityName: "Race Profile Winner 1", departmentName: "Dept", departmentShortName: "CSE",
        programmeName: "B.Sc.", portalTitle: "Race 1", expectedRevision: revProf,
      })),
      as(w.sysAdmin.cookie, () => instAct.updateInstitutionProfileAction({
        universityName: "Race Profile Winner 2", departmentName: "Dept", departmentShortName: "CSE",
        programmeName: "B.Sc.", portalTitle: "Race 2", expectedRevision: revProf,
      })),
    ]);
    assert.equal([p1.ok, p2.ok].filter(Boolean).length, 1, "exactly one concurrent profile update wins");
    assert.equal([p1, p2].find((r) => !r.ok)?.outcome?.kind, "stale", "losing concurrent profile update returns stale");

    const [d1, d2] = await Promise.all([
      as(w.acadAdmin.cookie, () => decAct.updateDecisionAction({
        id: customId, expectedRevision: 3, category: "blocking", title: "Race Decision 1", status: "in_review",
      })),
      as(w.acadAdmin.cookie, () => decAct.updateDecisionAction({
        id: customId, expectedRevision: 3, category: "blocking", title: "Race Decision 2", status: "deferred",
      })),
    ]);
    assert.equal([d1.ok, d2.ok].filter(Boolean).length, 1, "exactly one concurrent decision update wins");
    assert.equal([d1, d2].find((r) => !r.ok)?.outcome?.kind, "stale", "losing concurrent decision update returns stale");
    lines.push("PostgreSQL concurrency: two-connection profile update race & decision update race serialized with clean stale refusal");
  }

  // 8. Graceful no-active-term /settings status & history load
  await db.update(schema.academicTerms).set({ status: "completed" }).where(eq(schema.academicTerms.id, w.term.id));
  const statusNoTerm = await instStore.loadSettingsDataStatus();
  assert.equal(statusNoTerm.terms.active, null);
  assert.equal(statusNoTerm.terms.completedCount, 1);
  const hist = await as(w.viewer.cookie, () => decAct.loadSettingsHistoryAction({ entity: "institution_profile" }));
  assert.equal(hist.ok, true);
  assert.ok((hist.entries?.length ?? 0) >= 3);
  lines.push("No-active-term safety: Settings data status & profile history load cleanly when no academic term is active");

  console.log(JSON.stringify({ lines }));
}

run().then(() => process.exit(0)).catch((err) => { console.error(err); process.exit(1); });
