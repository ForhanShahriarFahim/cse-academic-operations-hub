/**
 * GOV-01B compiled Edge + Letter Top Sheet & A4 Claim Sheet PDF + real POST CSV
 * + WCAG 2.1 AA axe review and runnable owner review server on disposable PostgreSQL
 * (never opens the institutional database).
 *
 * Usage:
 *   npx tsx scripts/review-extra-load-gov.ts --check   (automated 1440/390/320 + PDF + CSV + axe)
 *   npx tsx scripts/review-extra-load-gov.ts --serve   (stays up for manual owner review on port 3264/3265)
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

const APP_PORT = 3264;
const CONTROL_PORT = 3265;
const ORIGIN = `http://localhost:${APP_PORT}`;
const CONTROL_ORIGIN = `http://localhost:${CONTROL_PORT}`;
const CAPTURES = ".tmp/gov-01b/browser";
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
    const target = await cluster.createDatabase("safe01_gov01b_browser");
    const database = postgresDatabase(target, () => cluster.dropDatabase(target));
    const mkToken = () => randomBytes(24).toString("base64url");
    const sessions = {
      teacher: { token: mkToken() },
      approver: { token: mkToken() },
      accounts: { token: mkToken() },
      admin: { token: mkToken() },
      viewer: { token: mkToken() },
    };

    let teacherId = 0;

    await withHandle(database, async (h) => {
      await database.migrate(h);
      const summer = await populateSummerFixture(h.db);
      const cseId = Number((await h.client.query<{ id: number }>("select id from departments where code = 'CSE'")).rows[0].id);
      teacherId = Number((await h.client.query<{ id: number }>("select id from teachers order by id limit 1")).rows[0].id);
      const groupId = Number((await h.client.query<{ id: number }>("select id from teaching_groups where term_id = $1 order by id limit 1", [summer.termId])).rows[0].id);

      // Put Teacher A above 15 credit-hours and add a second extra class
      await h.client.query("update workload_allocations set units = '16.50' where teacher_id = $1 and term_id = $2", [teacherId, summer.termId]);
      await h.client.query(
        `insert into extra_load_classes(term_id, teacher_id, teaching_group_id, class_date, start_minutes, end_minutes, course_code_snapshot, course_title_snapshot, batch_label_snapshot, notes)
         values($1, $2, $3, '2026-07-10', 840, 915, 'SYN-101', 'Synthetic Course', 'HSC-26', 'Replacement class')`,
        [summer.termId, teacherId, groupId],
      );

      await h.client.query("insert into auth_session(id, expires_at, token, user_id) values('govb-admin', now() + interval '1 day', $1, 'synthetic-auth-user')", [sessions.admin.token]);

      const addRoleUser = async (key: keyof typeof sessions, email: string, name: string, role: string, deptId: number | null, linkedTeacherId: number | null = null) => {
        const authId = `govb-auth-${key}`;
        await h.client.query("insert into auth_user(id, name, email, email_verified) values($1, $2, $3, true)", [authId, name, email]);
        await h.client.query("insert into auth_session(id, expires_at, token, user_id) values($1, now() + interval '1 day', $2, $3)", [`govb-sess-${key}`, sessions[key].token, authId]);
        const userId = Number((await h.client.query<{ id: number }>(
          "insert into portal_users(email, display_name, status, teacher_id) values($1, $2, 'active', $3) returning id",
          [email, name, linkedTeacherId],
        )).rows[0].id);
        await h.client.query(
          "insert into role_assignments(user_id, role, department_id, granted_by_user_id, active_from) values($1, $2, $3, $4, '2026-05-02T00:00:00Z')",
          [userId, role, deptId, summer.adminUserId],
        );
      };

      await addRoleUser("teacher", "govb-teacher@example.invalid", "Dr. Synthetic Teacher A", "teacher", null, teacherId);
      await addRoleUser("approver", "govb-approver@example.invalid", "Prof. Synthetic Head of CSE", "department_approver", cseId);
      await addRoleUser("accounts", "govb-accounts@example.invalid", "Md. Synthetic Accounts Officer", "accounts_officer", cseId);
      await addRoleUser("viewer", "govb-viewer@example.invalid", "Synthetic Read-only Viewer", "read_only_viewer", cseId);
    });

    const secret = "synthetic-gov-01b-edge-review-secret";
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
        const dest = url.searchParams.get("to") || "/extra-load";
        res.writeHead(302, {
          "Set-Cookie": `better-auth.session_token=${cookie}; Path=/; HttpOnly; SameSite=Lax`,
          Location: `${ORIGIN}${dest}`,
        });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body style="font-family:system-ui;padding:2rem;max-width:44rem;margin:auto;background:#f4f1e8;color:#202923">
        <h1>GOV-01B Synthetic Owner Review</h1>
        <p>Sign in directly as any synthetic role (disposable PostgreSQL 17.11; institutional database never opened):</p>
        <ul>
          <li><a href="/?as=teacher&to=/extra-load">Teacher (Record classes &amp; Submit claim)</a></li>
          <li><a href="/?as=approver&to=/extra-load?tab=claims">Department Approver (Review &amp; Approve/Reject claims)</a></li>
          <li><a href="/?as=accounts&to=/extra-load?tab=payments">Accounts Officer (Payment batches &amp; Mark Paid)</a></li>
          <li><a href="/?as=admin&to=/extra-load">System Administrator (All tabs)</a></li>
          <li><a href="/?as=viewer&to=/extra-load">Read-only Viewer (Denied /forbidden check)</a></li>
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
          await page.addScriptTag({ content: axeSource });
          const axe = await page.evaluate(async () => {
            const w = window as unknown as { axe: { run: (el: Document, opts: object) => Promise<{ violations: Array<{ id: string; impact: string; nodes: unknown[] }> }> } };
            return w.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
          });
          assert.equal(axe.violations.length, 0, `${label} axe violations: ${JSON.stringify(axe.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length })))}`);
          for (const w of widths) {
            await page.setViewportSize({ width: w, height: 900 });
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
            assert.ok(overflow <= 2, `${label} overflow at ${w}px: ${overflow}px`);
          }
          await page.setViewportSize({ width: 1440, height: 900 });
        };

        // 1. Viewer is denied
        {
          const { ctx, page } = await openAs("viewer");
          await page.goto(`${ORIGIN}/extra-load`, { waitUntil: "networkidle" });
          assert.ok(page.url().includes("/forbidden"), `viewer should be redirected to /forbidden, got ${page.url()}`);
          await ctx.close();
        }

        // 2. Teacher submits Claim #1 via UI (selecting both unclaimed classes)
        let claimUrl = "";
        {
          const { ctx, page } = await openAs("teacher");
          await page.goto(`${ORIGIN}/extra-load`, { waitUntil: "networkidle" });
          await checkAxeAndOverflow(page, "teacher-classes");
          await page.screenshot({ path: `${CAPTURES}/01-teacher-classes-1440.png`, fullPage: true });
          await page.setViewportSize({ width: 390, height: 844 });
          await page.screenshot({ path: `${CAPTURES}/02-teacher-classes-390.png`, fullPage: true });
          await page.setViewportSize({ width: 1440, height: 900 });

          await page.getByRole("button", { name: /Submit claim \(/ }).click();
          await page.getByRole("dialog").getByRole("button", { name: "Submit claim" }).click();
          await page.getByRole("status").filter({ hasText: /Claim #1 submitted/ }).waitFor({ timeout: 10_000 });

          await page.goto(`${ORIGIN}/extra-load?tab=claims`, { waitUntil: "networkidle" });
          await checkAxeAndOverflow(page, "teacher-claims");
          const openLink = page.getByRole("link", { name: /^Open/ }).first();
          claimUrl = (await openLink.getAttribute("href"))!;
          assert.ok(claimUrl.startsWith("/extra-load/claims/"));
          await ctx.close();
        }

        // 3. Approver sees My day & Dashboard cues, reviews Claim #1, prints Draft Claim Sheet, then approves it!
        {
          const { ctx, page } = await openAs("approver");
          await page.goto(`${ORIGIN}/my-day`, { waitUntil: "networkidle" });
          assert.ok(await page.getByText("Extra-load claims to review").isVisible(), "approver My day cue visible");
          await page.goto(`${ORIGIN}/`, { waitUntil: "networkidle" });
          assert.ok(await page.getByText(/extra-load claim awaits your review/i).isVisible(), "approver Dashboard notice visible");

          await page.goto(`${ORIGIN}${claimUrl}`, { waitUntil: "networkidle" });
          await checkAxeAndOverflow(page, "approver-claim-detail");
          await page.screenshot({ path: `${CAPTURES}/03-approver-claim-review-1440.png`, fullPage: true });

          // Print unapproved Claim Sheet PDF
          const printPage = await ctx.newPage();
          await printPage.goto(`${ORIGIN}${claimUrl}/print`, { waitUntil: "networkidle" });
          assert.ok(await printPage.getByText(/DRAFT — NOT APPROVED/).isVisible(), "unapproved claim sheet carries DRAFT stamp");
          const claimPdf = await printPage.pdf({ format: "A4", printBackground: true });
          await writeFile(`${CAPTURES}/04-claim-sheet-draft-a4.pdf`, claimPdf);
          assert.ok(claimPdf.subarray(0, 5).toString("ascii") === "%PDF-");
          await printPage.close();

          // Approve Claim #1
          await page.getByLabel(/Review note/i).fill("Verified against summer schedule");
          await page.getByRole("button", { name: /Approve claim/ }).click();
          await page.getByRole("dialog").getByRole("button", { name: "Approve claim" }).click();
          await page.getByRole("status").filter({ hasText: /Claim #1 approved/ }).waitFor({ timeout: 10_000 });
          await checkAxeAndOverflow(page, "approver-claim-approved");
          await ctx.close();
        }

        // 4. Accounts Officer verifies Manual tab is hidden, sees payment cue on My day, creates Batch #1, prints Batch Top Sheet, marks Paid, downloads CSV!
        {
          const { ctx, page } = await openAs("accounts");
          await page.goto(`${ORIGIN}/my-day`, { waitUntil: "networkidle" });
          assert.ok(await page.getByText("Approved claims ready for payment").isVisible(), "accounts My day payment cue visible");

          await page.goto(`${ORIGIN}/extra-load?tab=payments`, { waitUntil: "networkidle" });
          assert.equal(await page.getByRole("link", { name: /Manual entries/ }).count(), 0, "Accounts must not see Manual entries tab");
          await checkAxeAndOverflow(page, "accounts-payments");
          await page.screenshot({ path: `${CAPTURES}/05-accounts-payments-1440.png`, fullPage: true });

          await page.getByRole("button", { name: "Create payment batch" }).click();
          await page.getByRole("dialog").getByRole("button", { name: "Create payment batch" }).click();
          await page.waitForURL(/\/extra-load\/batches\/\d+/, { timeout: 10_000 });
          const batchUrl = new URL(page.url()).pathname;
          await checkAxeAndOverflow(page, "accounts-batch-prepared");

          // Mark batch paid
          await page.getByLabel(/Voucher \/ cheque \/ bank reference/i).fill("ACC-2026-EDGE-01");
          await page.getByLabel(/Payment note/i).fill("Credited to faculty account");
          await page.getByRole("button", { name: /Mark batch paid/ }).click();
          await page.getByRole("dialog").getByRole("button", { name: "Mark batch paid" }).click();
          await page.getByRole("status").filter({ hasText: /marked Paid/ }).waitFor({ timeout: 10_000 });
          await checkAxeAndOverflow(page, "accounts-batch-paid");
          await page.screenshot({ path: `${CAPTURES}/06-accounts-batch-paid-1440.png`, fullPage: true });

          // Print Paid Batch Top Sheet (Letter portrait)
          const pdfPage = await ctx.newPage();
          await pdfPage.goto(`${ORIGIN}${batchUrl}/print`, { waitUntil: "networkidle" });
          assert.ok(await pdfPage.getByText(/ACC-2026-EDGE-01/).isVisible(), "Batch Top Sheet shows payment reference");
          const batchPdf = await pdfPage.pdf({ format: "Letter", printBackground: true });
          await writeFile(`${CAPTURES}/07-batch-top-sheet-paid-letter.pdf`, batchPdf);
          assert.ok(batchPdf.subarray(0, 5).toString("ascii") === "%PDF-");
          await pdfPage.close();

          // Real browser POST CSV download
          const [download] = await Promise.all([
            page.waitForEvent("download"),
            page.getByRole("button", { name: "Export CSV" }).click(),
          ]);
          const csvPath = `${CAPTURES}/08-batch-export.csv`;
          await download.saveAs(csvPath);
          const csvContent = await readFile(csvPath, "utf8");
          assert.ok(csvContent.startsWith("\uFEFF") && csvContent.includes("ACC-2026-EDGE-01") && csvContent.includes("400.00"), "CSV download contains UTF-8 BOM, ref and exact frozen total");
          await ctx.close();
        }

        await browser.close();
        console.log(`GOV-01B compiled Edge + PDF + CSV + axe review PASSED (0 violations, captures in ${CAPTURES}).`);
      }

      if (serve) {
        console.log(`GOV-01B synthetic owner review running at ${CONTROL_ORIGIN} (app at ${ORIGIN}). Press Ctrl+C to stop.`);
        await new Promise(() => {});
      }
    } finally {
      control.close();
      nextServer.kill();
    }
  });
}

main().catch((err) => { console.error(err); process.exit(1); });
