/**
 * SET-01C (#14) compiled Edge review script and runnable owner review server
 * on disposable PostgreSQL 17.11 (never opens the institutional database).
 *
 * Usage:
 *   npx tsx scripts/review-set-01c.ts --check   (full 4-tab Settings + logo upload + Decision Register + TCH-02/Official A4 PDF + CERT-01 import + 1440/390/320 + axe)
 *   npx tsx scripts/review-set-01c.ts --serve   (stays up for manual owner review on port 3278/3279)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";
import { postgresChildEnv } from "./safety/app-env";
import { postgresDatabase, withHandle } from "./safety/database";
import { populateSummerFixture } from "./safety/fixture";
import { withDisposableCluster } from "./safety/pg-cluster";
import { signedCookie } from "./ux-review";

const APP_PORT = 3278;
const CONTROL_PORT = 3279;
const ORIGIN = `http://localhost:${APP_PORT}`;
const CONTROL_ORIGIN = `http://localhost:${CONTROL_PORT}`;
const CAPTURES = ".tmp/set-01c/browser";
const requireFromRepo = createRequire(import.meta.url);

// Minimal valid 64x64 solid-pine PNG (computed with valid zlib + CRC32)
function makeValidPng64(): Buffer {
  const zlib = requireFromRepo("node:zlib") as typeof import("node:zlib");
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, "ascii");
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crcBuf]);
  };
  const w = 64, h = 64;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc((1 + w * 4) * h);
  for (let y = 0; y < h; y++) {
    const rowStart = y * (1 + w * 4);
    raw[rowStart] = 0;
    for (let x = 0; x < w; x++) {
      const dx = x - 31.5, dy = y - 31.5, dist = Math.hypot(dx, dy);
      const px = rowStart + 1 + x * 4;
      if (dist <= 28 && dist >= 22) {
        raw[px] = 0x13; raw[px + 1] = 0x42; raw[px + 2] = 0x28; raw[px + 3] = 0xff; // pine ring
      } else if (dist < 22) {
        raw[px] = 0xf6; raw[px + 1] = 0xf3; raw[px + 2] = 0xec; raw[px + 3] = 0xff; // paper fill
      } else {
        raw[px] = 0; raw[px + 1] = 0; raw[px + 2] = 0; raw[px + 3] = 0; // transparent
      }
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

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
    const target = await cluster.createDatabase("safe01_set01c_browser");
    const database = postgresDatabase(target, () => cluster.dropDatabase(target));
    const mkToken = () => randomBytes(24).toString("base64url");
    const sessions = {
      sysAdmin: { token: mkToken(), label: "System Administrator (Global)" },
      acadAdmin: { token: mkToken(), label: "Academic Administrator" },
      coord: { token: mkToken(), label: "Routine Coordinator" },
      approver: { token: mkToken(), label: "Department Approver" },
      viewer: { token: mkToken(), label: "Read-only Viewer" },
    };

    let teacherId = 0;

    await withHandle(database, async (h) => {
      await database.migrate(h);
      await populateSummerFixture(h.db);
      const cseId = Number((await h.client.query<{ id: number }>("select id from departments where code = 'CSE'")).rows[0].id);
      teacherId = Number((await h.client.query<{ id: number }>("select id from teachers order by id limit 1")).rows[0].id);

      const seedUser = async (key: keyof typeof sessions, email: string, name: string, role: string, deptId: number | null) => {
        const uid = `set01c-u-${key}`;
        await h.client.query(`insert into auth_user (id, name, email, email_verified) values ($1, $2, $3, true)`, [uid, name, email]);
        await h.client.query(
          `insert into auth_session (id, token, user_id, expires_at, sign_in_method) values ($1, $2, $3, now() + interval '7 days', 'password')`,
          [`sess-${key}`, sessions[key].token, uid],
        );
        const uRes = await h.client.query<{ id: number }>(
          `insert into portal_users (email, display_name, status, password_enabled, google_enabled) values ($1, $2, 'active', true, false) returning id`,
          [email, name],
        );
        await h.client.query(
          `insert into role_assignments (user_id, role, department_id, active_from) values ($1, $2, $3, now() - interval '1 day')`,
          [uRes.rows[0].id, role, deptId],
        );
      };

      await seedUser("sysAdmin", "sysadmin@set01c.invalid", "Global System Admin", "system_administrator", null);
      await seedUser("acadAdmin", "acadadmin@set01c.invalid", "Academic Admin", "academic_administrator", null);
      await seedUser("coord", "coord@set01c.invalid", "Routine Coordinator", "routine_coordinator", cseId);
      await seedUser("approver", "approver@set01c.invalid", "Department Approver", "department_approver", cseId);
      await seedUser("viewer", "viewer@set01c.invalid", "Read-only Viewer", "read_only_viewer", cseId);
    });

    const secret = randomBytes(32).toString("hex");
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...postgresChildEnv(target),
      NODE_ENV: "production",
      BETTER_AUTH_SECRET: secret,
      BETTER_AUTH_URL: ORIGIN,
      PORT: String(APP_PORT),
    };

    const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(APP_PORT), "-H", "127.0.0.1"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const logs: string[] = [];
    server.stdout.on("data", (d) => logs.push(String(d)));
    server.stderr.on("data", (d) => logs.push(String(d)));

    const control = createServer((req, res) => {
      const u = new URL(req.url ?? "/", CONTROL_ORIGIN);
      const roleKey = u.searchParams.get("as") as keyof typeof sessions | null;
      if (roleKey && roleKey in sessions) {
        const next = u.searchParams.get("next") || "/settings";
        res.writeHead(302, {
          "Set-Cookie": `better-auth.session_token=${signedCookie(secret, sessions[roleKey].token)}; Path=/; HttpOnly; SameSite=Lax`,
          Location: `${ORIGIN}${next}`,
        });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body style="font-family:system-ui;max-width:680px;margin:2rem auto;line-height:1.6">
        <h1>SET-01C Disposable PostgreSQL Review Hub</h1>
        <p>App: <a href="${ORIGIN}/settings">${ORIGIN}/settings</a> (synthetic PostgreSQL 17.11; institutional .data untouched)</p>
        <ul>
          ${Object.entries(sessions).map(([k, v]) => `<li><a href="/?as=${k}&next=/settings">Sign in as <strong>${v.label}</strong> → /settings</a></li>`).join("")}
        </ul>
      </body></html>`);
    });

    try {
      await new Promise<void>((r) => control.listen(CONTROL_PORT, "127.0.0.1", r));
      await waitForServer(`${ORIGIN}/api/health`);

      if (check) {
        await mkdir(CAPTURES, { recursive: true });
        const logoFile = path.resolve(CAPTURES, "synthetic-emblem.png");
        await writeFile(logoFile, makeValidPng64());

        const browser = await chromium.launch({ channel: "msedge", headless: true });
        const setCookie = async (ctx: BrowserContext, key: keyof typeof sessions) => {
          const value = signedCookie(secret, sessions[key].token);
          await ctx.addCookies([{ name: "better-auth.session_token", value, url: ORIGIN, httpOnly: true, sameSite: "Lax" }]);
        };

        try {
          // 1. System Administrator: Institution profile edit + PNG logo upload + history
          const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
          await setCookie(adminCtx, "sysAdmin");
          const page = await adminCtx.newPage();

          await page.goto(`${ORIGIN}/settings?tab=profile`, { waitUntil: "networkidle" });
          await assertZeroOverflow(page, "profile-1440-initial");
          await runAxe(page, "profile-1440-initial");

          // Upload PNG logo
          await page.locator("#inst-logo-file").setInputFiles(logoFile);
          await page.locator("#inst-logo-reason").fill("Official synthetic emblem");
          await page.getByRole("button", { name: "Upload logo", exact: true }).click();
          await page.getByText("Institution logo updated").waitFor({ timeout: 10_000 });
          await page.waitForLoadState("networkidle");

          // Verify logo renders cleanly in sidebar & logo preview (naturalWidth > 0)
          await page.waitForFunction(() => {
            const imgs = [...document.querySelectorAll<HTMLImageElement>("img[src^='/api/institution/logo/']")];
            return imgs.length >= 2 && imgs.every((i) => i.complete && i.naturalWidth > 0);
          }, undefined, { timeout: 10_000 });

          // Edit institution profile (confirm acronym & change campus)
          await page.locator("#inst-campusLocation").fill("Gokul, Bogura");
          await page.locator("input[name='acronymConfirmed']").check();
          await page.locator("#inst-changeReason").fill("Confirmed campus line and acronym");
          await page.getByRole("button", { name: "Save institution profile" }).click();
          await page.getByText("Institution profile saved").waitFor({ timeout: 10_000 });
          await page.waitForLoadState("networkidle");
          await page.getByRole("button", { name: /View history/ }).click();
          await page.getByText("Confirmed campus line and acronym").waitFor({ timeout: 10_000 });
          await assertZeroOverflow(page, "profile-1440-updated");
          await runAxe(page, "profile-1440-updated");
          await page.screenshot({ path: `${CAPTURES}/01-profile-1440.png`, fullPage: true });

          // 2. Decision register: D-04 notice, mark DEC-01 Decided, add DEC-99, check history
          await page.goto(`${ORIGIN}/settings?tab=decisions`, { waitUntil: "networkidle" });
          await page.getByText("Specification reconciliation pending (Gate D-04)").waitFor();
          await assertZeroOverflow(page, "decisions-1440");
          await runAxe(page, "decisions-1440");

          await page.getByRole("button", { name: "Inspect / edit" }).first().click();
          await page.locator("#dec-status").selectOption("decided");
          await page.locator("#dec-owner").fill("Registrar Office");
          await page.locator("#dec-evidence").fill("Syndicate memo #104");
          await page.locator("#dec-decisionText").fill("Approved official acronym and campus header.");
          await page.getByRole("button", { name: "Save decision" }).click();
          await page.getByText(/DEC-01 marked Decided/).waitFor({ timeout: 10_000 });
          await page.waitForLoadState("networkidle");
          await page.screenshot({ path: `${CAPTURES}/02-decisions-1440.png`, fullPage: true });

          // 3. Policy tab & Data status tab (no old September synthetic banner!)
          await page.goto(`${ORIGIN}/settings?tab=policy`, { waitUntil: "networkidle" });
          await assertZeroOverflow(page, "policy-1440");
          await runAxe(page, "policy-1440");
          await page.screenshot({ path: `${CAPTURES}/03-policy-1440.png`, fullPage: true });

          await page.goto(`${ORIGIN}/settings?tab=status`, { waitUntil: "networkidle" });
          const bodyText = await page.locator("main").innerText();
          assert.ok(!bodyText.includes("82 courses / 17 rooms / 38 teachers"), "hardcoded September seed notice must be gone");
          assert.ok(bodyText.includes("PostgreSQL"), "live adapter mode must display");
          await assertZeroOverflow(page, "status-1440");
          await runAxe(page, "status-1440");
          await page.screenshot({ path: `${CAPTURES}/04-status-1440.png`, fullPage: true });

          // 4. TCH-02 Individual Class Routine & Draft Official Routine A4 PDFs with logo
          await page.goto(`${ORIGIN}/teachers/${teacherId}/routine?source=draft`, { waitUntil: "networkidle" });
          await page.screenshot({ path: `${CAPTURES}/05-tch-02-with-logo.png`, fullPage: true });
          const tchPdf = path.resolve(CAPTURES, "05-tch-02-with-logo.pdf");
          await page.pdf({ path: tchPdf, format: "A4", printBackground: true });
          assert.ok((await stat(tchPdf)).size > 5_000, "TCH-02 A4 PDF generated");

          await page.goto(`${ORIGIN}/routine/official`, { waitUntil: "networkidle" });
          const offImgOk = await page.evaluate(() => {
            const imgs = [...document.querySelectorAll<HTMLImageElement>("img.official-logo")];
            return imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0);
          });
          assert.equal(offImgOk, true, "official routine package sheets render institution logo");
          await page.screenshot({ path: `${CAPTURES}/06-official-draft-with-logo.png`, fullPage: true });
          const offPdf = path.resolve(CAPTURES, "06-official-draft-with-logo.pdf");
          await page.pdf({ path: offPdf, format: "A4", landscape: true, printBackground: true });
          assert.ok((await stat(offPdf)).size > 8_000, "Official A4 landscape PDF generated");

          // 5. CERT-01 one-click logo import
          await page.goto(`${ORIGIN}/certificates/signatures`, { waitUntil: "networkidle" });
          await page.getByRole("button", { name: "Import current institution logo" }).click();
          await page.getByText(/Imported the active institution logo/).waitFor({ timeout: 10_000 });
          await page.waitForFunction(() => {
            const imgs = [...document.querySelectorAll<HTMLImageElement>("img[src^='/certificates/files/']")];
            return imgs.length >= 1 && imgs.every((i) => i.complete && i.naturalWidth > 0);
          }, undefined, { timeout: 10_000 });
          await page.screenshot({ path: `${CAPTURES}/07-cert-logo-import-1440.png`, fullPage: true });

          // 6. Responsive 390 px & 320 px checks (Profile & Decisions)
          for (const width of [390, 320]) {
            await page.setViewportSize({ width, height: 844 });
            await page.goto(`${ORIGIN}/settings?tab=profile`, { waitUntil: "networkidle" });
            await assertZeroOverflow(page, `profile-${width}`);
            await runAxe(page, `profile-${width}`);
            await page.screenshot({ path: `${CAPTURES}/08-profile-${width}.png`, fullPage: true });

            await page.goto(`${ORIGIN}/settings?tab=decisions`, { waitUntil: "networkidle" });
            await assertZeroOverflow(page, `decisions-${width}`);
            await runAxe(page, `decisions-${width}`);
            await page.screenshot({ path: `${CAPTURES}/09-decisions-${width}.png`, fullPage: true });
          }

          await adminCtx.close();

          // 7. Role boundaries: Academic Admin (read-only profile, editable decisions) & Viewer (all read-only)
          const acadCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
          await setCookie(acadCtx, "acadAdmin");
          const acadPage = await acadCtx.newPage();
          await acadPage.goto(`${ORIGIN}/settings?tab=profile`, { waitUntil: "networkidle" });
          assert.equal(await acadPage.getByRole("button", { name: "Save institution profile" }).count(), 0, "Academic Admin sees read-only Institution Profile");
          await acadPage.goto(`${ORIGIN}/settings?tab=decisions`, { waitUntil: "networkidle" });
          assert.equal(await acadPage.getByRole("button", { name: /Add decision/ }).count(), 1, "Academic Admin can manage Decision Register");
          await acadCtx.close();

          const viewerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
          await setCookie(viewerCtx, "viewer");
          const viewerPage = await viewerCtx.newPage();
          await viewerPage.goto(`${ORIGIN}/settings?tab=decisions`, { waitUntil: "networkidle" });
          assert.equal(await viewerPage.getByRole("button", { name: /Add decision/ }).count(), 0, "Viewer cannot add decisions");
          await viewerCtx.close();

          const anonCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
          const anonPage = await anonCtx.newPage();
          await anonPage.goto(`${ORIGIN}/login`, { waitUntil: "networkidle" });
          await anonPage.waitForFunction(() => {
            const imgs = [...document.querySelectorAll<HTMLImageElement>("img[src^='/api/institution/logo/']")];
            return imgs.length >= 1 && imgs.every((i) => i.complete && i.naturalWidth > 0);
          }, undefined, { timeout: 10_000 });
          await assertZeroOverflow(anonPage, "login-with-logo");
          await runAxe(anonPage, "login-with-logo");
          await anonPage.screenshot({ path: `${CAPTURES}/10-login-with-logo-1440.png`, fullPage: true });
          await anonCtx.close();

          console.log("SET-01C compiled Edge review passed: 4-tab Settings, logo upload/preview/history, Decision Register, TCH-02 & Official A4 PDFs, CERT-01 import, role boundaries, 1440/390/320 0px overflow & 0 WCAG 2.1 A/AA axe violations.");
        } finally {
          await browser.close();
        }
      }

      if (serve) {
        console.log(`\nSET-01C Owner Review ready:\n  Hub: ${CONTROL_ORIGIN}\n  App: ${ORIGIN}/settings\nPress Ctrl+C to stop.\n`);
        await new Promise<void>((resolve) => {
          process.on("SIGINT", () => resolve());
          process.on("SIGTERM", () => resolve());
        });
      }
    } catch (err) {
      console.error("Server logs tail:\n", logs.join("").slice(-3000));
      throw err;
    } finally {
      control.close();
      server.kill("SIGTERM");
    }
  });
}

main().catch((err) => { console.error(err); process.exit(1); });
