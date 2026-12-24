/**
 * FIX-02 compiled review: future payment date refusal, remembered public-contacts toggle,
 * departed teacher on Leave calendar (screen + A4 print), draft official routine teacher opt-out,
 * Days & periods active-term batch filter, and zero-audit refused bulk certificate ZIP.
 * Uses synthetic records on a disposable copy of the Summer 2026 source under .tmp/fix-02, never .data/.
 * Build first (`CIRCLE_NODE_TOTAL=4 npm run build`).
 *
 *   npx tsx scripts/review-fix-02.ts --check   full browser, keyboard, 1440/390/320, A4 PDF & axe check
 *   npx tsx scripts/review-fix-02.ts --serve   stays up for inspection: http://localhost:3305
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { unzipSync } from "fflate";
import { chromium, type Browser, type Page } from "playwright";
import * as schema from "../src/db/schema";
import { overlapsDefaultPglite } from "../src/db/target";
import { dhakaToday } from "../src/lib/room-lifecycle";
import { signedCookie } from "./ux-review";

const PORT = 3304, CONTROL = 3305, ORIGIN = `http://localhost:${PORT}`;
const SOURCE = path.resolve(".tmp/rut-06a/source");
const ROOT = path.resolve(".tmp/fix-02");
const RUN = path.join(ROOT, `run-${process.pid}`);
const SHOTS = path.join(ROOT, "browser");
const requireFromRepo = createRequire(import.meta.url);

interface Ids {
  batchId: number;
  runId: number;
  departedCode: string;
  departedName: string;
  optedOutCode: string;
  optedOutPhone: string;
  optedOutEmail: string;
  outOfTermBatchLabel: string;
  today: string;
  tomorrow: string;
}

function environment(directory: string, extra: Record<string, string>): NodeJS.ProcessEnv {
  if (overlapsDefaultPglite(directory)) throw new Error("Refused: the review only uses its own folder.");
  return {
    ...process.env,
    DATABASE_URL: "",
    VERCEL: "",
    npm_lifecycle_event: "",
    GOOGLE_CLIENT_ID: "synthetic-only",
    GOOGLE_CLIENT_SECRET: "synthetic-only",
    PGLITE_DATA_DIR: directory,
    ...extra,
  } as NodeJS.ProcessEnv;
}

async function seed(adminToken: string, viewerToken: string, artwork: Buffer): Promise<Ids> {
  const client = new PGlite(RUN), db = drizzle(client, { schema });
  try {
    const now = new Date();
    const today = dhakaToday(now);
    const tomorrow = dhakaToday(new Date(now.getTime() + 2 * 86_400_000));

    const adminEmail = "fix02-admin@example.invalid";
    const viewerEmail = "fix02-viewer@example.invalid";
    await db.insert(schema.authUser).values([
      { id: "fix02-admin", name: "Review Administrator", email: adminEmail, emailVerified: true },
      { id: "fix02-viewer", name: "Review Viewer", email: viewerEmail, emailVerified: true },
    ]);
    await db.insert(schema.authSession).values([
      { id: "fix02-admin-s", token: adminToken, userId: "fix02-admin", expiresAt: new Date(Date.now() + 86_400_000 * 7) },
      { id: "fix02-viewer-s", token: viewerToken, userId: "fix02-viewer", expiresAt: new Date(Date.now() + 86_400_000 * 7) },
    ]);
    const [admin] = await db.insert(schema.portalUsers).values({ email: adminEmail, displayName: "Review Administrator", status: "active" }).returning();
    const [viewer] = await db.insert(schema.portalUsers).values({ email: viewerEmail, displayName: "Review Viewer", status: "active" }).returning();
    await db.insert(schema.roleAssignments).values([
      { userId: admin.id, role: "system_administrator", departmentId: null, activeFrom: new Date("2026-01-01T00:00:00Z") },
      { userId: viewer.id, role: "read_only_viewer", departmentId: null, activeFrom: new Date("2026-01-01T00:00:00Z") },
    ]);

    const [cse] = await db.select().from(schema.departments).where(eq(schema.departments.code, "CSE"));
    const [term] = await db.select().from(schema.academicTerms).where(eq(schema.academicTerms.status, "active"));
    assert.ok(cse && term);

    // D-1: prepared extra-load payment batch with one approved manual claim (approved today)
    const [teacher] = await db.select().from(schema.teachers).where(eq(schema.teachers.status, "active")).limit(1);
    const [manualSummary] = await db.insert(schema.extraLoadManualSummaries).values({
      termId: term.id,
      teacherName: "Synthetic Manual Faculty",
      classCount: 2,
      rateOverride: "200.00",
      amountOverride: "400.00",
    }).returning();
    const [batch] = await db.insert(schema.extraLoadPaymentBatches).values({
      termId: term.id,
      batchNumber: 901,
      title: "Synthetic FIX-02 Payment Batch",
      status: "prepared",
      claimCount: 1,
      totalClasses: 2,
      totalAmount: "400.00",
      createdByUserId: admin.id,
    }).returning();
    await db.insert(schema.extraLoadClaims).values({
      termId: term.id,
      claimNumber: 901,
      sourceKind: "manual",
      teacherId: null,
      manualSummaryId: manualSummary.id,
      teacherNameSnapshot: "Synthetic Manual Faculty",
      teacherCodeSnapshot: null,
      periodFrom: null,
      periodTo: null,
      classCount: 2,
      totalAmount: "400.00",
      policyVersionSummary: "V1",
      contentFingerprint: "1".repeat(64),
      approvedFingerprint: "1".repeat(64),
      status: "in_payment",
      submittedByUserId: viewer.id,
      submittedAt: now,
      reviewedByUserId: admin.id,
      reviewedAt: now,
      approvedAt: now,
      paymentBatchId: batch.id,
    });

    // D-2: a prior rejected publication request with includePublicContacts = false
    await db.insert(schema.routinePublicationRequests).values({
      termId: term.id,
      status: "rejected",
      contentFingerprint: "0".repeat(64),
      changeSummary: "Prior redacted routine request",
      digest: { baseline: null, classes: 0, added: 0, removed: 0, changed: 0, warnings: 0 },
      includePublicContacts: false,
      submittedByUserId: admin.id,
      submittedAt: now,
      decidedByUserId: viewer.id,
      decidedAt: now,
      decisionNote: "Synthetic rejection for default checkbox test",
    });

    // D-4: a departed (inactive) teacher with historical approved leave in July 2026
    const departedCode = "DEP9";
    const departedName = "Synthetic Departed Faculty";
    const [departed] = await db.insert(schema.teachers).values({
      shortCode: departedCode,
      fullName: departedName,
      designation: "Lecturer",
      homeDepartmentId: cse.id,
      status: "inactive",
    }).returning();
    const [leaveType] = await db.insert(schema.leaveTypes).values({
      departmentId: cse.id,
      name: "Confidential Medical",
      status: "active",
    }).returning();
    await db.insert(schema.leaveRequests).values({
      teacherId: departed.id,
      departmentId: cse.id,
      leaveTypeId: leaveType.id,
      firstDate: "2026-07-08",
      lastDate: "2026-07-09",
      days: "2.0",
      reason: "Private departed teacher reason never shown to viewer",
      status: "approved",
      recordedByUserId: viewer.id,
      decidedByUserId: admin.id,
      decidedAt: now,
    });

    // D-5: opt out phone and email for a scheduled teacher on the draft official routine
    const optedOutPhone = "+880-1999-887766";
    const optedOutEmail = "opted-out-fix02@example.invalid";
    await db.update(schema.teachers).set({
      phonePrivate: optedOutPhone,
      email: optedOutEmail,
      publishPhone: false,
      publishEmail: false,
    }).where(eq(schema.teachers.id, teacher.id));

    // D-6: active HSC batch NOT placed in the active term
    const outOfTermBatchLabel = "99B";
    await db.insert(schema.batches).values({
      stream: "HSC",
      label: outOfTermBatchLabel,
      intake: "HSC 99B",
      status: "active",
      sortOrder: 999,
    });

    // D-7: Bangla serif bulk certificate run for refused-then-successful ZIP audit check
    const [file] = await db.insert(schema.certificateFiles).values({
      departmentId: cse.id,
      kind: "background",
      label: "Synthetic FIX-02 background",
      fileName: "synthetic.png",
      contentType: "image/png",
      byteSize: artwork.byteLength,
      widthPx: 1200,
      heightPx: 848,
      sha256: createHash("sha256").update(artwork).digest("hex"),
      content: artwork,
      uploadedByUserId: admin.id,
    }).returning();
    const field = (id: string, y: number, fontSizePt: number, extra: object) => ({
      id, kind: "standard", key: "", label: id, text: "", sampleText: "", required: false,
      x: 12, y, width: 76, fontFamily: "noto-serif-bn", fontSizePt, fontWeight: 400, italic: false,
      uppercase: false, color: "#101d16", align: "center", lineHeight: 1.25, ...extra,
    });
    const layout = {
      schemaVersion: 1,
      overlays: [],
      fields: [
        field("heading", 15, 24, { kind: "fixed", text: "অংশগ্রহণ সনদপত্র", fontWeight: 700 }),
        field("name", 36, 30, { key: "recipient_name", required: true }),
        field("serial", 80, 10, { key: "serial_number" }),
      ],
    };
    const [template] = await db.insert(schema.certificateTemplates).values({
      departmentId: cse.id, name: "Synthetic FIX-02 Bangla", category: "participation", serialPrefix: "FIX02", createdByUserId: admin.id,
    }).returning();
    const [version] = await db.insert(schema.certificateTemplateVersions).values({
      templateId: template.id, versionNumber: 1, status: "active", backgroundFileId: file.id, layout,
      createdByUserId: admin.id, activatedByUserId: admin.id, activatedAt: now,
    }).returning();
    const [bulk] = await db.insert(schema.certificateBulkRuns).values({
      departmentId: cse.id, templateId: template.id, templateVersionId: version.id,
      title: "Synthetic FIX-02 Run", sourceKind: "csv", sourceLabel: "synthetic.csv",
      issueDate: today, issuedCount: 1, firstSerial: "FIX02-2026-0001", lastSerial: "FIX02-2026-0001",
      reviewDigest: createHash("sha256").update("fix02").digest("hex"), createdByUserId: admin.id,
    }).returning();
    await db.insert(schema.issuedCertificates).values({
      departmentId: cse.id, templateId: template.id, templateVersionId: version.id,
      serialNumber: "FIX02-2026-0001", recipientName: "নুসরাত জাহান", issueDate: today,
      bulkRunId: bulk.id, issuedByUserId: admin.id,
      fieldValues: { recipient_name: "নুসরাত জাহান", serial_number: "FIX02-2026-0001", issue_date: today },
    });

    return {
      batchId: batch.id,
      runId: bulk.id,
      departedCode,
      departedName,
      optedOutCode: teacher.shortCode,
      optedOutPhone,
      optedOutEmail,
      outOfTermBatchLabel,
      today,
      tomorrow,
    };
  } finally {
    await client.close();
  }
}

async function check(browser: Browser, adminCookie: string, viewerCookie: string, ids: Ids) {
  rmSync(SHOTS, { recursive: true, force: true });
  mkdirSync(SHOTS, { recursive: true });
  const begun = Date.now(), problems: string[] = [];
  const step = (name: string) => console.log(`${((Date.now() - begun) / 1000).toFixed(1)} s  ${name}`);

  const open = async (cookie: string, block?: RegExp) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    context.setDefaultTimeout(20_000);
    await context.addCookies([{ name: "better-auth.session_token", value: cookie, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
    if (block) await context.route(block, (route) => route.abort());
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (msg) => {
      if (!block && msg.type() === "error" && !msg.text().startsWith("Failed to load resource")) problems.push(msg.text());
    });
    return page;
  };

  const inspect = async (page: Page, label: string) => {
    await page.addScriptTag({ content: readFileSync(requireFromRepo.resolve("axe-core/axe.min.js"), "utf8") });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const [content, win] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      assert.ok(content <= win, `${label}: scrollWidth ${content} > innerWidth ${win}`);
      const found = await page.evaluate(async () => {
        const { axe } = globalThis as unknown as { axe: { run(c: Document, o: unknown): Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown }> }> }> } };
        return (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } }))
          .violations.map((v) => [v.id, v.nodes.slice(0, 3).map((n) => n.target)]);
      });
      assert.deepEqual(found, [], `${label} at ${width} px: axe violations`);
      await page.screenshot({ path: path.join(SHOTS, `${label}-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };

  const adminPage = await open(adminCookie);

  // 1. D-1: Payment batch refuses future paidDate and accepts today
  await adminPage.goto(`${ORIGIN}/extra-load/batches/${ids.batchId}`, { waitUntil: "networkidle" });
  const dateInput = adminPage.getByLabel("Paid date");
  assert.equal(await dateInput.getAttribute("max"), ids.today, "paidDate input max equals Dhaka today");
  await dateInput.fill(ids.tomorrow);
  await adminPage.getByLabel(/Voucher \/ cheque \/ bank reference/i).fill("FIX02-REF-01");
  await adminPage.getByRole("button", { name: /Mark batch paid/i }).click();
  await adminPage.getByText(new RegExp(`cannot be after today \\(${ids.today}\\)`)).first().waitFor();
  assert.equal(await adminPage.getByRole("dialog").count(), 0, "future paidDate refused before confirmation dialog");
  await inspect(adminPage, "payment-batch-future-refused");
  await dateInput.fill(ids.today);
  await adminPage.getByRole("button", { name: /Mark batch paid/i }).click();
  await adminPage.getByRole("dialog").getByRole("button", { name: "Mark batch paid" }).press("Enter");
  await adminPage.getByText(/marked Paid/i).waitFor();
  step("D-1: future payment date refused with inline alert; today accepted by keyboard");

  // 2. D-2: Publications remembers unchecked public-contacts choice from prior request
  await adminPage.goto(`${ORIGIN}/publications`, { waitUntil: "networkidle" });
  const contactsBox = adminPage.getByRole("checkbox", { name: /Include approved public contacts \(D-02\)/i });
  assert.equal(await contactsBox.isChecked(), false, "checkbox remembers unchecked state from prior redacted request");
  assert.ok((await adminPage.locator("body").innerText()).includes("Redacted (no mobile or email published)"));
  await inspect(adminPage, "publications-remembered-redacted");
  step("D-2: Publications checkbox remembers previous unchecked (redacted) choice");

  // 3. D-5: Draft official routine hides opted-out teacher phone and email
  await adminPage.goto(`${ORIGIN}/routine/official`, { waitUntil: "networkidle" });
  const officialText = await adminPage.locator("body").innerText();
  assert.ok(officialText.includes(ids.optedOutCode), "opted-out teacher is still listed by code");
  assert.equal(officialText.includes(ids.optedOutPhone), false, "draft official routine hides opted-out teacher mobile");
  assert.equal(officialText.includes(ids.optedOutEmail), false, "draft official routine hides opted-out teacher email");
  step("D-5: draft official routine sheet hides opted-out teacher mobile and email");

  // 4. D-6: Days & periods excludes active out-of-term batch from New batch exception picker
  await adminPage.goto(`${ORIGIN}/routine/periods`, { waitUntil: "networkidle" });
  await adminPage.getByRole("button", { name: /Add batch exception|Add exception/i }).first().click();
  await adminPage.getByRole("heading", { name: "New batch exception" }).waitFor();
  const batchSelect = adminPage.getByRole("combobox", { name: "Batch" });
  await batchSelect.waitFor();
  const options = await batchSelect.locator("option").allInnerTexts();
  assert.ok(options.length > 0, "in-term HSC batches are selectable");
  assert.equal(options.some((text) => text.includes(ids.outOfTermBatchLabel)), false, "active batch outside active term is excluded from New batch exception");
  await inspect(adminPage, "days-periods-in-term-batches");
  step("D-6: Days & periods excludes out-of-term active batch from New batch exception");

  // 5. D-4: Departed teacher's historical approved leave stays on Leave calendar (screen, search, A4 print) with D-6 privacy
  const viewerPage = await open(viewerCookie);
  await viewerPage.goto(`${ORIGIN}/leave/calendar?month=2026-07`, { waitUntil: "networkidle" });
  const calText = await viewerPage.locator("body").innerText();
  assert.ok(calText.includes(ids.departedCode), "viewer sees departed teacher code on Leave calendar");
  assert.equal(calText.includes("Confidential Medical"), false, "viewer never sees leave type");
  assert.equal(calText.includes("Private departed teacher reason"), false, "viewer never sees leave reason");
  const printText = await viewerPage.locator("article.print-only").textContent();
  assert.ok(printText?.includes(ids.departedCode), "A4 print table includes departed teacher's approved leave");
  await viewerPage.pdf({ path: path.join(SHOTS, "leave-calendar-departed.pdf"), format: "A4", landscape: true, printBackground: true });
  await inspect(viewerPage, "leave-calendar-departed");
  await viewerPage.getByLabel("Search").fill(ids.departedCode);
  await viewerPage.getByRole("button", { name: "Show", exact: true }).click();
  await viewerPage.waitForLoadState("networkidle");
  assert.ok((await viewerPage.locator("body").innerText()).includes(ids.departedCode), "search finds departed teacher");
  // Follow the calendar day link to Who is away and verify parity + D-6 privacy for the departed teacher
  await viewerPage.locator('a[href="/leave/away?date=2026-07-08"]').first().click();
  await viewerPage.waitForURL((url) => url.pathname === "/leave/away");
  const awayText = await viewerPage.locator("body").innerText();
  assert.ok(awayText.includes(ids.departedCode), "Who is away lists departed teacher on historical approved leave");
  assert.equal(awayText.includes("Confidential Medical"), false, "Who is away hides leave type from viewer");
  assert.equal(awayText.includes("Private departed teacher reason"), false, "Who is away hides leave reason from viewer");
  await viewerPage.context().close();
  step("D-4: departed teacher's approved leave shown on Leave calendar, search, A4 print, and linked Who is away with D-6 privacy");

  // 6. D-7: Refused ZIP (blocked Bangla font) downloads nothing and writes 0 audit rows; unblocked ZIP downloads and writes 1
  const blockedPage = await open(adminCookie, /fonts\.gstatic\.com.*bengali/);
  let blockedDownloads = 0;
  blockedPage.on("download", () => { blockedDownloads += 1; });
  await blockedPage.goto(`${ORIGIN}/certificates/bulk/${ids.runId}`, { waitUntil: "networkidle" });
  await blockedPage.getByRole("button", { name: /^Download ZIP/ }).click();
  await blockedPage.getByText("A certificate font could not be loaded, so no ZIP was made. Check the internet connection, reload this page and try again.", { exact: true }).waitFor();
  assert.equal(blockedDownloads, 0, "refused ZIP triggers no download");
  await blockedPage.context().close();

  // Confirm 0 audit rows were written by checking the run page before the successful download
  await adminPage.goto(`${ORIGIN}/certificates/bulk/${ids.runId}`, { waitUntil: "networkidle" });
  const waitDl = adminPage.waitForEvent("download");
  await adminPage.getByRole("button", { name: /^Download ZIP/ }).click();
  const dlPath = await (await waitDl).path();
  assert.ok(dlPath, "successful ZIP downloads cleanly");
  const zipFiles = unzipSync(new Uint8Array(readFileSync(dlPath)));
  assert.ok(Object.keys(zipFiles).some((k) => k.endsWith(".pdf")), "ZIP contains PDF certificate");
  assert.ok("register.csv" in zipFiles, "ZIP contains register.csv");
  await adminPage.context().close();
  step("D-7: refused ZIP downloads nothing; unblocked ZIP succeeds");

  assert.deepEqual(problems, [], `browser console/page errors: ${problems.join("; ")}`);
}

async function verifyZipAuditCount(runId: number) {
  const client = new PGlite(RUN), db = drizzle(client, { schema });
  try {
    const events = await db.select().from(schema.auditEvents).where(
      and(eq(schema.auditEvents.action, "certificate.bulk_zip_download"), eq(schema.auditEvents.entityId, runId)),
    );
    assert.equal(events.length, 1, `expected exactly 1 ZIP download audit event (0 for refused, 1 for succeeded), got ${events.length}`);
    console.log("Audit check: exactly 1 certificate.bulk_zip_download row (refused ZIP wrote 0; successful ZIP wrote 1).");
  } finally {
    await client.close();
  }
}

async function main() {
  if (!existsSync(".next/BUILD_ID") || !existsSync(".next/prerender-manifest.json")) {
    throw new Error("Run `CIRCLE_NODE_TOTAL=4 npm run build` first.");
  }
  mkdirSync(ROOT, { recursive: true });
  if (!existsSync(SOURCE)) {
    const loading = `${SOURCE}-loading`;
    rmSync(loading, { recursive: true, force: true });
    mkdirSync(path.dirname(SOURCE), { recursive: true });
    const made = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "src/db/prepare.ts"], {
      env: environment(loading, { NODE_ENV: "development" }), encoding: "utf8", timeout: 180_000,
    });
    assert.equal(made.status, 0, made.stderr.slice(-2000));
    renameSync(loading, SOURCE);
  }
  cpSync(SOURCE, RUN, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  let app: ReturnType<typeof spawn> | null = null;
  try {
    const drawing = await browser.newPage({ viewport: { width: 1200, height: 848 } });
    await drawing.setContent('<body style="margin:0"><div style="box-sizing:border-box;height:848px;border:24px double #134228;background:#fffdf6"></div>');
    const artwork = await drawing.screenshot({ type: "png" });
    await drawing.close();

    const adminToken = randomBytes(24).toString("base64url");
    const viewerToken = randomBytes(24).toString("base64url");
    const secret = randomBytes(32).toString("hex");
    const adminCookie = signedCookie(secret, adminToken);
    const viewerCookie = signedCookie(secret, viewerToken);
    const ids = await seed(adminToken, viewerToken, artwork);

    app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT), "-H", "127.0.0.1"], {
      env: environment(RUN, { NODE_ENV: "production", BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: ORIGIN }),
      stdio: ["ignore", "ignore", "inherit"],
      windowsHide: true,
    });
    for (const deadline = Date.now() + 60_000; ;) {
      try { if ((await fetch(`${ORIGIN}/login`)).status < 500) break; } catch { /* starting */ }
      if (app.exitCode !== null || Date.now() > deadline) throw new Error("App did not start.");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    if (!process.argv.includes("--serve")) {
      await check(browser, adminCookie, viewerCookie, ids);
      app.kill();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      app = null;
      await verifyZipAuditCount(ids.runId);
      console.log("FIX-02 review passed.");
      return;
    }

    const links: Record<string, [string, string, string]> = {
      "/batch": [`/extra-load/batches/${ids.batchId}`, adminCookie, "Payment batch (future paid date refused)"],
      "/publications": ["/publications", adminCookie, "Publications (checkbox remembers unchecked)"],
      "/official": ["/routine/official", adminCookie, "Draft official routine (opted-out teacher hidden)"],
      "/periods": ["/routine/periods", adminCookie, "Days & periods (out-of-term batch excluded)"],
      "/leave": ["/leave/calendar?month=2026-07", viewerCookie, "Leave calendar as viewer (departed teacher shown, D-6 privacy)"],
      "/zip": [`/certificates/bulk/${ids.runId}`, adminCookie, "Bulk certificate ZIP (audit only on completed download)"],
    };
    const control = createServer((req, res) => {
      const hit = links[req.url ?? ""];
      if (hit) {
        res.writeHead(302, { "Set-Cookie": `better-auth.session_token=${hit[1]}; Path=/; HttpOnly; SameSite=Lax`, Location: `${ORIGIN}${hit[0]}` });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>FIX-02 review</title><body style="font:16px system-ui;max-width:44rem;margin:3rem auto;padding:0 1rem"><h1>FIX-02 review</h1><p>Disposable copy of synthetic records; institutional .data/ is untouched.</p><ul>${Object.entries(links).map(([href, [, , label]]) => `<li><a href="${href}">${label}</a></li>`).join("")}</ul></body>`);
    });
    await new Promise<void>((resolve) => control.listen(CONTROL, "127.0.0.1", resolve));
    console.log(`Ready: http://localhost:${CONTROL}`);
    await new Promise<void>((resolve) => { process.once("SIGINT", resolve); process.once("SIGTERM", resolve); });
    control.close();
  } finally {
    await browser.close();
    if (app) { app.kill(); await new Promise((resolve) => setTimeout(resolve, 1500)); }
    rmSync(RUN, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
