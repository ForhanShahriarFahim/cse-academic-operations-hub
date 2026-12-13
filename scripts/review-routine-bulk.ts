/**
 * RB-02C (#33 L3) compiled Edge review script and runnable owner review server
 * on disposable PostgreSQL 17.11 (never opens the institutional database).
 *
 * Usage:
 *   npx tsx scripts/review-routine-bulk.ts --check   (automated flows + 1440/390/320 + axe + viewer + CSV)
 *   npx tsx scripts/review-routine-bulk.ts --serve   (stays up for manual owner review on port 3272/3273)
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

const APP_PORT = 3272;
const CONTROL_PORT = 3273;
const ORIGIN = `http://localhost:${APP_PORT}`;
const CONTROL_ORIGIN = `http://localhost:${CONTROL_PORT}`;
const CAPTURES = ".tmp/rb-02c/browser";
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
    const target = await cluster.createDatabase("safe01_rb02c_browser");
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

      // Clear fixture meetings/attendance so Saturday/Sunday/Monday HSC grids are crisp and deterministic.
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
        "insert into teachers(short_code, full_name, designation, employment_type, home_department_id, status) values('AKS', 'A. Karim Siddiqui', 'Lecturer', 'full_time', $1, 'active') returning id",
        [cseId],
      )).rows[0].id);
      const t4 = Number((await h.client.query<{ id: number }>(
        "insert into teachers(short_code, full_name, designation, employment_type, home_department_id, status) values('RIA', 'R. Islam Ahmed', 'Lecturer', 'full_time', $1, 'active') returning id",
        [cseId],
      )).rows[0].id);

      const r1 = Number((await h.client.query<{ id: number }>("select id from rooms order by id limit 1")).rows[0].id);
      const r2 = Number((await h.client.query<{ id: number }>(
        "insert into rooms(code, building, room_type, capabilities, capacity, owning_department_id, is_active) values('NB-505', 'New Building', 'classroom', '[\"theory\"]'::jsonb, 60, $1, true) returning id",
        [cseId],
      )).rows[0].id);
      const r3 = Number((await h.client.query<{ id: number }>(
        "insert into rooms(code, building, room_type, capabilities, capacity, owning_department_id, is_active) values('NB-506', 'New Building', 'classroom', '[\"theory\"]'::jsonb, 60, $1, true) returning id",
        [cseId],
      )).rows[0].id);
      const rLab = Number((await h.client.query<{ id: number }>(
        "insert into rooms(code, building, room_type, capabilities, capacity, owning_department_id, is_active) values('LAB-2', 'New Building', 'lab', '[\"computer\"]'::jsonb, 40, $1, true) returning id",
        [cseId],
      )).rows[0].id);

      const hscBatches = (await h.client.query<{ id: number }>("select id from batches where stream = 'HSC' order by id")).rows;
      const batchA = Number(hscBatches[0].id);
      await h.client.query(
        "update batch_term_placements set student_count = 30, count_origin = 'manual', count_source = 'Synthetic RB-02C review', count_verified_at = now(), count_verified_by = $3 where term_id = $1 and batch_id = $2",
        [summer.termId, batchA, summer.adminUserId],
      );
      let batchB: number;
      if (hscBatches.length > 1) {
        batchB = Number(hscBatches[1].id);
      } else {
        batchB = Number((await h.client.query<{ id: number }>(
          "insert into batches(stream, label, intake, student_count, sort_order, status) values('HSC', '27B', 'Fall', 25, 2, 'active') returning id",
        )).rows[0].id);
        await h.client.query(
          "insert into batch_term_placements(term_id, batch_id, semester, student_count, count_origin, count_source, count_verified_at, count_verified_by) values($1, $2, 4, 25, 'manual', 'Synthetic RB-02C review', now(), $3)",
          [summer.termId, batchB, summer.adminUserId],
        );
      }

      // Configure HSC Saturday (4x75m), Sunday (4 periods), Monday (same 4 periods).
      const satPat = Number((await h.client.query<{ id: number }>(
        `insert into period_patterns(term_id, name, periods, breaks)
         values($1, 'RB02C HSC Saturday', '[{"start":570,"end":645},{"start":645,"end":720},{"start":720,"end":795},{"start":870,"end":945}]'::jsonb, '[]'::jsonb)
         returning id`,
        [summer.termId],
      )).rows[0].id);
      const sunMonPat = Number((await h.client.query<{ id: number }>(
        `insert into period_patterns(term_id, name, periods, breaks)
         values($1, 'RB02C HSC Sun-Mon', '[{"start":540,"end":600},{"start":600,"end":660},{"start":660,"end":720},{"start":720,"end":795}]'::jsonb, '[]'::jsonb)
         returning id`,
        [summer.termId],
      )).rows[0].id);

      await h.client.query("delete from day_plans where term_id = $1 and stream = 'HSC'", [summer.termId]);
      await h.client.query("insert into day_plans(term_id, stream, batch_id, day_of_week, pattern_id) values($1, 'HSC', null, 0, $2)", [summer.termId, satPat]);
      await h.client.query("insert into day_plans(term_id, stream, batch_id, day_of_week, pattern_id) values($1, 'HSC', null, 1, $2)", [summer.termId, sunMonPat]);
      await h.client.query("insert into day_plans(term_id, stream, batch_id, day_of_week, pattern_id) values($1, 'HSC', null, 2, $2)", [summer.termId, sunMonPat]);

      await h.client.query("delete from permitted_windows where term_id = $1 and stream = 'HSC'", [summer.termId]);
      await h.client.query("insert into permitted_windows(term_id, stream, batch_id, day_of_week, start_minutes, end_minutes) values($1, 'HSC', null, 0, 570, 960)", [summer.termId]);
      await h.client.query("insert into permitted_windows(term_id, stream, batch_id, day_of_week, start_minutes, end_minutes) values($1, 'HSC', null, 1, 540, 810)", [summer.termId]);
      await h.client.query("insert into permitted_windows(term_id, stream, batch_id, day_of_week, start_minutes, end_minutes) values($1, 'HSC', null, 2, 540, 810)", [summer.termId]);

      const addClass = async (opts: {
        code: string;
        title: string;
        courseType?: "theory" | "sessional";
        batches: number[];
        day: number;
        start: number;
        end: number;
        tid: number;
        rid: number;
        requiredPerWeek: number;
        expectedMinutes: number;
      }) => {
        const cid = Number((await h.client.query<{ id: number }>(
          "insert into courses(code, title, credits, course_type, semester, owning_department_id) values($1, $2, '3.0', $3, 4, $4) returning id",
          [opts.code, opts.title, opts.courseType ?? "theory", cseId],
        )).rows[0].id);
        const gid = Number((await h.client.query<{ id: number }>(
          "insert into teaching_groups(term_id, course_id, delivery_mode) values($1, $2, $3) returning id",
          [summer.termId, cid, opts.batches.length > 1 ? "merged" : "single"],
        )).rows[0].id);
        for (const bid of opts.batches) {
          const oid = Number((await h.client.query<{ id: number }>(
            "insert into course_offerings(term_id, course_id, batch_id) values($1, $2, $3) returning id",
            [summer.termId, cid, bid],
          )).rows[0].id);
          await h.client.query("insert into teaching_group_offerings(teaching_group_id, offering_id) values($1, $2)", [gid, oid]);
        }
        await h.client.query(
          "insert into teaching_requirements(teaching_group_id, required_meetings_per_week, expected_weekly_minutes) values($1, $2, $3)",
          [gid, opts.requiredPerWeek, opts.expectedMinutes],
        );
        const mid = Number((await h.client.query<{ id: number }>(
          "insert into meetings(teaching_group_id, day_of_week, start_minutes, end_minutes) values($1, $2, $3, $4) returning id",
          [gid, opts.day, opts.start, opts.end],
        )).rows[0].id);
        await h.client.query("insert into meeting_teachers(meeting_id, teacher_id, role) values($1, $2, 'instructor')", [mid, opts.tid]);
        await h.client.query("insert into meeting_rooms(meeting_id, room_id, room_role) values($1, $2, 'primary')", [mid, opts.rid]);
        return mid;
      };

      // Saturday classes (day 0):
      await addClass({ code: "CSE-2401", title: "Data Structures", batches: [batchA], day: 0, start: 570, end: 645, tid: t2, rid: r1, requiredPerWeek: 2, expectedMinutes: 150 });
      await addClass({ code: "CSE-2403", title: "Algorithms", batches: [batchA, batchB], day: 0, start: 645, end: 720, tid: t3, rid: r2, requiredPerWeek: 2, expectedMinutes: 150 });
      await addClass({ code: "CSE-2405", title: "Computer Networks", batches: [batchB], day: 0, start: 720, end: 795, tid: t1, rid: r3, requiredPerWeek: 2, expectedMinutes: 150 });
      await addClass({ code: "CSE-2402", title: "Data Structures Lab", courseType: "sessional", batches: [batchA], day: 0, start: 870, end: 945, tid: t1, rid: rLab, requiredPerWeek: 1, expectedMinutes: 75 });

      // Sunday class blocking Period 3 in NB-506 (so copying CSE-2405 from Sat P3 -> Sun P3 is blocked):
      await addClass({ code: "CSE-3101", title: "Database Systems", batches: [batchB], day: 1, start: 660, end: 720, tid: t4, rid: r3, requiredPerWeek: 1, expectedMinutes: 60 });

      // Monday adjacent classes (Period 1 & Period 2 sharing batchA, teacher RIA, room r1) for chained +1 period bulk shift:
      await addClass({ code: "CSE-2501", title: "Software Engineering", batches: [batchA], day: 2, start: 540, end: 600, tid: t4, rid: r1, requiredPerWeek: 2, expectedMinutes: 120 });
      await addClass({ code: "CSE-2503", title: "Operating Systems", batches: [batchA], day: 2, start: 600, end: 660, tid: t4, rid: r1, requiredPerWeek: 2, expectedMinutes: 120 });

      const addRoleUser = async (key: keyof typeof sessions, email: string, name: string, role: string) => {
        const authId = `rb02c-auth-${key}`;
        await h.client.query("insert into auth_user(id, name, email, email_verified) values($1, $2, $3, true)", [authId, name, email]);
        await h.client.query("insert into auth_session(id, expires_at, token, user_id) values($1, now() + interval '1 day', $2, $3)", [`rb02c-sess-${key}`, sessions[key].token, authId]);
        const userId = Number((await h.client.query<{ id: number }>(
          "insert into portal_users(email, display_name, status) values($1, $2, 'active') returning id",
          [email, name],
        )).rows[0].id);
        await h.client.query(
          "insert into role_assignments(user_id, role, department_id, granted_by_user_id, active_from) values($1, $2, $3, $4, '2026-05-02T00:00:00Z')",
          [userId, role, cseId, summer.adminUserId],
        );
      };

      await addRoleUser("coordA", "rb02c-fsf@example.invalid", sessions.coordA.label, "routine_coordinator");
      await addRoleUser("coordB", "rb02c-mhr@example.invalid", sessions.coordB.label, "routine_coordinator");
      await addRoleUser("viewer", "rb02c-viewer@example.invalid", sessions.viewer.label, "read_only_viewer");
    });

    const secret = "synthetic-rb-02c-edge-review-secret";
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
      res.end(`<!doctype html><html><body style="font:15px system-ui;max-width:46rem;margin:2rem auto;padding:1rem">
        <h1>RB-02C Owner Review (disposable synthetic PostgreSQL)</h1>
        <p>Inspect Copy day/batch pattern, Select to move (Batches/Teachers/Rooms), chained +1 period shifts, Undo, and two-coordinator stale refusals:</p>
        <ul>
          <li><a href="${CONTROL_ORIGIN}/?as=coordA&to=/routine?stream=HSC%26view=day%26day=0">Sign in as FSF (Routine coordinator A — Saturday)</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=coordA&to=/routine?stream=HSC%26view=day%26day=2">Sign in as FSF (Monday — chained bulk shift)</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=coordB&to=/routine?stream=HSC%26view=day%26day=2">Sign in as MHR (Routine coordinator B — stale race window)</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=viewer&to=/routine?stream=HSC%26view=day%26day=0">Sign in as Read-only Viewer</a></li>
        </ul>
      </body></html>`);
    });

    await new Promise<void>((resolve) => control.listen(CONTROL_PORT, "127.0.0.1", resolve));
    await waitForServer(`${ORIGIN}/login`);

    const makeContext = async (browser: Awaited<ReturnType<typeof chromium.launch>>, role: keyof typeof sessions, width: number, height = 920): Promise<{ ctx: BrowserContext; page: Page }> => {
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
          const satUrl = `${ORIGIN}/routine?stream=HSC&view=day&day=0`;
          const monUrl = `${ORIGIN}/routine?stream=HSC&view=day&day=2`;
          const monTeachersUrl = `${ORIGIN}/routine?stream=HSC&view=day&day=2&rows=teachers`;

          const a = await makeContext(browser, "coordA", 1440, 960);
          const b = await makeContext(browser, "coordB", 1440, 960);

          // --- Flow 1: Copy Saturday -> Sunday (D-3 default-unchecked lab, D-4 Exclude blocked, apply, View Sunday, Undo) ---
          await a.page.goto(satUrl, { waitUntil: "networkidle" });
          await a.page.getByRole("button", { name: "Copy classes" }).click();

          const copyDlg = a.page.getByRole("dialog", { name: /Copy classes to another day/i });
          await copyDlg.waitFor({ timeout: 10_000 });
          await copyDlg.getByText(/Already meets weekly requirement \(1\/1\)/).first().waitFor();
          await copyDlg.getByText("Merged").first().waitFor();
          await copyDlg.getByText(/Blocked: 1/).waitFor();
          assert.equal(await copyDlg.getByRole("button", { name: /Copy \d+ classes? to Sunday/i }).isDisabled(), true, "Copy Apply disabled while blocked");

          await assertZeroOverflow(a.page, "copy preview desktop 1440");
          await runAxe(a.page, "copy preview desktop 1440");
          await a.page.screenshot({ path: `${CAPTURES}/01-copy-preview-desktop-1440.png`, fullPage: true });

          await copyDlg.getByRole("button", { name: "Exclude blocked (1)" }).click();
          await copyDlg.getByText(/Blocked: 0/).waitFor();
          const copyBtn = copyDlg.getByRole("button", { name: "Copy 2 classes to Sunday" });
          assert.equal(await copyBtn.isDisabled(), false);
          await copyBtn.click();

          await a.page.getByText(/Copied 2 classes from Saturday to Sunday\./).waitFor({ timeout: 10_000 });
          await a.page.getByRole("button", { name: "View Sunday" }).click();
          await a.page.waitForURL(/day=1/, { timeout: 10_000 });
          await a.page.getByRole("button", { name: /CSE-2401/ }).first().waitFor({ timeout: 10_000 });
          await a.page.getByRole("button", { name: /CSE-2403/ }).first().waitFor({ timeout: 10_000 });

          // Undo copy directly from Sunday -> removes both copied classes
          await a.page.getByRole("button", { name: "Undo" }).click();
          await a.page.getByText(/Undone\. Removed 2 copied classes from the working draft\./).waitFor({ timeout: 10_000 });
          await a.page.waitForTimeout(400);
          assert.equal(await a.page.getByRole("button", { name: /CSE-2401/ }).count(), 0, "CSE-2401 removed from Sunday after Undo");

          // --- Flow 2: Select to move (canonical merged-class dedup on Saturday + chained +1 period shift on Monday + Teachers rows) ---
          await a.page.goto(satUrl, { waitUntil: "networkidle" });
          await a.page.getByRole("button", { name: "Select to move" }).click();
          await a.page.getByRole("button", { name: /Select CSE-2403/ }).first().click();
          await a.page.getByRole("region", { name: "Bulk move selection" }).getByText("1 class selected").waitFor();
          await assertZeroOverflow(a.page, "selection mode desktop 1440");
          await runAxe(a.page, "selection mode desktop 1440");
          await a.page.screenshot({ path: `${CAPTURES}/02-selection-mode-desktop-1440.png`, fullPage: true });
          await a.page.getByRole("button", { name: "Done" }).click();

          // Chained +1 period shift on Monday (CSE-2501 P1->P2 and CSE-2503 P2->P3)
          await a.page.goto(monUrl, { waitUntil: "networkidle" });
          await a.page.getByRole("button", { name: "Select to move" }).click();
          await a.page.getByRole("button", { name: /Select CSE-2501/ }).first().click();
          await a.page.getByRole("button", { name: /Select CSE-2503/ }).first().click();
          await a.page.getByRole("region", { name: "Bulk move selection" }).getByText("2 classes selected").waitFor();
          await a.page.getByRole("button", { name: "Move selected…" }).click();

          const moveDlg = a.page.getByRole("dialog", { name: /Move 2 selected classes/i });
          await moveDlg.waitFor({ timeout: 10_000 });
          await moveDlg.getByLabel("Move action").selectOption("period_step");
          await moveDlg.getByText(/Ready: 2/).waitFor();
          await moveDlg.getByText(/Blocked: 0/).waitFor();
          await assertZeroOverflow(a.page, "bulk move chained desktop 1440");
          await runAxe(a.page, "bulk move chained desktop 1440");
          await a.page.screenshot({ path: `${CAPTURES}/03-bulk-move-chained-desktop-1440.png`, fullPage: true });

          await moveDlg.getByRole("button", { name: "Move 2 classes" }).click();
          await a.page.getByText(/Moved 2 classes on Monday\./).waitFor({ timeout: 10_000 });
          await a.page.getByRole("button", { name: "Undo" }).click();
          await a.page.getByText(/Undone\. Restored 2 classes to their previous times\./).waitFor({ timeout: 10_000 });

          // Teachers row mode selection check
          await a.page.goto(monTeachersUrl, { waitUntil: "networkidle" });
          await a.page.getByRole("button", { name: "Select to move" }).click();
          await a.page.getByRole("button", { name: /Select CSE-2501/ }).first().click();
          await a.page.getByRole("region", { name: "Bulk move selection" }).getByText("1 class selected").waitFor();
          await a.page.getByRole("button", { name: "Done" }).click();

          // --- Flow 3: Two-coordinator stale bulk-move refusal & RB-02B attribution ---
          await a.page.goto(monUrl, { waitUntil: "networkidle" });
          await b.page.goto(monUrl, { waitUntil: "networkidle" });

          await a.page.getByRole("button", { name: "Select to move" }).click();
          await a.page.getByRole("button", { name: "Select all on day" }).click();
          await a.page.getByRole("button", { name: "Move selected…" }).click();
          const staleDlg = a.page.getByRole("dialog", { name: /Move 2 selected classes/i });
          await staleDlg.waitFor({ timeout: 10_000 });
          await staleDlg.getByLabel("Move action").selectOption("period_step");

          // Meanwhile Coordinator B edits CSE-2501 on Monday
          await b.page.getByRole("button", { name: /CSE-2501/ }).first().click();
          const excBox = b.page.getByLabel(/Approved exception to the class days or times/i);
          if (!(await excBox.isChecked())) await excBox.check();
          await b.page.getByLabel(/Approval note/i).fill("MHR concurrent edit");
          await b.page.getByRole("button", { name: "Save changes" }).click();
          await b.page.getByText(/CSE-2501 updated\./).waitFor({ timeout: 10_000 });

          // Now Coordinator A submits the stale bulk move
          await staleDlg.getByRole("button", { name: "Move 2 classes" }).click();
          const staleAlert = staleDlg.getByRole("alert").filter({ hasText: "Nothing was moved: a class changed first." });
          await staleAlert.waitFor({ timeout: 10_000 });
          await staleAlert.getByText(/MHR \(Routine coordinator\) changed CSE-2501 at \d{1,2}:\d{2} [AP]M\. None of the 2 classes were moved\./).waitFor();
          const focusedRole = await a.page.evaluate(() => document.activeElement?.getAttribute("role"));
          assert.equal(focusedRole, "alert", "keyboard focus moves onto stale bulk alert");

          await assertZeroOverflow(a.page, "stale bulk move desktop 1440");
          await runAxe(a.page, "stale bulk move desktop 1440");
          await a.page.screenshot({ path: `${CAPTURES}/04-stale-bulk-move-desktop-1440.png`, fullPage: true });

          // Esc closes modal cleanly
          await a.page.keyboard.press("Escape");
          assert.equal(await a.page.getByRole("dialog").count(), 0, "Escape closes bulk dialog");

          // --- Flow 4: Mobile 390 px (Copy sheet) and 320 px (Move sheet) ---
          const m390 = await makeContext(browser, "coordA", 390, 844);
          await m390.page.goto(satUrl, { waitUntil: "networkidle" });
          await m390.page.getByRole("button", { name: "Copy classes" }).click();
          await m390.page.getByRole("dialog", { name: /Copy classes to another day/i }).waitFor({ timeout: 10_000 });
          await assertZeroOverflow(m390.page, "copy mobile 390");
          await runAxe(m390.page, "copy mobile 390");
          await m390.page.screenshot({ path: `${CAPTURES}/05-copy-mobile-390.png`, fullPage: true });
          await m390.ctx.close();

          const m320 = await makeContext(browser, "coordA", 320, 800);
          await m320.page.goto(monUrl, { waitUntil: "networkidle" });
          await m320.page.getByRole("button", { name: "Select to move" }).click();
          await m320.page.getByRole("button", { name: "Select all on day" }).click();
          await m320.page.getByRole("button", { name: "Move selected…" }).click();
          const m320Dlg = m320.page.getByRole("dialog", { name: /Move 2 selected classes/i });
          await m320Dlg.waitFor({ timeout: 10_000 });
          await m320Dlg.getByLabel("Move action").selectOption("period_step");
          await assertZeroOverflow(m320.page, "move mobile 320");
          await runAxe(m320.page, "move mobile 320");
          await m320.page.screenshot({ path: `${CAPTURES}/06-move-mobile-320.png`, fullPage: true });
          await m320.ctx.close();

          // --- Flow 5: Read-only viewer isolation & CSV parity ---
          const v = await makeContext(browser, "viewer", 1440, 900);
          await v.page.goto(satUrl, { waitUntil: "networkidle" });
          await v.page.getByText(/View only — routine coordinators edit the working draft/).waitFor();
          assert.equal(await v.page.getByRole("button", { name: /Copy classes|Select to move/i }).count(), 0, "viewer sees zero bulk controls");
          const csvRes = await v.ctx.request.get(`${ORIGIN}/routine/export?stream=HSC&view=week`);
          assert.equal(csvRes.status(), 200);
          const csvText = await csvRes.text();
          assert.ok(csvText.startsWith("\uFEFF"), "routine CSV starts with UTF-8 BOM");
          assert.equal(/\brevision\b/i.test(csvText.split("\n")[0] ?? ""), false, "routine CSV header has no revision column");
          await v.ctx.close();

          await a.ctx.close();
          await b.ctx.close();
          console.log("RB-02C compiled Edge copy/bulk-move, mobile (390/320), axe WCAG 2.1 A/AA, viewer & CSV checks PASSED.");
        } finally {
          await browser.close();
        }
      }

      if (serve) {
        console.log(`RB-02C review server running.\n  Sign-in helper: ${CONTROL_ORIGIN}\n  Portal:         ${ORIGIN}/routine?stream=HSC&view=day&day=0\nPress Ctrl+C to stop.`);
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
