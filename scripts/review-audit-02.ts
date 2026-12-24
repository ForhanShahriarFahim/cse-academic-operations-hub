/**
 * AUDIT-02 compiled review of faults that only a real page shows: choices kept after a review, a routine day without
 * periods, Cancel by keyboard, the make-up form and the certificate screens. Uses made-up records on a throwaway copy
 * of the Summer 2026 source under .tmp, never the institutional database. Build first (npm run build).
 *
 *   npx tsx scripts/review-audit-02.ts            every part
 *   npx tsx scripts/review-audit-02.ts nextTerm   one part: maintenance, nextTerm, builder, makeup or certificates
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { and, asc, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { chromium, type Page } from "playwright";
import * as schema from "../src/db/schema";
import { overlapsDefaultPglite } from "../src/db/target";
import { signedCookie } from "./ux-review";

const PORT = 3304, ORIGIN = `http://localhost:${PORT}`;
// The loaded source is shared with the next-term reviews; review-next-term.ts makes it when it is missing.
const SOURCE = path.resolve(".tmp/rut-06a/source"), ROOT = path.resolve(".tmp/audit-03"), RUN = path.join(ROOT, `run-${process.pid}`), SHOTS = path.join(ROOT, "browser");
const MONDAY = 2, WEDNESDAY = 4;

function environment(directory: string, extra: Record<string, string>): NodeJS.ProcessEnv {
  if (overlapsDefaultPglite(directory)) throw new Error("Refused: the review only uses its own folder.");
  return { ...process.env, DATABASE_URL: "", VERCEL: "", npm_lifecycle_event: "", GOOGLE_CLIENT_ID: "synthetic-only", GOOGLE_CLIENT_SECRET: "synthetic-only", PGLITE_DATA_DIR: directory, ...extra } as NodeJS.ProcessEnv;
}

async function seed(token: string, artwork: Buffer) {
  const client = new PGlite(RUN), db = drizzle(client, { schema });
  try {
    const email = "audit02-review@example.invalid";
    await db.insert(schema.authUser).values({ id: "audit02-review", name: "Review Administrator", email, emailVerified: true });
    await db.insert(schema.authSession).values({ id: "audit02-review", token, userId: "audit02-review", expiresAt: new Date(Date.now() + 86_400_000) });
    const [user] = await db.insert(schema.portalUsers).values({ email, displayName: "Review Administrator", status: "active" }).returning();
    await db.insert(schema.roleAssignments).values({ userId: user.id, role: "system_administrator", departmentId: null, activeFrom: new Date("2026-01-01T00:00:00Z") });
    const [term] = await db.select().from(schema.academicTerms).where(eq(schema.academicTerms.status, "active"));
    const placed = await db.select({ day: schema.meetings.dayOfWeek, roomId: schema.meetingRooms.roomId, stream: schema.batches.stream }).from(schema.meetings)
      .innerJoin(schema.meetingRooms, eq(schema.meetingRooms.meetingId, schema.meetings.id))
      .innerJoin(schema.teachingGroups, eq(schema.teachingGroups.id, schema.meetings.teachingGroupId))
      .innerJoin(schema.teachingGroupOfferings, eq(schema.teachingGroupOfferings.teachingGroupId, schema.teachingGroups.id))
      .innerJoin(schema.courseOfferings, eq(schema.courseOfferings.id, schema.teachingGroupOfferings.offeringId))
      .innerJoin(schema.batches, eq(schema.batches.id, schema.courseOfferings.batchId)).orderBy(asc(schema.meetings.id));
    const room = placed.find((row) => row.day === MONDAY)!.roomId;
    // A day that keeps its classes but loses its periods, as when it is set to "No classes" for the whole program.
    const bareDay = placed.find((row) => row.stream === "DIPLOMA")!.day;
    await db.delete(schema.dayPlans).where(and(eq(schema.dayPlans.termId, term.id), eq(schema.dayPlans.stream, "DIPLOMA"), eq(schema.dayPlans.dayOfWeek, bareDay)));

    const [cse] = await db.select().from(schema.departments).where(eq(schema.departments.code, "CSE"));
    const [file] = await db.insert(schema.certificateFiles).values({ departmentId: cse.id, kind: "background", label: "Synthetic artwork", fileName: "synthetic.png", contentType: "image/png", byteSize: artwork.byteLength, widthPx: 1200, heightPx: 848, sha256: createHash("sha256").update(artwork).digest("hex"), content: artwork, uploadedByUserId: user.id }).returning();
    const layout = { schemaVersion: 1, overlays: [], fields: [{ id: "name", kind: "standard", key: "recipient_name", label: "Recipient name", text: "", sampleText: "", required: true, x: 12, y: 36, width: 76, fontFamily: "source-serif", fontSizePt: 28, fontWeight: 400, italic: false, uppercase: false, color: "#101d16", align: "center", lineHeight: 1.2 }] };
    const [template] = await db.insert(schema.certificateTemplates).values({ departmentId: cse.id, name: "Synthetic template", category: "participation", serialPrefix: "AUD-SYN", createdByUserId: user.id }).returning();
    const version = { templateId: template.id, backgroundFileId: file.id, layout, createdByUserId: user.id };
    await db.insert(schema.certificateTemplateVersions).values({ ...version, versionNumber: 1, status: "active", activatedByUserId: user.id, activatedAt: new Date() });
    await db.insert(schema.certificateTemplateVersions).values({ ...version, versionNumber: 2, status: "draft" });
    const [first, second] = await db.select().from(schema.batches).where(eq(schema.batches.status, "active")).orderBy(asc(schema.batches.id)).limit(2);
    for (const [index, batch] of [first, second].entries()) await db.insert(schema.students).values({ studentCode: `SYN-REVIEW-${index}`, fullName: `Synthetic Student ${index}`, homeBatchId: batch.id, homeDepartmentId: cse.id });
    const plans = await db.select().from(schema.dayPlans).where(and(eq(schema.dayPlans.termId, term.id), isNull(schema.dayPlans.batchId)));
    assert.ok(plans.length);
    return { term, room, bareDay, template: template.id, batches: [first.id, second.id] };
  } finally { await client.close(); }
}
type Seeded = Awaited<ReturnType<typeof seed>>;

async function check(browser: Awaited<ReturnType<typeof chromium.launch>>, cookie: string, ids: Seeded) {
  rmSync(SHOTS, { recursive: true, force: true }); mkdirSync(SHOTS, { recursive: true });
  const begun = Date.now(), problems: string[] = [];
  const step = (name: string) => console.log(`${((Date.now() - begun) / 1000).toFixed(1)} s  ${name}`);
  const open = async (width = 1440) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    context.setDefaultTimeout(20_000);
    await context.addCookies([{ name: "better-auth.session_token", value: cookie, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("response", (response) => { if (response.status() >= 500) problems.push(`${response.status()} ${response.url()}`); });
    return page;
  };
  const go = (page: Page, where: string) => page.goto(`${ORIGIN}${where}`, { waitUntil: "networkidle" });
  const shot = (page: Page, name: string) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });

  const maintenance = async () => {
    const page = await open(), days = () => page.locator("input[name=weekdays]:checked").evaluateAll((boxes) => boxes.map((box) => Number((box as HTMLInputElement).value)));
    const save = page.getByRole("button", { name: "Save maintenance despite these bookings" }), review = page.getByRole("button", { name: "Review impact and save" });
    await go(page, `/rooms/${ids.room}/maintenance?add=1`);
    await page.getByLabel("Start date", { exact: true }).fill(ids.term.startDate); await page.getByLabel("End date", { exact: true }).fill(ids.term.endDate);
    for (const box of await page.locator("input[name=weekdays]").all()) if (Number(await box.inputValue()) !== MONDAY) await box.uncheck();
    await page.getByLabel("Operational reason").fill("Synthetic repair");
    await review.click(); await page.getByText("Impact across all terms").waitFor();
    assert.deepEqual(await days(), [MONDAY], "the review keeps the chosen day"); await shot(page, "maintenance-review");
    await page.getByLabel("Save maintenance despite these bookings").check(); await save.click(); await page.waitForURL((url) => url.searchParams.has("done"));
    await go(page, `/rooms/${ids.room}/maintenance`); await page.getByText(`${ids.term.startDate}–${ids.term.endDate} · Monday ·`).waitFor();
    // Correcting only the days.
    await page.getByRole("link", { name: /^Correct #/ }).click(); await page.locator(`input[name=weekdays][value="${WEDNESDAY}"]`).check();
    await page.getByLabel("Correction reason").fill("Synthetic correction"); await review.click(); await page.getByText("Impact across all terms").waitFor();
    assert.deepEqual(await days(), [MONDAY, WEDNESDAY], "the review keeps the corrected days");
    const tick = page.getByLabel("Save maintenance despite these bookings"); assert.equal(await tick.isChecked(), false, "each review needs its own tick");
    await tick.check(); await save.click(); await page.waitForURL((url) => url.searchParams.has("done"));
    await go(page, `/rooms/${ids.room}/maintenance`); await page.getByText("· Monday, Wednesday ·").waitFor();
    step("room maintenance is saved, and corrected, for exactly the chosen days");
  };

  const nextTerm = async () => {
    const page = await open();
    await go(page, "/terms/new");
    await page.getByLabel("Term name").fill("Review Next"); await page.getByLabel("Academic year").fill("2027");
    await page.getByLabel("Start date").fill("2027-01-01"); await page.getByLabel("End date").fill("2027-06-30");
    await page.getByRole("button", { name: "Save draft & set policy" }).click(); await page.waitForURL("**/setup");
    for (const [field, value] of Object.entries({ theoryCreditHours: "3", sessionalCreditHours: "2", extraLoadThresholdCredits: "15", extraClassRate: "200", theoryAttendanceMarks: "10", sessionalAttendanceMarks: "5" })) await page.locator(`input[name=${field}]`).fill(value);
    await page.getByRole("button", { name: "Save policy & move batches up" }).click(); await page.waitForURL("**/rollover?source=*");
    const outcomes = page.locator("select[id$=-outcome]"), grid = page.getByLabel(/^Copy source time grid/), reservations = page.locator("fieldset fieldset input[type=checkbox]:not([disabled])");
    await outcomes.first().waitFor();
    const moving = page.locator("select[id$=-outcome]:has(option[value=progress])").first(); await moving.selectOption("repeat");
    await grid.check(); const carried = await reservations.count(); assert.ok(carried > 0); for (const box of await reservations.all()) await box.check();
    for (const reason of await page.locator("input[id$=-reason]").all()) await reason.fill("Synthetic hold");
    await page.getByLabel("Reason for preparation").fill("Synthetic preparation");
    const chosen = await outcomes.evaluateAll((menus) => menus.map((menu) => (menu as HTMLSelectElement).value)); assert.ok(chosen.includes("repeat") && chosen.includes("hold"));
    await page.getByRole("button", { name: "Review preparation" }).click(); await page.getByText("3 · Confirm preparation").waitFor();
    assert.deepEqual(await outcomes.evaluateAll((menus) => menus.map((menu) => (menu as HTMLSelectElement).value)), chosen, "the review keeps every outcome");
    assert.equal(await grid.isChecked(), true); assert.equal(await page.locator("fieldset fieldset input[type=checkbox]:checked").count(), carried, "and every reservation");
    await shot(page, "next-term-review");
    await page.getByLabel(/^Type destination identity/).fill("Review Next · 2027"); await page.getByLabel(/^I reviewed these decisions/).check();
    await page.getByRole("button", { name: "Prepare Review Next" }).click();
    await page.getByRole("heading", { name: "Review Next preparation receipt" }).waitFor();
    const receipt = await page.locator("main").innerText(), saved = (word: string) => receipt.split("\n").filter((line) => line.includes(` · ${word} · `)).length;
    for (const word of ["repeat", "hold", "progress"]) assert.equal(saved(word), chosen.filter((value) => value === word).length, `${word} is saved as shown`);
    assert.match(receipt, /Grid copied: \d+ patterns/); assert.equal(receipt.split("Copied as Pending").length - 1, carried);
    step("the next-term form shows the same choices after its review, and prepares the term");
  };

  const builder = async () => {
    const page = await open(), where = `/routine?stream=DIPLOMA&view=day&day=${ids.bareDay}`;
    await go(page, where); await page.getByText("Classes at their own times").first().waitFor();
    assert.ok(await page.locator("[data-grid-region] [data-nav-key^='c:']").count() > 0, "the classes of a day without periods are shown"); await shot(page, "builder-no-periods");
    const phone = await open(390); await go(phone, where); assert.ok(await phone.locator("details").filter({ hasText: "No classes planned" }).filter({ visible: true }).count() > 0, "the phone list names the batch"); await shot(phone, "builder-no-periods-390");
    step("a day with classes but no periods opens, on a desktop and a phone");
    await go(page, "/routine?stream=HSC&view=day&day=0");
    const card = page.locator("[data-grid-region] [data-nav-key^='c:']").first(), before = await card.getAttribute("aria-label"), bar = page.getByLabel("Keyboard move");
    await card.focus(); await page.keyboard.press("m"); await bar.waitFor(); await page.keyboard.press("ArrowRight");
    await bar.getByRole("button", { name: "Cancel" }).press("Enter"); await bar.waitFor({ state: "detached" });
    await page.waitForLoadState("networkidle"); assert.equal(await page.getByText(/ moved to /).count(), 0);
    await page.reload({ waitUntil: "networkidle" }); assert.equal(await card.getAttribute("aria-label"), before, "Enter on Cancel moves nothing");
    step("Enter on Cancel leaves the class where it was");
  };

  const makeup = async () => {
    const page = await open(); await go(page, "/routine/changes"); await page.getByRole("button", { name: "Add make-up", exact: true }).first().click();
    const dialog = page.getByRole("dialog"), group = dialog.locator("select[name=teachingGroupId]"), extra = dialog.getByLabel("Or another teacher");
    const options = await group.locator("option").evaluateAll((items) => items.map((item) => (item as HTMLOptionElement).value).filter(Boolean));
    await group.selectOption(options[0]); await extra.selectOption({ index: 1 }); assert.notEqual(await extra.inputValue(), "");
    await group.selectOption(options[1]); assert.equal(await extra.inputValue(), "", "another class group starts without the extra teacher");
    step("the make-up form forgets the extra teacher when the class group changes");
  };

  const certificates = async () => {
    const page = await open(); await go(page, "/certificates/bulk/new");
    await page.getByLabel(/^Batch \(active or graduated\)/).selectOption(String(ids.batches[0])); await page.getByRole("button", { name: "Load batch students" }).click();
    const issue = page.getByRole("button", { name: /^Issue 1 certificate$/ }); await issue.waitFor();
    await page.getByLabel(/^Batch \(active or graduated\)/).selectOption(String(ids.batches[1])); await issue.waitFor({ state: "detached" });
    step("choosing another batch clears the recipients of the first");

    await go(page, "/certificates/signatures"); await page.locator("input[name=label]").fill("Synthetic signature");
    await page.locator("input[name=file]").setInputFiles({ name: "large.png", mimeType: "image/png", buffer: Buffer.alloc(7 * 1024 * 1024) });
    await page.getByRole("button", { name: "Upload signature" }).click(); await page.getByText("large.png is 7.0 MB. Signature images can be up to 500 KB.").waitFor();
    assert.equal(await page.locator("input[name=label]").inputValue(), "Synthetic signature", "the label is kept");
    step("a 7 MB signature is refused with its size, and the label stays");

    await go(page, `/certificates/templates/${ids.template}/design`);
    await page.getByRole("button", { name: "Add custom", exact: false }).first().waitFor({ state: "attached" }).catch(() => undefined);
    const colour = page.getByLabel("Hex color"); await colour.waitFor(); await colour.fill("#134228"); await page.getByText("Unsaved changes").waitFor();
    const back = page.getByRole("link", { name: "← Synthetic template" }), question = page.getByRole("dialog").getByRole("heading", { name: "Leave without saving?" });
    await back.click(); await question.waitFor(); await shot(page, "designer-leave"); await page.keyboard.press("Escape"); await question.waitFor({ state: "detached" });
    assert.ok(page.url().endsWith("/design")); await page.getByText("Unsaved changes").waitFor();
    // A change made while the draft is being saved is still unsaved.
    let release = () => {}; const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/design", async (route) => { if (route.request().method() === "POST") await held; await route.continue(); });
    await page.getByRole("button", { name: /^Save draft/ }).click(); await colour.fill("#7a5212"); release();
    await page.getByText(/saved/i).first().waitFor(); assert.ok(await page.getByText("Unsaved changes").isVisible(), "the later change is not lost from sight");
    await page.unroute("**/design");
    step("the designer asks before leaving, and a change made during a save stays unsaved");
  };

  // Separate pages and records, so two lanes run side by side (more is too much for a cold start); every failing part is reported.
  const first = await open(); first.setDefaultTimeout(60_000); await go(first, "/"); await first.context().close(); step("the app is warm");
  const failed: unknown[] = [];
  const only = process.argv[2];
  const lane = async (parts: Array<() => Promise<void>>) => { for (const part of parts) if (!only || part.name === only) await part().catch((error) => { failed.push(error); }); };
  await Promise.all([lane([maintenance, nextTerm]), lane([builder, makeup, certificates])]);
  for (const reason of failed) console.error(reason);
  assert.equal(failed.length, 0, `${failed.length} part(s) failed`);
  assert.deepEqual(problems, [], "page errors");
  console.log("AUDIT-02 review passed.");
}

