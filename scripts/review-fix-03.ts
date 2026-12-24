/**
 * FIX-03 compiled review: RoutineDocument compact A4 landscape print (1 page per 8-batch day,
 * zero horizontal clipping on 7-period + 2-break evening days), Official package parity,
 * Print / PDF button tooltip, 1440/390/320 overflow and WCAG 2.1 A/AA axe checks.
 * Uses synthetic records on a disposable PGlite copy under .tmp/fix-03, never .data/.
 * Build first (`CIRCLE_NODE_TOTAL=4 npm run build`).
 *
 *   npx tsx scripts/review-fix-03.ts --check
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { chromium, type Browser, type Page } from "playwright";
import * as schema from "../src/db/schema";
import { overlapsDefaultPglite } from "../src/db/target";
import { buildSnapshot } from "../src/lib/serialize";
import { signedCookie } from "./ux-review";

const PORT = 3306, ORIGIN = `http://localhost:${PORT}`;
const SOURCE = path.resolve(".tmp/rut-06a/source");
const ROOT = path.resolve(".tmp/fix-03");
const RUN = path.join(ROOT, `run-${process.pid}`);
const SHOTS = path.join(ROOT, "browser");
const requireFromRepo = createRequire(import.meta.url);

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

function pdfPageCount(buffer: Buffer): number {
  const matches = buffer.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? matches.length : 0;
}

async function waitReady(): Promise<void> {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`${ORIGIN}/api/health`);
      if (res.ok) return;
    } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error("Compiled server did not become ready on port 3306.");
}

async function seed(adminToken: string): Promise<void> {
  const client = new PGlite(RUN), db = drizzle(client, { schema });
  try {
    const now = new Date();
    const [admin] = await db.insert(schema.portalUsers).values({
      email: "fix03-admin@example.invalid",
      displayName: "Fix03 Reviewer",
      status: "active",
      passwordEnabled: true,
      googleEnabled: false,
    }).returning();
    await db.insert(schema.roleAssignments).values({
      userId: admin.id,
      role: "system_administrator",
      departmentId: null,
      activeFrom: new Date(now.getTime() - 86_400_000),
      grantedAt: now,
    });
    const authId = `fix03-admin-${process.pid}`;
    await db.insert(schema.authUser).values({
      id: authId,
      name: admin.displayName,
      email: admin.email,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(schema.authSession).values({
      id: `fix03-sess-${process.pid}`,
      userId: authId,
      token: adminToken,
      signInMethod: "password",
      expiresAt: new Date(now.getTime() + 86_400_000),
      createdAt: now,
      updatedAt: now,
    });

    // Update the active term's time grid to the realistic wide 9-5 (HSC) / 9-7:30 (Dip Fri) / 9-8:30 (Dip Sat, 7 periods + 2 breaks)
    const [term] = await db.select().from(schema.academicTerms).where(eq(schema.academicTerms.status, "active")).limit(1);
    assert.ok(term, "Active term required");
    await db.delete(schema.dayPlans).where(eq(schema.dayPlans.termId, term.id));
    await db.delete(schema.periodPatterns).where(eq(schema.periodPatterns.termId, term.id));
    await db.delete(schema.permittedWindows).where(eq(schema.permittedWindows.termId, term.id));

    const [hscPattern] = await db.insert(schema.periodPatterns).values({
      termId: term.id,
      name: "HSC 9:00–5:00 (1h 30m)",
      periods: [
        { start: 540, end: 630 },
        { start: 630, end: 720 },
        { start: 720, end: 810 },
        { start: 840, end: 930 },
        { start: 930, end: 1020 },
      ],
      breaks: [{ name: "Zohr & Lunch", start: 810, end: 840, blocksClasses: true }],
    }).returning();
    const [dipFri] = await db.insert(schema.periodPatterns).values({
      termId: term.id,
      name: "Diploma Friday 9:00–7:30",
      periods: [
        { start: 540, end: 630 },
        { start: 630, end: 720 },
        { start: 720, end: 780 },
        { start: 840, end: 930 },
        { start: 930, end: 1020 },
        { start: 1050, end: 1170 },
      ],
      breaks: [
        { name: "Jumu'ah & Lunch", start: 780, end: 840, blocksClasses: true },
        { name: "Evening Prayer", start: 1020, end: 1050, blocksClasses: true },
      ],
    }).returning();
    const [dipSat] = await db.insert(schema.periodPatterns).values({
      termId: term.id,
      name: "Diploma Saturday 9:00–8:30",
      periods: [
        { start: 540, end: 630 },
        { start: 630, end: 720 },
        { start: 720, end: 810 },
        { start: 840, end: 930 },
        { start: 930, end: 1020 },
        { start: 1050, end: 1140 },
        { start: 1140, end: 1230 },
      ],
      breaks: [
        { name: "Zohr & Lunch", start: 810, end: 840, blocksClasses: true },
        { name: "Evening Prayer", start: 1020, end: 1050, blocksClasses: true },
      ],
    }).returning();

    await db.insert(schema.dayPlans).values([
      { termId: term.id, stream: "HSC", batchId: null, dayOfWeek: 0, patternId: hscPattern.id },
      { termId: term.id, stream: "HSC", batchId: null, dayOfWeek: 1, patternId: hscPattern.id },
      { termId: term.id, stream: "HSC", batchId: null, dayOfWeek: 2, patternId: hscPattern.id },
      { termId: term.id, stream: "HSC", batchId: null, dayOfWeek: 3, patternId: hscPattern.id },
      { termId: term.id, stream: "DIPLOMA", batchId: null, dayOfWeek: 6, patternId: dipFri.id },
      { termId: term.id, stream: "DIPLOMA", batchId: null, dayOfWeek: 0, patternId: dipSat.id },
    ]);
    await db.insert(schema.permittedWindows).values([
      { termId: term.id, stream: "HSC", batchId: null, dayOfWeek: 0, startMinutes: 540, endMinutes: 1020 },
      { termId: term.id, stream: "HSC", batchId: null, dayOfWeek: 1, startMinutes: 540, endMinutes: 1020 },
      { termId: term.id, stream: "HSC", batchId: null, dayOfWeek: 2, startMinutes: 540, endMinutes: 1020 },
      { termId: term.id, stream: "HSC", batchId: null, dayOfWeek: 3, startMinutes: 540, endMinutes: 1020 },
      { termId: term.id, stream: "DIPLOMA", batchId: null, dayOfWeek: 6, startMinutes: 540, endMinutes: 1170 },
      { termId: term.id, stream: "DIPLOMA", batchId: null, dayOfWeek: 0, startMinutes: 540, endMinutes: 1230 },
    ]);

    // Align live draft meetings on Sun-Tue (days 1-3) to the new 90-minute periods so /routine week tests a realistic 9-5 draft
    const liveMeetings = await db.select().from(schema.meetings);
    const remap: Record<string, [number, number]> = {
      "540-600": [540, 630],
      "600-660": [630, 720],
      "660-720": [720, 810],
      "720-795": [840, 930],
      "810-885": [930, 1020],
      "570-645": [540, 630],
      "645-720": [630, 720],
      "870-945": [930, 1020],
    };
    for (const m of liveMeetings) {
      const next = remap[`${m.startMinutes}-${m.endMinutes}`];
      if (next) await db.update(schema.meetings).set({ startMinutes: next[0], endMinutes: next[1] }).where(eq(schema.meetings.id, m.id));
    }

    // Publish a synthetic v1 snapshot directly so /public/routine and /public/routine/official render all 8 HSC & 8 Diploma batches
    const batchRows = await db.select({
      id: schema.batches.id,
      stream: schema.batches.stream,
      label: schema.batches.label,
      sortOrder: schema.batches.sortOrder,
      semester: schema.batchTermPlacements.semester,
      studentCount: schema.batchTermPlacements.studentCount,
    })
      .from(schema.batchTermPlacements)
      .innerJoin(schema.batches, eq(schema.batches.id, schema.batchTermPlacements.batchId))
      .where(eq(schema.batchTermPlacements.termId, term.id));
    const roomRows = await db.select().from(schema.rooms).limit(8);
    const teacherRows = await db.select().from(schema.teachers).where(eq(schema.teachers.status, "active")).limit(8);
    const sampleMeetings = batchRows.flatMap((b, bi) => {
      const days = b.stream === "HSC" ? [0, 1, 2, 3] : [6, 0];
      return days.flatMap((day, di) => {
        const slotStarts = b.stream === "HSC"
          ? (di === 0 ? [540, 720, 840, 930] : [540, 630, 840, 930])
          : (day === 6 ? [540, 840, 930, 1050] : [540, 720, 840, 1050, 1140]);
        return slotStarts.map((start, si) => {
          const t = teacherRows[(bi + di + si) % teacherRows.length];
          const r = roomRows[(bi + si) % roomRows.length];
          const isLab = si === 0 && di === 0;
          return {
            id: 10000 + bi * 100 + di * 10 + si,
            teachingGroupId: 5000 + bi * 10 + si,
            dayOfWeek: day,
            startMinutes: start,
            endMinutes: start + (isLab ? 120 : 90),
            courseCode: `CSE-${1101 + bi * 100 + si}`,
            courseTitle: `Synthetic Course ${bi + 1}-${si + 1}`,
            courseType: isLab ? "sessional" : "theory",
            courseCredits: isLab ? 1 : 3,
            requiredRoomCapability: isLab ? "computer" : null,
            owningDepartmentCode: "CSE",
            deliveryMode: "fixed",
            isException: false,
            exceptionNote: null,
            customTimeLabel: null,
            highlightColor: null,
            pendingReconciliation: false,
            teachers: [{ id: t.id, shortCode: t.shortCode, fullName: t.fullName, homeDepartmentCode: "CSE", designation: t.designation, isExternalCse: false, role: "lead" }],
            rooms: [{ id: r.id, code: r.code, building: r.building, roomType: r.roomType, capabilities: (r.capabilities as string[]) ?? [], capacity: r.capacity }],
            audiences: [{ batchId: b.id, batchLabel: b.label, stream: b.stream as "HSC" | "DIPLOMA", semester: b.semester, studentCount: b.studentCount, countStatus: "verified" as const }],
            externalAudienceLabel: si === 1 ? "CSE+EEE" : null,
            externalStudentCount: si === 1 ? 5 : null,
          };
        });
      });
    });

    const timeGrid = {
      patterns: [hscPattern, dipFri, dipSat].map((p) => ({
        id: p.id,
        name: p.name,
        periods: p.periods as Array<{ start: number; end: number }>,
        breaks: p.breaks as Array<{ name: string; start: number; end: number; blocksClasses: boolean }>,
        updatedAt: p.updatedAt?.toISOString() ?? null,
      })),
      dayPlans: [
        { id: 1, stream: "HSC" as const, batchId: null, dayOfWeek: 0, patternId: hscPattern.id, reason: null, updatedAt: null },
        { id: 2, stream: "HSC" as const, batchId: null, dayOfWeek: 1, patternId: hscPattern.id, reason: null, updatedAt: null },
        { id: 3, stream: "HSC" as const, batchId: null, dayOfWeek: 2, patternId: hscPattern.id, reason: null, updatedAt: null },
        { id: 4, stream: "HSC" as const, batchId: null, dayOfWeek: 3, patternId: hscPattern.id, reason: null, updatedAt: null },
        { id: 5, stream: "DIPLOMA" as const, batchId: null, dayOfWeek: 6, patternId: dipFri.id, reason: null, updatedAt: null },
        { id: 6, stream: "DIPLOMA" as const, batchId: null, dayOfWeek: 0, patternId: dipSat.id, reason: null, updatedAt: null },
      ],
    };

    const offGridMeeting = batchRows[0] ? [{
      id: 19999,
      teachingGroupId: 5999,
      dayOfWeek: 0,
      startMinutes: 420,
      endMinutes: 510,
      courseCode: "MATH-1101",
      courseTitle: "Off-grid Early Course",
      courseType: "theory",
      courseCredits: 3,
      requiredRoomCapability: null,
      owningDepartmentCode: "CSE",
      deliveryMode: "fixed",
      isException: false,
      exceptionNote: null,
      customTimeLabel: null,
      highlightColor: null,
      pendingReconciliation: false,
      teachers: [{ id: teacherRows[0].id, shortCode: teacherRows[0].shortCode, fullName: teacherRows[0].fullName, homeDepartmentCode: "CSE", designation: teacherRows[0].designation, isExternalCse: false, role: "lead" }],
      rooms: [{ id: roomRows[0].id, code: roomRows[0].code, building: roomRows[0].building, roomType: roomRows[0].roomType, capabilities: (roomRows[0].capabilities as string[]) ?? [], capacity: roomRows[0].capacity }],
      audiences: [{ batchId: batchRows[0].id, batchLabel: batchRows[0].label, stream: batchRows[0].stream as "HSC" | "DIPLOMA", semester: batchRows[0].semester, studentCount: batchRows[0].studentCount, countStatus: "verified" as const }],
      externalAudienceLabel: null,
      externalStudentCount: null,
    }] : [];
    const sampleExternals = [{
      id: 9001,
      kind: "room_reservation" as const,
      completenessLevel: "C" as const,
      counterpartDepartment: "BBA",
      teacherId: null,
      teacherShortCode: null,
      teacherName: null,
      roomId: roomRows[0].id,
      roomCode: roomRows[0].code,
      courseLabel: null,
      audienceLabel: null,
      dayOfWeek: 0,
      startMinutes: 420,
      endMinutes: 510,
      effectiveFrom: "2027-01-01",
      effectiveTo: "2027-06-30",
      credits: null,
      verificationStatus: "verified" as const,
      source: "Synthetic",
      lastVerifiedAt: now.toISOString(),
      notes: null,
    }];

    const snapshot = buildSnapshot({
      meetings: [...sampleMeetings, ...offGridMeeting],
      term: { id: term.id, name: "Spring 2027 (Review)", academicYear: 2027, effectiveFrom: "2027-01-01" },
      versionNumber: 1,
      batches: batchRows.map((b) => ({ id: b.id, stream: b.stream as "HSC" | "DIPLOMA", label: b.label, sortOrder: b.sortOrder, semester: b.semester, studentCount: b.studentCount, status: "active", countStatus: "verified" as const })),
      breaks: [],
      externals: sampleExternals,
      issues: [],
      metadata: { courses: [], teachers: [], classRepresentatives: [], queryContacts: [], sourceReconciliations: [] },
      timeGrid,
      generatedAt: now.toISOString(),
    });

    await db.delete(schema.scheduleVersions).where(eq(schema.scheduleVersions.termId, term.id));
    await db.insert(schema.scheduleVersions).values({
      termId: term.id,
      versionNumber: 1,
      state: "published",
      effectiveFrom: "2027-01-01",
      publishedAt: now,
      publishedBy: admin.displayName,
      changeSummary: "FIX-03 synthetic 8-batch wide-day print check",
      snapshot,
    });
  } finally {
    await client.close();
  }
}

async function axeCheck(page: Page, label: string): Promise<void> {
  const axeSource = readFileSync(requireFromRepo.resolve("axe-core/axe.min.js"), "utf8");
  await page.addScriptTag({ content: axeSource });
  const results = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (el: Document, opts: unknown) => Promise<{ violations: Array<{ id: string; impact: string; nodes: unknown[] }> }> } }).axe;
    return axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
  });
  assert.equal(results.violations.length, 0, `${label}: WCAG 2.1 A/AA axe violations: ${JSON.stringify(results.violations.map((v) => `${v.id} (${v.impact})`))}`);
}

async function checkScreenWidths(page: Page, url: string, label: string): Promise<void> {
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(url, { waitUntil: "networkidle" });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.equal(overflow, 0, `${label} at ${width}px had ${overflow}px horizontal overflow`);
    if (width === 1440) await axeCheck(page, `${label} (1440px)`);
  }
}

async function main() {
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(SHOTS, { recursive: true });
  rmSync(RUN, { recursive: true, force: true });

  if (existsSync(SOURCE)) {
    cpSync(SOURCE, RUN, { recursive: true });
  } else {
    const prep = spawnSync(process.execPath, [path.resolve("node_modules/tsx/dist/cli.mjs"), path.resolve("src/db/prepare.ts")], {
      env: environment(RUN, { NODE_ENV: "development" }),
      stdio: "inherit",
    });
    assert.equal(prep.status, 0, "prepare.ts failed on disposable run");
  }

  const secret = randomBytes(24).toString("hex");
  const adminToken = randomBytes(24).toString("hex");
  await seed(adminToken);

  const server = spawn(process.execPath, [path.resolve("node_modules/next/dist/bin/next"), "start", "-p", String(PORT)], {
    env: environment(RUN, { NODE_ENV: "production", BETTER_AUTH_URL: ORIGIN, BETTER_AUTH_SECRET: secret }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let browser: Browser | null = null;
  try {
    await waitReady();
    browser = await chromium.launch({ channel: "msedge" });

    // 1. Public viewer (signed out): HSC week (4 days -> 4 pages), Diploma week (2 wide 7-slot days -> 2 pages), Official package
    const pubCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await pubCtx.newPage();

    await checkScreenWidths(page, `${ORIGIN}/public/routine?stream=HSC&view=week`, "Public HSC routine");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${ORIGIN}/public/routine?stream=HSC&view=week`, { waitUntil: "networkidle" });
    const printTitle = await page.locator('button:has-text("Print / PDF")').getAttribute("title");
    assert.ok(printTitle && printTitle.includes("Save as PDF") && printTitle.includes("Official package"), `Unexpected Print/PDF tooltip: ${printTitle}`);

    await page.setViewportSize({ width: 1047, height: 718 });
    await page.emulateMedia({ media: "print" });
    const hscOverflow = await page.evaluate(() => [...document.querySelectorAll(".routine-print-day .table-region")].map((r) => r.scrollWidth - r.clientWidth));
    assert.equal(hscOverflow.length, 4, `Expected 4 HSC day tables, got ${hscOverflow.length}`);
    assert.ok(hscOverflow.every((d) => d <= 0), `HSC print table clipped at A4 width: ${JSON.stringify(hscOverflow)}`);
    const customClockWidth = await page.evaluate(() => {
      const svg = document.querySelector(".routine-print-day .routine-meeting-card svg");
      return svg ? svg.getBoundingClientRect().width : null;
    });
    assert.ok(customClockWidth != null && customClockWidth >= 7.5, `Custom time Clock3 icon collapsed in print: ${customClockWidth}`);
    const hscPdf = await page.pdf({ path: path.join(SHOTS, "hsc-week-print.pdf"), preferCSSPageSize: true, printBackground: true });
    assert.equal(pdfPageCount(hscPdf), 4, `Expected 4 A4 pages for 4 HSC days, got ${pdfPageCount(hscPdf)}`);

    await page.emulateMedia({ media: "screen" });
    await checkScreenWidths(page, `${ORIGIN}/public/routine?stream=DIPLOMA&view=week`, "Public Diploma routine");
    await page.setViewportSize({ width: 1047, height: 718 });
    await page.goto(`${ORIGIN}/public/routine?stream=DIPLOMA&view=week`, { waitUntil: "networkidle" });
    await page.emulateMedia({ media: "print" });
    const dipOverflow = await page.evaluate(() => [...document.querySelectorAll(".routine-print-day .table-region")].map((r) => r.scrollWidth - r.clientWidth));
    assert.equal(dipOverflow.length, 2, `Expected 2 Diploma day tables, got ${dipOverflow.length}`);
    assert.ok(dipOverflow.every((d) => d <= 0), `Diploma wide-day print table clipped at A4 width: ${JSON.stringify(dipOverflow)}`);
    const dipPdf = await page.pdf({ path: path.join(SHOTS, "diploma-week-print.pdf"), preferCSSPageSize: true, printBackground: true });
    assert.equal(pdfPageCount(dipPdf), 2, `Expected 2 A4 pages for 2 Diploma days, got ${pdfPageCount(dipPdf)}`);

    // Official package regression check: MUST emulate print media before measuring & PDF generation!
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${ORIGIN}/public/routine/official`, { waitUntil: "networkidle" });
    await page.emulateMedia({ media: "print" });
    const sheetOverflows = await page.evaluate(() => [...document.querySelectorAll(".official-sheet")].map((s) => s.scrollHeight - s.clientHeight));
    assert.ok(sheetOverflows.length > 0 && sheetOverflows.every((d) => d <= 0), `Official package sheet overflow: ${JSON.stringify(sheetOverflows)}`);
    const officialPdf = await page.pdf({ path: path.join(SHOTS, "official-package.pdf"), preferCSSPageSize: true, printBackground: true });
    assert.equal(pdfPageCount(officialPdf), sheetOverflows.length, `Official package PDF pages (${pdfPageCount(officialPdf)}) !== sheet count (${sheetOverflows.length})`);
    await page.emulateMedia({ media: "screen" });
    await axeCheck(page, "Official package (1440px)");

    // Signed-in internal /routine screen & print check (printOnly day view + week view; PageHeader hidden in print)
    const authCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await authCtx.addCookies([{ name: "better-auth.session_token", value: signedCookie(secret, adminToken), domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
    const adminPage = await authCtx.newPage();
    await checkScreenWidths(adminPage, `${ORIGIN}/routine`, "Internal Routine builder");
    assert.ok(!adminPage.url().includes("/login"), `Admin session redirected to ${adminPage.url()}`);
    await adminPage.setViewportSize({ width: 1047, height: 718 });
    await adminPage.goto(`${ORIGIN}/routine?stream=HSC&view=day&day=0`, { waitUntil: "networkidle" });
    assert.ok(!adminPage.url().includes("/login"), `Admin day view redirected to ${adminPage.url()}`);
    await adminPage.emulateMedia({ media: "print" });
    const pageHeaderHiddenInPrint = await adminPage.evaluate(() => {
      const h1 = [...document.querySelectorAll("h1")].find((el) => el.textContent?.includes("Routine builder"));
      return !h1 || getComputedStyle(h1.closest(".no-print") ?? h1).display === "none";
    });
    assert.equal(pageHeaderHiddenInPrint, true, "Routine builder PageHeader must be hidden in print");
    const draftDayPdf = await adminPage.pdf({ path: path.join(SHOTS, "draft-day-print.pdf"), preferCSSPageSize: true, printBackground: true });
    assert.equal(pdfPageCount(draftDayPdf), 1, `Expected 1 A4 page for /routine printOnly day view, got ${pdfPageCount(draftDayPdf)}`);
    await adminPage.emulateMedia({ media: "screen" });
    await adminPage.setViewportSize({ width: 1047, height: 718 });
    await adminPage.goto(`${ORIGIN}/routine?stream=HSC&view=week`, { waitUntil: "networkidle" });
    assert.ok(!adminPage.url().includes("/login"), `Admin week view redirected to ${adminPage.url()}`);
    await adminPage.emulateMedia({ media: "print" });
    const draftWeekPdf = await adminPage.pdf({ path: path.join(SHOTS, "draft-week-print.pdf"), preferCSSPageSize: true, printBackground: true });
    assert.equal(pdfPageCount(draftWeekPdf), 4, `Expected 4 A4 pages for /routine week view, got ${pdfPageCount(draftWeekPdf)}`);
    await authCtx.close();
    await pubCtx.close();

    console.log(JSON.stringify({
      hscWeekPages: pdfPageCount(hscPdf),
      diplomaWeekPages: pdfPageCount(dipPdf),
      officialPages: pdfPageCount(officialPdf),
      draftDayPages: pdfPageCount(draftDayPdf),
      draftWeekPages: pdfPageCount(draftWeekPdf),
      pageHeaderHiddenInPrint,
      customClockWidth,
      hscOverflow,
      dipOverflow,
      officialSheets: sheetOverflows.length,
      officialSheetOverflows: sheetOverflows,
      printTooltipOk: true,
      axeViolations: 0,
      screenWidthsOk: [1440, 390, 320],
    }, null, 2));
  } finally {
    if (browser) await browser.close();
    server.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 600));
    rmSync(RUN, { recursive: true, force: true });
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
