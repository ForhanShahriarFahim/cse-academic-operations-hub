/**
 * CAL-01B (#38) compiled Edge + A4 Print (Portrait & Landscape) + CSV + WCAG 2.1 AA axe
 * review and runnable owner review server on disposable PostgreSQL 17.11
 * (never opens the institutional database).
 *
 * Usage:
 *   npx tsx scripts/review-calendar-complete.ts --check   (automated 1440/390/320 + A4 PDFs + CSV + axe)
 *   npx tsx scripts/review-calendar-complete.ts --serve   (stays up for manual owner review on port 3268/3269)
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

const APP_PORT = 3268;
const CONTROL_PORT = 3269;
const ORIGIN = `http://localhost:${APP_PORT}`;
const CONTROL_ORIGIN = `http://localhost:${CONTROL_PORT}`;
const CAPTURES = ".tmp/cal-01b/browser";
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
    const target = await cluster.createDatabase("safe01_cal01b_browser");
    const database = postgresDatabase(target, () => cluster.dropDatabase(target));
    const mkToken = () => randomBytes(24).toString("base64url");
    const sessions = {
      admin: { token: mkToken() },
      viewer: { token: mkToken() },
    };

    const SECRET_PHONE = "+880-1799-334455";
    const SECRET_EMAIL = "private-cal01b@example.invalid";

    let activeTermId = 0;
    let spring2026Id = 0;
    let spring2027Id = 0;

    await withHandle(database, async (h) => {
      await database.migrate(h);
      const summer = await populateSummerFixture(h.db);
      activeTermId = summer.termId;
      const cseId = Number((await h.client.query<{ id: number }>("select id from departments where code = 'CSE'")).rows[0].id);

      // Plant private phone/email on teacher 1 to assert zero leakage.
      const t1 = Number((await h.client.query<{ id: number }>("select id from teachers order by id limit 1")).rows[0].id);
      await h.client.query("update teachers set phone_private = $1, email = $2 where id = $3", [SECRET_PHONE, SECRET_EMAIL, t1]);

      // Seed active term (Summer 2026, 2026-06-01..2026-09-30) calendar: teaching dates, holiday, midterm, final, Thursday day_swap (2026-07-16 -> Sunday 1).
      await h.client.query(
        `insert into term_calendars(term_id, teaching_start, teaching_end, teaching_source, revision)
         values($1, '2026-06-06', '2026-09-17', 'Synthetic Summer 2026 Term Circular 01', 5)`,
        [activeTermId],
      );
      await h.client.query(
        `insert into term_calendar_entries(term_id, kind, title, start_date, end_date, regular_classes, follows_weekday, source)
         values
           ($1, 'public_holiday', 'National Mourning Holiday', '2026-08-15', '2026-08-15', null, null, 'Holiday circular 04'),
           ($1, 'midterm', 'Midterm Examinations', '2026-07-25', '2026-08-01', 'continue', null, 'Exam notice 07'),
           ($1, 'final', 'Final Examinations', '2026-09-19', '2026-09-29', 'suspended', null, 'Exam notice 12'),
           ($1, 'day_swap', 'Post-holiday schedule adjustment', '2026-07-16', '2026-07-16', null, 1, 'Registrar notice 11')`,
        [activeTermId],
      );

      // Seed completed Spring 2026 with a calendar (for Copy from previous term).
      spring2026Id = Number((await h.client.query<{ id: number }>(
        `insert into academic_terms(name, academic_year, start_date, end_date, status, managed_setup)
         values('Spring 2026', 2026, '2026-01-01', '2026-06-30', 'completed', true) returning id`,
      )).rows[0].id);
      await h.client.query(
        `insert into term_calendars(term_id, teaching_start, teaching_end, teaching_source, revision)
         values($1, '2026-01-10', '2026-05-09', 'Spring 2026 Circular', 4)`,
        [spring2026Id],
      );
      await h.client.query(
        `insert into term_calendar_entries(term_id, kind, title, start_date, end_date, regular_classes, follows_weekday, source)
         values
           ($1, 'public_holiday', 'Independence Day', '2026-03-26', '2026-03-26', null, null, 'Spring 2026 Holiday Circular'),
           ($1, 'public_holiday', 'May Day', '2026-05-01', '2026-05-01', null, null, 'Spring 2026 Holiday Circular'),
           ($1, 'midterm', 'Midterm Examinations', '2026-03-07', '2026-03-12', 'continue', null, 'Spring 2026 Exam Notice'),
           ($1, 'day_swap', 'One-off 2026 swap', '2026-03-19', '2026-03-19', null, 1, 'Spring 2026 Registrar Notice')`,
        [spring2026Id],
      );

      // Seed draft Spring 2027 (empty calendar — ready for CSV import, Copy from Spring 2026, and Unready expected counts).
      spring2027Id = Number((await h.client.query<{ id: number }>(
        `insert into academic_terms(name, academic_year, start_date, end_date, status, managed_setup)
         values('Spring 2027', 2027, '2027-01-01', '2027-06-30', 'draft', true) returning id`,
      )).rows[0].id);

      // Auth sessions: admin (global system_administrator) + viewer (read_only_viewer).
      await h.client.query(
        "insert into auth_session(id, expires_at, token, user_id) values('cal01b-admin', now() + interval '1 day', $1, 'synthetic-auth-user')",
        [sessions.admin.token],
      );
      const viewerAuthId = "cal01b-auth-viewer";
      await h.client.query("insert into auth_user(id, name, email, email_verified) values($1, 'Synthetic Viewer', 'cal01b-viewer@example.invalid', true)", [viewerAuthId]);
      await h.client.query("insert into auth_session(id, expires_at, token, user_id) values('cal01b-sess-viewer', now() + interval '1 day', $1, $2)", [sessions.viewer.token, viewerAuthId]);
      const viewerUserId = Number((await h.client.query<{ id: number }>(
        "insert into portal_users(email, display_name, status) values('cal01b-viewer@example.invalid', 'Synthetic Viewer', 'active') returning id",
      )).rows[0].id);
      await h.client.query(
        "insert into role_assignments(user_id, role, department_id, granted_by_user_id, active_from) values($1, 'read_only_viewer', $2, $3, '2026-05-02T00:00:00Z')",
        [viewerUserId, cseId, summer.adminUserId],
      );
    });

    const secret = "synthetic-cal-01b-edge-review-secret";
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
        const dest = url.searchParams.get("to") || `/terms/${activeTermId}/calendar?date=2026-07-16`;
        res.writeHead(302, {
          "Set-Cookie": `better-auth.session_token=${cookie}; Path=/; HttpOnly; SameSite=Lax`,
          Location: `${ORIGIN}${dest}`,
        });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body style="font-family:system-ui;padding:2rem;max-width:44rem;margin:auto;background:#f5f3ec;color:#101d16">
        <h1>CAL-01B Synthetic Owner Review</h1>
        <p>Disposable PostgreSQL 17.11 (institutional database never opened):</p>
        <ul>
          <li><a href="/?as=admin&to=/terms/${activeTermId}/calendar?date=2026-07-16">Term Manager — Summer 2026 Calendar &amp; Day Swap (16 Jul)</a></li>
          <li><a href="/?as=admin&to=/terms/${activeTermId}/calendar/expected">Term Manager — Summer 2026 Expected Class Counts</a></li>
          <li><a href="/?as=admin&to=/terms/${activeTermId}/calendar/expected/print">Term Manager — Expected Class Counts A4 Print</a></li>
          <li><a href="/?as=admin&to=/terms/${spring2027Id}/calendar/import">Term Manager — Spring 2027 CSV Import</a></li>
          <li><a href="/?as=admin&to=/terms/${spring2027Id}/calendar/copy">Term Manager — Spring 2027 Copy from Spring 2026</a></li>
          <li><a href="/?as=admin&to=/routine/changes?date=2026-07-16">Term Manager — Class Changes on Swapped Day (16 Jul)</a></li>
          <li><a href="/?as=viewer&to=/terms/${activeTermId}/calendar?date=2026-07-16">Read-only Viewer — Summer 2026 Calendar</a></li>
          <li><a href="/?as=viewer&to=/terms/${activeTermId}/calendar/expected">Read-only Viewer — Expected Class Counts</a></li>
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

        const assertNoPii = (text: string, label: string) => {
          assert.ok(!text.includes(SECRET_PHONE), `${label} leaked teacher phone`);
          assert.ok(!text.includes(SECRET_EMAIL), `${label} leaked teacher email`);
        };

        // 1. Anonymous checks (AC-08)
        {
          const ctx = await browser.newContext();
          const page = await ctx.newPage();
          await page.goto(`${ORIGIN}/terms/${activeTermId}/calendar/expected`, { waitUntil: "networkidle" });
          assert.ok(page.url().includes("/login"), `anonymous expected page should redirect to /login, got ${page.url()}`);
          assert.equal((await ctx.request.get(`${ORIGIN}/terms/${activeTermId}/calendar/export`)).status(), 401);
          assert.equal((await ctx.request.get(`${ORIGIN}/terms/${activeTermId}/calendar/expected/export`)).status(), 401);
          assert.equal((await ctx.request.get(`${ORIGIN}/terms/${spring2027Id}/calendar/import/sample`)).status(), 401);
          await ctx.close();
        }

        // 2. Term Manager flows (AC-02–AC-09)
        {
          const { ctx, page } = await openAs("admin");

          // 2a. Active calendar + day_swap callout + summary card + CSV export + A4 portrait print
          await page.goto(`${ORIGIN}/terms/${activeTermId}/calendar?date=2026-07-16`, { waitUntil: "networkidle" });
          const calText = await page.textContent("body") ?? "";
          assert.ok(calText.includes("Follows Sunday's routine"), "day swap callout visible");
          assert.ok(calText.includes("Teaching-range summary:"), "summary card visible");
          assertNoPii(calText, "active calendar");
          await page.screenshot({ path: `${CAPTURES}/01-calendar-dayswap-1440.png`, fullPage: true });
          await checkAxeAndOverflow(page, "Manager calendar");
          await page.setViewportSize({ width: 390, height: 844 });
          await page.screenshot({ path: `${CAPTURES}/02-calendar-mobile-390.png`, fullPage: true });
          await page.setViewportSize({ width: 1440, height: 900 });

          const calCsvRes = await ctx.request.get(`${ORIGIN}/terms/${activeTermId}/calendar/export`);
          assert.equal(calCsvRes.status(), 200);
          assert.equal(calCsvRes.headers()["cache-control"], "private, no-store");
          const calCsvRaw = await calCsvRes.body();
          assert.deepEqual([...calCsvRaw.subarray(0, 3)], [0xef, 0xbb, 0xbf], "calendar CSV UTF-8 BOM");
          const calCsvBody = calCsvRaw.toString("utf8");
          assert.ok(calCsvBody.includes('"teaching_dates"'));
          assert.ok(calCsvBody.includes('"day_swap","Post-holiday schedule adjustment","2026-07-16","2026-07-16","","Sunday"'));
          assertNoPii(calCsvBody, "calendar CSV");
          assert.equal((await ctx.request.head(`${ORIGIN}/terms/${activeTermId}/calendar/export`)).status(), 405);

          await page.goto(`${ORIGIN}/terms/${activeTermId}/calendar/print`, { waitUntil: "networkidle" });
          assert.ok((await page.textContent("body") ?? "").includes("Follows Sunday's routine"));
          await page.emulateMedia({ media: "print" });
          const calPdf = await page.pdf({ format: "A4", printBackground: true });
          assert.ok(calPdf.subarray(0, 5).toString("utf8") === "%PDF-");
          await writeFile(`${CAPTURES}/03-calendar-a4-portrait.pdf`, calPdf);
          await page.emulateMedia({ media: "screen" });

          // 2b. Expected class counts (desktop, phone, drilldown, filter, CSV, A4 landscape PDF)
          await page.goto(`${ORIGIN}/terms/${activeTermId}/calendar/expected`, { waitUntil: "networkidle" });
          const expBody = await page.textContent("body") ?? "";
          assert.ok(expBody.includes("Expected class counts"));
          assert.ok(expBody.includes("Student attendance marks and percentages continue to be calculated from held roll-calls only"));
          assertNoPii(expBody, "expected screen");
          await page.screenshot({ path: `${CAPTURES}/04-expected-desktop-1440.png`, fullPage: true });
          await checkAxeAndOverflow(page, "Expected class counts");
          await page.setViewportSize({ width: 390, height: 844 });
          await page.screenshot({ path: `${CAPTURES}/05-expected-mobile-390.png`, fullPage: true });
          await page.setViewportSize({ width: 1440, height: 900 });

          const expCsvRes = await ctx.request.get(`${ORIGIN}/terms/${activeTermId}/calendar/expected/export`);
          assert.equal(expCsvRes.status(), 200);
          const expCsvRaw = await expCsvRes.body();
          assert.deepEqual([...expCsvRaw.subarray(0, 3)], [0xef, 0xbb, 0xbf], "expected CSV UTF-8 BOM");
          const expCsvBody = expCsvRaw.toString("utf8");
          assert.ok(expCsvBody.includes('"Course code"'));
          assertNoPii(expCsvBody, "expected CSV");

          await page.goto(`${ORIGIN}/terms/${activeTermId}/calendar/expected/print`, { waitUntil: "networkidle" });
          await page.emulateMedia({ media: "print" });
          const expPdf = await page.pdf({ format: "A4", landscape: true, printBackground: true });
          assert.ok(expPdf.subarray(0, 5).toString("utf8") === "%PDF-");
          await writeFile(`${CAPTURES}/06-expected-a4-landscape.pdf`, expPdf);
          await page.emulateMedia({ media: "screen" });

          // 2c. Class changes on swapped Thursday (2026-07-16) shows Day swap label
          await page.goto(`${ORIGIN}/routine/changes?date=2026-07-16`, { waitUntil: "networkidle" });
          assert.ok((await page.textContent("body") ?? "").includes("Follows Sunday's routine"), "Class changes displays day swap");

          // 2d. Draft Spring 2027 unready expected counts + 409 CSV export
          await page.goto(`${ORIGIN}/terms/${spring2027Id}/calendar/expected`, { waitUntil: "networkidle" });
          assert.ok((await page.textContent("body") ?? "").includes("Teaching dates have not been recorded for Spring 2027"));
          assert.equal((await ctx.request.get(`${ORIGIN}/terms/${spring2027Id}/calendar/expected/export`)).status(), 409);

          // 2e. Reviewed CSV import on Spring 2027 (sample download, error block, valid commit)
          const sampleRes = await ctx.request.get(`${ORIGIN}/terms/${spring2027Id}/calendar/import/sample`);
          assert.equal(sampleRes.status(), 200);
          const sampleRaw = await sampleRes.body();
          assert.deepEqual([...sampleRaw.subarray(0, 3)], [0xef, 0xbb, 0xbf], "sample CSV UTF-8 BOM");

          await page.goto(`${ORIGIN}/terms/${spring2027Id}/calendar/import`, { waitUntil: "networkidle" });
          await checkAxeAndOverflow(page, "CSV import initial");

          // Upload CSV with an error -> commit blocked
          await page.setInputFiles('input[name="file"]', {
            name: "bad.csv",
            mimeType: "text/csv",
            buffer: Buffer.from("kind,title,start_date,end_date,source\nfinal,Missing Effect,2027-05-10,2027-05-20,Exam\n", "utf8"),
          });
          await page.getByRole("button", { name: "Preview CSV" }).click();
          await page.getByText("Commit blocked until errors are fixed").waitFor({ timeout: 10_000 });
          await checkAxeAndOverflow(page, "CSV import error preview");

          // Upload valid CSV with shared fallback source -> commit succeeds
          await page.fill('input[name="sharedSource"]', "PUST Spring 2027 Holiday Circular");
          await page.setInputFiles('input[name="file"]', {
            name: "spring-2027.csv",
            mimeType: "text/csv",
            buffer: Buffer.from("kind,title,start_date\npublic_holiday,Mother Language Day,2027-02-21\nday_swap,Thu follows Sun,2027-03-18\n", "utf8"),
          });
          // Note: day_swap without follows_weekday -> test valid full row instead
          await page.setInputFiles('input[name="file"]', {
            name: "spring-2027.csv",
            mimeType: "text/csv",
            buffer: Buffer.from("kind,title,start_date,follows_weekday\npublic_holiday,Mother Language Day,2027-02-21,\nday_swap,Post-holiday adjustment,2027-03-18,Sunday\n", "utf8"),
          });
          await page.getByRole("button", { name: "Preview CSV" }).click();
          await page.getByRole("button", { name: /Import 2 selected entries/ }).waitFor({ timeout: 10_000 });
          await page.screenshot({ path: `${CAPTURES}/07-csv-import-preview-1440.png`, fullPage: true });
          await page.getByRole("button", { name: /Import 2 selected entries/ }).click();
          await page.waitForURL(new RegExp(`/terms/${spring2027Id}/calendar\\?done=`));
          assert.ok((await page.textContent("body") ?? "").includes("Mother Language Day"));

          // 2f. Copy from previous term on Spring 2027 -> defaults to Spring 2026, requires fresh source, copies selected entries
          await page.goto(`${ORIGIN}/terms/${spring2027Id}/calendar/copy`, { waitUntil: "networkidle" });
          const copyText = await page.textContent("body") ?? "";
          assert.ok(copyText.includes("Spring 2026 teaching dates (reference only)"));
          assert.ok(copyText.includes("Review suggested date"));
          assert.ok(copyText.includes("1 day swap in Spring 2026 is excluded automatically"));
          await page.screenshot({ path: `${CAPTURES}/08-copy-term-1440.png`, fullPage: true });
          await checkAxeAndOverflow(page, "Copy from previous term");

          await page.fill('input[placeholder*="PUST Academic Calendar Circular"]', "Spring 2027 Calendar Circular 02");
          await page.getByRole("button", { name: /Copy 2 selected entries into Spring 2027/ }).click();
          await page.waitForURL(new RegExp(`/terms/${spring2027Id}/calendar\\?done=`));
          assert.ok((await page.textContent("body") ?? "").includes("Independence Day"));

          // Verify audit history renders both import & copy batches
          await page.goto(`${ORIGIN}/terms/${spring2027Id}/calendar/history`, { waitUntil: "networkidle" });
          const histText = await page.textContent("body") ?? "";
          assert.ok(histText.includes("Calendar entries imported from CSV"));
          assert.ok(histText.includes("Calendar entries copied from another term"));
          assert.ok(histText.includes("From Spring 2026"));

          await ctx.close();
        }

        // 3. Read-only Viewer checks (AC-08, AC-09)
        {
          const { ctx, page } = await openAs("viewer");
          await page.goto(`${ORIGIN}/terms/${activeTermId}/calendar?date=2026-07-16`, { waitUntil: "networkidle" });
          const viewerHtml = await page.content();
          assert.ok(viewerHtml.includes("View only"));
          assert.ok(!viewerHtml.includes("Add calendar entry"));
          assert.ok(!viewerHtml.includes("Import CSV"));
          assert.ok(!viewerHtml.includes("Copy from term"));
          assertNoPii(viewerHtml, "viewer calendar");
          await checkAxeAndOverflow(page, "Viewer calendar");

          await page.goto(`${ORIGIN}/terms/${spring2027Id}/calendar/import`, { waitUntil: "networkidle" });
          assert.ok(page.url().includes("/forbidden"), `viewer /import should redirect to /forbidden, got ${page.url()}`);
          await page.goto(`${ORIGIN}/terms/${spring2027Id}/calendar/copy`, { waitUntil: "networkidle" });
          assert.ok(page.url().includes("/forbidden"), `viewer /copy should redirect to /forbidden, got ${page.url()}`);
          assert.equal((await ctx.request.get(`${ORIGIN}/terms/${spring2027Id}/calendar/import/sample`)).status(), 403);
          assert.equal((await ctx.request.get(`${ORIGIN}/terms/${activeTermId}/calendar/export`)).status(), 200);
          assert.equal((await ctx.request.get(`${ORIGIN}/terms/${activeTermId}/calendar/expected/export`)).status(), 200);

          await ctx.close();
        }

        await browser.close();
        console.log("CAL-01B compiled Edge, 1440/390/320 overflow (0px), A4 portrait & landscape PDFs, CSV export/import, copy, expected counts, privacy, and WCAG 2.1 AA axe (0 violations) checks PASSED.");
      }

      if (serve) {
        console.log(`CAL-01B review server running.\n  Role switcher: ${CONTROL_ORIGIN}\n  App origin:    ${ORIGIN}/terms/${activeTermId}/calendar?date=2026-07-16\nPress Ctrl+C to stop.`);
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
