/**
 * PUB-02 compiled review: the public routine shows no check results (screen, print, page source,
 * CSV), while the staff routine and the staff archive keep them. Publishes a synthetic version that
 * holds one advisory and one blocker, on a disposable PGlite copy under .tmp/pub-02, never .data/.
 * Page counts, clipping and the official package are covered by review-fix-03.ts.
 * Build first (`CIRCLE_NODE_TOTAL=4 npm run build`).
 *
 *   npx tsx scripts/review-pub-02.ts
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { chromium, type Browser, type Page } from "playwright";
import * as schema from "../src/db/schema";
import { overlapsDefaultPglite } from "../src/db/target";
import type { Issue } from "../src/lib/conflicts";
import { buildSnapshot, type MeetingView } from "../src/lib/serialize";
import { legacyTimeGrid } from "../src/lib/time-grid-legacy";
import { signedCookie } from "./ux-review";

const PORT = 3307, ORIGIN = `http://localhost:${PORT}`;
const SOURCE = path.resolve(".tmp/rut-06a/source");
const RUN = path.resolve(`.tmp/pub-02/run-${process.pid}`);
const SHOTS = path.resolve(".tmp/pub-02/browser");
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

async function withDatabase<T>(work: (db: ReturnType<typeof drizzle<typeof schema>>) => Promise<T>): Promise<T> {
  if (overlapsDefaultPglite(RUN)) throw new Error("Refused: the review only uses its own folder.");
  const client = new PGlite(RUN);
  try { return await work(drizzle(client, { schema })); } finally { await client.close(); }
}

const snapshotHash = () => withDatabase(async (db) => {
  const rows = await db.select().from(schema.scheduleVersions);
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
});

/** A staff session, and a published version with one class of each kind per stream. */
const seed = (token: string) => withDatabase(async (db) => {
  const now = new Date(), day = 86_400_000;
  const [admin] = await db.insert(schema.portalUsers).values({
    email: "pub02-admin@example.invalid", displayName: "Pub02 Reviewer", status: "active", passwordEnabled: true, googleEnabled: false,
  }).returning();
  await db.insert(schema.roleAssignments).values({
    userId: admin.id, role: "system_administrator", departmentId: null, activeFrom: new Date(now.getTime() - day), grantedAt: now,
  });
  await db.insert(schema.authUser).values({ id: "pub02-admin", name: admin.displayName, email: admin.email, emailVerified: true, createdAt: now, updatedAt: now });
  await db.insert(schema.authSession).values({
    id: "pub02-session", userId: "pub02-admin", token, signInMethod: "password", expiresAt: new Date(now.getTime() + day), createdAt: now, updatedAt: now,
  });

  const [term] = await db.select().from(schema.academicTerms).where(eq(schema.academicTerms.status, "active"));
  const batches = (await db.select({
    id: schema.batches.id, stream: schema.batches.stream, label: schema.batches.label,
    sortOrder: schema.batches.sortOrder, semester: schema.batchTermPlacements.semester,
  }).from(schema.batchTermPlacements)
    .innerJoin(schema.batches, eq(schema.batches.id, schema.batchTermPlacements.batchId))
    .where(eq(schema.batchTermPlacements.termId, term.id)))
    .map((batch) => ({ ...batch, stream: batch.stream as "HSC" | "DIPLOMA", studentCount: 7319, countStatus: "unverified" as const, status: "active" }));
  const meetings: MeetingView[] = [], issues: Issue[] = [];
  for (const [index, stream] of (["HSC", "DIPLOMA"] as const).entries()) {
    const batch = batches.find((item) => item.stream === stream);
    assert.ok(batch, `a ${stream} batch is needed`);
    for (const [offset, kind] of (["warning", "blocker", "clear"] as const).entries()) {
      const id = 9001 + index * 10 + offset;
      meetings.push({
        id, teachingGroupId: id, dayOfWeek: 0, startMinutes: 570 + offset * 75, endMinutes: 645 + offset * 75,
        courseCode: `CSE-${id}`, courseTitle: `Synthetic ${kind}`, courseType: "theory", courseCredits: 3,
        requiredRoomCapability: null, owningDepartmentCode: "CSE", deliveryMode: "fixed", isException: offset === 2, exceptionNote: null,
        customTimeLabel: null, highlightColor: null, pendingReconciliation: false, teachers: [], rooms: [],
        audiences: [{ batchId: batch.id, batchLabel: batch.label, stream, semester: batch.semester, studentCount: 7319 }],
        externalAudienceLabel: null, externalStudentCount: null,
      });
      if (kind !== "clear") issues.push({
        id: `synthetic-${id}`, severity: kind, type: kind === "warning" ? "capacity_unverified" : "teacher_double_booking",
        title: `Synthetic ${kind}`, detail: "Synthetic check result.", dayOfWeek: 0, meetingIds: [id],
      });
    }
  }
  const snapshot = buildSnapshot({
    meetings, batches, issues, breaks: [], externals: [], timeGrid: legacyTimeGrid([]), versionNumber: 1, generatedAt: now.toISOString(),
    term: { id: term.id, name: "Spring 2027 (Review)", academicYear: 2027, effectiveFrom: "2027-01-01" },
    metadata: { courses: [], teachers: [], classRepresentatives: [], queryContacts: [], sourceReconciliations: [] },
  });
  await db.delete(schema.scheduleVersions).where(eq(schema.scheduleVersions.termId, term.id));
  const [version] = await db.insert(schema.scheduleVersions).values({
    termId: term.id, versionNumber: 1, state: "published", effectiveFrom: "2027-01-01", publishedAt: now,
    publishedBy: admin.displayName, changeSummary: "PUB-02 synthetic version", snapshot,
  }).returning();
  return { termId: term.id, versionId: version.id };
});

