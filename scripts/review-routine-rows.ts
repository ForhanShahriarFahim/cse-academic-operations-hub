/**
 * RB-02A (#33 L1) compiled Edge + A4 Landscape Draft Print + WCAG 2.1 AA axe
 * review and runnable owner review server on disposable PostgreSQL 17.11
 * (never opens the institutional database).
 *
 * Usage:
 *   npx tsx scripts/review-routine-rows.ts --check   (automated 1440/390/320 + A4 PDF + CSV + axe)
 *   npx tsx scripts/review-routine-rows.ts --serve   (stays up for manual owner review on port 3266/3267)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { postgresChildEnv } from "./safety/app-env";
import { postgresDatabase, withHandle } from "./safety/database";
import { populateSummerFixture } from "./safety/fixture";
import { withDisposableCluster } from "./safety/pg-cluster";
import { signedCookie } from "./ux-review";

const APP_PORT = 3266;
const CONTROL_PORT = 3267;
const ORIGIN = `http://localhost:${APP_PORT}`;
const CONTROL_ORIGIN = `http://localhost:${CONTROL_PORT}`;
const CAPTURES = ".tmp/rb-02a/browser";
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

async function main() {
  const serve = process.argv.includes("--serve");
  const check = process.argv.includes("--check") || !serve;

  await withDisposableCluster(process.env.SAFE01_PG_BIN || "F:/AI/tools/pgsql-17.11/pgsql/bin", async (cluster) => {
    const target = await cluster.createDatabase("safe01_rb02a_browser");
    const database = postgresDatabase(target, () => cluster.dropDatabase(target));
    const mkToken = () => randomBytes(24).toString("base64url");
    const sessions = {
      coordinator: { token: mkToken() },
      viewer: { token: mkToken() },
      admin: { token: mkToken() },
    };

    const SECRET_PHONE = "+880-1799-887766";
    const SECRET_EMAIL = "private-secret-rb02a@example.invalid";

    await withHandle(database, async (h) => {
      await database.migrate(h);
      const summer = await populateSummerFixture(h.db);
      const cseId = Number((await h.client.query<{ id: number }>("select id from departments where code = 'CSE'")).rows[0].id);
      const eeeId = Number((await h.client.query<{ id: number }>("insert into departments(code, name) values('EEE', 'Electrical Engineering') on conflict (code) do update set name = excluded.name returning id")).rows[0].id);

      const t1 = Number((await h.client.query<{ id: number }>("select id from teachers order by id limit 1")).rows[0].id);
      // Plant private phone & email on teacher 1 to assert zero leakage into /routine
      await h.client.query("update teachers set phone_private = $1, email = $2 where id = $3", [SECRET_PHONE, SECRET_EMAIL, t1]);

      const t2 = Number((await h.client.query<{ id: number }>(
        "insert into teachers(short_code, full_name, designation, employment_type, home_department_id, status) values('MHR', 'Mahmudul Hasan', 'Assistant Professor', 'full_time', $1, 'active') returning id",
        [cseId],
      )).rows[0].id);
      const tEee = Number((await h.client.query<{ id: number }>(
        "insert into teachers(short_code, full_name, designation, employment_type, home_department_id, status) values('RKA', 'Rashedul Karim', 'Lecturer', 'full_time', $1, 'on_leave') returning id",
        [eeeId],
      )).rows[0].id);
      const tUt = Number((await h.client.query<{ id: number }>(
        "insert into teachers(short_code, full_name, designation, employment_type, home_department_id, status) values('UT', 'Upcoming Teacher', null, null, $1, 'vacancy') returning id",
        [cseId],
      )).rows[0].id);
      await h.client.query(
        "insert into teachers(short_code, full_name, designation, employment_type, home_department_id, status) values('OLD', 'Retired Faculty', 'Professor', 'full_time', $1, 'inactive')",
        [cseId],
      );

      const r1 = Number((await h.client.query<{ id: number }>("select id from rooms order by id limit 1")).rows[0].id);
      const rLab = Number((await h.client.query<{ id: number }>(
        "insert into rooms(code, building, room_type, capabilities, capacity, owning_department_id, is_active) values('NB-505', 'New Building', 'lab', '[\"computer\",\"microprocessor\",\"networking\",\"theory\"]'::jsonb, null, $1, true) returning id",
        [cseId],
      )).rows[0].id);
      const rFree = Number((await h.client.query<{ id: number }>(
        "insert into rooms(code, building, room_type, capabilities, capacity, owning_department_id, is_active) values('NB-506', 'New Building', 'classroom', '[\"theory\"]'::jsonb, 45, $1, true) returning id",
        [cseId],
      )).rows[0].id);
      await h.client.query(
        "insert into rooms(code, building, room_type, capabilities, capacity, owning_department_id, is_active) values('NB-199', 'Old Building', 'classroom', '[\"theory\"]'::jsonb, 30, $1, false)",
        [cseId],
      );

      // Reuse existing Diploma batch from populateSummerFixture (or create one if absent)
      const existingDip = await h.client.query<{ id: number }>("select id from batches where stream = 'DIPLOMA' order by id limit 1");
      const dipBatch = existingDip.rows[0]
        ? Number(existingDip.rows[0].id)
        : Number((await h.client.query<{ id: number }>(
          "insert into batches(stream, label, intake, sort_order, status) values('DIPLOMA', '24B', '2024', 5, 'active') returning id",
        )).rows[0].id);
      await h.client.query(
        "insert into batch_term_placements(batch_id, term_id, semester, student_count) values($1, $2, 4, 24) on conflict (batch_id, term_id) do nothing",
        [dipBatch, summer.termId],
      );
      const hscBatch = Number((await h.client.query<{ id: number }>("select id from batches where stream = 'HSC' order by id limit 1")).rows[0].id);

      // Period patterns: HSC Saturday (9:30-10:45, 10:45-12:00, 12:00-13:15, 14:30-15:45) + Diploma Saturday (12:00-13:00, 13:00-14:00, 14:00-15:00, 15:00-16:00)
      const hscPat = Number((await h.client.query<{ id: number }>(
        `insert into period_patterns(term_id, name, periods, breaks)
         values($1, 'RB02A HSC Saturday', '[{"start":570,"end":645},{"start":645,"end":720},{"start":720,"end":795},{"start":870,"end":945}]'::jsonb, '[]'::jsonb)
         returning id`,
        [summer.termId],
      )).rows[0].id);
      const dipPat = Number((await h.client.query<{ id: number }>(
        `insert into period_patterns(term_id, name, periods, breaks)
         values($1, 'RB02A Diploma Saturday', '[{"start":720,"end":780},{"start":780,"end":840},{"start":840,"end":900},{"start":900,"end":960}]'::jsonb, '[]'::jsonb)
         returning id`,
        [summer.termId],
      )).rows[0].id);
      await h.client.query("delete from day_plans where term_id = $1 and day_of_week = 0", [summer.termId]);
      await h.client.query("insert into day_plans(term_id, stream, batch_id, day_of_week, pattern_id) values($1, 'HSC', null, 0, $2), ($1, 'DIPLOMA', null, 0, $3)", [summer.termId, hscPat, dipPat]);
      await h.client.query("insert into permitted_windows(term_id, stream, batch_id, day_of_week, start_minutes, end_minutes) values($1, 'HSC', null, 0, 570, 945), ($1, 'DIPLOMA', null, 0, 720, 960)", [summer.termId]);

      // Courses & groups:
      // 1) Diploma class overlapping with Teacher 1's HSC class at 12:00-13:15 (creates cross-stream 2-lane clash!)
      const cDip = Number((await h.client.query<{ id: number }>(
        "insert into courses(code, title, credits, course_type, semester, owning_department_id) values('CSE-2401', 'Algorithms (Diploma)', '3.0', 'theory', 4, $1) returning id",
        [cseId],
      )).rows[0].id);
      const offDip = Number((await h.client.query<{ id: number }>(
        "insert into course_offerings(term_id, course_id, batch_id) values($1, $2, $3) returning id",
        [summer.termId, cDip, dipBatch],
      )).rows[0].id);
      const grpDip = Number((await h.client.query<{ id: number }>(
        "insert into teaching_groups(term_id, course_id, delivery_mode) values($1, $2, 'fixed') returning id",
        [summer.termId, cDip],
      )).rows[0].id);
      await h.client.query("insert into teaching_group_offerings(teaching_group_id, offering_id) values($1, $2)", [grpDip, offDip]);
      await h.client.query("insert into teaching_requirements(teaching_group_id, required_meetings_per_week, expected_weekly_minutes) values($1, 1, 60)", [grpDip]);
      const mDip = Number((await h.client.query<{ id: number }>(
        "insert into meetings(teaching_group_id, day_of_week, start_minutes, end_minutes) values($1, 0, 780, 840) returning id",
        [grpDip],
      )).rows[0].id);
      await h.client.query("insert into meeting_teachers(meeting_id, teacher_id, role) values($1, $2, 'instructor')", [mDip, t1]);
      await h.client.query("insert into meeting_rooms(meeting_id, room_id, room_role) values($1, $2, 'primary')", [mDip, rFree]);

      // Put an HSC class for t1 at 12:00-13:15 in r1 so 12:00-13:15 and 13:00-14:00 visibly overlap!
      const hscGroup = Number((await h.client.query<{ id: number }>("select id from teaching_groups where term_id = $1 order by id limit 1", [summer.termId])).rows[0].id);
      const mHscClash = Number((await h.client.query<{ id: number }>(
        "insert into meetings(teaching_group_id, day_of_week, start_minutes, end_minutes) values($1, 0, 720, 795) returning id",
        [hscGroup],
      )).rows[0].id);
      await h.client.query("insert into meeting_teachers(meeting_id, teacher_id, role) values($1, $2, 'instructor')", [mHscClash, t1]);
      await h.client.query("insert into meeting_rooms(meeting_id, room_id, room_role) values($1, $2, 'primary')", [mHscClash, r1]);

      // 2) Unscheduled group allocated to MHR (t2) ONLY via workload_allocations on a fresh HSC batch (free at 12:00-13:15!)
      const hscBatch2 = Number((await h.client.query<{ id: number }>(
        "insert into batches(stream, label, intake, sort_order, status) values('HSC', '28B', '2025', 15, 'active') returning id",
      )).rows[0].id);
      await h.client.query(
        "insert into batch_term_placements(batch_id, term_id, semester, student_count) values($1, $2, 3, 28)",
        [hscBatch2, summer.termId],
      );
      const cUnsched = Number((await h.client.query<{ id: number }>(
        "insert into courses(code, title, credits, course_type, semester, owning_department_id) values('CSE-3109', 'Operating Systems', '3.0', 'theory', 5, $1) returning id",
        [cseId],
      )).rows[0].id);
      const offUnsched = Number((await h.client.query<{ id: number }>(
        "insert into course_offerings(term_id, course_id, batch_id) values($1, $2, $3) returning id",
        [summer.termId, cUnsched, hscBatch2],
      )).rows[0].id);
      const grpUnsched = Number((await h.client.query<{ id: number }>(
        "insert into teaching_groups(term_id, course_id, delivery_mode) values($1, $2, 'fixed') returning id",
        [summer.termId, cUnsched],
      )).rows[0].id);
      await h.client.query("insert into teaching_group_offerings(teaching_group_id, offering_id) values($1, $2)", [grpUnsched, offUnsched]);
      await h.client.query("insert into teaching_requirements(teaching_group_id, required_meetings_per_week, expected_weekly_minutes) values($1, 2, 150)", [grpUnsched]);
      await h.client.query("insert into workload_allocations(term_id, teacher_id, teaching_group_id, units, allocation_method) values($1, $2, $3, '3.00', 'manual')", [summer.termId, t2, grpUnsched]);

      // 3) Class held by UT vacancy + class with NO teacher & NO room (pinned unassigned row!)
      const mUt = Number((await h.client.query<{ id: number }>(
        "insert into meetings(teaching_group_id, day_of_week, start_minutes, end_minutes) values($1, 0, 645, 720) returning id",
        [hscGroup],
      )).rows[0].id);
      await h.client.query("insert into meeting_teachers(meeting_id, teacher_id, role) values($1, $2, 'instructor')", [mUt, tUt]);
      await h.client.query("insert into meeting_rooms(meeting_id, room_id, room_role) values($1, $2, 'primary')", [mUt, rFree]);

      await h.client.query("insert into meetings(teaching_group_id, day_of_week, start_minutes, end_minutes) values($1, 0, 870, 945)", [hscGroup]);

      // 4) External commitments: MHR teaching EEE 10:00-11:15 (blocks teacher only) + CE booking r1 13:00-14:30 (blocks room only)
      await h.client.query(
        `insert into external_commitments(term_id, kind, completeness_level, counterpart_department, teacher_id, room_id, course_label, day_of_week, start_minutes, end_minutes, verification_status, effective_from, effective_to)
         values($1, 'teaching', 'A', 'EEE', $2, $3, 'EEE-1102', 0, 600, 675, 'pending', '2026-07-01', '2026-09-30'),
               ($1, 'room_reservation', 'C', 'CE', null, $4, 'CE-Lab', 0, 780, 870, 'verified', null, null)`,
        [summer.termId, t2, rFree, r1],
      );

      // 5) Dated Saturday room maintenance on NB-505 (10:00-12:00 within Summer 2026)
      await h.client.query(
        `insert into room_unavailability(room_id, start_date, end_date, weekdays, start_minutes, end_minutes, reason)
         values($1, '2026-07-04', '2026-08-29', '{0}', 600, 720, 'Projector repair')`,
        [rLab],
      );

      // Keep tEee referenced cleanly (on_leave badge)
      assert.ok(tEee > 0);

      // Sessions
      await h.client.query("insert into auth_session(id, expires_at, token, user_id) values('rb02a-admin', now() + interval '1 day', $1, 'synthetic-auth-user')", [sessions.admin.token]);

      const addRoleUser = async (key: keyof typeof sessions, email: string, name: string, role: string, deptId: number | null) => {
        const authId = `rb02a-auth-${key}`;
        await h.client.query("insert into auth_user(id, name, email, email_verified) values($1, $2, $3, true)", [authId, name, email]);
        await h.client.query("insert into auth_session(id, expires_at, token, user_id) values($1, now() + interval '1 day', $2, $3)", [`rb02a-sess-${key}`, sessions[key].token, authId]);
        const userId = Number((await h.client.query<{ id: number }>(
          "insert into portal_users(email, display_name, status) values($1, $2, 'active') returning id",
          [email, name],
        )).rows[0].id);
        await h.client.query(
          "insert into role_assignments(user_id, role, department_id, granted_by_user_id, active_from) values($1, $2, $3, $4, '2026-05-02T00:00:00Z')",
          [userId, role, deptId, summer.adminUserId],
        );
      };

      await addRoleUser("coordinator", "rb02a-coord@example.invalid", "Synthetic Routine Coordinator", "routine_coordinator", cseId);
      await addRoleUser("viewer", "rb02a-viewer@example.invalid", "Synthetic Read-only Viewer", "read_only_viewer", cseId);
    });

    const secret = "synthetic-rb-02a-edge-review-secret";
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
        const dest = url.searchParams.get("to") || "/routine?rows=teachers&day=0";
        res.writeHead(302, {
          "Set-Cookie": `better-auth.session_token=${cookie}; Path=/; HttpOnly; SameSite=Lax`,
          Location: `${ORIGIN}${dest}`,
        });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body style="font-family:system-ui;padding:2rem;max-width:44rem;margin:auto;background:#f5f3ec;color:#101d16">
        <h1>RB-02A Synthetic Owner Review</h1>
        <p>Sign in directly as a synthetic role (disposable PostgreSQL 17.11; institutional database never opened):</p>
        <ul>
          <li><a href="/?as=coordinator&to=/routine?rows=teachers&day=0">Routine Coordinator — Teacher rows (Saturday)</a></li>
          <li><a href="/?as=coordinator&to=/routine?rows=rooms&day=0">Routine Coordinator — Room rows (Saturday)</a></li>
          <li><a href="/?as=coordinator&to=/routine?stream=HSC&view=day&day=0&batch=all">Routine Coordinator — Batch rows (unchanged)</a></li>
          <li><a href="/?as=viewer&to=/routine?rows=teachers&day=0">Read-only Viewer — Teacher rows (view-only check)</a></li>
          <li><a href="/?as=viewer&to=/routine?rows=rooms&day=0">Read-only Viewer — Room rows (view-only check)</a></li>
        </ul>
      </body></html>`);
    });

    await new Promise<void>((resolve) => control.listen(CONTROL_PORT, "127.0.0.1", resolve));

    try {
      await waitForServer(`${ORIGIN}/login`);

      if (check) {
        await mkdir(CAPTURES, { recursive: true });
        const axeSource = await readFile(requireFromRepo.resolve("axe-core/axe.min.js"), "utf8");
        const browser = await chromium.launch({ channel: "msedge", headless: true });

        const openAs = async (role: keyof typeof sessions) => {
          const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
          await ctx.addCookies([{
            name: "better-auth.session_token",
            value: signedCookie(secret, sessions[role].token),
            domain: "localhost",
            path: "/",
            httpOnly: true,
            sameSite: "Lax",
          }]);
          const page = await ctx.newPage();
          return { ctx, page };
        };

        const checkAxeAndOverflow = async (page: import("playwright").Page, label: string, widths = [1440, 390, 320]) => {
          for (const w of widths) {
            await page.setViewportSize({ width: w, height: 900 });
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
            assert.equal(overflow, 0, `${label} overflow at ${w}px: ${overflow}px`);
            await page.addScriptTag({ content: axeSource });
            const axe = await page.evaluate(async () => {
              const wObj = window as unknown as { axe: { run: (el: Document, opts: object) => Promise<{ violations: Array<{ id: string; impact: string; nodes: unknown[] }> }> } };
              return wObj.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
            });
            assert.equal(axe.violations.length, 0, `${label} axe violations at ${w}px: ${JSON.stringify(axe.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length })))}`);
          }
          await page.setViewportSize({ width: 1440, height: 900 });
        };

        // 1. Anonymous visitor redirects to /login (AC-06)
        {
          const ctx = await browser.newContext();
          const page = await ctx.newPage();
          await page.goto(`${ORIGIN}/routine?rows=teachers&day=0`, { waitUntil: "networkidle" });
          assert.ok(page.url().includes("/login"), `anonymous should redirect to /login, got ${page.url()}`);
          await ctx.close();
        }

        // 2. Coordinator flows (AC-01–AC-08)
        {
          const { ctx, page } = await openAs("coordinator");

          // Batch mode preserved + CSV download unchanged
          await page.goto(`${ORIGIN}/routine?stream=HSC&view=day&day=0&batch=all`, { waitUntil: "networkidle" });
          assert.ok(await page.getByRole("button", { name: "Batches", pressed: true }).isVisible());
          const csvRes = await ctx.request.get(`${ORIGIN}/routine/export?stream=HSC&view=day&day=0&batch=all`);
          assert.equal(csvRes.status(), 200);
          const csvBody = await csvRes.text();
          assert.equal(csvBody.charCodeAt(0), 0xfeff, "UTF-8 BOM preserved");

          // Switch to Teachers rows -> URL updates & survives reload
          await page.getByRole("button", { name: "Teachers" }).click();
          await page.waitForURL(/rows=teachers/);
          await page.reload({ waitUntil: "networkidle" });
          assert.ok(page.url().includes("rows=teachers"), "rows=teachers survives reload");

          // Privacy check: ZERO private phone/email in HTML
          const htmlTeachers = await page.content();
          assert.ok(!htmlTeachers.includes(SECRET_PHONE), "private phone must not leak to /routine");
          assert.ok(!htmlTeachers.includes(SECRET_EMAIL), "private email must not leak to /routine");

          // Verify cross-stream classes, pinned No teacher assigned, UT vacancy, OD commitment in visible timeline grid
          const teacherGrid = page.getByRole("region", { name: /Teacher timeline grid for Saturday/ });
          assert.ok(await teacherGrid.getByText("No teacher assigned").first().isVisible());
          assert.ok(await teacherGrid.getByText("CSE-2401").first().isVisible(), "Diploma class visible in Teacher rows on Saturday");
          assert.ok(await teacherGrid.getByText("OD · EEE").first().isVisible(), "Teacher-blocking OD visible");
          assert.ok(await teacherGrid.getByText("Vacancy").first().isVisible(), "UT vacancy badge visible");
          assert.equal(await teacherGrid.getByText("OLD", { exact: true }).count(), 0, "unreferenced inactive teacher hidden from Active scope");

          await checkAxeAndOverflow(page, "coordinator-teachers");
          await page.screenshot({ path: `${CAPTURES}/01-teachers-desktop-1440.png`, fullPage: true });
          await page.setViewportSize({ width: 390, height: 844 });
          await page.screenshot({ path: `${CAPTURES}/02-teachers-mobile-390.png`, fullPage: true });
          await page.setViewportSize({ width: 1440, height: 900 });

          // Print A4 landscape PDF for Teacher rows
          await page.emulateMedia({ media: "print" });
          assert.ok(await page.getByText("Teacher Day Schedule (Working Draft) — Saturday").isVisible(), "Teacher print heading visible in print media");
          const teacherPdf = await page.pdf({ format: "A4", landscape: true, printBackground: true });
          await writeFile(`${CAPTURES}/03-teachers-a4-landscape.pdf`, teacherPdf);
          assert.equal(teacherPdf.subarray(0, 5).toString("ascii"), "%PDF-");
          await page.emulateMedia({ media: "screen" });

          // Click a class -> opens ClassPanel, outlines related, Esc closes and returns focus
          const dipCard = teacherGrid.getByRole("button", { name: /^CSE-2401,/ }).first();
          await dipCard.click();
          const side = page.locator("aside[aria-labelledby]");
          await side.getByRole("heading", { name: /CSE-2401/ }).waitFor({ timeout: 5_000 });
          await side.getByLabel("Day", { exact: true }).focus();
          await page.keyboard.press("Escape");
          await side.getByRole("heading", { name: "Needs attention" }).waitFor({ timeout: 5_000 });
          const focusedLabel = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
          assert.ok(focusedLabel.startsWith("CSE-2401,"), `Esc should restore focus to clicked card, got: ${focusedLabel}`);

          // Test Free during filter + prefilled New class from MHR free gap + Save + Delete
          await page.getByLabel("Free during").selectOption("720-795");
          await page.getByRole("status").filter({ hasText: /Showing \d+ of \d+ teachers/ }).waitFor();
          const mhrAdd = teacherGrid.getByRole("button", { name: /Add a class for MHR at 12:00/ }).first();
          await mhrAdd.click();
          await side.getByRole("heading", { name: /New class/ }).waitFor({ timeout: 5_000 });
          const grpSelect = side.getByLabel("Teaching group");
          // CSE-3109 was allocated to MHR via workload_allocations only!
          const osOpt = await grpSelect.locator("optgroup[label='Allocated to MHR'] option").filter({ hasText: "CSE-3109" }).getAttribute("value");
          assert.ok(osOpt, "unscheduled allocated group CSE-3109 should appear under Allocated to MHR");
          await grpSelect.selectOption(osOpt!);
          const roomCombo = side.getByRole("combobox", { name: /Room/ });
          await roomCombo.click();
          await side.getByRole("listbox", { name: /Room/ }).getByRole("option").filter({ hasText: "NB-505" }).click();
          await side.getByRole("status").filter({ hasText: /No clashes/ }).waitFor({ timeout: 5_000 });
          await side.getByRole("button", { name: "Add class" }).click();
          await page.getByRole("status").filter({ hasText: /scheduled|added|created|CSE-3109/i }).waitFor({ timeout: 10_000 });
          // Clean up created class via panel Delete
          await page.getByLabel("Free during").selectOption("");
          const createdCard = teacherGrid.getByRole("button", { name: /^CSE-3109,/ }).first();
          await createdCard.click();
          await side.getByRole("button", { name: "Delete class" }).click();
          await page.getByRole("dialog", { name: /Delete CSE-3109/ }).getByRole("button", { name: "Delete class" }).click();
          const delNotice = page.getByRole("status").filter({ hasText: /removed/i });
          await delNotice.waitFor({ timeout: 10_000 });

          // Switch to Rooms rows -> verify OD room reservation, dated maintenance, Seats unrecorded, Free during
          await page.getByRole("button", { name: "Rooms" }).click();
          await page.waitForURL(/rows=rooms/);
          await page.reload({ waitUntil: "networkidle" });
          const roomGrid = page.getByRole("region", { name: /Room timeline grid for Saturday/ });
          assert.ok(await roomGrid.getByText("No room assigned").first().isVisible());
          assert.ok(await roomGrid.getByText("OD · CE").first().isVisible(), "CE room reservation visible on Room rows");
          assert.equal(await roomGrid.getByText("OD · EEE").count(), 0, "teaching-only EEE OD must NOT show on Room rows");
          assert.ok(await roomGrid.getByText(/Maintenance · 2026-07-04/).first().isVisible(), "dated maintenance visible with range");
          assert.ok(await roomGrid.getByText(/Seats unrecorded/).first().isVisible(), "unknown capacity shown as Seats unrecorded");

          await checkAxeAndOverflow(page, "coordinator-rooms");
          await page.screenshot({ path: `${CAPTURES}/04-rooms-desktop-1440.png`, fullPage: true });
          await page.setViewportSize({ width: 320, height: 720 });
          await page.screenshot({ path: `${CAPTURES}/05-rooms-mobile-320.png`, fullPage: true });
          await page.setViewportSize({ width: 1440, height: 900 });

          // Free during 9:30-10:45 AM for Labs: NB-505 has maintenance 10:00-12:00 so it is excluded!
          await page.getByLabel("Type").selectOption("lab");
          await page.getByLabel("Free during").selectOption("570-645");
          assert.equal(await roomGrid.getByText("NB-505").count(), 0, "NB-505 excluded during overlapping Saturday maintenance");
          await page.getByLabel("Free during").selectOption("720-795");
          assert.ok(await roomGrid.getByText("NB-505").first().isVisible(), "NB-505 is free at 12:00-1:15 PM (unknown seats != 0)");

          // Print A4 landscape PDF for Room rows
          await page.emulateMedia({ media: "print" });
          assert.ok(await page.getByText("Room Day Schedule (Working Draft) — Saturday").isVisible(), "Room print heading visible in print media");
          const roomPdf = await page.pdf({ format: "A4", landscape: true, printBackground: true });
          await writeFile(`${CAPTURES}/06-rooms-a4-landscape.pdf`, roomPdf);
          assert.equal(roomPdf.subarray(0, 5).toString("ascii"), "%PDF-");
          await page.emulateMedia({ media: "screen" });

          // Switching View -> Week normalizes rows back to Batches
          await page.getByRole("button", { name: "Week" }).click();
          await page.waitForURL(/view=week/);
          assert.ok(!page.url().includes("rows="), "view=week removes rows= param and returns to Batch week document");

          await ctx.close();
        }

        // 3. Read-only viewer inspection (AC-06, AC-07)
        {
          const { ctx, page } = await openAs("viewer");
          await page.goto(`${ORIGIN}/routine?rows=teachers&day=0`, { waitUntil: "networkidle" });
          assert.ok(await page.getByText(/View only — routine coordinators edit the working draft/).isVisible());
          assert.equal(await page.getByRole("button", { name: /\+ Add/ }).count(), 0, "viewer must not see Add buttons");
          const htmlViewer = await page.content();
          assert.ok(!htmlViewer.includes(SECRET_PHONE) && !htmlViewer.includes(SECRET_EMAIL), "viewer must not see private contacts");

          // Clicking a class opens read-only panel with zero Save/Delete controls
          await page.getByRole("button", { name: /^CSE-2401,/ }).first().click();
          const side = page.locator("aside[aria-labelledby]");
          await side.getByRole("heading", { name: /CSE-2401/ }).waitFor({ timeout: 5_000 });
          assert.equal(await side.getByRole("button", { name: "Save changes" }).count(), 0);
          assert.equal(await side.getByRole("button", { name: "Delete class" }).count(), 0);
          await checkAxeAndOverflow(page, "viewer-teachers");
          await page.screenshot({ path: `${CAPTURES}/07-viewer-readonly-1440.png`, fullPage: true });
          await ctx.close();
        }

        await browser.close();
        console.log("RB-02A compiled Edge, 1440/390/320 overflow (0px), A4 landscape PDF, CSV, read-only privacy, and WCAG 2.1 AA axe (0 violations) checks PASSED.");
      }

      if (serve) {
        console.log(`RB-02A synthetic review ready:`);
        console.log(`  Role switcher: ${CONTROL_ORIGIN}`);
        console.log(`  App origin:    ${ORIGIN}/routine?rows=teachers&day=0`);
        console.log("Press Ctrl+C to stop.");
        await new Promise<void>((resolve) => {
          process.on("SIGINT", () => resolve());
          process.on("SIGTERM", () => resolve());
        });
      }
    } finally {
      control.close();
      nextServer.kill();
    }
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
