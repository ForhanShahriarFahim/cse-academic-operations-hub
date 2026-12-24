/**
 * CON-01 compiled review of the routine's contacts: filling in, saving, refusals, the printed page and the warning on
 * Publications; and that the routine lists only the batches of the term (RUT-07). Uses a made-up next term, prepared from the Summer 2026 source with the portal's own actions, on a
 * disposable PGlite folder under .tmp, never the institutional database. Build first (npm run build).
 *
 *   npx tsx scripts/review-routine-contacts.ts --check   pages, refusals, print, sizes, keyboard, accessibility
 *   npx tsx scripts/review-routine-contacts.ts --serve   stays up for the owner: http://localhost:3301
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { chromium, type Page } from "playwright";
import * as schema from "../src/db/schema";
import { overlapsDefaultPglite } from "../src/db/target";
import { signedCookie } from "./ux-review";

const PORT = 3300, CONTROL = 3301, ORIGIN = `http://localhost:${PORT}`;
// The loaded source is shared with the other next-term reviews; the prepared term is kept for the next run.
const SOURCE = path.resolve(".tmp/rut-06a/source"), ROOT = path.resolve(".tmp/con-01"), PREPARED = path.join(ROOT, "prepared"), RUN = path.join(ROOT, `run-${process.pid}`), SHOTS = path.join(ROOT, "browser");
const requireFromRepo = createRequire(import.meta.url);
const FACTS = {
  name: "Review Next", academicYear: 2027, startDate: "2027-01-01", endDate: "2027-06-30",
  policy: { theoryCreditHours: "3", sessionalCreditHours: "2", extraLoadThresholdCredits: "15", extraClassRate: "200", theoryAttendanceMarks: "10", sessionalAttendanceMarks: "5" },
  batches: { "HSC-22B": "graduate", "DIPLOMA-16B": "graduate" }, newBatches: ["HSC-30B", "DIPLOMA-24B"],
};

function environment(directory: string, extra: Record<string, string>): NodeJS.ProcessEnv {
  if (overlapsDefaultPglite(directory)) throw new Error("Refused: the review only uses its own folder.");
  return { ...process.env, DATABASE_URL: "", VERCEL: "", npm_lifecycle_event: "", GOOGLE_CLIENT_ID: "synthetic-only", GOOGLE_CLIENT_SECRET: "synthetic-only", PGLITE_DATA_DIR: directory, ...extra } as NodeJS.ProcessEnv;
}
/** A folder that is complete or absent: it gets its name only when every step worked. */
function make(target: string, from: string | null, args: string[], env: Record<string, string>) {
  if (existsSync(target)) return;
  const loading = `${target}-loading`;
  rmSync(loading, { recursive: true, force: true });
  if (from) cpSync(from, loading, { recursive: true });
  const made = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", ...args], { env: environment(loading, env), encoding: "utf8", timeout: 180_000 });
  assert.equal(made.status, 0, made.stderr.slice(-2000));
  renameSync(loading, target);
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
  rmSync(SHOTS, { recursive: true, force: true }); mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true }), begun = Date.now(), problems: string[] = [];
  const step = (name: string) => console.log(`${((Date.now() - begun) / 1000).toFixed(1)} s  ${name}`);
  const open = async (width: number, signedIn = true) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    context.setDefaultTimeout(20_000);
    if (signedIn) await context.addCookies([{ name: "better-auth.session_token", value: cookie, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("console", (message) => { if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) problems.push(message.text()); });
    page.on("response", (response) => { if (response.status() >= 400 && !response.url().endsWith("/favicon.ico")) problems.push(`${response.status()} ${response.url()}`); });
    return page;
  };
  const url = `${ORIGIN}/routine/contacts`, names = (page: Page) => page.getByLabel(/^Name, (HSC|Diploma)-/), save = (page: Page) => page.getByRole("button", { name: "Save contacts" });
  const filled = async (page: Page) => (await names(page).evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value))).filter(Boolean).length;
  /** The representatives and query contacts as the official package prints them. */
  const printed = async (page: Page, where: string) => {
    await page.goto(`${ORIGIN}${where}`); await page.getByText("Class representatives, ").first().waitFor();
    return page.evaluate(() => ({
      people: [...document.querySelectorAll(".official-section-label")].filter((label) => label.textContent!.startsWith("Class representatives, "))
        .flatMap((label) => [...label.parentElement!.querySelectorAll("tbody tr")].map((row) => [...row.children].map((cell) => cell.textContent!.trim()))),
      contacts: [...document.querySelectorAll(".official-contacts > div")].map((box) => box.textContent!.trim()),
    }));
  };
  try {
    const page = await open(1440);
    await page.goto(`${ORIGIN}/publications`);
    await page.getByText("16 batches have no class representative:").waitFor(); await page.getByText("There is no contact for any query.").waitFor(); await inspect(page, "01-publications-1440");
    const before = await printed(page, "/routine/official");
    assert.equal(before.people.length, 16); assert.ok(before.people.every((row) => row[1] === "Not listed" && row[2] === "—")); assert.equal(before.contacts.length, 0);
    await page.goto(`${ORIGIN}/publications`); await page.getByRole("link", { name: "Open routine contacts" }).press("Enter"); await page.waitForURL("**/routine/contacts"); await save(page).waitFor();
    assert.equal(await names(page).count(), 16); assert.equal(await filled(page), 0);
    step("a new term: 16 batches, nobody entered, both warnings, and 16 lines of Not listed on the printed page");

    const fill = page.getByRole("button", { name: "Fill in empty rows from Summer 2026" });
    await fill.press("Enter"); await page.getByText("Nothing is saved yet.").waitFor();
    assert.equal(await filled(page), 13); assert.equal(await page.getByRole("group", { name: /^Contact \d$/ }).count(), 3);
    await page.reload(); assert.equal(await filled(page), 0, "filling in saves nothing");
    step("fill in gives 13 representatives and 3 contacts, and a reload shows that nothing was saved");

    await fill.press("Enter"); await page.getByText("Nothing is saved yet.").waitFor();
    const tick = page.getByLabel("Print the mobile of HSC-29B"), name = page.getByLabel("Name, HSC-29B");
    assert.equal(await tick.isChecked(), true); await name.fill("Synthetic Replacement"); assert.equal(await tick.isChecked(), false, "a replaced person starts unticked");
    await page.getByLabel("Mobile, HSC-29B").fill("ask later"); await page.getByLabel("Mobile, HSC-30B").fill("01000-000030");
    await page.getByRole("button", { name: "Add a contact" }).press("Enter");
    await save(page).press("Enter"); await page.getByText("Nothing was saved. Correct the marked fields.").waitFor();
    assert.equal(await page.locator("[aria-invalid=true]").count(), 5); assert.equal(await filled(page), 13, "typing is kept");
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-invalid") === "true");
    await inspect(page, "02-refused-1440");
    await page.getByLabel("Mobile, HSC-29B").fill("01000-000029"); await page.getByLabel("Name, HSC-30B").fill("Synthetic Newcomer"); await page.getByLabel("Print the mobile of HSC-30B").press("Space");
    await page.getByRole("button", { name: "Remove contact 4" }).press("Enter");
    const firstContact = await page.getByLabel("Name, contact 1").inputValue(), secondContact = await page.getByLabel("Name, contact 2").inputValue();
    await page.getByRole("button", { name: "Move contact 2 up" }).press("Enter"); assert.equal(await page.getByLabel("Name, contact 1").inputValue(), secondContact);
    const other = await open(1440); await other.goto(url); await other.getByLabel("Name, Diploma-24B").fill("Synthetic Late");
    await save(page).press("Enter"); await page.getByText("Contacts saved. 14 of 16 batches have a representative.").waitFor();
    assert.equal(await filled(page), 14);
    step("unsuitable fields are refused beside themselves, then corrected, ordered and saved by keyboard");

    await save(other).press("Enter"); await other.getByText("Someone else changed these contacts").waitFor();
    assert.equal(await other.getByLabel("Name, Diploma-24B").inputValue(), "Synthetic Late"); await inspect(other, "03-out-of-date-1440");
    await other.getByRole("button", { name: "Reload the saved contacts" }).press("Enter");
    await other.waitForFunction(() => (document.querySelector('[aria-label="Name, HSC-30B"]') as HTMLInputElement).value === "Synthetic Newcomer");
    step("an out-of-date page is refused, keeps its typing and reloads");

    const draft = await printed(page, "/routine/official");
    assert.equal(draft.people.length, 16); assert.equal(draft.people.filter((row) => row[1] === "Not listed").length, 2);
    assert.deepEqual(draft.people.map((row) => row[0]), ["23 B", "24 B", "25 B", "26 B", "27 B", "28 B", "29 B", "30 B", "17 B", "18 B", "19 B", "20 B", "21 B", "22 B", "23 B", "24 B"]);
    assert.deepEqual([draft.people[6][2], draft.people[7][2]], ["—", "01000-000030"], "only a ticked number is printed");
    assert.deepEqual([draft.contacts.length, draft.contacts[0].startsWith(secondContact), draft.contacts[1].startsWith(firstContact)], [3, true, true]);
    await page.pdf({ path: path.join(SHOTS, "official-package.pdf"), preferCSSPageSize: true, printBackground: true });
    await page.goto(`${ORIGIN}/publications`); await page.getByText("2 batches have no class representative:").waitFor(); assert.equal(await page.getByText("There is no contact for any query.").count(), 0);
    step("the printed page lists the 16 batches in order; Publications names the two that lack someone");

    // RUT-07: HSC-22B and Diploma-16B have graduated. HSC-22B still has an extra Friday, as a copied timetable would bring along.
    const gone = /^(HSC|DIP)-(22B|16B)$/, hscTerm = ["23B", "24B", "25B", "26B", "27B", "28B", "29B", "30B"], diplomaTerm = ["17B", "18B", "19B", "20B", "21B", "22B", "23B", "24B"];
    await page.goto(`${ORIGIN}/routine/official`); await page.locator("table.official-routine").first().waitFor();
    const sheets = await page.evaluate(() => [...document.querySelectorAll(".official-sheet")].filter((sheet) => sheet.querySelector("table.official-routine")).map((sheet) => ({
      program: sheet.querySelector(".official-tag-left strong")!.textContent!, fits: sheet.scrollHeight <= sheet.clientHeight + 1,
      tables: [...sheet.querySelectorAll("table.official-routine")].map((table) => [...table.querySelectorAll("tbody th.official-batch")].map((cell) => cell.textContent!.replace(" ", ""))),
    })));
    assert.deepEqual(sheets.map((sheet) => [sheet.program.includes("HSC"), sheet.tables.length, sheet.fits]), [[true, 2, true], [true, 2, true], [false, 2, true]], "3 weekly sheets with two days each");
    for (const sheet of sheets) for (const rows of sheet.tables) assert.deepEqual([...rows].sort(), sheet.program.includes("HSC") ? hscTerm : diplomaTerm);
    await page.locator(".official-sheet").first().screenshot({ path: path.join(SHOTS, "06-weekly-sheet.png") });
    for (const [stream, own] of [["HSC", hscTerm], ["DIPLOMA", diplomaTerm]] as const) {
      await page.goto(`${ORIGIN}/routine?stream=${stream}&view=day`);
      const menu = page.locator("select").filter({ has: page.locator("option", { hasText: "All batches" }) }).first(); await menu.waitFor();
      assert.deepEqual((await menu.locator("option").allTextContents()).slice(1).map((text) => text.split("-")[1]).sort(), own, `${stream}: batch menu`);
    }
    await inspect(page, "07-builder-1440");
    await page.goto(ORIGIN); const figure = page.locator("dl > div").filter({ hasText: "Active batches" }); await figure.waitFor();
    assert.equal(await figure.locator("dd").innerText().then((text) => text.replace(/\s+/g, " ")), "16 8 HSC · 8 Diploma");
    await page.goto(`${ORIGIN}/routine/periods`); const preview = page.getByRole("region", { name: "Sunday preview" }), days = page.locator("label").filter({ hasText: /^Day/ }).locator("select");
    assert.deepEqual(await days.locator("option").allTextContents(), ["Saturday", "Sunday", "Monday", "Tuesday"], "its extra Friday is no teaching day");
    await days.selectOption("1"); await preview.waitFor();
    const drawn = await preview.locator("tbody th").allTextContents();
    assert.equal(drawn.length, 8); assert.equal(drawn.some((name) => gone.test(name)), false);
    assert.ok(await page.getByText("HSC-22B").count(), "the exception keeps its batch name"); await inspect(page, "08-periods-1440");
    step("3 weekly sheets instead of 6; menus, dashboard and preview hold the 16 batches of the term; an old exception keeps its name");

    for (const width of [1440, 390, 320]) {
      const small = await open(width); await small.goto(url); await save(small).waitFor(); await inspect(small, `04-contacts-${width}`);
      await small.goto(`${ORIGIN}/publications`); await small.getByText("2 batches have no class representative:").waitFor(); await inspect(small, `05-publications-${width}`);
      await small.context().close();
    }
    const stranger = await open(1440, false); await stranger.goto(url); assert.ok(stranger.url().includes("/login"));
    step("three widths inspected; a signed-out visitor is sent to sign in");
    assert.deepEqual(problems, [], "browser console");
    console.log("Routine contacts review passed.");
  } finally { await browser.close(); }
}

