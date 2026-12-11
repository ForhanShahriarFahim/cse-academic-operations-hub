/**
 * CERT-01B compiled Edge + multi-page A4 PDF + real ZIP download/unzip/PDF/CSV
 * + WCAG 2.1 AA axe review and runnable owner review server on disposable PostgreSQL
 * (never opens the institutional database).
 *
 * Usage:
 *   npx tsx scripts/review-certificates-bulk.ts --check   (automated 1440/390/320 + A4 PDF + ZIP + axe)
 *   npx tsx scripts/review-certificates-bulk.ts --serve   (stays up for manual owner review on port 3262/3263)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import * as zlib from "node:zlib";
import { unzipSync } from "fflate";
import { chromium } from "playwright";
import { writeCertificateSampleWorkbook } from "../src/lib/certificate-workbook";
import { postgresChildEnv } from "./safety/app-env";
import { postgresDatabase, withHandle } from "./safety/database";
import { populateSummerFixture } from "./safety/fixture";
import { withDisposableCluster } from "./safety/pg-cluster";
import { signedCookie } from "./ux-review";

const APP_PORT = 3262;
const CONTROL_PORT = 3263;
const ORIGIN = `http://localhost:${APP_PORT}`;
const CONTROL_ORIGIN = `http://localhost:${CONTROL_PORT}`;
const CAPTURES = ".tmp/cert-01b/browser";
const requireFromRepo = createRequire(import.meta.url);

function generateSamplePng(width: number, height: number, kind: "background" | "signature"): Buffer {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      if (kind === "background") {
        const marginOuter = Math.min(width, height) * 0.035;
        const marginInner = Math.min(width, height) * 0.055;
        const onOuter = Math.abs(x - marginOuter) < 3 || Math.abs(x - (width - marginOuter)) < 3
          || Math.abs(y - marginOuter) < 3 || Math.abs(y - (height - marginOuter)) < 3;
        const onInner = Math.abs(x - marginInner) < 1.5 || Math.abs(x - (width - marginInner)) < 1.5
          || Math.abs(y - marginInner) < 1.5 || Math.abs(y - (height - marginInner)) < 1.5;
        if (onOuter && x >= marginOuter - 3 && x <= width - marginOuter + 3 && y >= marginOuter - 3 && y <= height - marginOuter + 3) {
          raw[px] = 0x13; raw[px + 1] = 0x42; raw[px + 2] = 0x28; raw[px + 3] = 0xff;
        } else if (onInner && x >= marginInner - 2 && x <= width - marginInner + 2 && y >= marginInner - 2 && y <= height - marginInner + 2) {
          raw[px] = 0xb3; raw[px + 1] = 0x79; raw[px + 2] = 0x1f; raw[px + 3] = 0xff;
        } else {
          raw[px] = 0xff; raw[px + 1] = 0xfd; raw[px + 2] = 0xf6; raw[px + 3] = 0xff;
        }
      } else {
        const waveY = height * 0.5 + Math.sin(x * 0.06) * (height * 0.22) + Math.cos(x * 0.025) * (height * 0.12);
        const onStroke = x > 14 && x < width - 14 && Math.abs(y - waveY) < 2.8;
        if (onStroke) {
          raw[px] = 0x10; raw[px + 1] = 0x1d; raw[px + 2] = 0x16; raw[px + 3] = 0xff;
        } else {
          raw[px] = 0; raw[px + 1] = 0; raw[px + 2] = 0; raw[px + 3] = 0;
        }
      }
    }
  }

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
    const typeBuf = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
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

function countPdfPages(pdfBuffer: Buffer): number {
  const text = pdfBuffer.toString("latin1");
  const matches = text.match(/\/Type\s*\/Page\b/g);
  return matches ? matches.length : 0;
}

async function main() {
  const serve = process.argv.includes("--serve");
  const check = process.argv.includes("--check") || !serve;

  await withDisposableCluster(process.env.SAFE01_PG_BIN || "F:/AI/tools/pgsql-17.11/pgsql/bin", async (cluster) => {
    const target = await cluster.createDatabase("safe01_cert01b_browser");
    const database = postgresDatabase(target, () => cluster.dropDatabase(target));
    const mkToken = () => randomBytes(24).toString("base64url");
    const sessions = {
      admin: { token: mkToken() },
      approver: { token: mkToken() },
      coordinator: { token: mkToken() },
      teacher: { token: mkToken() },
      viewer: { token: mkToken() },
    };

    const bgLandscape = generateSamplePng(1200, 848, "background");
    const sigPng = generateSamplePng(320, 80, "signature");
    const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
    const SECRET_PHONE = "01700008888";

    await withHandle(database, async (h) => {
      await database.migrate(h);
      const summer = await populateSummerFixture(h.db);
      const cseId = Number((await h.client.query<{ id: number }>("select id from departments where code = 'CSE'")).rows[0].id);
      const batchId = Number((await h.client.query<{ id: number }>(
        "insert into batches(stream, label, status, sort_order) values('HSC', '26CERTB', 'active', -100) returning id",
      )).rows[0].id);
      const groupId = Number((await h.client.query<{ id: number }>("select id from teaching_groups where term_id = $1 order by id limit 1", [summer.termId])).rows[0].id);

      await h.client.query("insert into auth_session(id, expires_at, token, user_id) values('certb-admin', now() + interval '1 day', $1, 'synthetic-auth-user')", [sessions.admin.token]);

      const addRoleUser = async (key: keyof typeof sessions, email: string, name: string, role: string, deptId: number | null) => {
        const authId = `certb-auth-${key}`;
        await h.client.query("insert into auth_user(id, name, email, email_verified) values($1, $2, $3, true)", [authId, name, email]);
        await h.client.query("insert into auth_session(id, expires_at, token, user_id) values($1, now() + interval '1 day', $2, $3)", [`certb-sess-${key}`, sessions[key].token, authId]);
        const userId = Number((await h.client.query<{ id: number }>(
          "insert into portal_users(email, display_name, status) values($1, $2, 'active') returning id",
          [email, name],
        )).rows[0].id);
        await h.client.query(
          "insert into role_assignments(user_id, role, department_id, granted_by_user_id, active_from) values($1, $2, $3, $4, '2026-05-02T00:00:00Z')",
          [userId, role, deptId, summer.adminUserId],
        );
      };

      await addRoleUser("approver", "certb-approver@example.invalid", "Synthetic Head of CSE", "department_approver", cseId);
      await addRoleUser("coordinator", "certb-coord@example.invalid", "Synthetic Coordinator", "routine_coordinator", cseId);
      await addRoleUser("teacher", "certb-teacher@example.invalid", "Synthetic Teacher", "teacher", null);
      await addRoleUser("viewer", "certb-viewer@example.invalid", "Synthetic Viewer", "read_only_viewer", cseId);

      // Seed 3 active students in the batch (including Bangla name, long name, leading-zero ID & private phone) + 1 inactive
      const s1 = Number((await h.client.query<{ id: number }>(
        "insert into students(student_code, full_name, phone, home_department_id, home_batch_id, status) values('00221014004', 'নুসরাত জাহান', $1, $2, $3, 'active') returning id",
        [SECRET_PHONE, cseId, batchId],
      )).rows[0].id);
      const s2 = Number((await h.client.query<{ id: number }>(
        "insert into students(student_code, full_name, phone, home_department_id, home_batch_id, status) values('221014018', 'Mohammad Abdullah Al Mamun Chowdhury', '01700009998', $1, $2, 'active') returning id",
        [cseId, batchId],
      )).rows[0].id);
      const s3 = Number((await h.client.query<{ id: number }>(
        "insert into students(student_code, full_name, home_department_id, home_batch_id, status) values('221014019', 'Ariful Islam', $1, $2, 'active') returning id",
        [cseId, batchId],
      )).rows[0].id);
      await h.client.query(
        "insert into students(student_code, full_name, home_department_id, home_batch_id, status) values('221014099', 'Inactive Excluded Student', $1, $2, 'inactive')",
        [cseId, batchId],
      );
      await h.client.query(
        "insert into course_enrollments(term_id, teaching_group_id, student_id, audience_type, status) values($1, $2, $3, 'local', 'active'), ($1, $2, $4, 'local', 'active'), ($1, $2, $5, 'local', 'active')",
        [summer.termId, groupId, s1, s2, s3],
      );

      // Seed one active bilingual template with signature overlay
      const sigId = Number((await h.client.query<{ id: number }>(
        `insert into certificate_files(department_id, kind, label, file_name, content_type, byte_size, width_px, height_px, sha256, content, uploaded_by_user_id)
         values($1, 'signature', 'Head of Department, CSE', 'head-signature.png', 'image/png', $2, 320, 80, $3, $4, $5) returning id`,
        [cseId, sigPng.byteLength, sha(sigPng), sigPng, summer.adminUserId],
      )).rows[0].id);
      const bgId = Number((await h.client.query<{ id: number }>(
        `insert into certificate_files(department_id, kind, label, file_name, content_type, byte_size, width_px, height_px, sha256, content, uploaded_by_user_id)
         values($1, 'background', 'CSE Workshop bg', 'cse-workshop.png', 'image/png', $2, 1200, 848, $3, $4, $5) returning id`,
        [cseId, bgLandscape.byteLength, sha(bgLandscape), bgLandscape, summer.adminUserId],
      )).rows[0].id);
      const tplId = Number((await h.client.query<{ id: number }>(
        `insert into certificate_templates(department_id, name, category, serial_prefix, description, created_by_user_id)
         values($1, 'CSE Workshop Participation 2026', 'participation', 'CSE-WKS', 'Bilingual English/Bangla workshop certificate', $2) returning id`,
        [cseId, summer.adminUserId],
      )).rows[0].id);
      const layout = {
        schemaVersion: 1,
        fields: [
          { id: "f-head", kind: "fixed", key: "", label: "Heading", text: "অংশগ্রহণ সনদপত্র · Certificate of Participation", sampleText: "", required: false, x: 12, y: 15, width: 76, fontFamily: "noto-serif-bn", fontSizePt: 21, fontWeight: 700, italic: false, uppercase: false, color: "#134228", align: "center", lineHeight: 1.25 },
          { id: "f-name", kind: "standard", key: "recipient_name", label: "Recipient name", text: "", sampleText: "", required: true, x: 12, y: 36, width: 76, fontFamily: "noto-serif-bn", fontSizePt: 28, fontWeight: 700, italic: false, uppercase: false, color: "#101d16", align: "center", lineHeight: 1.2 },
          { id: "f-code", kind: "standard", key: "student_code", label: "Student ID", text: "", sampleText: "", required: false, x: 20, y: 47, width: 60, fontFamily: "mono", fontSizePt: 11, fontWeight: 400, italic: false, uppercase: false, color: "#33423a", align: "center", lineHeight: 1.2 },
          { id: "f-event", kind: "standard", key: "event_reason", label: "Event / Reason", text: "", sampleText: "", required: true, x: 14, y: 54, width: 72, fontFamily: "noto-sans-bn", fontSizePt: 14, fontWeight: 400, italic: false, uppercase: false, color: "#333333", align: "center", lineHeight: 1.35 },
          { id: "f-award", kind: "standard", key: "grade_award", label: "Grade / Award", text: "", sampleText: "", required: false, x: 18, y: 63, width: 64, fontFamily: "noto-serif-bn", fontSizePt: 13, fontWeight: 600, italic: false, uppercase: false, color: "#7a5212", align: "center", lineHeight: 1.25 },
          { id: "f-serial", kind: "standard", key: "serial_number", label: "Serial number", text: "", sampleText: "", required: false, x: 8, y: 85, width: 36, fontFamily: "mono", fontSizePt: 10, fontWeight: 400, italic: false, uppercase: false, color: "#333333", align: "left", lineHeight: 1.2 },
          { id: "f-date", kind: "standard", key: "issue_date", label: "Issue date", text: "", sampleText: "", required: true, dateFormat: "long_bn", x: 56, y: 85, width: 36, fontFamily: "noto-sans-bn", fontSizePt: 11, fontWeight: 600, italic: false, uppercase: false, color: "#333333", align: "right", lineHeight: 1.2 },
        ],
        overlays: [{ id: "sig-head", fileId: sigId, label: "Head of Department, CSE", x: 64, y: 69, width: 20 }],
      };
      await h.client.query(
        `insert into certificate_template_versions(template_id, version_number, status, page_size, orientation, background_file_id, layout, created_by_user_id, activated_by_user_id, activated_at)
         values($1, 1, 'active', 'a4', 'landscape', $2, $3::jsonb, $4, $4, now())`,
        [tplId, bgId, JSON.stringify(layout), summer.adminUserId],
      );
    });

    const authSecret = randomBytes(24).toString("hex");
    const env: NodeJS.ProcessEnv = {
      ...postgresChildEnv(target),
      NODE_ENV: "production",
      BETTER_AUTH_SECRET: authSecret,
      BETTER_AUTH_URL: ORIGIN,
      GOOGLE_CLIENT_ID: "synthetic.example.test",
      GOOGLE_CLIENT_SECRET: "synthetic-only",
      PORT: String(APP_PORT),
    };

    const app = spawn(process.execPath, [requireFromRepo.resolve("next/dist/bin/next"), "start", "-p", String(APP_PORT), "--hostname", "127.0.0.1"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let appLogs = "";
    app.stdout.on("data", (d) => { appLogs += d.toString(); });
    app.stderr.on("data", (d) => { appLogs += d.toString(); });

    const control = createServer((req, res) => {
      const url = new URL(req.url ?? "/", CONTROL_ORIGIN);
      const m = /^\/as\/(admin|approver|coordinator|teacher|viewer)$/.exec(url.pathname);
      if (!m) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<h1>CERT-01B Owner Review</h1><ul>
          <li><a href="/as/admin?to=/certificates/bulk">Admin (unscoped, Portal batch/course + CSV/.xlsx) → /certificates/bulk</a></li>
          <li><a href="/as/approver?to=/certificates/bulk/new">Head of CSE (department approver, CSV/.xlsx only) → /certificates/bulk/new</a></li>
          <li><a href="/as/coordinator?to=/certificates/bulk">Routine coordinator (refused) → /certificates/bulk</a></li>
          <li><a href="/as/teacher?to=/certificates/bulk">Teacher (refused) → /certificates/bulk</a></li>
          <li><a href="/as/viewer?to=/certificates/bulk">Read-only viewer (refused) → /certificates/bulk</a></li>
        </ul>`);
        return;
      }
      const roleKey = m[1] as keyof typeof sessions;
      const to = url.searchParams.get("to") || "/certificates/bulk";
      res.writeHead(302, {
        "Set-Cookie": `better-auth.session_token=${signedCookie(authSecret, sessions[roleKey].token)}; Path=/; HttpOnly; SameSite=Lax`,
        Location: `${ORIGIN}${to}`,
      });
      res.end();
    });

    await new Promise<void>((resolve) => control.listen(CONTROL_PORT, "127.0.0.1", resolve));
    try {
      await waitForServer(`${ORIGIN}/login`);

      if (serve) {
        console.log(`CERT-01B owner review ready on ${ORIGIN} (sign-in control: ${CONTROL_ORIGIN})`);
        console.log(`  Admin:       ${CONTROL_ORIGIN}/as/admin?to=/certificates/bulk`);
        console.log(`  Approver:    ${CONTROL_ORIGIN}/as/approver?to=/certificates/bulk/new`);
        console.log(`  Coordinator: ${CONTROL_ORIGIN}/as/coordinator?to=/certificates/bulk`);
        console.log(`  Teacher:     ${CONTROL_ORIGIN}/as/teacher?to=/certificates/bulk`);
        console.log(`  Viewer:      ${CONTROL_ORIGIN}/as/viewer?to=/certificates/bulk`);
        await new Promise<void>((resolve) => {
          process.on("SIGINT", () => resolve());
          process.on("SIGTERM", () => resolve());
        });
        return;
      }

      if (check) {
        await mkdir(CAPTURES, { recursive: true });
        const axeSource = await readFile(requireFromRepo.resolve("axe-core/axe.min.js"), "utf8");
        const browser = await chromium.launch({ channel: "msedge", headless: true });

        try {
          const checkPageQuality = async (page: import("playwright").Page, label: string, widths = [1440, 390, 320]) => {
            await page.evaluate(axeSource);
            const axe = await page.evaluate(async () => {
              // @ts-expect-error axe injected globally
              return window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] });
            });
            assert.equal(axe.violations.length, 0, `axe violations on ${label}: ${JSON.stringify(axe.violations.map((v: { id: string; help: string }) => `${v.id}: ${v.help}`))}`);
            for (const w of widths) {
              await page.setViewportSize({ width: w, height: 900 });
              await page.waitForTimeout(80);
              const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
              assert.ok(overflow <= 2, `horizontal overflow ${overflow}px on ${label} at ${w}px`);
            }
            await page.setViewportSize({ width: 1440, height: 900 });
          };

          // 1. Admin flow: empty Bulk runs → Portal batch load → Preview longest name → Atomic issue → ZIP readback → Multi-page A4 PDF → Partial void → Re-verify print omits voided
          const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
          const page = await adminCtx.newPage();
          await page.goto(`${CONTROL_ORIGIN}/as/admin?to=/certificates/bulk`, { waitUntil: "networkidle" });
          await checkPageQuality(page, "admin-bulk-empty");
          await page.screenshot({ path: `${CAPTURES}/01-bulk-runs-empty.png`, fullPage: true });

          await page.getByRole("link", { name: /Bulk issue/i }).first().click();
          await page.waitForURL(/\/certificates\/bulk\/new/);
          await checkPageQuality(page, "admin-bulk-new-initial");

          // Select our synthetic batch HSC-26CERTB, fill shared Event / Reason default and load Portal batch
          const batchSelect = page.getByLabel(/Batch \(active or graduated\)/i);
          const batchOptVal = await batchSelect.locator("option", { hasText: "HSC-26CERTB" }).getAttribute("value");
          assert.ok(batchOptVal, "HSC-26CERTB option found");
          await batchSelect.selectOption(batchOptVal);
          await page.getByLabel(/Event \/ Reason/i).fill("আন্তঃবিভাগ এমবেডেড সিস্টেমস ওয়ার্কশপ ২০২৬");
          await page.getByRole("button", { name: /Load batch students/i }).click();
          await page.getByText(/Preview ready: 3 certificates ready/i).waitFor({ timeout: 15_000 });
          const bodyText = await page.evaluate(() => document.body.innerText);
          assert.equal(bodyText.includes(SECRET_PHONE), false, "private student phone never rendered in bulk preview");
          assert.equal(bodyText.includes("Inactive Excluded Student"), false, "inactive student excluded");

          // Test Preview longest name
          await page.getByRole("button", { name: /Preview longest name/i }).click();
          await page.getByText(/Showing Mohammad Abdullah Al Mamun Chowdhury/i).waitFor();
          await page.screenshot({ path: `${CAPTURES}/02-bulk-preview-portal-1440.png`, fullPage: true });
          await checkPageQuality(page, "admin-bulk-preview");

          await page.setViewportSize({ width: 390, height: 844 });
          await page.screenshot({ path: `${CAPTURES}/03-bulk-preview-390.png`, fullPage: true });
          await page.setViewportSize({ width: 1440, height: 900 });

          // Commit bulk run
          await page.getByRole("button", { name: /^Issue 3 certificates$/i }).click();
          const dialog = page.getByRole("dialog");
          await dialog.waitFor();
          await dialog.getByRole("button", { name: /Issue 3 certificates/i }).click();
          await page.waitForURL(/\/certificates\/bulk\/\d+\?justIssued=1/, { timeout: 15_000 });
          await page.getByText(/Issued 3 certificates/i).waitFor();
          await checkPageQuality(page, "admin-bulk-run-detail");
          await page.screenshot({ path: `${CAPTURES}/04-bulk-run-detail-1440.png`, fullPage: true });

          // Real browser ZIP download + unzip + PDF header / MediaBox / UTF-8 BOM CSV verification!
          const [download] = await Promise.all([
            page.waitForEvent("download", { timeout: 30_000 }),
            page.getByRole("button", { name: /Download ZIP \(3 PDFs \+ CSV\)/i }).click(),
          ]);
          const zipPath = `${CAPTURES}/${download.suggestedFilename()}`;
          await download.saveAs(zipPath);
          const zipBytes = new Uint8Array(await readFile(zipPath));
          const entries = unzipSync(zipBytes);
          const entryNames = Object.keys(entries).sort();
          assert.ok(entryNames.includes("register.csv"), "ZIP contains register.csv");
          const pdfNames = entryNames.filter((n) => n.startsWith("certificates/") && n.endsWith(".pdf"));
          assert.equal(pdfNames.length, 3, `ZIP contains 3 individual PDFs, got ${pdfNames.length}`);
          for (const pdfName of pdfNames) {
            const latin = Buffer.from(entries[pdfName]).toString("latin1");
            assert.ok(latin.startsWith("%PDF-1.4\n"), `${pdfName} starts with %PDF-1.4`);
            assert.ok(latin.includes("/MediaBox [0 0 841.89 595.28]"), `${pdfName} has exact A4 landscape MediaBox`);
            assert.ok(latin.includes("/Filter /DCTDecode"), `${pdfName} embeds JPEG certificate render`);
          }
          const regCsvBytes = entries["register.csv"];
          assert.deepEqual([...regCsvBytes.slice(0, 3)], [0xef, 0xbb, 0xbf], "ZIP register.csv has UTF-8 BOM");
          const regCsvText = new TextDecoder("utf-8").decode(regCsvBytes);
          assert.match(regCsvText, /নুসরাত জাহান/);
          assert.match(regCsvText, /00221014004/);
          assert.match(regCsvText, /CSE-WKS-2026-0001/);

          // Record bulk reprint → opens multi-page print packet
          await page.getByLabel(/Record an audited bulk reprint/i).fill("Office batch archive");
          await page.getByRole("button", { name: /Record reprint for 3 active/i }).click();
          await page.waitForURL(/\/certificates\/bulk\/\d+\/print/, { timeout: 15_000 });
          await page.getByText(/3 active sheets/i).waitFor();
          await checkPageQuality(page, "admin-bulk-print-3pages", [1440]);
          const pdf3 = await page.pdf({ preferCSSPageSize: true, printBackground: true });
          await writeFile(`${CAPTURES}/05-bulk-print-3pages-a4.pdf`, pdf3);
          assert.equal(countPdfPages(pdf3), 3, "multi-page print packet generates exactly 3 A4 pages");

          // Go back to run detail, open first certificate, void it individually, then verify multi-page print has 2 pages!
          const runUrlMatch = /\/certificates\/bulk\/(\d+)\/print/.exec(page.url());
          assert.ok(runUrlMatch);
          const runId = runUrlMatch[1];
          await page.goto(`${ORIGIN}/certificates/bulk/${runId}`, { waitUntil: "networkidle" });
          await page.getByRole("link", { name: "CSE-WKS-2026-0001" }).click();
          await page.waitForURL(/\/certificates\/issued\/\d+/);
          await page.getByRole("link", { name: new RegExp(`Run #${runId}`) }).waitFor();
          await page.getByRole("button", { name: /Void certificate/i }).click();
          await page.getByLabel(/Reason for voiding/i).fill("Single name check");
          await page.locator("form").getByRole("button", { name: /^Void certificate$/i }).click();
          await page.getByRole("dialog").getByRole("button", { name: /Void certificate/i }).click();
          await page.getByText(/Voided CSE-WKS-2026-0001/i).waitFor();

          await page.goto(`${ORIGIN}/certificates/bulk/${runId}/print`, { waitUntil: "networkidle" });
          await page.getByText(/2 active sheets/i).waitFor();
          await page.getByText(/1 voided omitted/i).waitFor();
          const pdf2 = await page.pdf({ preferCSSPageSize: true, printBackground: true });
          await writeFile(`${CAPTURES}/06-bulk-print-2pages-after-void.pdf`, pdf2);
          assert.equal(countPdfPages(pdf2), 2, "multi-page print drops to exactly 2 A4 pages after 1 individual void");

          // Check Bulk runs tab & Issue register filtered to run
          await page.goto(`${ORIGIN}/certificates/bulk`, { waitUntil: "networkidle" });
          await checkPageQuality(page, "admin-bulk-populated");
          await page.screenshot({ path: `${CAPTURES}/07-bulk-runs-populated-1440.png`, fullPage: true });
          await page.goto(`${ORIGIN}/certificates/register?run=${runId}`, { waitUntil: "networkidle" });
          await checkPageQuality(page, "admin-register-filtered-run");
          await adminCtx.close();

          // 2. Department approver flow: NO portal batch/course buttons, uploads .xlsx, issues bulk run, voids remaining!
          const approverCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
          const apPage = await approverCtx.newPage();
          await apPage.goto(`${CONTROL_ORIGIN}/as/approver?to=/certificates/bulk/new`, { waitUntil: "networkidle" });
          assert.equal(await apPage.getByRole("button", { name: /Portal batch/i }).count(), 0, "approver sees no Portal batch button");
          assert.equal(await apPage.getByRole("button", { name: /Portal course/i }).count(), 0, "approver sees no Portal course button");
          await checkPageQuality(apPage, "approver-bulk-new");

          // Upload a real .xlsx file with Bangla & English rows
          const sampleXlsxBytes = writeCertificateSampleWorkbook([
            ["Recipient Name", "Student ID", "Event / Reason", "Grade / Award"],
            ["তানভীর আহমেদ", "00221014088", "প্রোগ্রামিং প্রতিযোগিতা ২০২৬", "প্রথম স্থান"],
            ["Farhana Akter", "221014089", "প্রোগ্রামিং প্রতিযোগিতা ২০২৬", "Runner-Up"],
          ]);
          const tmpXlsxPath = `${CAPTURES}/approver-upload.xlsx`;
          await writeFile(tmpXlsxPath, sampleXlsxBytes);
          await apPage.locator('input[type="file"]').setInputFiles(tmpXlsxPath);
          await apPage.getByText(/Check column mappings/i).waitFor({ timeout: 15_000 });
          await apPage.getByRole("button", { name: /Build preview from file/i }).click();
          await apPage.getByText(/Preview ready: 2 certificates ready/i).waitFor({ timeout: 15_000 });
          await apPage.getByRole("button", { name: /^Issue 2 certificates$/i }).click();
          await apPage.getByRole("dialog").getByRole("button", { name: /Issue 2 certificates/i }).click();
          await apPage.waitForURL(/\/certificates\/bulk\/\d+\?justIssued=1/, { timeout: 15_000 });
          await apPage.getByText(/Issued 2 certificates/i).waitFor();

          // Void remaining 2 certificates in the approver's run
          await apPage.getByRole("button", { name: /Void remaining 2 certificates/i }).click();
          await apPage.getByLabel(/Reason for voiding remaining 2/i).fill("Contest date updated");
          await apPage.getByRole("button", { name: /^Void remaining 2$/i }).click();
          await apPage.getByRole("dialog").getByRole("button", { name: /Void 2 certificates/i }).click();
          await apPage.getByText(/All 2 certificates in this run have been voided/i).waitFor({ timeout: 15_000 });
          await checkPageQuality(apPage, "approver-run-all-voided");
          await apPage.screenshot({ path: `${CAPTURES}/08-approver-run-voided-1440.png`, fullPage: true });
          await approverCtx.close();

          // 3. Unauthorized roles refused cleanly
          for (const role of ["coordinator", "teacher", "viewer"] as const) {
            const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
            const p = await ctx.newPage();
            await p.goto(`${CONTROL_ORIGIN}/as/${role}?to=/certificates/bulk`, { waitUntil: "networkidle" });
            await p.getByText(/requires the academic administrator/i).waitFor();
            await checkPageQuality(p, `${role}-bulk-refused`, [1440, 390]);
            await ctx.close();
          }

          console.log("CERT-01B compiled Edge + multi-page A4 PDF (3p & 2p) + real ZIP (3 exact A4 PDFs + UTF-8 BOM CSV) + WCAG 2.1 AA axe review passed.");
        } finally {
          await browser.close();
        }
      }
    } finally {
      control.close();
      app.kill("SIGTERM");
      if (appLogs.includes("Error:") && !serve) {
        console.error(appLogs.slice(-2000));
      }
    }
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
