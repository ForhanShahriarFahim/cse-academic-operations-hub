/**
 * CERT-01A compiled Edge + A4 print + axe review and runnable owner review server
 * on a disposable PostgreSQL database (never opens the institutional database).
 *
 * Usage:
 *   npx tsx scripts/review-certificates.ts --check   (automated 1440/390/320 + A4 print + axe)
 *   npx tsx scripts/review-certificates.ts --serve   (stays up for manual owner review on port 3260/3261)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import * as zlib from "node:zlib";
import { chromium } from "playwright";
import { postgresChildEnv } from "./safety/app-env";
import { postgresDatabase, withHandle } from "./safety/database";
import { populateSummerFixture } from "./safety/fixture";
import { withDisposableCluster } from "./safety/pg-cluster";
import { signedCookie } from "./ux-review";

const APP_PORT = 3260;
const CONTROL_PORT = 3261;
const ORIGIN = `http://localhost:${APP_PORT}`;
const CONTROL_ORIGIN = `http://localhost:${CONTROL_PORT}`;
const CAPTURES = ".tmp/cert-01a/browser";
const requireFromRepo = createRequire(import.meta.url);

/** Generate a real, decodable solid-with-border PNG in pure Node (zlib) so Edge renders crisp certificate artwork. */
function generateSamplePng(width: number, height: number, kind: "background" | "signature"): Buffer {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter None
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
          raw[px] = 0x13; raw[px + 1] = 0x42; raw[px + 2] = 0x28; raw[px + 3] = 0xff; // Pine border
        } else if (onInner && x >= marginInner - 2 && x <= width - marginInner + 2 && y >= marginInner - 2 && y <= height - marginInner + 2) {
          raw[px] = 0xb3; raw[px + 1] = 0x79; raw[px + 2] = 0x1f; raw[px + 3] = 0xff; // Gold inner rule
        } else {
          raw[px] = 0xff; raw[px + 1] = 0xfd; raw[px + 2] = 0xf6; raw[px + 3] = 0xff; // Warm paper
        }
      } else {
        // Transparent signature PNG with a dark-pine sinusoidal pen stroke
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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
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

async function main() {
  const serve = process.argv.includes("--serve");
  const check = process.argv.includes("--check") || !serve;

  await withDisposableCluster(process.env.SAFE01_PG_BIN || "F:/AI/tools/pgsql-17.11/pgsql/bin", async (cluster) => {
    const target = await cluster.createDatabase("safe01_cert01a_browser");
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

    await withHandle(database, async (h) => {
      await database.migrate(h);
      const summer = await populateSummerFixture(h.db);
      const cseId = Number((await h.client.query<{ id: number }>("select id from departments where code = 'CSE'")).rows[0].id);

      // Admin session
      await h.client.query("insert into auth_session(id, expires_at, token, user_id) values('cert-admin', now() + interval '1 day', $1, 'synthetic-auth-user')", [sessions.admin.token]);

      // Additional roles: department_approver, routine_coordinator, teacher, read_only_viewer
      const addRoleUser = async (key: keyof typeof sessions, email: string, name: string, role: string, deptId: number | null) => {
        const authId = `cert-auth-${key}`;
        await h.client.query("insert into auth_user(id, name, email, email_verified) values($1, $2, $3, true)", [authId, name, email]);
        await h.client.query("insert into auth_session(id, expires_at, token, user_id) values($1, now() + interval '1 day', $2, $3)", [`cert-sess-${key}`, sessions[key].token, authId]);
        const userId = Number((await h.client.query<{ id: number }>(
          "insert into portal_users(email, display_name, status) values($1, $2, 'active') returning id",
          [email, name],
        )).rows[0].id);
        await h.client.query(
          "insert into role_assignments(user_id, role, department_id, granted_by_user_id, active_from) values($1, $2, $3, $4, '2026-05-02T00:00:00Z')",
          [userId, role, deptId, summer.adminUserId],
        );
      };

      await addRoleUser("approver", "cert-approver@example.invalid", "Synthetic Head of CSE", "department_approver", cseId);
      await addRoleUser("coordinator", "cert-coord@example.invalid", "Synthetic Coordinator", "routine_coordinator", cseId);
      await addRoleUser("teacher", "cert-teacher@example.invalid", "Synthetic Teacher", "teacher", null);
      await addRoleUser("viewer", "cert-viewer@example.invalid", "Synthetic Viewer", "read_only_viewer", cseId);

      // Seed a student with a private phone number so review can verify directory prefill & phone exclusion
      await h.client.query(
        "insert into students(student_code, full_name, phone, home_department_id, status) values('00221014018', 'Tanvir Ahmed', '01700009999', $1, 'active') on conflict (student_code) do nothing",
        [cseId],
      );

      // If serving for manual owner inspection, preload one signature + active template so the owner can immediately preview/issue too
      if (serve) {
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
            { id: "f-head", kind: "fixed", key: "", label: "Heading", text: "অংশগ্রহণ সনদপত্র · Certificate of Participation", sampleText: "", required: false, x: 12, y: 16, width: 76, fontFamily: "noto-serif-bn", fontSizePt: 22, fontWeight: 700, italic: false, uppercase: false, color: "#134228", align: "center", lineHeight: 1.25 },
            { id: "f-name", kind: "standard", key: "recipient_name", label: "Recipient name", text: "", sampleText: "", required: true, x: 14, y: 37, width: 72, fontFamily: "noto-serif-bn", fontSizePt: 30, fontWeight: 700, italic: false, uppercase: false, color: "#101d16", align: "center", lineHeight: 1.2 },
            { id: "f-event", kind: "standard", key: "event_reason", label: "Event / Reason", text: "", sampleText: "", required: true, x: 14, y: 53, width: 72, fontFamily: "noto-sans-bn", fontSizePt: 14, fontWeight: 400, italic: false, uppercase: false, color: "#333333", align: "center", lineHeight: 1.35 },
            { id: "f-serial", kind: "standard", key: "serial_number", label: "Serial number", text: "", sampleText: "", required: false, x: 8, y: 85, width: 36, fontFamily: "mono", fontSizePt: 10, fontWeight: 400, italic: false, uppercase: false, color: "#333333", align: "left", lineHeight: 1.2 },
            { id: "f-date", kind: "standard", key: "issue_date", label: "Issue date", text: "", sampleText: "", required: true, dateFormat: "long_bn", x: 56, y: 85, width: 36, fontFamily: "noto-sans-bn", fontSizePt: 11, fontWeight: 600, italic: false, uppercase: false, color: "#333333", align: "right", lineHeight: 1.2 },
          ],
          overlays: [{ id: "sig-head", fileId: sigId, label: "Head of Department, CSE", x: 65, y: 69, width: 20 }],
        };
        await h.client.query(
          `insert into certificate_template_versions(template_id, version_number, status, page_size, orientation, background_file_id, layout, created_by_user_id, activated_by_user_id, activated_at)
           values($1, 1, 'active', 'a4', 'landscape', $2, $3::jsonb, $4, $4, now())`,
          [tplId, bgId, JSON.stringify(layout), summer.adminUserId],
        );
      }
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
        res.end(`<h1>CERT-01A Owner Review</h1><ul>
          <li><a href="/as/admin?to=/certificates">Admin (unscoped, with student directory) → /certificates</a></li>
          <li><a href="/as/approver?to=/certificates">Head of CSE (department approver, manual entry) → /certificates</a></li>
          <li><a href="/as/coordinator?to=/certificates">Routine coordinator (refused) → /certificates</a></li>
          <li><a href="/as/teacher?to=/certificates">Teacher (refused) → /certificates</a></li>
          <li><a href="/as/viewer?to=/certificates">Read-only viewer (refused) → /certificates</a></li>
        </ul>`);
        return;
      }
      const roleKey = m[1] as keyof typeof sessions;
      const to = url.searchParams.get("to") || "/certificates";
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
        console.log(`CERT-01A owner review ready on ${ORIGIN} (sign-in control: ${CONTROL_ORIGIN})`);
        console.log(`  Admin:       ${CONTROL_ORIGIN}/as/admin?to=/certificates`);
        console.log(`  Approver:    ${CONTROL_ORIGIN}/as/approver?to=/certificates`);
        console.log(`  Coordinator: ${CONTROL_ORIGIN}/as/coordinator?to=/certificates`);
        console.log(`  Teacher:     ${CONTROL_ORIGIN}/as/teacher?to=/certificates`);
        console.log(`  Viewer:      ${CONTROL_ORIGIN}/as/viewer?to=/certificates`);
        await new Promise<void>((resolve) => {
          process.on("SIGINT", () => resolve());
          process.on("SIGTERM", () => resolve());
        });
        return;
      }

      if (check) {
        await mkdir(CAPTURES, { recursive: true });
        const bgFilePath = `${CAPTURES}/sample-bg.png`;
        const sigFilePath = `${CAPTURES}/sample-sig.png`;
        await writeFile(bgFilePath, bgLandscape);
        await writeFile(sigFilePath, sigPng);

        const browser = await chromium.launch({ channel: "msedge" });
        const axeAt = async (page: import("playwright").Page, label: string) => {
          await page.addScriptTag({ path: requireFromRepo.resolve("axe-core/axe.min.js") });
          const violations = await page.evaluate(async () => {
            const axe = (window as Window & { axe?: { run: (node: Document, options: unknown) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown; failureSummary?: string }> }> }> } }).axe!;
            return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] })).violations
              .map((v) => ({ id: v.id, nodes: v.nodes.map((n) => `${JSON.stringify(n.target)} ${n.failureSummary ?? ""}`) }));
          });
          assert.deepEqual(violations, [], `${label} axe violations: ${JSON.stringify(violations)}`);
        };

        const checkWidths = async (page: import("playwright").Page, name: string) => {
          for (const width of [1440, 390, 320]) {
            await page.setViewportSize({ width, height: 900 });
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
            assert.equal(overflow, false, `${name} overflows horizontally at ${width}px`);
            await axeAt(page, `${name} ${width}px`);
            await page.screenshot({ path: `${CAPTURES}/${name}-${width}.png`, fullPage: true });
          }
          await page.setViewportSize({ width: 1440, height: 900 });
        };

        try {
          // 1. Admin: empty state, upload signature, create template, field designer (Bangla + signature), activate v1
          const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } });
          await admin.goto(`${CONTROL_ORIGIN}/as/admin?to=/certificates`);
          await admin.getByRole("heading", { name: "Certificates", exact: true }).waitFor();
          await admin.getByRole("link", { name: "Certificates", exact: true }).waitFor(); // in Administration nav
          await checkWidths(admin, "01-empty-templates");

          // Upload signature
          await admin.getByRole("link", { name: /Signatures & seals/ }).click();
          await admin.getByRole("heading", { name: "Upload a signature or seal image" }).waitFor();
          await admin.getByLabel("Label").fill("Head of Department, CSE");
          await admin.getByLabel(/Image file/).setInputFiles(sigFilePath);
          await admin.getByRole("button", { name: "Upload signature" }).click();
          await admin.getByRole("status").filter({ hasText: /Uploaded signature/ }).waitFor();
          await checkWidths(admin, "02-signatures");

          // Create template v1
          await admin.getByRole("link", { name: "New template" }).click();
          await admin.getByRole("heading", { name: "New certificate template" }).waitFor();
          await admin.getByLabel(/Template name/).fill("CSE Workshop Participation");
          await admin.getByLabel(/Serial prefix/).fill("CSE-WKS");
          await admin.getByLabel(/Certificate background/).setInputFiles(bgFilePath);
          await admin.getByRole("button", { name: /Create Draft v1/ }).click();
          await admin.getByRole("heading", { name: /Field designer/ }).waitFor();

          // Designer: toggle Bangla sample, add custom field + signature overlay, save & activate v1
          await admin.getByRole("button", { name: /Sample:/ }).click();
          await admin.getByLabel("Custom field label").fill("Role");
          await admin.getByRole("button", { name: "Custom", exact: true }).click();
          await admin.getByRole("button", { name: "Signature", exact: true }).click();
          await admin.getByRole("button", { name: "Save draft" }).click();
          await admin.getByRole("status").filter({ hasText: /Saved Draft v1/ }).waitFor();
          await checkWidths(admin, "03-designer");

          await admin.getByRole("button", { name: "Activate v1" }).click();
          await admin.getByRole("dialog").getByRole("button", { name: "Activate v1" }).click();
          await admin.getByRole("heading", { name: "CSE Workshop Participation" }).waitFor();
          await checkWidths(admin, "04-template-detail");

          // Issue certificate #1 with student directory prefill (no phone shown)
          await admin.getByRole("link", { name: "Issue certificate" }).first().click();
          await admin.getByRole("heading", { name: "Issue a certificate" }).waitFor();
          await admin.getByLabel("Search student directory").fill("Tanvir");
          await admin.getByRole("button", { name: "Find", exact: true }).click();
          await admin.getByRole("button", { name: /Tanvir Ahmed/ }).click();
          assert.equal((await admin.content()).includes("01700009999"), false, "private student phone never rendered");
          await admin.getByLabel(/Event \/ Reason/).fill("Embedded Systems & IoT Workshop 2026");
          await checkWidths(admin, "05-issue-preview");
          await admin.getByRole("button", { name: "Issue certificate" }).click();
          await admin.getByRole("heading", { name: /CSE-WKS-.*Tanvir Ahmed/ }).waitFor();
          await checkWidths(admin, "06-issued-detail");

          // Record reprint & inspect A4 print PDF
          await admin.getByLabel(/Record an audited reprint/).fill("Department archive copy");
          await admin.getByRole("button", { name: /Record reprint/ }).click();
          await admin.getByRole("button", { name: /Print or save as PDF/ }).waitFor();
          await checkWidths(admin, "07-print-page");
          await admin.emulateMedia({ media: "print" });
          await admin.pdf({ path: `${CAPTURES}/07-issued-a4-landscape.pdf`, preferCSSPageSize: true, printBackground: true });
          await admin.emulateMedia({ media: "screen" });

          // Void certificate & verify VOID watermark on print
          await admin.goto(admin.url().replace(/\/print$/, ""));
          await admin.getByRole("button", { name: /Void certificate/ }).click();
          await admin.getByLabel(/Reason for voiding/).fill("Misspelled workshop subtitle");
          await admin.getByRole("button", { name: "Void certificate", exact: true }).click();
          await admin.getByRole("dialog").getByRole("button", { name: "Void certificate" }).click();
          await admin.getByRole("status").filter({ hasText: /Voided CSE-WKS/ }).waitFor();
          await admin.getByRole("link", { name: "Inspect VOID copy" }).click();
          await admin.waitForURL(/\/print$/);
          await admin.getByRole("button", { name: /Print VOID record copy/ }).waitFor();
          await admin.getByLabel("Voided certificate").waitFor();
          await admin.emulateMedia({ media: "print" });
          await admin.pdf({ path: `${CAPTURES}/08-voided-a4-landscape.pdf`, preferCSSPageSize: true, printBackground: true });
          await admin.emulateMedia({ media: "screen" });

          // Register view
          await admin.goto(`${ORIGIN}/certificates/register`);
          await admin.getByRole("table").waitFor();
          await checkWidths(admin, "09-register");

          // 2. Department approver: manual Bangla issue, NO student directory search
          const approver = await browser.newPage({ viewport: { width: 1440, height: 900 } });
          await approver.goto(`${CONTROL_ORIGIN}/as/approver?to=/certificates/issue`);
          await approver.getByRole("heading", { name: "Issue a certificate" }).waitFor();
          assert.equal(await approver.getByLabel("Search student directory").count(), 0, "approver sees no student directory search");
          await approver.getByLabel(/Recipient name/).fill("নুসরাত জাহান");
          await approver.getByLabel(/Student ID/).fill("00221014004");
          await approver.getByLabel(/Event \/ Reason/).fill("আন্তঃবিভাগ প্রোগ্রামিং প্রতিযোগিতা ২০২৬");
          await approver.getByRole("button", { name: "Issue certificate" }).click();
          await approver.getByRole("heading", { name: /নুসরাত জাহান/ }).waitFor();
          await checkWidths(approver, "10-approver-bangla");

          // 3. Unauthorized roles: no Certificates nav item, refused on /certificates
          for (const deniedRole of ["coordinator", "teacher", "viewer"] as const) {
            const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
            await p.goto(`${CONTROL_ORIGIN}/as/${deniedRole}?to=/certificates`);
            await p.getByText(/requires the academic administrator/i).waitFor();
            assert.equal(await p.locator('nav a[href="/certificates"]').count(), 0, `${deniedRole} has no Certificates nav item`);
            await axeAt(p, `denied-${deniedRole}`);
            await p.close();
          }

          console.log("CERT-01A Edge review passed: signatures, template draft/designer/Bangla/activation, gated student prefill (no phone), single issue, reprint, void+VOID print, approver Bangla manual issue, role denials, A4 PDF prints, 1440/390/320 px overflow and WCAG 2.1 AA axe checks.");
        } finally {
          await browser.close();
        }
      }
    } catch (error) {
      console.error("App logs:\n", appLogs.slice(-4000));
      throw error;
    } finally {
      control.close();
      app.kill();
    }
  });
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
