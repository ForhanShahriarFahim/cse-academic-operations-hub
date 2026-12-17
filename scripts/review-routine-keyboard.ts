/**
 * RB-02D (#33 L5) compiled Edge review script and runnable owner review server
 * on disposable PostgreSQL 17.11 (never opens the institutional database).
 *
 * Usage:
 *   npx tsx scripts/review-routine-keyboard.ts --check   (automated keyboard flows + 1440/390/320 + axe + viewer + CSV)
 *   npx tsx scripts/review-routine-keyboard.ts --serve   (stays up for manual owner review on port 3274/3275)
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

const APP_PORT = 3274;
const CONTROL_PORT = 3275;
const ORIGIN = `http://localhost:${APP_PORT}`;
const CONTROL_ORIGIN = `http://localhost:${CONTROL_PORT}`;
const CAPTURES = ".tmp/rb-02d/browser";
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

async function activeNavMeta(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return {
      tag: el?.tagName ?? "",
      id: el?.id ?? "",
      navKey: el?.dataset.navKey ?? "",
      label: el?.getAttribute("aria-label") ?? "",
      text: el?.textContent?.trim() ?? "",
    };
  });
}

async function assertSingleRovingStop(page: Page, label: string) {
  const counts = await page.evaluate(() => {
    const regions = Array.from(document.querySelectorAll<HTMLElement>("[data-grid-region]"));
    return regions.map((region) => ({
      total: region.querySelectorAll("[data-nav-key]").length,
      zeroStops: region.querySelectorAll('[data-nav-key][tabindex="0"]').length,
    }));
  });
  assert.ok(counts.length > 0, `${label}: expected at least one [data-grid-region]`);
  for (const c of counts) {
    assert.ok(c.total > 0, `${label}: expected focusable grid items`);
    assert.equal(c.zeroStops, 1, `${label}: expected exactly 1 tabindex=0 roving stop per grid, got ${JSON.stringify(counts)}`);
  }
}

async function main() {
  const serve = process.argv.includes("--serve");
  const check = process.argv.includes("--check") || !serve;

  await withDisposableCluster(process.env.SAFE01_PG_BIN || "F:/AI/tools/pgsql-17.11/pgsql/bin", async (cluster) => {
    const target = await cluster.createDatabase("safe01_rb02d_browser");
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
        "update batch_term_placements set student_count = 30, count_origin = 'manual', count_source = 'Synthetic RB-02D review', count_verified_at = now(), count_verified_by = $3 where term_id = $1 and batch_id = $2",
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
          "insert into batch_term_placements(term_id, batch_id, semester, student_count, count_origin, count_source, count_verified_at, count_verified_by) values($1, $2, 4, 25, 'manual', 'Synthetic RB-02D review', now(), $3)",
          [summer.termId, batchB, summer.adminUserId],
        );
      }

      const satPat = Number((await h.client.query<{ id: number }>(
        `insert into period_patterns(term_id, name, periods, breaks)
         values($1, 'RB02D HSC Saturday', '[{"start":570,"end":645},{"start":645,"end":720},{"start":720,"end":795},{"start":870,"end":945}]'::jsonb, '[]'::jsonb)
         returning id`,
        [summer.termId],
      )).rows[0].id);
      const sunPat = Number((await h.client.query<{ id: number }>(
        `insert into period_patterns(term_id, name, periods, breaks)
         values($1, 'RB02D HSC Sunday', '[{"start":540,"end":615},{"start":615,"end":690},{"start":690,"end":765},{"start":765,"end":840}]'::jsonb, '[]'::jsonb)
         returning id`,
        [summer.termId],
      )).rows[0].id);

      await h.client.query("delete from day_plans where term_id = $1 and stream = 'HSC'", [summer.termId]);
      await h.client.query("insert into day_plans(term_id, stream, batch_id, day_of_week, pattern_id) values($1, 'HSC', null, 0, $2)", [summer.termId, satPat]);
      await h.client.query("insert into day_plans(term_id, stream, batch_id, day_of_week, pattern_id) values($1, 'HSC', null, 1, $2)", [summer.termId, sunPat]);

      await h.client.query("delete from permitted_windows where term_id = $1 and stream = 'HSC'", [summer.termId]);
      await h.client.query("insert into permitted_windows(term_id, stream, batch_id, day_of_week, start_minutes, end_minutes) values($1, 'HSC', null, 0, 570, 960)", [summer.termId]);
      await h.client.query("insert into permitted_windows(term_id, stream, batch_id, day_of_week, start_minutes, end_minutes) values($1, 'HSC', null, 1, 540, 860)", [summer.termId]);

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
          "insert into teaching_requirements(teaching_group_id, required_meetings_per_week, expected_weekly_minutes) values($1, 2, 150)",
          [gid],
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
      // batchA P1: CSE-2401 (free to move to P3; blocked on P2 by CSE-2403)
      await addClass({ code: "CSE-2401", title: "Data Structures", batches: [batchA], day: 0, start: 570, end: 645, tid: t2, rid: r1 });
      // batchA + batchB P2: merged CSE-2403
      await addClass({ code: "CSE-2403", title: "Algorithms", batches: [batchA, batchB], day: 0, start: 645, end: 720, tid: t3, rid: r2 });
      // batchB P3: two stacked clashing classes in NB-506 to test stacked cell & timeline lane arrow traversal
      await addClass({ code: "CSE-2405", title: "Computer Networks", batches: [batchB], day: 0, start: 720, end: 795, tid: t1, rid: r3 });
      await addClass({ code: "CSE-2407", title: "Compiler Design", batches: [batchB], day: 0, start: 720, end: 795, tid: t4, rid: r3 });
      // batchA P4: sessional lab
      await addClass({ code: "CSE-2402", title: "Data Structures Lab", courseType: "sessional", batches: [batchA], day: 0, start: 870, end: 945, tid: t1, rid: rLab });

      // Cross-department commitment (OD) for MHR on Saturday P2 (focusable Link in Teachers view)
      await h.client.query(
        `insert into external_commitments(term_id, kind, counterpart_department, teacher_id, day_of_week, start_minutes, end_minutes, course_label, audience_label, verification_status)
         values($1, 'external_teaching', 'EEE', $2, 0, 645, 720, 'EEE-2101', 'EEE-26A', 'verified')`,
        [summer.termId, t2],
      );

      // Sunday class (day 1)
      await addClass({ code: "CSE-3101", title: "Database Systems", batches: [batchB], day: 1, start: 540, end: 615, tid: t4, rid: r3 });

      const addRoleUser = async (key: keyof typeof sessions, email: string, name: string, role: string) => {
        const authId = `rb02d-auth-${key}`;
        await h.client.query("insert into auth_user(id, name, email, email_verified) values($1, $2, $3, true)", [authId, name, email]);
        await h.client.query("insert into auth_session(id, expires_at, token, user_id) values($1, now() + interval '1 day', $2, $3)", [`rb02d-sess-${key}`, sessions[key].token, authId]);
        const userId = Number((await h.client.query<{ id: number }>(
          "insert into portal_users(email, display_name, status) values($1, $2, 'active') returning id",
          [email, name],
        )).rows[0].id);
        await h.client.query(
          "insert into role_assignments(user_id, role, department_id, granted_by_user_id, active_from) values($1, $2, $3, $4, '2026-05-02T00:00:00Z')",
          [userId, role, cseId, summer.adminUserId],
        );
      };

      await addRoleUser("coordA", "rb02d-fsf@example.invalid", sessions.coordA.label, "routine_coordinator");
      await addRoleUser("coordB", "rb02d-mhr@example.invalid", sessions.coordB.label, "routine_coordinator");
      await addRoleUser("viewer", "rb02d-viewer@example.invalid", sessions.viewer.label, "read_only_viewer");
    });

    const secret = "synthetic-rb-02d-edge-review-secret";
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
        <h1>RB-02D Owner Review (disposable synthetic PostgreSQL)</h1>
        <p>Inspect roving tabindex arrow-key grid navigation across Batches, Teachers and Rooms, inline Keyboard Move (M), docked ClassPanel focus-on-open, global shortcuts, WCAG 2.1.4 single-key toggle, and read-only viewer isolation:</p>
        <ul>
          <li><a href="${CONTROL_ORIGIN}/?as=coordA&to=/routine?stream=HSC%26view=day%26day=0">Sign in as FSF (Routine coordinator A — Saturday)</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=coordB&to=/routine?stream=HSC%26view=day%26day=0">Sign in as MHR (Routine coordinator B — stale M-move race window)</a></li>
          <li><a href="${CONTROL_ORIGIN}/?as=viewer&to=/routine?stream=HSC%26view=day%26day=0">Sign in as Read-only Viewer</a></li>
        </ul>
      </body></html>`);
    });

    await new Promise<void>((resolve) => control.listen(CONTROL_PORT, "127.0.0.1", resolve));
    await waitForServer(`${ORIGIN}/login`);

    const makeContext = async (browser: Awaited<ReturnType<typeof chromium.launch>>, role: keyof typeof sessions, width: number, height = 920): Promise<{ ctx: BrowserContext; page: Page }> => {
      const ctx = await browser.newContext({ viewport: { width, height } });
      await ctx.addCookies([{ name: "better-auth.session_token", value: signedCookie(secret, sessions[role].token), url: ORIGIN }]);
      const page = await ctx.newPage();
      return { ctx, page };
    };

    try {
      if (check) {
        await mkdir(CAPTURES, { recursive: true });
        const browser = await chromium.launch({ channel: "msedge", headless: true });
        try {
          // ---------------------------------------------------------------
          // Desktop Coordinator A (1440 px): AC-02, AC-03, AC-04, AC-05
          // ---------------------------------------------------------------
          const a = await makeContext(browser, "coordA", 1440, 960);
          await a.page.goto(`${ORIGIN}/routine?stream=HSC&view=day&day=0`, { waitUntil: "networkidle" });
          await assertZeroOverflow(a.page, "batches-1440");
          await assertSingleRovingStop(a.page, "batches-1440");

          // Focus active roving item (CSE-2401) and verify 2D arrow-key + stacked clash + Home/End/Ctrl+Home/Ctrl+End
          const activeBtn = a.page.locator('[data-grid-region] [data-nav-key][tabindex="0"]').first();
          await activeBtn.focus();
          let meta = await activeNavMeta(a.page);
          assert.match(meta.label, /^CSE-2401,/, `expected initial roving focus on CSE-2401, got ${JSON.stringify(meta)}`);

          await a.page.keyboard.press("ArrowRight");
          meta = await activeNavMeta(a.page);
          assert.match(meta.label, /^CSE-2403,/, `expected ArrowRight -> CSE-2403, got ${JSON.stringify(meta)}`);

          await a.page.keyboard.press("ArrowRight");
          meta = await activeNavMeta(a.page);
          assert.match(meta.label, /^Add a class to HSC-/, `expected ArrowRight -> P3 Add button, got ${JSON.stringify(meta)}`);

          await a.page.keyboard.press("End");
          meta = await activeNavMeta(a.page);
          assert.match(meta.label, /^CSE-2402,/, `expected End -> CSE-2402, got ${JSON.stringify(meta)}`);

          await a.page.keyboard.press("Home");
          meta = await activeNavMeta(a.page);
          assert.match(meta.label, /^CSE-2401,/, `expected Home -> CSE-2401, got ${JSON.stringify(meta)}`);

          // Step down into row 2 (batchB), right to P3 stacked clash cell (CSE-2405 + CSE-2407), and traverse stacked cards
          await a.page.keyboard.press("ArrowDown");
          await a.page.keyboard.press("ArrowRight"); // P2 CSE-2403
          await a.page.keyboard.press("ArrowRight"); // P3 top clash card
          const clashTop = await activeNavMeta(a.page);
          assert.match(clashTop.label, /^CSE-240[57],/, `expected top clash card in batchB P3, got ${JSON.stringify(clashTop)}`);
          await a.page.keyboard.press("ArrowDown"); // P3 bottom clash card
          const clashBottom = await activeNavMeta(a.page);
          assert.match(clashBottom.label, /^CSE-240[57],/, `expected second clash card in batchB P3, got ${JSON.stringify(clashBottom)}`);
          assert.notEqual(clashBottom.navKey, clashTop.navKey, "ArrowDown should move between stacked clash cards inside one cell");
          await a.page.keyboard.press("ArrowUp");
          assert.equal((await activeNavMeta(a.page)).navKey, clashTop.navKey, "ArrowUp should return to top stacked clash card");

          // Ctrl+End and Ctrl+Home
          await a.page.keyboard.press("Control+End");
          const endMeta = await activeNavMeta(a.page);
          assert.ok(endMeta.navKey.length > 0, "Ctrl+End should stay on a grid item");
          await a.page.keyboard.press("Control+Home");
          meta = await activeNavMeta(a.page);
          assert.match(meta.label, /^CSE-2401,/, `expected Ctrl+Home -> CSE-2401, got ${JSON.stringify(meta)}`);

          // AC-03: Enter opens docked ClassPanel & moves focus to heading; Esc immediately closes & restores focus to CSE-2401
          await a.page.keyboard.press("Enter");
          await a.page.locator("aside h2").filter({ hasText: "CSE-2401" }).waitFor({ state: "visible" });
          await a.page.waitForFunction(() => document.activeElement?.tagName === "H2" && /CSE-2401/.test(document.activeElement.textContent ?? ""));
          await a.page.screenshot({ path: `${CAPTURES}/01-batches-panel-focus-1440.png` });
          await runAxe(a.page, "batches-panel-focus-1440");

          await a.page.keyboard.press("Escape");
          await a.page.locator("aside h2").filter({ hasText: "Needs attention" }).waitFor({ state: "visible" });
          await a.page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.getAttribute("aria-label")?.startsWith("CSE-2401,"));

          // AC-04: Inline Keyboard Move (M): blocked preview -> free preview -> cross-day ]/[ -> Enter commit -> Ctrl+Z Undo
          await a.page.keyboard.press("m");
          const moveRegion = a.page.getByRole("region", { name: "Keyboard move" });
          await moveRegion.waitFor({ state: "visible" });

          // Step right to P2 (occupied by CSE-2403): blocked
          await a.page.keyboard.press("ArrowRight");
          await assert.doesNotReject(() => moveRegion.filter({ hasText: /Can't move here/ }).waitFor({ state: "visible" }));
          assert.equal(await moveRegion.getByRole("button", { name: "Move here" }).isDisabled(), true);

          // Step right to P3 (12:00-1:15 PM): fits
          await a.page.keyboard.press("ArrowRight");
          await moveRegion.filter({ hasText: /Fits/ }).waitFor({ state: "visible" });
          assert.equal(await moveRegion.getByRole("button", { name: "Move here" }).isDisabled(), false);
          await a.page.screenshot({ path: `${CAPTURES}/02-keyboard-move-1440.png` });
          await runAxe(a.page, "keyboard-move-1440");

          // Cross-day preview via ] (Sunday) and [ (back to Saturday)
          await a.page.keyboard.press("]");
          await moveRegion.filter({ hasText: /Sunday/ }).waitFor({ state: "visible" });
          await a.page.keyboard.press("[");
          await moveRegion.filter({ hasText: /Saturday 12:00/ }).waitFor({ state: "visible" });

          // Commit via Enter -> Undo via Ctrl+Z
          await a.page.keyboard.press("Enter");
          await a.page.getByRole("status").filter({ hasText: /CSE-2401 moved to Saturday 12:00 PM/ }).waitFor({ state: "visible" });
          await a.page.keyboard.press("Control+z");
          await a.page.getByRole("status").filter({ hasText: /Undone\./ }).waitFor({ state: "visible" });
          await a.page.getByRole("button", { name: /^CSE-2401,.*9:30/ }).waitFor({ state: "visible" });

          // Two-coordinator stale M-move refusal (RB-02B + RB-02D)
          const b = await makeContext(browser, "coordB", 1440, 960);
          await b.page.goto(`${ORIGIN}/routine?stream=HSC&view=day&day=0`, { waitUntil: "networkidle" });

          const cse2401A = a.page.getByRole("button", { name: /^CSE-2401,/ }).first();
          await cse2401A.focus();
          await a.page.keyboard.press("m");
          await a.page.keyboard.press("ArrowRight");
          await a.page.keyboard.press("ArrowRight");
          await moveRegion.filter({ hasText: /Fits/ }).waitFor({ state: "visible" });

          // Coordinator B edits CSE-2401 room from r1 to NB-505 and saves
          await b.page.getByRole("button", { name: /^CSE-2401,/ }).first().click();
          const bAside = b.page.locator("aside");
          await bAside.locator("button[aria-label^='Remove ']").last().click();
          const roomBox = bAside.getByRole("combobox", { name: /Room/ });
          await roomBox.click();
          await bAside.getByRole("option", { name: /NB-505/ }).click();
          await bAside.getByRole("button", { name: "Save changes" }).click();
          await b.page.getByRole("status").filter({ hasText: /CSE-2401 updated/ }).waitFor({ state: "visible" });
          await b.ctx.close();

          // Coordinator A commits stale M-move -> refused naming MHR and Asia/Dhaka time
          await a.page.keyboard.press("Enter");
          await a.page.getByRole("alert").filter({ hasText: /CSE-2401 was not moved\..*MHR/ }).waitFor({ state: "visible" });

          // AC-05: Switch to Teachers rows with `2`, check roving stop, arrow nav, and `M` -> Move to a free time
          await a.page.keyboard.press("2");
          await a.page.waitForURL(/rows=teachers/);
          await a.page.locator('[data-grid-region] [data-nav-key][tabindex="0"]').first().waitFor({ state: "visible" });
          await assertSingleRovingStop(a.page, "teachers-1440");

          const mhrCard = a.page.getByRole("button", { name: /^CSE-2401,/ }).first();
          await mhrCard.focus();
          await a.page.keyboard.press("ArrowRight");
          const teacherNext = await activeNavMeta(a.page);
          assert.ok(teacherNext.navKey.length > 0 && !teacherNext.label.startsWith("CSE-2401,"), `expected ArrowRight in Teachers timeline to advance, got ${JSON.stringify(teacherNext)}`);
          await a.page.keyboard.press("ArrowLeft");
          assert.match((await activeNavMeta(a.page)).label, /^CSE-2401,/);

          await a.page.screenshot({ path: `${CAPTURES}/03-teachers-roving-1440.png` });
          await runAxe(a.page, "teachers-roving-1440");

          // M on Teachers class opens ClassPanel focused on Move to a free time (#move-heading)
          await a.page.keyboard.press("m");
          await a.page.waitForFunction(() => document.activeElement?.id === "move-heading");
          await a.page.keyboard.press("Escape");

          // Switch to Rooms rows with `3` and verify roving stop, then back to Batches with `1`
          await a.page.keyboard.press("3");
          await a.page.waitForURL(/rows=rooms/);
          await a.page.locator('[data-grid-region] [data-nav-key][tabindex="0"]').first().waitFor({ state: "visible" });
          await assertSingleRovingStop(a.page, "rooms-1440");

          await a.page.keyboard.press("1");
          await a.page.waitForURL((u) => !u.searchParams.has("rows"));
          await a.page.locator('[data-grid-region] [data-nav-key][tabindex="0"]').first().waitFor({ state: "visible" });

          // Global shortcuts: `/` Find + input suppression (`m`, `c` inside Find don't trigger shortcuts) + Esc clear + Esc return
          await a.page.keyboard.press("/");
          await a.page.waitForFunction(() => (document.activeElement as HTMLInputElement | null)?.type === "search");
          await a.page.keyboard.type("mc");
          assert.equal(await a.page.getByRole("region", { name: "Keyboard move" }).count(), 0);
          assert.equal(await a.page.locator("dialog[open]").count(), 0);
          await a.page.keyboard.press("Escape");
          assert.equal(await a.page.locator('input[type="search"]').inputValue(), "");
          await a.page.keyboard.press("Escape");
          await a.page.waitForFunction(() => Boolean((document.activeElement as HTMLElement | null)?.dataset.navKey));

          // `]` / `[` day navigation
          await a.page.keyboard.press("]");
          await a.page.waitForURL(/day=1/);
          await a.page.keyboard.press("[");
          await a.page.waitForURL(/day=0/);

          // `W` warnings toggle & `A` Needs attention focus
          const warnBox = a.page.getByRole("checkbox", { name: /Show .* warnings/ });
          assert.equal(await warnBox.isChecked(), false);
          await a.page.keyboard.press("w");
          assert.equal(await warnBox.isChecked(), true);
          await a.page.keyboard.press("w");
          assert.equal(await warnBox.isChecked(), false);

          await a.page.keyboard.press("a");
          await a.page.waitForFunction(() => document.activeElement?.tagName === "H2" && /Needs attention/.test(document.activeElement.textContent ?? ""));

          // `S` Select to move + Space select + `M` -> Move selected dialog + Esc close + Esc exit selection
          await a.page.keyboard.press("s");
          await a.page.getByRole("region", { name: "Bulk move selection" }).waitFor({ state: "visible" });
          const selectCard = a.page.getByRole("button", { name: /Select CSE-2403,/ }).first();
          await selectCard.focus();
          await a.page.keyboard.press("Space");
          await a.page.getByRole("region", { name: "Bulk move selection" }).filter({ hasText: /1 class selected/ }).waitFor({ state: "visible" });
          await a.page.keyboard.press("m");
          await a.page.getByRole("dialog", { name: /Move 1 selected class/ }).waitFor({ state: "visible" });
          await a.page.keyboard.press("Escape");
          await a.page.getByRole("dialog", { name: /Move 1 selected class/ }).waitFor({ state: "hidden" });
          await a.page.keyboard.press("Escape");
          await a.page.getByRole("region", { name: "Bulk move selection" }).waitFor({ state: "hidden" });

          // `C` opens Copy classes dialog
          await a.page.keyboard.press("c");
          await a.page.getByRole("dialog", { name: /Copy classes/ }).waitFor({ state: "visible" });
          await a.page.keyboard.press("Escape");
          await a.page.getByRole("dialog", { name: /Copy classes/ }).waitFor({ state: "hidden" });

          // `?` opens Shortcuts dialog + WCAG 2.1.4 single-key toggle OFF suppresses `/` and `w` while keeping arrow keys active
          await a.page.keyboard.press("Shift+/");
          const shortcutsDlg = a.page.getByRole("dialog", { name: "Keyboard shortcuts" });
          await shortcutsDlg.waitFor({ state: "visible" });
          await shortcutsDlg.getByRole("heading", { name: "Editing & bulk actions" }).waitFor({ state: "visible" });
          await a.page.screenshot({ path: `${CAPTURES}/04-shortcuts-dialog-1440.png` });
          await runAxe(a.page, "shortcuts-dialog-1440");

          const toggle = shortcutsDlg.getByRole("checkbox", { name: /Enable single-key shortcuts/ });
          assert.equal(await toggle.isChecked(), true);
          await toggle.uncheck();
          await a.page.keyboard.press("Escape");
          await shortcutsDlg.waitFor({ state: "hidden" });

          // Single-key shortcuts suppressed now
          await a.page.locator('[data-grid-region] [data-nav-key][tabindex="0"]').first().focus();
          const beforeKey = (await activeNavMeta(a.page)).navKey;
          await a.page.keyboard.press("/");
          assert.notEqual(await a.page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.type), "search");
          await a.page.keyboard.press("w");
          assert.equal(await warnBox.isChecked(), false);
          // Grid arrow keys still work!
          await a.page.keyboard.press("ArrowRight");
          assert.notEqual((await activeNavMeta(a.page)).navKey, beforeKey, "Grid arrow keys must remain active when single-key shortcuts are off");

          // Re-open via toolbar button and re-enable
          await a.page.getByRole("button", { name: "Keyboard shortcuts" }).click();
          await shortcutsDlg.waitFor({ state: "visible" });
          await toggle.check();
          await a.page.keyboard.press("Escape");

          // CSV parity check (AC-07)
          const csvRes = await a.ctx.request.get(`${ORIGIN}/routine/export?stream=HSC&view=week`);
          assert.equal(csvRes.status(), 200);
          const csvBody = await csvRes.text();
          assert.ok(csvBody.startsWith("\uFEFF"), "CSV should start with UTF-8 BOM");
          assert.match(csvBody, /CSE-2401/);
          assert.ok(!/revision/i.test(csvBody.split("\n")[0] ?? ""), "CSV header must not expose revision");

          // ---------------------------------------------------------------
          // Mobile 390 px & narrow 320 px checks (AC-07)
          // ---------------------------------------------------------------
          await a.page.setViewportSize({ width: 390, height: 844 });
          await a.page.getByRole("button", { name: "Keyboard shortcuts" }).click();
          await shortcutsDlg.waitFor({ state: "visible" });
          await assertZeroOverflow(a.page, "shortcuts-mobile-390");
          await a.page.screenshot({ path: `${CAPTURES}/06-shortcuts-mobile-390.png` });
          await runAxe(a.page, "shortcuts-mobile-390");
          await a.page.keyboard.press("Escape");

          await a.page.setViewportSize({ width: 320, height: 740 });
          await a.page.getByRole("button", { name: "Keyboard shortcuts" }).click();
          await shortcutsDlg.waitFor({ state: "visible" });
          await assertZeroOverflow(a.page, "shortcuts-mobile-320");
          await a.page.screenshot({ path: `${CAPTURES}/07-shortcuts-mobile-320.png` });
          await runAxe(a.page, "shortcuts-mobile-320");
          await a.page.keyboard.press("Escape");
          await a.ctx.close();

          // ---------------------------------------------------------------
          // Read-only viewer isolation (AC-06)
          // ---------------------------------------------------------------
          const v = await makeContext(browser, "viewer", 1440, 960);
          await v.page.goto(`${ORIGIN}/routine?stream=HSC&view=day&day=0`, { waitUntil: "networkidle" });
          await assertZeroOverflow(v.page, "viewer-1440");
          await assertSingleRovingStop(v.page, "viewer-1440");

          const vStart = v.page.locator('[data-grid-region] [data-nav-key][tabindex="0"]').first();
          await vStart.focus();
          const vKey0 = (await activeNavMeta(v.page)).navKey;
          await v.page.keyboard.press("ArrowRight");
          assert.notEqual((await activeNavMeta(v.page)).navKey, vKey0, "Viewer must be able to navigate grid with arrow keys");

          // Coordinator edit shortcuts do nothing for read-only viewer
          await v.page.keyboard.press("m");
          await v.page.keyboard.press("s");
          await v.page.keyboard.press("c");
          await v.page.keyboard.press("Control+z");
          assert.equal(await v.page.getByRole("region", { name: "Keyboard move" }).count(), 0);
          assert.equal(await v.page.getByRole("region", { name: "Bulk move selection" }).count(), 0);
          assert.equal(await v.page.locator("dialog[open]").count(), 0);

          // Viewer shortcuts dialog omits Editing & bulk actions
          await v.page.keyboard.press("Shift+/");
          const vDlg = v.page.getByRole("dialog", { name: "Keyboard shortcuts" });
          await vDlg.waitFor({ state: "visible" });
          assert.equal(await vDlg.getByRole("heading", { name: "Editing & bulk actions" }).count(), 0);
          await v.page.screenshot({ path: `${CAPTURES}/05-viewer-shortcuts-1440.png` });
          await runAxe(v.page, "viewer-shortcuts-1440");
          await v.page.keyboard.press("Escape");
          await v.ctx.close();

          console.log("RB-02D compiled Edge review PASSED (1440/390/320, 0 px overflow, 0 axe violations, 7 captures).");
        } finally {
          await browser.close();
        }
      }

      if (serve) {
        console.log(`\nRB-02D owner review server ready:`);
        console.log(`  Sign-in helper:  ${CONTROL_ORIGIN}`);
        console.log(`  Routine builder: ${ORIGIN}/routine?stream=HSC&view=day&day=0`);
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
