/**
 * PUB-03 compiled review: About, Privacy and Terms pages, signed-out `/` landing page,
 * signed-in `/` dashboard & `/forbidden` gate preservation, D-4 links hidden in print,
 * 1440/390/320 px overflow, keyboard navigation and WCAG 2.1 A/AA axe checks.
 * Uses only a disposable owned PGlite database under `.tmp/safe-01`, never `.data/`.
 * Build first (`CIRCLE_NODE_TOTAL=4 npm run build`).
 *
 *   npx tsx scripts/review-pub-03.ts
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { eq } from "drizzle-orm";
import { chromium, type Browser, type Page } from "playwright";
import * as schema from "../src/db/schema";
import { overlapsDefaultPglite } from "../src/db/target";
import { buildSnapshot, type MeetingView } from "../src/lib/serialize";
import { legacyTimeGrid } from "../src/lib/time-grid-legacy";
import { populateSummerFixture } from "./safety/fixture";
import { createOwnedRun, migratePgliteDb, openOwnedPglite, removeOwnedRun } from "./safety/pglite";
import { signedCookie } from "./ux-review";

const SHOTS = path.resolve(".tmp/pub-03/browser");
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

const CANARY_TEACHER = "CANARY_TEACHER_PUB03_991";
const CANARY_STUDENT = "CANARY_STUDENT_PUB03_882";
const CANARY_ADMIN_EMAIL = "pub03-canary-admin@example.invalid";
const CANARY_ZEROROLE_EMAIL = "pub03-canary-zero@example.invalid";

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = net.createServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => {
    const { port } = probe.address() as net.AddressInfo;
    probe.close(() => resolve(port));
  });
});

async function runAxe(page: Page, label: string) {
  await page.addScriptTag({ content: axeSource });
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as {
      axe: {
        run: (
          root: Document,
          options: unknown,
        ) => Promise<{ violations: { id: string; nodes: { target: unknown }[] }[] }>;
      };
    }).axe;
    const res = await axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    });
    return res.violations.map((v) => `${v.id}: ${JSON.stringify(v.nodes.map((n) => n.target))}`);
  });
  assert.deepEqual(violations, [], `axe violations on ${label}`);
}

async function assertNoOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(overflow, 0, `${label}: horizontal overflow of ${overflow}px`);
}

async function legalLinkVisibility(page: Page) {
  return page.evaluate(() => {
    const hrefs = ["/about", "/privacy", "/terms-of-use"];
    return hrefs.map((href) => {
      const links = [...document.querySelectorAll<HTMLAnchorElement>(`a[href="${href}"]`)];
      const visible = links.filter((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false;
        let cur: Element | null = el;
        while (cur) {
          const style = window.getComputedStyle(cur);
          if (style.display === "none" || style.visibility === "hidden") return false;
          cur = cur.parentElement;
        }
        return true;
      }).length;
      return { href, total: links.length, visible };
    });
  });
}

async function main() {
  const run = createOwnedRun("pub-03 review");
  if (overlapsDefaultPglite(run.dataDir)) throw new Error("Refused: cannot open default PGlite directory.");
  mkdirSync(SHOTS, { recursive: true });

  const secret = randomBytes(24).toString("hex");
  const adminToken = randomBytes(24).toString("hex");
  const zeroToken = randomBytes(24).toString("hex");
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;

  let serverLog = "";
  let server: ReturnType<typeof spawn> | null = null;
  let stopped: Promise<unknown> | null = null;
  let browser: Browser | null = null;

  try {
    // Seed disposable database with summer fixture + canaries + published snapshot + 2 sessions.
    const handle = await openOwnedPglite(run);
    try {
    await migratePgliteDb(handle.db);
    await populateSummerFixture(handle.db as unknown as Parameters<typeof populateSummerFixture>[0]);
    const now = new Date();
    const day = 86_400_000;

    const [dept] = await handle.db.select().from(schema.departments).where(eq(schema.departments.code, "CSE"));
    await handle.db.insert(schema.teachers).values({
      shortCode: "CP3",
      fullName: CANARY_TEACHER,
      email: "canary-teacher@example.invalid",
      phonePrivate: "01900-991991",
      homeDepartmentId: dept?.id ?? null,
      status: "active",
    });

    const [batch] = await handle.db.select().from(schema.batches).limit(1);
    await handle.db.insert(schema.students).values({
      studentCode: "PUB03-882",
      fullName: CANARY_STUDENT,
      homeBatchId: batch?.id ?? null,
      homeDepartmentId: dept?.id ?? null,
      status: "active",
    });

    const [admin] = await handle.db.insert(schema.portalUsers).values({
      email: CANARY_ADMIN_EMAIL,
      displayName: "Pub03 Admin",
      status: "active",
      passwordEnabled: true,
      googleEnabled: false,
    }).returning();
    await handle.db.insert(schema.roleAssignments).values({
      userId: admin.id,
      role: "system_administrator",
      departmentId: null,
      activeFrom: new Date(now.getTime() - day),
      grantedAt: now,
    });
    await handle.db.insert(schema.authUser).values({
      id: "pub03-admin",
      name: admin.displayName,
      email: admin.email,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    await handle.db.insert(schema.authSession).values({
      id: "pub03-admin-session",
      userId: "pub03-admin",
      token: adminToken,
      signInMethod: "password",
      expiresAt: new Date(now.getTime() + day),
      createdAt: now,
      updatedAt: now,
    });

    const [zero] = await handle.db.insert(schema.portalUsers).values({
      email: CANARY_ZEROROLE_EMAIL,
      displayName: "Pub03 NoRole",
      status: "active",
      passwordEnabled: true,
      googleEnabled: false,
    }).returning();
    await handle.db.insert(schema.authUser).values({
      id: "pub03-zero",
      name: zero.displayName,
      email: zero.email,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    await handle.db.insert(schema.authSession).values({
      id: "pub03-zero-session",
      userId: "pub03-zero",
      token: zeroToken,
      signInMethod: "password",
      expiresAt: new Date(now.getTime() + day),
      createdAt: now,
      updatedAt: now,
    });

    // Publish one clean synthetic snapshot so /public/routine and /public/routine/official render full views too.
    const [term] = await handle.db.select().from(schema.academicTerms).where(eq(schema.academicTerms.status, "active"));
    const batches = (await handle.db.select({
      id: schema.batches.id,
      stream: schema.batches.stream,
      label: schema.batches.label,
      sortOrder: schema.batches.sortOrder,
      semester: schema.batchTermPlacements.semester,
    }).from(schema.batchTermPlacements)
      .innerJoin(schema.batches, eq(schema.batches.id, schema.batchTermPlacements.batchId))
      .where(eq(schema.batchTermPlacements.termId, term.id)))
      .map((item) => ({ ...item, stream: item.stream as "HSC" | "DIPLOMA", studentCount: 40, countStatus: "verified" as const, status: "active" }));
    const hscBatch = batches.find((b) => b.stream === "HSC")!;
    const meetings: MeetingView[] = [{
      id: 9501,
      teachingGroupId: 9501,
      dayOfWeek: 0,
      startMinutes: 570,
      endMinutes: 645,
      courseCode: "CSE-1101",
      courseTitle: "Structured Programming",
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
      teachers: [],
      rooms: [],
      audiences: [{ batchId: hscBatch.id, batchLabel: hscBatch.label, stream: "HSC", semester: hscBatch.semester, studentCount: 40 }],
      externalAudienceLabel: null,
      externalStudentCount: null,
    }];
    const snapshot = buildSnapshot({
      meetings,
      batches,
      issues: [],
      breaks: [],
      externals: [],
      timeGrid: legacyTimeGrid([]),
      versionNumber: 1,
      generatedAt: now.toISOString(),
      term: { id: term.id, name: term.name, academicYear: term.academicYear, effectiveFrom: "2026-05-01" },
      metadata: { courses: [], teachers: [], classRepresentatives: [], queryContacts: [], sourceReconciliations: [] },
    });
    await handle.db.delete(schema.scheduleVersions).where(eq(schema.scheduleVersions.termId, term.id));
    await handle.db.insert(schema.scheduleVersions).values({
      termId: term.id,
      versionNumber: 1,
      state: "published",
      effectiveFrom: "2026-05-01",
      publishedAt: now,
      publishedBy: admin.displayName,
      changeSummary: "PUB-03 review published routine",
      snapshot,
    });
    } finally {
      await handle.close();
    }

    server = spawn(process.execPath, [path.resolve("node_modules/next/dist/bin/next"), "start", "-p", String(port), "-H", "127.0.0.1"], {
      env: {
        ...process.env,
        DATABASE_URL: "",
        VERCEL: "",
        npm_lifecycle_event: "",
        GOOGLE_CLIENT_ID: "synthetic-only",
        GOOGLE_CLIENT_SECRET: "synthetic-only",
        PGLITE_DATA_DIR: run.dataDir,
        NODE_ENV: "production",
        BETTER_AUTH_URL: origin,
        BETTER_AUTH_SECRET: secret,
      } as NodeJS.ProcessEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    server.stdout!.on("data", (chunk) => { serverLog += chunk; });
    server.stderr!.on("data", (chunk) => { serverLog += chunk; });
    stopped = new Promise((resolve) => server!.once("exit", resolve));
    let lastHealth = "none";
    for (let i = 0; ; i++) {
      const res = await fetch(`${origin}/api/health`).catch(() => null);
      if (res?.ok) break;
      if (res) lastHealth = `${res.status} ${await res.text().catch(() => "")}`;
      assert.ok(i < 170 && server.exitCode === null, `Compiled server did not start (health: ${lastHealth}).\n${serverLog.slice(-1500)}`);
      await new Promise((r) => setTimeout(r, 350));
    }

    // AC-01 & AC-02 HTTP checks (signed out, zero DB leaks)
    for (const route of ["/", "/about", "/privacy", "/terms-of-use"]) {
      const res = await fetch(`${origin}${route}`, { redirect: "manual" });
      assert.equal(res.status, 200, `${route} must return 200 signed out`);
      const html = (await res.text()).replace(/<!--[\s\S]*?-->/g, "");
      assert.ok(html.includes("Forhan Shahriar Fahim"), `${route}: missing owner attribution`);
      assert.ok(html.includes("dfahim432@gmail.com"), `${route}: missing public contact email`);
      assert.ok(html.includes("not an official"), `${route}: missing independent-project statement`);
      for (const canary of [CANARY_TEACHER, CANARY_STUDENT, CANARY_ADMIN_EMAIL, CANARY_ZEROROLE_EMAIL, "01900-991991"]) {
        assert.ok(!html.includes(canary), `${route} leaked database record: ${canary}`);
      }
      if (route === "/" || route === "/about") {
        assert.ok(html.includes("Why the portal asks for a Google account"), `${route}: missing Google purpose section`);
        assert.ok(html.includes('href="/privacy"'), `${route}: missing link to /privacy`);
        assert.ok(html.includes('href="/public/routine"'), `${route}: missing link to /public/routine`);
        assert.ok(html.includes('href="/login"'), `${route}: missing link to /login`);
      }
      if (route === "/privacy") {
        for (const phrase of [
          "In force from 26 December 2026",
          "Continue with Google",
          "myaccount.google.com/connections",
          "Vercel",
          "Neon",
          "serves the fonts on these pages",
          "Nothing is deleted automatically",
        ]) {
          assert.ok(html.includes(phrase), `/privacy missing required text: ${phrase}`);
        }
      }
      if (route === "/terms-of-use") {
        assert.ok(html.includes("In force from 26 December 2026"), "/terms-of-use missing effective date");
        assert.ok(html.includes('href="/privacy"'), "/terms-of-use missing link to /privacy");
      }
    }

    // AC-05: anonymous protected routes (including Academic terms at /terms) still redirect to /login
    for (const protectedRoute of ["/publications", "/students", "/access", "/terms"]) {
      const res = await fetch(`${origin}${protectedRoute}`, { redirect: "manual" });
      assert.ok([302, 303, 307, 308].includes(res.status), `anonymous ${protectedRoute} must redirect, got ${res.status}`);
      assert.ok((res.headers.get("location") ?? "").includes("/login"), `anonymous ${protectedRoute} redirected to ${res.headers.get("location")}`);
    }

    browser = await chromium.launch({ channel: "msedge" });
    const anonCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const staffCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const zeroCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await staffCtx.addCookies([{ name: "better-auth.session_token", value: signedCookie(secret, adminToken), domain: "127.0.0.1", path: "/", httpOnly: true, sameSite: "Lax" }]);
    await zeroCtx.addCookies([{ name: "better-auth.session_token", value: signedCookie(secret, zeroToken), domain: "127.0.0.1", path: "/", httpOnly: true, sameSite: "Lax" }]);

    const anonPage = await anonCtx.newPage();

    // AC-04: 1440, 390, 320 px overflow + axe + screenshots on signed-out pages
    for (const [slug, route] of [
      ["home-signed-out", "/"],
      ["about", "/about"],
      ["privacy", "/privacy"],
      ["terms-of-use", "/terms-of-use"],
      ["login", "/login"],
      ["public-routine", "/public/routine"],
    ] as const) {
      await anonPage.setViewportSize({ width: 1440, height: 900 });
      await anonPage.goto(`${origin}${route}`, { waitUntil: "networkidle" });
      await assertNoOverflow(anonPage, `${slug} 1440px`);
      await runAxe(anonPage, `${slug} 1440px`);
      await anonPage.screenshot({ path: path.join(SHOTS, `${slug}-1440.png`), fullPage: true });

      for (const width of [390, 320]) {
        await anonPage.setViewportSize({ width, height: 844 });
        await assertNoOverflow(anonPage, `${slug} ${width}px`);
        if (width === 320) await runAxe(anonPage, `${slug} 320px`);
        if (width === 390 && ["home-signed-out", "privacy", "terms-of-use", "login"].includes(slug)) {
          await anonPage.screenshot({ path: path.join(SHOTS, `${slug}-390.png`), fullPage: true });
        }
      }
    }

    // AC-04: keyboard skip-link check on `/privacy` — focus must actually move to `#main`
    await anonPage.setViewportSize({ width: 1440, height: 900 });
    await anonPage.goto(`${origin}/privacy`, { waitUntil: "networkidle" });
    await anonPage.keyboard.press("Tab");
    const firstFocused = await anonPage.evaluate(() => document.activeElement?.textContent?.trim());
    assert.equal(firstFocused, "Skip to content", "first Tab stop must be Skip to content");
    await anonPage.keyboard.press("Enter");
    const afterSkip = await anonPage.evaluate(() => document.activeElement?.id ?? "");
    assert.equal(afterSkip, "main", `Skip link must move focus to #main; got "${afterSkip}"`);

    // Print layout check on `/privacy` and `/terms-of-use`: content must use full width (not 13rem TOC column)
    for (const docRoute of ["/privacy", "/terms-of-use"]) {
      await anonPage.setViewportSize({ width: 1047, height: 718 });
      await anonPage.goto(`${origin}${docRoute}`, { waitUntil: "networkidle" });
      await anonPage.emulateMedia({ media: "print" });
      const contentWidth = await anonPage.evaluate(() => {
        const firstSection = document.querySelector("main section");
        return firstSection ? Math.round(firstSection.getBoundingClientRect().width) : 0;
      });
      assert.ok(contentWidth >= 450, `${docRoute} print content squeezed to ${contentWidth}px`);
      await anonPage.emulateMedia({ media: "screen" });
    }

    // AC-03: D-4 links visible on screen and hidden in print on /public/routine, /public/routine/official, /login
    for (const route of ["/public/routine", "/public/routine/official", "/login"]) {
      await anonPage.setViewportSize({ width: 1440, height: 900 });
      await anonPage.goto(`${origin}${route}`, { waitUntil: "networkidle" });
      await anonPage.emulateMedia({ media: "screen" });
      const screenVis = await legalLinkVisibility(anonPage);
      for (const item of screenVis) assert.ok(item.visible >= 1, `${route} screen missing visible ${item.href}`);

      await anonPage.emulateMedia({ media: "print" });
      const printVis = await legalLinkVisibility(anonPage);
      for (const item of printVis) assert.equal(item.visible, 0, `${route} print must hide ${item.href}`);
      if (route === "/public/routine") {
        const wrapperDisplay = await anonPage.evaluate(() => {
          const el = document.querySelector("div.paper-grain");
          return el ? window.getComputedStyle(el).display : "";
        });
        assert.equal(wrapperDisplay, "block", "/public/routine wrapper must be block in print for A4 page breaks");
      }
      await anonPage.emulateMedia({ media: "screen" });
    }

    // AC-05 & AC-03: signed-in staff on `/` gets Dashboard + sidebar legal links (hidden in print), and can open /about
    const staffPage = await staffCtx.newPage();
    await staffPage.setViewportSize({ width: 1440, height: 900 });
    await staffPage.goto(`${origin}/`, { waitUntil: "networkidle" });
    assert.equal(await staffPage.getByRole("heading", { level: 1, name: "Dashboard" }).count(), 1, "signed-in staff / must render Dashboard");
    await assertNoOverflow(staffPage, "staff-dashboard 1440px");
    await runAxe(staffPage, "staff-dashboard 1440px");
    const staffScreenVis = await legalLinkVisibility(staffPage);
    for (const item of staffScreenVis) assert.ok(item.visible >= 1, `staff sidebar missing visible ${item.href}`);
    await staffPage.emulateMedia({ media: "print" });
    const staffPrintVis = await legalLinkVisibility(staffPage);
    for (const item of staffPrintVis) assert.equal(item.visible, 0, `staff print must hide ${item.href}`);
    await staffPage.emulateMedia({ media: "screen" });

    // Staff visiting /about directly gets 200 About page
    await staffPage.goto(`${origin}/about`, { waitUntil: "networkidle" });
    assert.equal(await staffPage.getByRole("heading", { level: 1, name: /Class routine and academic operations/ }).count(), 1);

    // AC-05: signed-in zero-role user on `/` still redirects to `/forbidden`
    const zeroPage = await zeroCtx.newPage();
    await zeroPage.goto(`${origin}/`, { waitUntil: "networkidle" });
    assert.ok(new URL(zeroPage.url()).pathname === "/forbidden", `zero-role / must redirect to /forbidden; got ${zeroPage.url()}`);

    console.log("PUB-03 compiled review passed: AC-01..AC-05, 1440/390/320 px overflow = 0, axe violations = 0, print link hiding verified.");
  } finally {
    try {
      await browser?.close();
    } finally {
      if (server) {
        server.kill();
        await stopped;
      }
      removeOwnedRun(run);
    }
  }
}

main().then(() => process.exit(0), (error) => {
  console.error(error);
  process.exit(1);
});