async function main() {
  if (!existsSync(".next/BUILD_ID") || !existsSync(".next/prerender-manifest.json")) throw new Error("Run npm run build first.");
  if (!existsSync(SOURCE)) throw new Error("Run npx tsx scripts/review-next-term.ts --check first; it loads the Summer 2026 source.");
  mkdirSync(ROOT, { recursive: true }); cpSync(SOURCE, RUN, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  let app: ReturnType<typeof spawn> | null = null;
  try {
    const drawing = await browser.newPage({ viewport: { width: 1200, height: 848 } });
    await drawing.setContent('<body style="margin:0;background:#fffdf6">'); const artwork = await drawing.screenshot({ type: "png" }); await drawing.close();
    const token = randomBytes(24).toString("base64url"), secret = randomBytes(32).toString("hex"), ids = await seed(token, artwork);
    app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT), "-H", "127.0.0.1"], { env: environment(RUN, { NODE_ENV: "production", BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: ORIGIN }), stdio: ["ignore", "ignore", "inherit"], windowsHide: true });
    for (const deadline = Date.now() + 60_000; ;) {
      try { if ((await fetch(`${ORIGIN}/login`)).status < 500) break; } catch { /* starting */ }
      if (app.exitCode !== null || Date.now() > deadline) throw new Error("The app did not start. Is the last npm run build complete?");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await check(browser, signedCookie(secret, token), ids);
  } finally {
    await browser.close();
    if (app) { app.kill(); await new Promise((resolve) => setTimeout(resolve, 1500)); }
    rmSync(RUN, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
