/**
 * RB-02B (#33 L6) compiled Edge two-coordinator concurrency + mobile + axe
 * review and runnable owner review server on disposable PostgreSQL 17.11
 * (never opens the institutional database).
 *
 * Usage:
 *   npx tsx scripts/review-routine-concurrency.ts --check   (automated two-tab flows + 1440/390/320 + axe + CSV)
 *   npx tsx scripts/review-routine-concurrency.ts --serve   (stays up for manual owner review on port 3270/3271)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { chromium, type BrowserContext, type Page } from "playwright";
import { postgresChildEnv } from "./safety/app-env";
import { postgresDatabase, withHandle } from "./safety/database";
import { populateSummerFixture } from "./safety/fixture";
import { withDisposableCluster } from "./safety/pg-cluster";
import { signedCookie } from "./ux-review";

const APP_PORT = 3270;
const CONTROL_PORT = 3271;
const ORIGIN = `http://localhost:${APP_PORT}`;
const CONTROL_ORIGIN = `http://localhost:${CONTROL_PORT}`;
const CAPTURES = ".tmp/rb-02b/browser";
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
    `axe violations on ${label}: ${JSON.stringify(results.violations.map((v) => ({ id: v.id, impact: v.impact, count: v.nodes.length })))}`,
  );
}

async function assertZeroOverflow(page: Page, label: string) {
  const m = await page.evaluate(() => ({ iw: window.innerWidth, sw: document.documentElement.scrollWidth }));
  assert.equal(Math.max(0, m.sw - m.iw), 0, `${label}: horizontal overflow ${m.sw} > ${m.iw}`);
}

async function setExceptionNote(page: Page, note: string) {
  const checkbox = page.getByLabel(/Approved exception to the class days or times/i);
  if (!(await checkbox.isChecked())) await checkbox.check();
  const input = page.getByLabel(/Approval note/i);
  await input.fill(note);
}

async function main() {
  const serve = process.argv.includes("--serve");
  const check = process.argv.includes("--check") || !serve;

  await withDisposableCluster(process.env.SAFE01_PG_BIN || "F:/AI/tools/pgsql-17.11/pgsql/bin", async (cluster) => {
    const target = await cluster.createDatabase("safe01_rb02b_browser");
    const database = postgresDatabase(target, () => cluster.dropDatabase(target));
    const mkToken = () => randomBytes(24).toString("base64url");
    const sessions = {
      coordA: { token: mkToken(), label: "FSF (Routine coordinator)" },
      coordB: { token: mkToken(), label: "MHR (Routine coordinator)" },
      viewer: { token: mkToken(), label: "Synthetic Read-only Viewer" },
    };

    await withHandle(database, async (h) => {
      await database.migrate(h);
      const summer = await populateSummerFixture(h.db);
      const cseId = Number((await h.client.query<{ id: number }>("select id from departments where code = 'CSE'")).rows[0].id);

      // Clear fixture meetings/attendance so Saturday HSC grid is clean and predictable for two-coordinator flows.
      await h.client.query("delete from attendance_records");
      await h.client.query("delete from attendance_sessions");
      await h.client.query("delete from meeting_teachers");
      await h.client.query("delete from meeting_rooms");
      await h.client.query("delete from meetings");
      await h.client.query("delete from workload_allocations where external_commitment_id is not null");
      await h.client.query("delete from external_commitments");

      const t1 = Number((await h.client.query<{ id: number }>("select id from teachers order by id limit 1")).rows[0].id);
      const t2 = Number((await h.client.query<{ id: number }>(
        "insert into teachers(short_code, full_name, designation, employment_type, home_department_id, status) values('MHR', 'Mahmudul Hasan', 'Assistant Professor', 'full_time', $1, 'active') returning id",
        [cseId],
      )).rows[0].id);
      const t3 = Number((await h.client.query<{ id: number }>(
        "insert into teachers(short_code, full_name, designation, employment_type, home_department_id, status) values('FSF', 'Forhan Shahriar', 'Lecturer', 'full_time', $1, 'active') returning id",
        [cseId],
      )).rows[0].id);

      const r1 = Number((await h.client.query<{ id: number }>("select id from rooms order by id limit 1")).rows[0].id);
      const r2 = Number((await h.client.query<{ id: number }>(
        "insert into rooms(code, building, room_type, capabilities, capacity, owning_department_id, is_active) values('NB-505', 'New Building', 'classroom', '[\"theory\"]'::jsonb, 45, $1, true) returning id",
        [cseId],
      )).rows[0].id);
      const r3 = Number((await h.client.query<{ id: number }>(
        "insert into rooms(code, building, room_type, capabilities, capacity, owning_department_id, is_active) values('NB-506', 'New Building', 'classroom', '[\"theory\"]'::jsonb, 45, $1, true) returning id",
        [cseId],
      )).rows[0].id);

      const hscBatch = Number((await h.client.query<{ id: number }>("select id from batches where stream = 'HSC' order by id limit 1")).rows[0].id);
      const hscPat = Number((await h.client.query<{ id: number }>(
        `insert into period_patterns(term_id, name, periods, breaks)
         values($1, 'RB02B HSC Saturday', '[{"start":570,"end":645},{"start":645,"end":720},{"start":720,"end":795},{"start":870,"end":945}]'::jsonb, '[]'::jsonb)
         returning id`,
        [summer.termId],
      )).rows[0].id);
      await h.client.query("delete from day_plans where term_id = $1 and day_of_week = 0", [summer.termId]);
      await h.client.query("insert into day_plans(term_id, stream, batch_id, day_of_week, pattern_id) values($1, 'HSC', null, 0, $2)", [summer.termId, hscPat]);
      await h.client.query("insert into permitted_windows(term_id, stream, batch_id, day_of_week, start_minutes, end_minutes) values($1, 'HSC', null, 0, 570, 960)", [summer.termId]);

      const addClass = async (code: string, title: string, start: number, end: number, tid: number, rid: number) => {
        const cid = Number((await h.client.query<{ id: number }>(
          "insert into courses(code, title, credits, course_type, semester, owning_department_id) values($1, $2, '3.0', 'theory', 3, $3) returning id",
          [code, title, cseId],
        )).rows[0].id);
        const oid = Number((await h.client.query<{ id: number }>(
          "insert into course_offerings(term_id, course_id, batch_id) values($1, $2, $3) returning id",
          [summer.termId, cid, hscBatch],
        )).rows[0].id);
        const gid = Number((await h.client.query<{ id: number }>(
          "insert into teaching_groups(term_id, course_id, delivery_mode) values($1, $2, 'fixed') returning id",
          [summer.termId, cid],
        )).rows[0].id);
        await h.client.query("insert into teaching_group_offerings(teaching_group_id, offering_id) values($1, $2)", [gid, oid]);
        await h.client.query("insert into teaching_requirements(teaching_group_id, required_meetings_per_week, expected_weekly_minutes) values($1, 1, 75)", [gid]);
        const mid = Number((await h.client.query<{ id: number }>(
          "insert into meetings(teaching_group_id, day_of_week, start_minutes, end_minutes) values($1, 0, $2, $3) returning id",
          [gid, start, end],
        )).rows[0].id);
        await h.client.query("insert into meeting_teachers(meeting_id, teacher_id, role) values($1, $2, 'instructor')", [mid, tid]);
        await h.client.query("insert into meeting_rooms(meeting_id, room_id, room_role) values($1, $2, 'primary')", [mid, rid]);
        return mid;
      };

      await addClass("CSE-2401", "Data Structures", 570, 645, t1, r1);
      await addClass("CSE-2403", "Algorithms", 720, 795, t1, r2);
      await addClass("CSE-2405", "Networks", 645, 720, t2, r3);
      await addClass("CSE-2407", "Operating Systems", 870, 945, t3, r1);

      const addRoleUser = async (key: keyof typeof sessions, email: string, name: string, role: string) => {
        const authId = `rb02b-auth-${key}`;
        await h.client.query("insert into auth_user(id, name, email, email_verified) values($1, $2, $3, true)", [authId, name, email]);
        await h.client.query("insert into auth_session(id, expires_at, token, user_id) values($1, now() + interval '1 day', $2, $3)", [`rb02b-sess-${key}`, sessions[key].token, authId]);
        const userId = Number((await h.client.query<{ id: number }>(
          "insert into portal_users(email, display_name, status) values($1, $2, 'active') returning id",
          [email, name],
        )).rows[0].id);
        await h.client.query(
          "insert into role_assignments(user_id, role, department_id, granted_by_user_id, active_from) values($1, $2, $3, $4, '2026-05-02T00:00:00Z')",
          [userId, role, cseId, summer.adminUserId],
        );
      };

      await addRoleUser("coordA", "rb02b-fsf@example.invalid", sessions.coordA.label, "routine_coordinator");
      await addRoleUser("coordB", "rb02b-mhr@example.invalid", sessions.coordB.label, "routine_coordinator");
      await addRoleUser("viewer", "rb02b-viewer@example.invalid", sessions.viewer.label, "read_only_viewer");
    });

    const secret = "synthetic-rb-02b-edge-review-secret";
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
        const dest = url.searchParams.get("to") || "/routine?stream=HSC&view=day&day=0";
        res.writeHead(302, {
          "Set-Cookie": `better-auth.session_token=${cookie}; Path=/; HttpOnly; SameSite=Lax`,
          Location: `${ORIGIN}${dest}`,
        });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body style="font:15px system-ui;max-width:44rem;margin:2rem auto;padding:1rem">
        <h1>RB-02B Owner Review (disposable synthetic PostgreSQL)</h1>
        <p>Open Coordinator A in a normal window and Coordinator B in a second window (or InPrivate) to test concurrent edits live:</p>
        <ul>
          <li><a href="${CONTROL_ORIGIN}/?as=coordA&to=/routine?stream=HSC%26view=day%26day=0">Sign in as FSF (Routine coordinator A)</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=coordB&to=/routine?stream=HSC%26view=day%26day=0">Sign in as MHR (Routine coordinator B)</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=viewer&to=/routine?stream=HSC%26view=day%26day=0">Sign in as Read-only Viewer</a></li>
        </ul>
      </body></html>`);
    });

    await new Promise<void>((resolve) => control.listen(CONTROL_PORT, "127.0.0.1", resolve));
    await waitForServer(`${ORIGIN}/login`);

    const makeContext = async (browser: Awaited<ReturnType<typeof chromium.launch>>, role: keyof typeof sessions, width: number, height = 900): Promise<{ ctx: BrowserContext; page: Page }> => {
      const ctx = await browser.newContext({ viewport: { width, height } });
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

    try {
      if (check) {
        await mkdir(CAPTURES, { recursive: true });
        const browser = await chromium.launch({ channel: "msedge", headless: true });
        try {
          const url = `${ORIGIN}/routine?stream=HSC&view=day&day=0`;
          const a = await makeContext(browser, "coordA", 1440, 960);
          const b = await makeContext(browser, "coordB", 1440, 960);

          await a.page.goto(url, { waitUntil: "networkidle" });
          await b.page.goto(url, { waitUntil: "networkidle" });

          // --- Flow 1: Stale save + Comparison + Focus + Review my edit again -> Save my version ---
          await a.page.getByRole("button", { name: /CSE-2401/ }).first().click();
          await b.page.getByRole("button", { name: /CSE-2401/ }).first().click();

          await setExceptionNote(b.page, "MHR approved lab swap");
          await b.page.getByRole("button", { name: "Save changes" }).click();
          await b.page.getByText(/CSE-2401 updated\./).waitFor({ timeout: 10_000 });

          await setExceptionNote(a.page, "FSF room change note");
          await a.page.getByRole("button", { name: "Save changes" }).click();

          const alert1 = a.page.getByRole("alert").filter({ hasText: "Not saved: someone changed this class first." });
          await alert1.waitFor({ timeout: 10_000 });
          await alert1.getByText(/MHR \(Routine coordinator\) changed this class at \d{1,2}:\d{2} [AP]M\. Nothing was saved\./).waitFor();
          await alert1.getByText("Saved now").waitFor();
          await alert1.getByText("Your edit").waitFor();
          await alert1.getByText("· Changed").first().waitFor();
          assert.equal(await a.page.getByRole("button", { name: "Save changes" }).isDisabled(), true, "Save disabled while stale conflict unresolved");
          assert.equal(await a.page.getByLabel(/Approval note/i).inputValue(), "FSF room change note", "FSF entries kept intact");

          // Verify focus moved to alert
          const focusedRole = await a.page.evaluate(() => document.activeElement?.getAttribute("role"));
          assert.equal(focusedRole, "alert", "keyboard focus moves onto stale conflict alert");

          await assertZeroOverflow(a.page, "stale save desktop 1440");
          await runAxe(a.page, "stale save desktop 1440");
          await a.page.screenshot({ path: `${CAPTURES}/01-stale-save-desktop-1440.png`, fullPage: true });

          // Click "Review my edit again" -> separate "Save my version" press
          await alert1.getByRole("button", { name: "Review my edit again" }).click();
          await a.page.getByText(/Reviewing your edit against the latest saved version\./).waitFor();
          assert.equal(await a.page.getByLabel(/Approval note/i).inputValue(), "FSF room change note");
          const saveMyVersion = a.page.getByRole("button", { name: "Save my version" });
          await saveMyVersion.waitFor();
          assert.equal(await saveMyVersion.isDisabled(), false);
          await runAxe(a.page, "review my edit again desktop 1440");
          await a.page.screenshot({ path: `${CAPTURES}/02-review-again-desktop-1440.png`, fullPage: true });

          await saveMyVersion.click();
          await a.page.getByText(/CSE-2401 updated\./).waitFor({ timeout: 10_000 });

          // --- Flow 2: Stale save -> "Use the saved version" ---
          await b.page.reload({ waitUntil: "networkidle" });
          await a.page.getByRole("button", { name: /CSE-2401/ }).first().click();
          await b.page.getByRole("button", { name: /CSE-2401/ }).first().click();
          await setExceptionNote(b.page, "MHR latest note");
          await b.page.getByRole("button", { name: "Save changes" }).click();
          await b.page.getByText(/CSE-2401 updated\./).waitFor({ timeout: 10_000 });

          await setExceptionNote(a.page, "FSF discarded note");
          await a.page.getByRole("button", { name: "Save changes" }).click();
          const alert2 = a.page.getByRole("alert").filter({ hasText: "Not saved: someone changed this class first." });
          await alert2.waitFor({ timeout: 10_000 });
          await alert2.getByText("MHR latest note").waitFor({ timeout: 10_000 });
          await alert2.getByRole("button", { name: "Use the saved version" }).click();
          assert.equal(await a.page.getByLabel(/Approval note/i).inputValue(), "MHR latest note", "Use the saved version reloads saved values");
          await a.page.getByRole("button", { name: "Close" }).click();

          // --- Flow 3: Focus-triggered "This class changed since you opened it." (D-4) ---
          await a.page.getByRole("button", { name: /CSE-2403/ }).first().click();
          await setExceptionNote(a.page, "FSF unsaved Algorithms note");

          await b.page.getByRole("button", { name: /CSE-2403/ }).first().click();
          await setExceptionNote(b.page, "MHR saved Algorithms note");
          await b.page.getByRole("button", { name: "Save changes" }).click();
          await b.page.getByText(/CSE-2403 updated\./).waitFor({ timeout: 10_000 });

          // Simulate tab regaining focus in Context A
          await a.page.evaluate(() => window.dispatchEvent(new Event("focus")));
          const driftNotice = a.page.getByRole("status").filter({ hasText: "This class changed since you opened it." });
          await driftNotice.waitFor({ timeout: 10_000 });
          await driftNotice.getByText("MHR saved Algorithms note").waitFor();
          await driftNotice.getByText("FSF unsaved Algorithms note").waitFor();
          await runAxe(a.page, "changed since opened desktop 1440");
          await a.page.screenshot({ path: `${CAPTURES}/03-changed-since-opened-desktop-1440.png`, fullPage: true });
          await driftNotice.getByRole("button", { name: "Use the saved version" }).click();
          await a.page.getByRole("button", { name: "Close" }).click();

          // --- Flow 4: Removed by someone else ---
          await a.page.getByRole("button", { name: /CSE-2405/ }).first().click();
          await setExceptionNote(a.page, "FSF note on deleted class");

          await b.page.getByRole("button", { name: /CSE-2405/ }).first().click();
          await b.page.getByRole("button", { name: "Delete class" }).click();
          await b.page.getByRole("dialog").getByRole("button", { name: "Delete class" }).click();
          await b.page.getByText(/Meeting removed from the working draft\./).waitFor({ timeout: 10_000 });

          await a.page.getByRole("button", { name: "Save changes" }).click();
          const removedAlert = a.page.getByRole("alert").filter({ hasText: "Not saved: this class was removed." });
          await removedAlert.waitFor({ timeout: 10_000 });
          await removedAlert.getByText(/removed from the working draft by MHR \(Routine coordinator\)/).waitFor();
          await removedAlert.getByText(/Your entries:/).waitFor();
          await removedAlert.getByText(/Needs attention/).waitFor();
          await runAxe(a.page, "removed class desktop 1440");
          await a.page.screenshot({ path: `${CAPTURES}/04-removed-desktop-1440.png`, fullPage: true });
          await removedAlert.getByRole("button", { name: "Close" }).click();

          // --- Flow 5: Undo refused after intervening edit ---
          await a.page.getByRole("button", { name: /CSE-2407/ }).first().click();
          await setExceptionNote(a.page, "FSF first OS edit");
          await a.page.getByRole("button", { name: "Save changes" }).click();
          await a.page.getByText(/CSE-2407 updated\./).waitFor({ timeout: 10_000 });

          await b.page.reload({ waitUntil: "networkidle" });
          await b.page.getByRole("button", { name: /CSE-2407/ }).first().click();
          await setExceptionNote(b.page, "MHR intervening OS edit");
          await b.page.getByRole("button", { name: "Save changes" }).click();
          await b.page.getByText(/CSE-2407 updated\./).waitFor({ timeout: 10_000 });

          await a.page.getByRole("button", { name: "Undo" }).click();
          await a.page.getByText(/Could not undo: MHR \(Routine coordinator\) changed this class at \d{1,2}:\d{2} [AP]M after your edit\. Their change is kept\./).waitFor({ timeout: 10_000 });
          await a.page.screenshot({ path: `${CAPTURES}/05-undo-refused-desktop-1440.png`, fullPage: true });

          // --- Flow 6: Mobile 390px and 320px stale conflict panel ---
          for (const [width, filename] of [[390, "06-stale-mobile-390.png"], [320, "07-stale-mobile-320.png"]] as const) {
            const mA = await makeContext(browser, "coordA", width, 844);
            await mA.page.goto(url, { waitUntil: "networkidle" });
            await mA.page.locator("details summary", { hasText: /HSC-/ }).first().click();
            await mA.page.getByRole("button", { name: /CSE-2407/ }).first().click();
            await setExceptionNote(mA.page, `Mobile ${width} note`);

            await b.page.reload({ waitUntil: "networkidle" });
            await b.page.getByRole("button", { name: /CSE-2407/ }).first().click();
            await setExceptionNote(b.page, `MHR mobile ${width} winner`);
            await b.page.getByRole("button", { name: "Save changes" }).click();
            await b.page.getByText(/CSE-2407 updated\./).waitFor({ timeout: 10_000 });

            await mA.page.getByRole("button", { name: "Save changes" }).click();
            await mA.page.getByRole("alert").filter({ hasText: "Not saved: someone changed this class first." }).waitFor({ timeout: 10_000 });
            await assertZeroOverflow(mA.page, `stale mobile ${width}`);
            await runAxe(mA.page, `stale mobile ${width}`);
            await mA.page.screenshot({ path: `${CAPTURES}/${filename}`, fullPage: true });
            await mA.ctx.close();
          }

          // --- Flow 7: Read-only viewer & CSV parity (AC-08) ---
          const v = await makeContext(browser, "viewer", 1440, 900);
          await v.page.goto(url, { waitUntil: "networkidle" });
          await v.page.getByText(/View only — routine coordinators edit the working draft/).waitFor();
          await v.page.getByRole("button", { name: /CSE-2401/ }).first().click();
          assert.equal(await v.page.getByRole("button", { name: /Save changes|Delete class/ }).count(), 0, "read-only viewer sees no edit buttons");
          const csvRes = await v.ctx.request.get(`${ORIGIN}/routine/export?stream=HSC&view=week`);
          assert.equal(csvRes.status(), 200);
          const csvText = await csvRes.text();
          assert.ok(csvText.startsWith("\uFEFF"), "routine CSV starts with UTF-8 BOM");
          assert.equal(/\brevision\b/i.test(csvText.split("\n")[0] ?? ""), false, "routine CSV header has no revision column");
          await v.ctx.close();

          await a.ctx.close();
          await b.ctx.close();
          console.log("RB-02B compiled Edge concurrency, mobile (390/320), axe WCAG 2.1 A/AA, viewer & CSV checks PASSED.");
        } finally {
          await browser.close();
        }
      }

      if (serve) {
        console.log(`RB-02B review server running.\n  Sign-in helper: ${CONTROL_ORIGIN}\n  Portal:         ${ORIGIN}/routine?stream=HSC&view=day&day=0\nPress Ctrl+C to stop.`);
        await new Promise<void>((resolve) => {
          process.on("SIGINT", () => resolve());
          process.on("SIGTERM", () => resolve());
        });
      }
    } finally {
      nextServer.kill();
      control.close();
    }
  });
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
