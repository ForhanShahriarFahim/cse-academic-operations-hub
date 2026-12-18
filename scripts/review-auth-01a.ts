/**
 * AUTH-01A (#1) compiled Edge review script and runnable owner review server
 * on disposable PostgreSQL 17.11 (never opens the institutional database).
 *
 * Usage:
 *   npx tsx scripts/review-auth-01a.ts --check   (7-role + /forbidden + D-02 v5->v6->opt-out + 1440/390/320 + A4 PDF + CSV + axe)
 *   npx tsx scripts/review-auth-01a.ts --serve   (stays up for manual owner review on port 3276/3277)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { chromium, type BrowserContext, type Page } from "playwright";
import { postgresChildEnv } from "./safety/app-env";
import { postgresDatabase, withHandle } from "./safety/database";
import { populateSummerFixture } from "./safety/fixture";
import { withDisposableCluster } from "./safety/pg-cluster";
import { signedCookie } from "./ux-review";

const APP_PORT = 3276;
const CONTROL_PORT = 3277;
const ORIGIN = `http://localhost:${APP_PORT}`;
const CONTROL_ORIGIN = `http://localhost:${CONTROL_PORT}`;
const CAPTURES = ".tmp/auth-01a/browser";
const requireFromRepo = createRequire(import.meta.url);

async function waitForServer(url: string, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function runAxe(page: Page, label: string) {
  const axeSource = await readFile(requireFromRepo.resolve("axe-core/axe.min.js"), "utf8");
  await page.addScriptTag({ content: axeSource });
  const results = await page.evaluate(async () => {
    const w = window as unknown as { axe: { run: (ctx: Document, opts: unknown) => Promise<{ violations: Array<{ id: string; impact: string; nodes: unknown[] }> }> } };
    return w.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
  });
  assert.equal(
    results.violations.length,
    0,
    `axe violations on ${label}: ${JSON.stringify(results.violations.map((v) => ({ id: v.id, impact: v.impact, count: v.nodes.length, targets: (v.nodes as Array<{ target?: unknown; failureSummary?: string }>).slice(0, 4).map((n) => ({ target: n.target, summary: n.failureSummary })) })))}`,
  );
}

async function assertZeroOverflow(page: Page, label: string) {
  const m = await page.evaluate(() => ({ iw: window.innerWidth, sw: document.documentElement.scrollWidth }));
  assert.equal(Math.max(0, m.sw - m.iw), 0, `${label}: horizontal overflow ${m.sw} > ${m.iw}`);
}

async function main() {
  const serve = process.argv.includes("--serve");
  const check = process.argv.includes("--check") || !serve;

  await withDisposableCluster(process.env.SAFE01_PG_BIN || "F:/AI/tools/pgsql-17.11/pgsql/bin", async (cluster) => {
    const target = await cluster.createDatabase("safe01_auth01a_browser");
    const database = postgresDatabase(target, () => cluster.dropDatabase(target));
    const mkToken = () => randomBytes(24).toString("base64url");
    const sessions = {
      sysAdmin: { token: mkToken(), label: "System Administrator" },
      acadAdmin: { token: mkToken(), label: "Academic Administrator" },
      coord: { token: mkToken(), label: "Routine Coordinator (FSF)" },
      approver: { token: mkToken(), label: "Department Approver" },
      teacherLinked: { token: mkToken(), label: "Teacher (Linked to MHR)" },
      teacherUnlinked: { token: mkToken(), label: "Teacher (Unlinked)" },
      accounts: { token: mkToken(), label: "Accounts Officer" },
      viewer: { token: mkToken(), label: "Read-only Viewer" },
      zeroRole: { token: mkToken(), label: "Signed-in User (No Active Role)" },
    };

    let termId = 0;
    let fsfId = 0;

    await withHandle(database, async (h) => {
      await database.migrate(h);
      const summer = await populateSummerFixture(h.db);
      termId = summer.termId;
      const cseId = Number((await h.client.query<{ id: number }>("select id from departments where code = 'CSE'")).rows[0].id);

      // Clean fixture meetings/contacts so our draft has 0 blockers and exact D-02 rows
      await h.client.query("delete from attendance_records");
      await h.client.query("delete from attendance_sessions");
      await h.client.query("delete from meeting_teachers");
      await h.client.query("delete from meeting_rooms");
      await h.client.query("delete from meetings");
      await h.client.query("delete from workload_allocations where external_commitment_id is not null");
      await h.client.query("delete from external_commitments");
      await h.client.query("delete from class_representatives");
      await h.client.query("delete from department_contacts");
      await h.client.query("delete from schedule_versions");

      // Teachers:
      // 1. FSF (scheduled, full phone + email)
      fsfId = Number((await h.client.query<{ id: number }>("select id from teachers order by id limit 1")).rows[0].id);
      await h.client.query(
        "update teachers set short_code = 'FSF', full_name = 'Forhan Shahriar Fahim', designation = 'Lecturer', phone_private = '01700-111111', email = 'fsf@example.invalid', publish_phone = true, publish_email = true, status = 'active' where id = $1",
        [fsfId],
      );
      // 2. MHR (scheduled, phone only, email null -> tests explicit '—')
      const mhrId = Number((await h.client.query<{ id: number }>(
        "insert into teachers(short_code, full_name, designation, employment_type, home_department_id, phone_private, email, status) values('MHR', 'Mahmudul Hasan', 'Assistant Professor', 'full_time', $1, '01700-222222', null, 'active') returning id",
        [cseId],
      )).rows[0].id);
      // 3. AKS (scheduled, email only, phone null -> tests explicit '—')
      const aksId = Number((await h.client.query<{ id: number }>(
        "insert into teachers(short_code, full_name, designation, employment_type, home_department_id, phone_private, email, status) values('AKS', 'A. Karim Siddiqui', 'Lecturer', 'full_time', $1, null, 'aks@example.invalid', 'active') returning id",
        [cseId],
      )).rows[0].id);
      // 4. UT (scheduled vacancy placeholder -> excluded from named table, footnote shown)
      const utId = Number((await h.client.query<{ id: number }>(
        "insert into teachers(short_code, full_name, designation, employment_type, home_department_id, status) values('UT', 'Upcoming Teacher', 'Vacancy', null, $1, 'vacancy') returning id",
        [cseId],
      )).rows[0].id);
      // 5. UNSCH (unscheduled active teacher -> MUST NEVER appear publicly)
      await h.client.query(
        "insert into teachers(short_code, full_name, designation, employment_type, home_department_id, phone_private, email, status) values('UNSCH', 'Unscheduled Private Teacher', 'Lecturer', 'full_time', $1, '01700-999999', 'unsch-private@example.invalid', 'active')",
        [cseId],
      );
      // 6. SI (unresolved placeholder -> MUST NEVER appear publicly)
      await h.client.query(
        "insert into teachers(short_code, full_name, designation, employment_type, home_department_id, status) values('SI', 'Unresolved Code', null, null, $1, 'unresolved')",
        [cseId],
      );

      // Rooms
      const r1 = Number((await h.client.query<{ id: number }>("select id from rooms order by id limit 1")).rows[0].id);
      const r2 = Number((await h.client.query<{ id: number }>(
        "insert into rooms(code, building, room_type, capabilities, capacity, owning_department_id, is_active) values('NB-505', 'New Building', 'classroom', '[\"theory\"]'::jsonb, 60, $1, true) returning id",
        [cseId],
      )).rows[0].id);

      // Batches: HSC 22B (listed CR) + DIPLOMA 23B (unlisted CR)
      const batchHsc = Number((await h.client.query<{ id: number }>("select id from batches where stream = 'HSC' order by id limit 1")).rows[0].id);
      await h.client.query("update batches set label = '22B', intake = 'HSC 22B' where id = $1", [batchHsc]);
      await h.client.query(
        "update batch_term_placements set student_count = 30, count_origin = 'manual', count_source = 'Synthetic AUTH-01A review', count_verified_at = now(), count_verified_by = $3 where term_id = $1 and batch_id = $2",
        [termId, batchHsc, summer.adminUserId],
      );
      const existingDip = (await h.client.query<{ id: number }>("select id from batches where stream = 'DIPLOMA' order by id limit 1")).rows[0];
      let batchDip: number;
      if (existingDip) {
        batchDip = Number(existingDip.id);
        await h.client.query("update batches set label = '23B', intake = 'DIPLOMA 23B' where id = $1", [batchDip]);
      } else {
        batchDip = Number((await h.client.query<{ id: number }>(
          "insert into batches(stream, label, intake, student_count, sort_order, status) values('DIPLOMA', '23B', 'DIPLOMA 23B', 25, 200, 'active') returning id",
        )).rows[0].id);
        await h.client.query(
          "insert into batch_term_placements(term_id, batch_id, semester, student_count, count_origin, count_source, count_verified_at, count_verified_by) values($1, $2, 3, 25, 'manual', 'Synthetic AUTH-01A review', now(), $3)",
          [termId, batchDip, summer.adminUserId],
        );
      }

      // Period patterns & day plans (Saturday day 0)
      const satPat = Number((await h.client.query<{ id: number }>(
        `insert into period_patterns(term_id, name, periods, breaks)
         values($1, 'AUTH01A Saturday', '[{"start":570,"end":645},{"start":645,"end":720},{"start":720,"end":795},{"start":870,"end":945}]'::jsonb, '[]'::jsonb)
         returning id`,
        [termId],
      )).rows[0].id);
      await h.client.query("delete from day_plans where term_id = $1", [termId]);
      await h.client.query("insert into day_plans(term_id, stream, batch_id, day_of_week, pattern_id) values($1, 'HSC', null, 0, $2)", [termId, satPat]);
      await h.client.query("insert into day_plans(term_id, stream, batch_id, day_of_week, pattern_id) values($1, 'DIPLOMA', null, 0, $2)", [termId, satPat]);
      await h.client.query("delete from permitted_windows where term_id = $1", [termId]);
      await h.client.query("insert into permitted_windows(term_id, stream, batch_id, day_of_week, start_minutes, end_minutes) values($1, 'HSC', null, 0, 540, 1020)", [termId]);
      await h.client.query("insert into permitted_windows(term_id, stream, batch_id, day_of_week, start_minutes, end_minutes) values($1, 'DIPLOMA', null, 0, 540, 1020)", [termId]);

      const addClass = async (code: string, title: string, bid: number, start: number, end: number, tid: number, rid: number) => {
        const cid = Number((await h.client.query<{ id: number }>(
          "insert into courses(code, title, credits, course_type, semester, owning_department_id) values($1, $2, '3.0', 'theory', 4, $3) returning id",
          [code, title, cseId],
        )).rows[0].id);
        const gid = Number((await h.client.query<{ id: number }>(
          "insert into teaching_groups(term_id, course_id, delivery_mode) values($1, $2, 'single') returning id",
          [termId, cid],
        )).rows[0].id);
        const oid = Number((await h.client.query<{ id: number }>(
          "insert into course_offerings(term_id, course_id, batch_id) values($1, $2, $3) returning id",
          [termId, cid, bid],
        )).rows[0].id);
        await h.client.query("insert into teaching_group_offerings(teaching_group_id, offering_id) values($1, $2)", [gid, oid]);
        await h.client.query("insert into teaching_requirements(teaching_group_id, required_meetings_per_week, expected_weekly_minutes) values($1, 1, 75)", [gid]);
        const mid = Number((await h.client.query<{ id: number }>(
          "insert into meetings(teaching_group_id, day_of_week, start_minutes, end_minutes) values($1, 0, $2, $3) returning id",
          [gid, start, end],
        )).rows[0].id);
        await h.client.query("insert into meeting_teachers(meeting_id, teacher_id, role) values($1, $2, 'instructor')", [mid, tid]);
        await h.client.query("insert into meeting_rooms(meeting_id, room_id, room_role) values($1, $2, 'primary')", [mid, rid]);
      };

      await addClass("CSE-2401", "Data Structures", batchHsc, 570, 645, fsfId, r1);
      await addClass("CSE-2403", "Algorithms", batchHsc, 645, 720, mhrId, r1);
      await addClass("CSE-2405", "Computer Networks", batchHsc, 720, 795, aksId, r1);
      await addClass("CSE-2409", "Software Engineering", batchDip, 570, 645, utId, r2);

      // Class Representatives (1 listed, 1 unlisted)
      await h.client.query(
        "insert into class_representatives(term_id, batch_id, full_name, phone, sort_order, is_active, publish_phone) values($1, $2, 'Synthetic CR One', '01800-111111', 1, true, true)",
        [termId, batchHsc],
      );
      await h.client.query(
        "insert into class_representatives(term_id, batch_id, full_name, phone, sort_order, is_active, publish_phone) values($1, $2, null, null, 2, true, true)",
        [termId, batchDip],
      );

      // Department Query Contacts (3 routine_query contacts; private email must NEVER leak!)
      await h.client.query(
        `insert into department_contacts(term_id, full_name, designation, phone, email, purpose, sort_order, publish_phone) values
          ($1, 'Synthetic Query Coordinator', 'Course Coordinator, CSE', '01700-333333', 'private-query@example.invalid', 'routine_query', 1, true),
          ($1, 'Synthetic Routine Lead', 'Assistant Professor, CSE', '01700-444444', 'private-lead@example.invalid', 'routine_query', 2, true),
          ($1, 'Synthetic Program Officer', 'Academic Officer, CSE', '01700-555555', null, 'routine_query', 3, true)`,
        [termId],
      );

      // Private student directory record (MUST NEVER appear publicly)
      await h.client.query(
        "insert into students(student_code, full_name, home_department_id, home_batch_id, phone, status) values('PRIV-STU-001', 'Private Student Secret', $1, $2, '01999-888777', 'active')",
        [cseId, batchHsc],
      );

      // Legacy schemaVersion 5 published snapshot (v1) containing private contacts -> MUST stay redacted!
      const legacyV5 = {
        schemaVersion: 5,
        generatedAt: "2026-08-14T09:00:00.000Z",
        term: { id: termId, name: "Summer 2026", academicYear: 2026, effectiveFrom: "2026-08-14" },
        versionNumber: 1,
        meetings: [{
          id: 1, teachingGroupId: 1, courseCode: "CSE-2401", courseTitle: "Data Structures", courseType: "theory",
          courseCredits: 3, requiredRoomCapability: null, owningDepartmentCode: "CSE",
          deliveryMode: "single", dayOfWeek: 0, startMinutes: 570, endMinutes: 645,
          isException: false, exceptionNote: null, customTimeLabel: null, highlightColor: null, pendingReconciliation: false,
          teachers: [{ id: fsfId, shortCode: "FSF", fullName: "Forhan Shahriar Fahim", homeDepartmentCode: "CSE", designation: "Lecturer", isExternalCse: false, role: "instructor" }],
          rooms: [{ id: r1, code: "NB-501", building: "New Building", roomType: "classroom", capabilities: ["theory"], capacity: 60 }],
          audiences: [{ batchId: batchHsc, batchLabel: "22B", stream: "HSC", semester: 4, studentCount: 30, countStatus: "verified" }],
          externalAudienceLabel: null, externalStudentCount: null,
        }],
        batches: [{ id: batchHsc, stream: "HSC", label: "22B", semester: 4, studentCount: 30, sortOrder: 100 }],
        breaks: [],
        externalCommitments: [],
        issues: [],
        timeGrid: {
          patterns: [{ id: satPat, name: "AUTH01A Saturday", periods: [{ start: 570, end: 645 }], breaks: [], updatedAt: null }],
          dayPlans: [{ id: 1, stream: "HSC", batchId: null, dayOfWeek: 0, patternId: satPat, reason: null, updatedAt: null }],
        },
        metadata: {
          teachers: [{ shortCode: "FSF", fullName: "Forhan Shahriar Fahim", designation: "Lecturer", departmentCode: "CSE", phone: "01700-111111", email: "fsf@example.invalid", status: "active" }],
          courses: [{ code: "CSE-2401", title: "Data Structures", credits: 3, courseType: "theory", semester: 4 }],
          classRepresentatives: [{ stream: "HSC", batchLabel: "22B", fullName: "Synthetic CR One", phone: "01800-111111", sortOrder: 1 }],
          queryContacts: [{ fullName: "Synthetic Query Coordinator", designation: "Course Coordinator, CSE", phone: "01700-333333", email: "private-query@example.invalid", sortOrder: 1 }],
          sourceReconciliations: [{ detail: "internal", status: "open", sourceLabel: "src" }],
        },
      };
      await h.client.query(
        `insert into schedule_versions(term_id, version_number, state, effective_from, published_at, published_by, change_summary, snapshot)
         values($1, 1, 'published', '2026-08-14', '2026-08-14T09:00:00Z', 'Legacy Seed', 'Legacy v5 published routine', $2::jsonb)`,
        [termId, JSON.stringify(legacyV5)],
      );

      // Seed all 7 roles + unlinked teacher + zero-role signed-in user
      const addRoleUser = async (
        key: keyof typeof sessions,
        email: string,
        name: string,
        role: string | null,
        opts: { teacherId?: number | null; departmentId?: number | null } = {},
      ) => {
        const authId = `auth01a-auth-${key}`;
        await h.client.query("insert into auth_user(id, name, email, email_verified) values($1, $2, $3, true)", [authId, name, email]);
        await h.client.query("insert into auth_session(id, expires_at, token, user_id) values($1, now() + interval '1 day', $2, $3)", [`auth01a-sess-${key}`, sessions[key].token, authId]);
        const userId = Number((await h.client.query<{ id: number }>(
          "insert into portal_users(email, display_name, status, teacher_id) values($1, $2, 'active', $3) returning id",
          [email, name, opts.teacherId ?? null],
        )).rows[0].id);
        if (role) {
          await h.client.query(
            "insert into role_assignments(user_id, role, department_id, granted_by_user_id, active_from) values($1, $2, $3, $4, '2026-05-02T00:00:00Z')",
            [userId, role, opts.departmentId === undefined ? cseId : opts.departmentId, summer.adminUserId],
          );
        }
      };

      await addRoleUser("sysAdmin", "auth01a-sysadmin@example.invalid", sessions.sysAdmin.label, "system_administrator", { departmentId: null });
      await addRoleUser("acadAdmin", "auth01a-acadadmin@example.invalid", sessions.acadAdmin.label, "academic_administrator", { departmentId: null });
      await addRoleUser("coord", "auth01a-coord@example.invalid", sessions.coord.label, "routine_coordinator", { teacherId: fsfId });
      await addRoleUser("approver", "auth01a-approver@example.invalid", sessions.approver.label, "department_approver");
      await addRoleUser("teacherLinked", "auth01a-tlinked@example.invalid", sessions.teacherLinked.label, "teacher", { teacherId: mhrId });
      await addRoleUser("teacherUnlinked", "auth01a-tunlinked@example.invalid", sessions.teacherUnlinked.label, "teacher", { teacherId: null });
      await addRoleUser("accounts", "auth01a-accounts@example.invalid", sessions.accounts.label, "accounts_officer", { departmentId: null });
      await addRoleUser("viewer", "auth01a-viewer@example.invalid", sessions.viewer.label, "read_only_viewer");
      await addRoleUser("zeroRole", "auth01a-zerorole@example.invalid", sessions.zeroRole.label, null);
    });

    const secret = "synthetic-auth-01a-edge-review-secret";
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...postgresChildEnv(target),
      NODE_ENV: "production",
      BETTER_AUTH_SECRET: secret,
      BETTER_AUTH_URL: ORIGIN,
      GOOGLE_CLIENT_ID: "synthetic-only",
      GOOGLE_CLIENT_SECRET: "synthetic-only",
      PORT: String(APP_PORT),
    };

    const nextServer = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(APP_PORT), "-H", "127.0.0.1"], {
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    nextServer.stderr.on("data", (d) => process.stderr.write(d));

    const control = createServer((req, res) => {
      const url = new URL(req.url ?? "/", CONTROL_ORIGIN);
      const role = url.searchParams.get("as") as keyof typeof sessions | null;
      if (role && sessions[role]) {
        const cookie = signedCookie(secret, sessions[role].token);
        const dest = url.searchParams.get("to") || "/";
        res.writeHead(302, {
          "Set-Cookie": `better-auth.session_token=${cookie}; Path=/; HttpOnly; SameSite=Lax`,
          Location: `${ORIGIN}${dest}`,
        });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body style="font:15px system-ui;max-width:50rem;margin:2rem auto;padding:1rem;line-height:1.5">
        <h1>AUTH-01A Owner Review (disposable synthetic PostgreSQL)</h1>
        <p>Inspect D-02 public contact projection, legacy v5 redaction, GOV-01A publication approval + opt-outs, all 7 portal roles, and the /forbidden gate:</p>
        <h2>Public &amp; Auth Gates (no sign-in required)</h2>
        <ul>
          <li><a href="${ORIGIN}/public/routine/official">Official Public Routine Sheets (/public/routine/official)</a></li>
          <li><a href="${ORIGIN}/public/routine">Interactive Public Routine (/public/routine)</a></li>
          <li><a href="${ORIGIN}/public/routine/export">Public Routine CSV Export (/public/routine/export)</a></li>
          <li><a href="${ORIGIN}/login">Sign-in Gate (/login)</a></li>
        </ul>
        <h2>Sign in as role</h2>
        <ul>
          <li><a href="${CONTROL_ORIGIN}/?as=sysAdmin&to=/access">System Administrator → /access</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=acadAdmin&to=/students">Academic Administrator → /students</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=coord&to=/publications">Routine Coordinator (FSF) → /publications</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=coord&to=/teachers/${fsfId}/edit">Routine Coordinator (FSF) → Edit FSF opt-outs</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=approver&to=/publications">Department Approver → /publications</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=teacherLinked&to=/my-routine">Teacher (Linked to MHR) → /my-routine</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=teacherUnlinked&to=/">Teacher (Unlinked) → /</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=accounts&to=/extra-load">Accounts Officer → /extra-load</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=viewer&to=/">Read-only Viewer → /</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=zeroRole&to=/">Signed-in Zero-Role User → / (redirects to /forbidden)</a></li>
        </ul>
      </body></html>`);
    });

    await new Promise<void>((resolve) => control.listen(CONTROL_PORT, "127.0.0.1", resolve));
    await waitForServer(`${ORIGIN}/login`);

    const makeContext = async (
      browser: Awaited<ReturnType<typeof chromium.launch>>,
      role: keyof typeof sessions | null,
      width: number,
      height = 920,
    ): Promise<{ ctx: BrowserContext; page: Page }> => {
      const ctx = await browser.newContext({ viewport: { width, height } });
      if (role) {
        await ctx.addCookies([{ name: "better-auth.session_token", value: signedCookie(secret, sessions[role].token), url: ORIGIN }]);
      }
      const page = await ctx.newPage();
      return { ctx, page };
    };

    try {
      if (check) {
        await mkdir(CAPTURES, { recursive: true });
        const browser = await chromium.launch({ channel: "msedge", headless: true });
        try {
          // ---------------------------------------------------------------
          // 1. Legacy v5 published routine MUST stay redacted publicly
          // ---------------------------------------------------------------
          const anon = await makeContext(browser, null, 1440, 960);
          await anon.page.goto(`${ORIGIN}/public/routine/official`, { waitUntil: "networkidle" });
          const v1Text = await anon.page.locator("body").innerText();
          assert.ok(v1Text.includes("Contact details are not included in this published version."), "v5 must show redacted notice");
          for (const secretStr of ["01700-111111", "fsf@example.invalid", "01800-111111", "01700-333333", "private-query@example.invalid", "PRIV-STU-001", "01999-888777", "UNSCH", "01700-999999"]) {
            assert.ok(!v1Text.includes(secretStr), `legacy v5 leaked ${secretStr}`);
          }
          const v1QueryText = await anon.page.locator(".official-contacts").innerText();
          assert.ok(v1QueryText.includes("Mobile —"), "legacy v5 query contact must show explicit 'Mobile —'");
          assert.ok(!/Mobile\s*(?:\r?\n|$)/.test(v1QueryText), "legacy v5 rendered dangling 'Mobile ' label");
          await assertZeroOverflow(anon.page, "public-official-legacy-v5-1440");
          await runAxe(anon.page, "public-official-legacy-v5-1440");
          await anon.page.screenshot({ path: `${CAPTURES}/01-public-official-legacy-v5-1440.png`, fullPage: true });
          await anon.page.pdf({ path: `${CAPTURES}/01-public-official-legacy-v5.pdf`, format: "A4", landscape: true, printBackground: true });
          assert.ok((await stat(`${CAPTURES}/01-public-official-legacy-v5.pdf`)).size > 1000, "v5 PDF non-empty");

          // ---------------------------------------------------------------
          // 2. GOV-01A D-02 v6 publication flow (Coordinator -> Approver -> Publish v2)
          // ---------------------------------------------------------------
          const coord = await makeContext(browser, "coord", 1440, 960);
          await coord.page.goto(`${ORIGIN}/publications`, { waitUntil: "networkidle" });
          const pubDraftText = await coord.page.locator("body").innerText();
          assert.ok(pubDraftText.includes("Public contacts (D-02): Allowlisted contacts included"), "draft panel must show D-02 summary");
          assert.ok(pubDraftText.includes("3 scheduled named teachers"), "draft summary must count FSF, MHR, AKS");
          assert.ok(pubDraftText.includes("Placeholder excluded from named list: UT"), "draft summary must note UT exclusion");
          const d02Checkbox = coord.page.getByRole("checkbox", { name: /Include approved public contacts \(D-02\)/i });
          assert.equal(await d02Checkbox.isChecked(), true, "D-02 checkbox defaults checked");
          await coord.page.getByLabel(/What changed and why/i).fill("Publish v2 with D-02 allowlisted contacts and UT footnote");
          await coord.page.getByRole("button", { name: "Submit for approval" }).click();
          await coord.page.getByText("Draft awaiting approval").or(coord.page.getByText("Waiting for another approver")).first().waitFor({ state: "visible", timeout: 10_000 });
          await assertZeroOverflow(coord.page, "publications-submitted-1440");
          await runAxe(coord.page, "publications-submitted-1440");
          await coord.page.screenshot({ path: `${CAPTURES}/02-publications-submitted-1440.png`, fullPage: true });

          const approver = await makeContext(browser, "approver", 1440, 960);
          await approver.page.goto(`${ORIGIN}/publications`, { waitUntil: "networkidle" });
          const appText = await approver.page.locator("body").innerText();
          assert.ok(appText.includes("Public contacts (D-02): Allowlisted contacts included"), "approver must see D-02 summary");
          await approver.page.getByRole("button", { name: "Approve" }).click();
          const confirmAppDlg = approver.page.getByRole("dialog");
          await confirmAppDlg.waitFor({ state: "visible" });
          await confirmAppDlg.getByRole("button", { name: "Approve" }).click();
          await approver.page.getByText(/Approved — ready to publish as v2/i).waitFor({ state: "visible", timeout: 10_000 });

          await coord.page.reload({ waitUntil: "networkidle" });
          await coord.page.getByRole("button", { name: "Publish v2" }).click();
          const confirmPubDlg = coord.page.getByRole("dialog");
          await confirmPubDlg.waitFor({ state: "visible" });
          await confirmPubDlg.getByRole("button", { name: "Publish v2" }).click();
          await coord.page.getByText(/Published as version 2|Version 2/i).first().waitFor({ state: "visible", timeout: 10_000 });

          // Capture v2 versionId from DB for historical archive immutability check later
          let v2Id = 0;
          await withHandle(database, async (h) => {
            v2Id = Number((await h.client.query<{ id: number }>("select id from schedule_versions where term_id = $1 and version_number = 2", [termId])).rows[0].id);
          });
          assert.ok(v2Id > 0, "v2 versionId created");

          // ---------------------------------------------------------------
          // 3. Public v6 (v2) official sheets + 1440/390/320 + A4 PDF + CSV parity
          // ---------------------------------------------------------------
          await anon.page.setViewportSize({ width: 1440, height: 960 });
          await anon.page.goto(`${ORIGIN}/public/routine/official`, { waitUntil: "networkidle" });
          const v2Text = await anon.page.locator("body").innerText();
          for (const expected of ["FSF", "01700-111111", "fsf@example.invalid", "MHR", "01700-222222", "AKS", "aks@example.invalid", "Synthetic CR One", "01800-111111", "Not listed", "Synthetic Query Coordinator", "01700-333333", "UT = Upcoming Teacher"]) {
            assert.ok(v2Text.includes(expected), `v2 official page missing expected text: ${expected}`);
          }
          // UT must NOT be in the Teachers table tbody rows (Code is the 3rd column)
          const teacherTableCodes = await anon.page.locator(".official-teacher-columns tbody tr td:nth-child(3)").allInnerTexts();
          assert.ok(!teacherTableCodes.some((c) => c.trim() === "UT"), `UT must be excluded from named Teachers table; got ${JSON.stringify(teacherTableCodes)}`);
          assert.ok(teacherTableCodes.some((c) => c.trim() === "FSF") && teacherTableCodes.some((c) => c.trim() === "MHR") && teacherTableCodes.some((c) => c.trim() === "AKS"));
          // Zero leaks of unscheduled teachers, unresolved codes, query emails, or private students
          for (const forbidden of ["UNSCH", "01700-999999", "unsch-private@example.invalid", "Unresolved Code", "private-query@example.invalid", "private-lead@example.invalid", "PRIV-STU-001", "Private Student Secret", "01999-888777", "priv-stu@example.invalid"]) {
            assert.ok(!v2Text.includes(forbidden), `v2 official page leaked ${forbidden}`);
          }
          await assertZeroOverflow(anon.page, "public-official-v6-1440");
          await runAxe(anon.page, "public-official-v6-1440");
          await anon.page.screenshot({ path: `${CAPTURES}/03-public-official-v6-1440.png`, fullPage: true });
          await anon.page.pdf({ path: `${CAPTURES}/03-public-official-v6.pdf`, format: "A4", landscape: true, printBackground: true });
          assert.ok((await stat(`${CAPTURES}/03-public-official-v6.pdf`)).size > 1000, "v6 PDF non-empty");

          for (const [w, name] of [[390, "04-public-official-v6-390"], [320, "05-public-official-v6-320"]] as const) {
            await anon.page.setViewportSize({ width: w, height: 844 });
            await assertZeroOverflow(anon.page, name);
            await runAxe(anon.page, name);
            await anon.page.screenshot({ path: `${CAPTURES}/${name}.png`, fullPage: true });
          }

          // Interactive /public/routine + CSV export parity
          await anon.page.setViewportSize({ width: 1440, height: 960 });
          await anon.page.goto(`${ORIGIN}/public/routine`, { waitUntil: "networkidle" });
          await assertZeroOverflow(anon.page, "public-routine-1440");
          await runAxe(anon.page, "public-routine-1440");
          await anon.page.screenshot({ path: `${CAPTURES}/06-public-routine-1440.png`, fullPage: true });

          const csvRes = await fetch(`${ORIGIN}/public/routine/export`);
          assert.equal(csvRes.status, 200, "public CSV export returns 200");
          const csvBody = await csvRes.text();
          assert.ok(csvBody.includes("CSE-2401"), "public CSV contains published class");
          for (const secretStr of ["01700-111111", "fsf@example.invalid", "01800-111111", "01700-333333", "PRIV-STU-001"]) {
            assert.ok(!csvBody.includes(secretStr), `public CSV leaked contact ${secretStr}`);
          }

          // ---------------------------------------------------------------
          // 4. Opt-out immutability in browser (teacher edit + /publications opt-outs)
          // ---------------------------------------------------------------
          await coord.page.goto(`${ORIGIN}/teachers/${fsfId}/edit`, { waitUntil: "networkidle" });
          await coord.page.getByLabel(/Include mobile in published public routine/i).uncheck();
          await coord.page.getByLabel(/Include email in published public routine/i).uncheck();
          await assertZeroOverflow(coord.page, "teacher-edit-optout-1440");
          await runAxe(coord.page, "teacher-edit-optout-1440");
          await coord.page.screenshot({ path: `${CAPTURES}/07-teacher-edit-optout-1440.png`, fullPage: true });
          await coord.page.getByRole("button", { name: /Save/i }).click();
          await coord.page.waitForURL((u) => !u.pathname.endsWith("/edit"), { timeout: 10_000 });

          await coord.page.goto(`${ORIGIN}/publications`, { waitUntil: "networkidle" });
          await coord.page.getByText("Public contact opt-outs (D-02)").click();
          const crBox = coord.page.locator('div[aria-label="Class representative opt-outs"] input[type="checkbox"]').first();
          await crBox.click();
          await coord.page.locator('div[aria-label="Class representative opt-outs"]').getByText(/Opted out/i).first().waitFor({ state: "visible", timeout: 10_000 });
          const qcBox = coord.page.locator('div[aria-label="Query contact opt-outs"] input[type="checkbox"]').first();
          await qcBox.click();
          await coord.page.locator('div[aria-label="Query contact opt-outs"]').getByText(/Opted out/i).first().waitFor({ state: "visible", timeout: 10_000 });
          await assertZeroOverflow(coord.page, "publications-optouts-1440");
          await runAxe(coord.page, "publications-optouts-1440");
          await coord.page.screenshot({ path: `${CAPTURES}/08-publications-optouts-1440.png`, fullPage: true });

          // Live public v2 MUST be unchanged before v3 is published!
          await anon.page.goto(`${ORIGIN}/public/routine/official`, { waitUntil: "networkidle" });
          const stillV2 = await anon.page.locator("body").innerText();
          assert.ok(stillV2.includes("01700-111111") && stillV2.includes("fsf@example.invalid") && stillV2.includes("01800-111111") && stillV2.includes("01700-333333"), "v2 must remain immutable after opt-out");

          // Submit, approve, publish v3
          await coord.page.getByLabel(/What changed and why/i).fill("Publish v3 applying FSF, CR and query contact opt-outs");
          await coord.page.getByRole("button", { name: "Submit for approval" }).click();
          await coord.page.getByText("Waiting for another approver").waitFor({ state: "visible", timeout: 10_000 });

          await approver.page.reload({ waitUntil: "networkidle" });
          await approver.page.getByRole("button", { name: "Approve" }).click();
          const confirmApp3 = approver.page.getByRole("dialog");
          await confirmApp3.waitFor({ state: "visible" });
          await confirmApp3.getByRole("button", { name: "Approve" }).click();
          await approver.page.getByText(/Approved — ready to publish as v3/i).waitFor({ state: "visible", timeout: 10_000 });

          await coord.page.reload({ waitUntil: "networkidle" });
          await coord.page.getByRole("button", { name: "Publish v3" }).click();
          const confirmPub3 = coord.page.getByRole("dialog");
          await confirmPub3.waitFor({ state: "visible" });
          await confirmPub3.getByRole("button", { name: "Publish v3" }).click();
          await coord.page.getByText(/Published as version 3|Version 3/i).first().waitFor({ state: "visible", timeout: 10_000 });

          // Live public v3 now hides opted-out phones/emails while keeping MHR/AKS/other query contacts!
          await anon.page.goto(`${ORIGIN}/public/routine/official`, { waitUntil: "networkidle" });
          const v3Text = await anon.page.locator("body").innerText();
          for (const optedOut of ["01700-111111", "fsf@example.invalid", "01800-111111", "01700-333333"]) {
            assert.ok(!v3Text.includes(optedOut), `v3 must omit opted-out contact ${optedOut}`);
          }
          assert.ok(v3Text.includes("01700-222222") && v3Text.includes("aks@example.invalid") && v3Text.includes("01700-444444"), "non-opted-out contacts stay visible in v3");
          const v3QueryText = await anon.page.locator(".official-contacts").innerText();
          assert.ok(v3QueryText.includes("Mobile —"), "opted-out query contact shows explicit 'Mobile —'");
          assert.ok(!/Mobile\s*(?:\r?\n|$)/.test(v3QueryText), "v3 has no dangling 'Mobile ' label");

          // Historical v2 archive still preserves v2 frozen contacts!
          const viewer = await makeContext(browser, "viewer", 1440, 960);
          await viewer.page.goto(`${ORIGIN}/terms/${termId}/publications/${v2Id}/official`, { waitUntil: "networkidle" });
          const v2ArchiveText = await viewer.page.locator("body").innerText();
          assert.ok(v2ArchiveText.includes("01700-111111") && v2ArchiveText.includes("fsf@example.invalid"), "archived v2 preserves frozen contacts");

          // ---------------------------------------------------------------
          // 5. All 7 roles + unlinked teacher + zero-role /forbidden navigation & direct-URL checks
          // ---------------------------------------------------------------
          const roleNavExpectations: Array<{
            role: keyof typeof sessions;
            mustHave: string[];
            mustNotHave: string[];
            deniedUrls: string[];
          }> = [
            { role: "sysAdmin", mustHave: ["People & access", "Decisions & settings", "Certificates", "Students", "Publications"], mustNotHave: ["My routine"], deniedUrls: [] },
            { role: "acadAdmin", mustHave: ["Students", "Certificates", "Decisions & settings", "Duties", "Extra class load"], mustNotHave: ["People & access", "Publications", "Cross-department commitments"], deniedUrls: ["/access", "/od"] },
            { role: "coord", mustHave: ["Publications", "My routine", "Cross-department commitments", "Duties"], mustNotHave: ["People & access", "Decisions & settings", "Certificates", "Students"], deniedUrls: ["/access", "/certificates", "/students"] },
            { role: "approver", mustHave: ["Publications", "Duties", "Extra class load", "Certificates"], mustNotHave: ["People & access", "Decisions & settings", "Students"], deniedUrls: ["/access", "/students", "/od"] },
            { role: "teacherLinked", mustHave: ["My routine", "Attendance", "Extra class load"], mustNotHave: ["People & access", "Decisions & settings", "Publications", "Students", "Certificates", "Duties"], deniedUrls: ["/access", "/students", "/certificates", "/duties", "/od"] },
            { role: "teacherUnlinked", mustHave: ["Attendance", "Extra class load"], mustNotHave: ["My routine", "People & access", "Decisions & settings", "Publications", "Students", "Certificates", "Duties"], deniedUrls: ["/access", "/students", "/certificates", "/duties", "/od"] },
            { role: "accounts", mustHave: ["Extra class load"], mustNotHave: ["My routine", "People & access", "Decisions & settings", "Publications", "Students", "Certificates", "Attendance", "Duties"], deniedUrls: ["/access", "/students", "/certificates", "/duties", "/od"] },
            { role: "viewer", mustHave: ["Dashboard", "Routine builder", "Teachers"], mustNotHave: ["My routine", "People & access", "Decisions & settings", "Publications", "Students", "Certificates", "Duties", "Extra class load", "Attendance"], deniedUrls: ["/access", "/students", "/certificates", "/duties", "/od"] },
          ];

          for (const exp of roleNavExpectations) {
            const c = await makeContext(browser, exp.role, 1440, 960);
            try {
              await c.page.goto(`${ORIGIN}/`, { waitUntil: "networkidle" });
              const navLinks = (await c.page.locator('nav[aria-label="Main"] a').allInnerTexts()).map((s) => s.trim());
              for (const must of exp.mustHave) {
                assert.ok(navLinks.includes(must), `${exp.role} nav missing "${must}"; got ${JSON.stringify(navLinks)}`);
              }
              for (const mustNot of exp.mustNotHave) {
                assert.ok(!navLinks.includes(mustNot), `${exp.role} nav should hide "${mustNot}"; got ${JSON.stringify(navLinks)}`);
              }
              for (const deniedUrl of exp.deniedUrls) {
                await c.page.goto(`${ORIGIN}${deniedUrl}`, { waitUntil: "networkidle" });
                const bodyText = await c.page.locator("body").innerText();
                const isDenied = c.page.url().includes("/forbidden")
                  || bodyText.includes("Access not granted")
                  || bodyText.includes("Managing certificates requires")
                  || bodyText.includes("Assigning duties needs");
                assert.ok(isDenied, `${exp.role} visiting ${deniedUrl} must be denied (got ${c.page.url()})`);
              }
            } finally {
              await c.ctx.close();
            }
          }

          // Zero-role signed-in user -> redirected to /forbidden -> Sign out button clears session!
          const zr = await makeContext(browser, "zeroRole", 1440, 960);
          await zr.page.goto(`${ORIGIN}/`, { waitUntil: "networkidle" });
          assert.ok(zr.page.url().includes("/forbidden"), `zeroRole must redirect to /forbidden; got ${zr.page.url()}`);
          const zrText = await zr.page.locator("body").innerText();
          assert.ok(zrText.includes("Access not granted") && zrText.includes("Signed in as") && zrText.includes("View the published routine"), "/forbidden GateLayout content");
          await assertZeroOverflow(zr.page, "forbidden-1440");
          await runAxe(zr.page, "forbidden-1440");
          await zr.page.screenshot({ path: `${CAPTURES}/09-forbidden-1440.png`, fullPage: true });
          await zr.page.setViewportSize({ width: 390, height: 844 });
          await assertZeroOverflow(zr.page, "forbidden-390");
          await runAxe(zr.page, "forbidden-390");
          await zr.page.screenshot({ path: `${CAPTURES}/10-forbidden-390.png`, fullPage: true });
          await zr.page.getByRole("button", { name: "Sign out" }).click();
          await zr.page.waitForURL((u) => u.pathname === "/login", { timeout: 10_000 });
          await zr.ctx.close();

          // ---------------------------------------------------------------
          // 6. Login gate, hostile ?next=, ?error=google, Tab order & mobile drawer
          // ---------------------------------------------------------------
          await anon.page.setViewportSize({ width: 1440, height: 960 });
          await anon.page.goto(`${ORIGIN}/login?next=//evil.example&error=google`, { waitUntil: "networkidle" });
          const loginText = await anon.page.locator("body").innerText();
          assert.ok(loginText.includes("Sign in"), "/login heading visible");
          assert.ok(await anon.page.locator('[role="alert"]').count() > 0, "/login?error=google displays alert");
          const hiddenNextVal = await anon.page.locator('input[name="next"]').inputValue().catch(() => "/");
          assert.equal(hiddenNextVal.startsWith("//"), false, "hostile next downgraded to /");

          // Keyboard Tab order reaches email & password inputs
          await anon.page.getByLabel(/Email/i).focus();
          await anon.page.keyboard.press("Tab");
          const nextFocusedTag = await anon.page.evaluate(() => (document.activeElement as HTMLElement | null)?.tagName ?? "");
          assert.ok(["INPUT", "BUTTON", "A"].includes(nextFocusedTag), `Tab moved focus cleanly to ${nextFocusedTag}`);
          await assertZeroOverflow(anon.page, "login-1440");
          await runAxe(anon.page, "login-1440");
          await anon.page.screenshot({ path: `${CAPTURES}/11-login-1440.png`, fullPage: true });

          for (const [w, name] of [[390, "12-login-390"], [320, "13-login-320"]] as const) {
            await anon.page.setViewportSize({ width: w, height: 844 });
            await assertZeroOverflow(anon.page, name);
            await runAxe(anon.page, name);
            await anon.page.screenshot({ path: `${CAPTURES}/${name}.png`, fullPage: true });
          }

          // Mobile navigation drawer + Esc focus restoration at 390 px and 320 px
          await coord.page.setViewportSize({ width: 390, height: 844 });
          await coord.page.goto(`${ORIGIN}/publications`, { waitUntil: "networkidle" });
          await assertZeroOverflow(coord.page, "portal-mobile-390");
          await runAxe(coord.page, "portal-mobile-390");
          const openNav = coord.page.getByRole("button", { name: "Open navigation" });
          await openNav.click();
          await coord.page.getByRole("dialog", { name: "Navigation" }).waitFor({ state: "visible" });
          await coord.page.screenshot({ path: `${CAPTURES}/14-portal-mobile-390.png` });
          await coord.page.keyboard.press("Escape");
          await coord.page.getByRole("dialog", { name: "Navigation" }).waitFor({ state: "hidden" });
          const restoredLabel = await coord.page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("aria-label") ?? "");
          assert.equal(restoredLabel, "Open navigation", "Esc must restore focus to Open navigation button");
          await coord.page.setViewportSize({ width: 320, height: 740 });
          await assertZeroOverflow(coord.page, "portal-mobile-320");

          await anon.ctx.close();
          await coord.ctx.close();
          await approver.ctx.close();
          await viewer.ctx.close();

          console.log("AUTH-01A compiled Edge review PASSED (7 roles + /forbidden + D-02 v5->v6->opt-out + 1440/390/320 + A4 PDF + CSV + 0 axe violations, 14 captures).");
        } finally {
          await browser.close();
        }
      }

      if (serve) {
        console.log(`\nAUTH-01A owner review server ready:`);
        console.log(`  Sign-in helper:  ${CONTROL_ORIGIN}`);
        console.log(`  Public official: ${ORIGIN}/public/routine/official`);
        console.log(`  Publications:    ${ORIGIN}/publications`);
        console.log(`  Press Ctrl+C to stop and clean up disposable PostgreSQL.\n`);
        await new Promise<void>((resolve) => {
          process.on("SIGINT", () => resolve());
          process.on("SIGTERM", () => resolve());
        });
      }
    } finally {
      control.close();
      nextServer.kill("SIGTERM");
    }
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