async function main() {
  const serve = process.argv.includes("--serve");
  if (!existsSync(".next/BUILD_ID")) throw new Error("Run npm run build first.");
  mkdirSync(ROOT, { recursive: true });
  make(SOURCE, null, ["src/db/prepare.ts"], { NODE_ENV: "development" });
  make(PREPARED, SOURCE, ["scripts/safety/children/next-term-steps.ts", JSON.stringify({ facts: FACTS, skipBatches: false })], { SAFE01_CHILD: "1", NODE_ENV: "test", BETTER_AUTH_SECRET: "", BETTER_AUTH_URL: "" });
  cpSync(PREPARED, RUN, { recursive: true });
  let app: ReturnType<typeof spawn> | null = null;
  try {
    const token = randomBytes(24).toString("base64url"), secret = randomBytes(32).toString("hex"), cookie = signedCookie(secret, token), email = "con01-review@example.invalid";
    const client = new PGlite(RUN), db = drizzle(client, { schema });
    await db.insert(schema.authUser).values({ id: "con01-review", name: "Review Coordinator", email, emailVerified: true });
    await db.insert(schema.authSession).values({ id: "con01-review", token, userId: "con01-review", expiresAt: new Date(Date.now() + 86_400_000 * 7) });
    const [user] = await db.insert(schema.portalUsers).values({ email, displayName: "Review Coordinator", status: "active" }).returning();
    await db.insert(schema.roleAssignments).values({ userId: user.id, role: "routine_coordinator", departmentId: null, activeFrom: new Date("2026-01-01T00:00:00Z") });
    const [term] = await db.select().from(schema.academicTerms).where(eq(schema.academicTerms.status, "active"));
    const [left] = await db.select().from(schema.batches).where(and(eq(schema.batches.stream, "HSC"), eq(schema.batches.label, "22B")));
    const [pattern] = await db.select().from(schema.periodPatterns).where(eq(schema.periodPatterns.termId, term.id));
    await db.insert(schema.dayPlans).values({ termId: term.id, stream: "HSC", batchId: left.id, dayOfWeek: 6, patternId: pattern.id, reason: "Synthetic extra day" });
    await client.close();
    app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT), "-H", "127.0.0.1"], { env: environment(RUN, { NODE_ENV: "production", BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: ORIGIN }), stdio: ["ignore", "ignore", "inherit"] });
    for (const deadline = Date.now() + 60_000; ;) {
      try { if ((await fetch(`${ORIGIN}/login`)).status < 500) break; } catch { /* starting */ }
      if (Date.now() > deadline) throw new Error("The app did not start.");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!serve) { await check(cookie); return; }
    const control = createServer((request, response) => {
      if (request.url === "/open") { response.writeHead(302, { "Set-Cookie": `better-auth.session_token=${cookie}; Path=/; HttpOnly; SameSite=Lax`, Location: `${ORIGIN}/routine/contacts` }); response.end(); return; }
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end('<!doctype html><title>Routine contacts review</title><body style="font:16px system-ui;max-width:40rem;margin:3rem auto;padding:0 1rem"><h1>Routine contacts: review</h1><p>A made-up next term on a throwaway copy of the Summer 2026 source. Nothing here touches your real data.</p><p><a href="/open">Open routine contacts</a></p>');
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
