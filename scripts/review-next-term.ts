/**
 * TERM-01 compiled review of starting a term: the step from the policy to moving the batches up, and the warning on
 * Review activation. Uses the Summer 2026 source on a disposable PGlite folder under .tmp, never the institutional
 * database. Build first (npm run build).
 *
 *   npx tsx scripts/review-next-term.ts --check   pages, refusals, sizes, keyboard, accessibility
 *   npx tsx scripts/review-next-term.ts --serve   stays up for the owner: http://localhost:3291
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { chromium, type Page } from "playwright";
import * as schema from "../src/db/schema";
import { overlapsDefaultPglite } from "../src/db/target";
import { signedCookie } from "./ux-review";

const PORT = 3290, CONTROL = 3291, ORIGIN = `http://localhost:${PORT}`;
// The loaded source is shared with review-routine-carry.ts.
const SOURCE = path.resolve(".tmp/rut-06a/source"), ROOT = path.resolve(".tmp/term-01"), RUN = path.join(ROOT, `run-${process.pid}`), SHOTS = path.join(ROOT, "browser");
const requireFromRepo = createRequire(import.meta.url);

function environment(directory: string, extra: Record<string, string>): NodeJS.ProcessEnv {
  if (overlapsDefaultPglite(directory)) throw new Error("Refused: the review only uses its own folder.");
  return { ...process.env, DATABASE_URL: "", VERCEL: "", npm_lifecycle_event: "", GOOGLE_CLIENT_ID: "synthetic-only", GOOGLE_CLIENT_SECRET: "synthetic-only", PGLITE_DATA_DIR: directory, ...extra } as NodeJS.ProcessEnv;
}
async function inspect(page: Page, label: string) {
  const [content, window] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  assert.ok(content <= window, `${label}: page is ${content} px wide in a ${window} px window`);
  await page.addScriptTag({ content: readFileSync(requireFromRepo.resolve("axe-core/axe.min.js"), "utf8") });
  const found = await page.evaluate(async () => {
    const { axe } = globalThis as unknown as { axe: { run(context: Document, options: unknown): Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown }> }> }> } };
    return (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } })).violations.map((item) => [item.id, item.nodes.slice(0, 3).map((node) => node.target)]);
  });
  assert.deepEqual(found, [], `${label}: accessibility`);
  await page.screenshot({ path: path.join(SHOTS, `${label}.png`), fullPage: true });
}

async function check(cookie: string) {
  mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true }), begun = Date.now(), problems: string[] = [];
  const step = (name: string) => console.log(`${((Date.now() - begun) / 1000).toFixed(1)} s  ${name}`);
  const open = async (width: number) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    context.setDefaultTimeout(20_000);
    await context.addCookies([{ name: "better-auth.session_token", value: cookie, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("console", (message) => { if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) problems.push(message.text()); });
    page.on("response", (response) => { if (response.status() >= 400 && !response.url().endsWith("/favicon.ico")) problems.push(`${response.status()} ${response.url()}`); });
    return page;
  };
  /** Creates a draft on the screens and returns its ID, on the policy page. */
  const draft = async (page: Page, name: string, year: string, start: string, end: string) => {
    await page.goto(`${ORIGIN}/terms/new`);
    await page.getByLabel("Term name").fill(name); await page.getByLabel("Academic year").fill(year);
    await page.getByLabel("Start date").fill(start); await page.getByLabel("End date").fill(end);
    await page.getByRole("button", { name: "Save draft & set policy" }).click(); await page.waitForURL("**/setup");
    for (const [field, value] of Object.entries({ theoryCreditHours: "3", sessionalCreditHours: "2", extraLoadThresholdCredits: "15", extraClassRate: "200", theoryAttendanceMarks: "10", sessionalAttendanceMarks: "5" })) await page.locator(`input[name=${field}]`).fill(value);
    return Number(/terms\/(\d+)\/setup/.exec(page.url())![1]);
  };
  try {
    const page = await open(1440);
    // Nothing earlier to move up: as before.
    const first = await draft(page, "Review Earliest", "2025", "2025-01-01", "2025-06-30");
    await page.getByRole("button", { name: "Save policy & review activation" }).click(); await page.waitForURL(`**/terms/${first}/activate`);
    await page.getByRole("heading", { name: "Review activation" }).waitFor();
    assert.equal(await page.getByText("The batches have not been moved up").count(), 0); assert.equal(await page.locator("input[name=withoutBatches]").count(), 0);
    step("a term without an earlier one goes to Review activation, without a warning");

    // An earlier term has batches: the policy leads to preparation, with that term already chosen.
    const next = await draft(page, "Review Next", "2027", "2027-01-01", "2027-06-30");
    await page.getByText("Next, move the batches of Summer 2026 up into this term.").waitFor(); await inspect(page, "01-policy-1440");
    await page.getByRole("button", { name: "Save policy & move batches up" }).press("Enter"); await page.waitForURL(`**/terms/${next}/rollover?source=*`);
    await page.getByRole("heading", { name: "Prepare Review Next" }).waitFor(); await page.getByText("Source: Summer 2026").waitFor();
    step("the policy leads to Prepare next term, with Summer 2026 chosen");

    const activate = `${ORIGIN}/terms/${next}/activate`;
    for (const width of [1440, 390, 320]) {
      const small = width === 1440 ? page : await open(width);
      await small.goto(activate); await small.getByText("The batches have not been moved up").waitFor(); await small.getByText("16 batches of Summer 2026 can still be moved into this term").waitFor();
      await inspect(small, `02-activation-${width}`);
    }
    step("warning inspected at three widths");
    await page.getByRole("link", { name: "Move batches up first" }).press("Enter"); await page.waitForURL(`**/terms/${next}/rollover?source=*`);
    await page.goto(activate);
    const button = page.getByRole("button", { name: "Activate Review Next" });
    await page.getByLabel("Reason for activation").fill("Review"); await page.getByLabel(/^I understand that Review Next becomes active/).press("Space");
    assert.equal(await button.isDisabled(), true, "the ordinary acknowledgement is not enough");
    // Without the browser's own checks the server still refuses, and says where.
    await page.evaluate(() => { const box = document.querySelector<HTMLInputElement>("input[name=withoutBatches]")!; box.form!.noValidate = true; box.form!.requestSubmit(); });
    await page.getByText("Tick this only if this term should start without the earlier batches.").waitFor(); await inspect(page, "03-refused-1440");
    step("refused without the extra tick");
    // The refusal keeps what was typed.
    if (!await page.getByLabel("Reason for activation").inputValue()) throw new Error("the reason was lost");
    assert.equal(await page.getByLabel(/^I understand that/).isChecked(), true, "the tick stays on screen after a refusal (AUDIT-02 A2)");
    await page.getByLabel(/^Activate without moving batches up/).press("Space"); assert.equal(await button.isDisabled(), false);
    await button.press("Enter"); await page.waitForURL(`**/terms/${next}?activated=1`); await page.getByText("Activation saved.").waitFor();
    step("activated by keyboard with both ticks");
    assert.deepEqual(problems, [], "browser console");
    console.log("Next-term review passed.");
  } finally { await browser.close(); }
}