/** What a reader sees of the check results on the routine document. */
const seen = (page: Page) => page.evaluate(() => ({
  cards: document.querySelectorAll(".routine-meeting-card").length,
  marks: document.querySelectorAll(".routine-meeting-card .lucide-triangle-alert").length,
  red: [...document.querySelectorAll(".routine-meeting-card")].filter((card) => card.className.includes("border-[var(--color-clay)]")).length,
  counts: [...document.querySelectorAll("footer p")].filter((line) => line.textContent?.startsWith("Validation:")).length,
}));

async function main() {
  assert.ok(existsSync(SOURCE), "A prepared synthetic PGlite folder is needed at .tmp/rut-06a/source");
  mkdirSync(SHOTS, { recursive: true });
  cpSync(SOURCE, RUN, { recursive: true });
  const secret = randomBytes(24).toString("hex"), token = randomBytes(24).toString("hex");
  const { termId, versionId } = await seed(token);
  const before = await snapshotHash();
  const server = spawn(process.execPath, [path.resolve("node_modules/next/dist/bin/next"), "start", "-p", String(PORT)], {
    env: {
      ...process.env, DATABASE_URL: "", VERCEL: "", npm_lifecycle_event: "", GOOGLE_CLIENT_ID: "synthetic-only", GOOGLE_CLIENT_SECRET: "synthetic-only",
      PGLITE_DATA_DIR: RUN, NODE_ENV: "production", BETTER_AUTH_URL: ORIGIN, BETTER_AUTH_SECRET: secret,
    } as NodeJS.ProcessEnv,
    stdio: "ignore",
  });
  const stopped = new Promise((resolve) => server.once("exit", resolve));
  let browser: Browser | null = null;
  try {
    for (let i = 0; ; i++) {
      if (await fetch(`${ORIGIN}/api/health`).then((response) => response.ok, () => false)) break;
      assert.ok(i < 170 && server.exitCode === null, "the compiled server did not start");
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    browser = await chromium.launch({ channel: "msedge" });
    const visitor = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const staff = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await staff.addCookies([{ name: "better-auth.session_token", value: signedCookie(secret, token), domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);

    const page = await visitor.newPage();
    for (const stream of ["HSC", "DIPLOMA"]) for (const view of ["week", "day"]) {
      const label = `public ${stream} ${view}`;
      const response = await page.goto(`${ORIGIN}/public/routine?stream=${stream}&view=${view}&day=0`, { waitUntil: "networkidle" });
      const html = await response!.text();
      assert.doesNotMatch(html, /Validation:|capacity_unverified|teacher_double_booking|triangle-alert|studentCount|countStatus|7319/, `${label}: page source`);
      for (const media of ["screen", "print"] as const) {
        await page.emulateMedia({ media });
        assert.deepEqual(await seen(page), { cards: 3, marks: 0, red: 0, counts: 0 }, `${label} ${media}`);
      }
      await page.emulateMedia({ media: "screen" });
      if (view === "day") await page.screenshot({ path: path.join(SHOTS, `public-${stream}.png`), fullPage: true });
    }
    await page.addScriptTag({ content: axeSource });
    const violations = await page.evaluate(async () => (await (window as unknown as { axe: { run: (root: Document, options: unknown) => Promise<{ violations: { id: string }[] }> } }).axe
      .run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } })).violations.map((item) => item.id));
    assert.deepEqual(violations, [], "accessibility");
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, `overflow at ${width}px`);
    }

    const archive = `/terms/${termId}/publications/${versionId}`;
    const inside = await staff.newPage();
    await inside.goto(`${ORIGIN}${archive}?stream=HSC&view=week`, { waitUntil: "networkidle" });
    const archived = await seen(inside);
    assert.deepEqual([archived.cards, archived.marks, archived.red, archived.counts > 0], [3, 2, 1, true], "staff archive keeps its marks");
    await inside.screenshot({ path: path.join(SHOTS, "staff-archive.png"), fullPage: true });
    await inside.goto(`${ORIGIN}/routine?stream=HSC&view=week`, { waitUntil: "networkidle" });
    const draft = await seen(inside);
    assert.ok(draft.marks > 0 && draft.counts > 0, `staff routine keeps its marks: ${JSON.stringify(draft)}`);

    const header = async (context: typeof staff, url: string) => {
      const response = await context.request.get(`${ORIGIN}${url}?stream=HSC&view=week&day=0&batch=all`);
      assert.equal(response.status(), 200, url);
      return (await response.text()).slice(1).split("\r\n")[0].split(",");
    };
    const [publicColumns, draftColumns, archiveColumns] = await Promise.all([
      header(visitor, "/public/routine/export"), header(staff, "/routine/export"), header(staff, `${archive}/export`),
    ]);
    assert.deepEqual(draftColumns.slice(-2), ["validation_status", "warning_codes"]);
    assert.deepEqual([publicColumns, archiveColumns], [draftColumns.slice(0, -2), draftColumns]);
    console.log(JSON.stringify({ publicViews: 4, archived, draft, columns: { public: publicColumns.length, staff: draftColumns.length }, violations: 0 }));
  } finally {
    try { await browser?.close(); } finally {
      server.kill();
      await stopped;
    }
  }
  assert.equal(await snapshotHash(), before, "the stored publication is identical");
  console.log("PUB-02 compiled review passed; the stored publication is unchanged.");
}

main().then(() => 0, (error) => { console.error(error); return 1; }).then((code) => {
  rmSync(RUN, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exit(code);
});