async function main() {
  const serve = process.argv.includes("--serve");
  if (!existsSync(".next/BUILD_ID")) throw new Error("Run npm run build first.");
  if (!existsSync(SOURCE)) {
    const loading = `${SOURCE}-loading`;
    rmSync(loading, { recursive: true, force: true });
    const loaded = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "src/db/prepare.ts"], { env: environment(loading, { NODE_ENV: "development" }), encoding: "utf8", timeout: 180_000 });
    assert.equal(loaded.status, 0, loaded.stderr.slice(-2000));
    renameSync(loading, SOURCE);
  }
  mkdirSync(ROOT, { recursive: true });
  cpSync(SOURCE, RUN, { recursive: true });
  let app: ReturnType<typeof spawn> | null = null;
  try {
    const token = randomBytes(24).toString("base64url"), secret = randomBytes(32).toString("hex"), cookie = signedCookie(secret, token), email = "term01-review@example.invalid";
    const client = new PGlite(RUN), db = drizzle(client, { schema });
    await db.insert(schema.authUser).values({ id: "term01-review", name: "Review Administrator", email, emailVerified: true });
    await db.insert(schema.authSession).values({ id: "term01-review", token, userId: "term01-review", expiresAt: new Date(Date.now() + 86_400_000 * 7) });
    const [user] = await db.insert(schema.portalUsers).values({ email, displayName: "Review Administrator", status: "active" }).returning();
    await db.insert(schema.roleAssignments).values({ userId: user.id, role: "system_administrator", departmentId: null, activeFrom: new Date("2026-01-01T00:00:00Z") });
    await client.close();
    app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT), "-H", "127.0.0.1"], { env: environment(RUN, { NODE_ENV: "production", BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: ORIGIN }), stdio: ["ignore", "ignore", "inherit"] });
    for (const deadline = Date.now() + 60_000; ;) {
      try { if ((await fetch(`${ORIGIN}/login`)).status < 500) break; } catch { /* starting */ }
      if (Date.now() > deadline) throw new Error("The app did not start.");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!serve) { await check(cookie); return; }
    const control = createServer((request, response) => {
      if (request.url === "/open") { response.writeHead(302, { "Set-Cookie": `better-auth.session_token=${cookie}; Path=/; HttpOnly; SameSite=Lax`, Location: `${ORIGIN}/terms/new` }); response.end(); return; }
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end('<!doctype html><title>Next term review</title><body style="font:16px system-ui;max-width:40rem;margin:3rem auto;padding:0 1rem"><h1>Next term: review</h1><p>A throwaway copy of the Summer 2026 source. Nothing here touches your real data.</p><p><a href="/open">Create a term</a></p>');
    });
    await new Promise<void>((resolve) => control.listen(CONTROL, "127.0.0.1", resolve));
    console.log(`Ready: http://localhost:${CONTROL}`);
    await new Promise<void>((resolve) => { process.once("SIGINT", resolve); process.once("SIGTERM", resolve); });
    control.close();
  } finally {
    if (app) { app.kill(); await new Promise((resolve) => setTimeout(resolve, 1500)); }
    rmSync(RUN, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
