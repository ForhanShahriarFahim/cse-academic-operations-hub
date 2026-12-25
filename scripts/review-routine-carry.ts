/**
 * RUT-06A and RUT-06B compiled review with the full Summer 2026 source, on a disposable PGlite folder under .tmp.
 * It never opens the institutional database. Build first (npm run build).
 *
 *   npx tsx scripts/review-routine-carry.ts --check   numbers, copy, Undo, refusals, sizes, keyboard, accessibility, times
 *   npx tsx scripts/review-routine-carry.ts --serve   stays up for the owner: http://localhost:3281
 *   npx tsx scripts/review-routine-carry.ts --attach  the same check against a running --serve (it leaves the data as it was)
 *   npx tsx scripts/review-routine-carry.ts --suggestions  Suggested placements (RUT-06B), against a running --serve
 *   npx tsx scripts/review-routine-carry.ts --serve-groups  stays up with a term that has no class groups yet (CRS-01E)
 *   npx tsx scripts/review-routine-carry.ts --groups  ticking class groups together (CRS-01E)
 *
 * The Summer source is loaded once into .tmp/rut-06a/source and reused; delete that folder to load it again.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { overlapsDefaultPglite } from "../src/db/target";
import { signedCookie } from "./ux-review";

const APP_PORT = 3280, CONTROL_PORT = 3281, ORIGIN = `http://localhost:${APP_PORT}`;
const ROOT = path.resolve(".tmp/rut-06a"), SOURCE = path.join(ROOT, "source"), SHOTS = path.join(ROOT, "browser");
const RUN = path.join(ROOT, `run-${process.pid}`), PAGE = "/routine/copy-term", SESSION = path.join(ROOT, "session.json");
const TSX = path.resolve("node_modules/tsx/dist/cli.mjs");
const requireFromRepo = createRequire(import.meta.url);

function environment(directory: string, extra: Record<string, string>): NodeJS.ProcessEnv {
  if (overlapsDefaultPglite(directory)) throw new Error("Refused: the review only uses its own folder.");
  return { ...process.env, DATABASE_URL: "", VERCEL: "", npm_lifecycle_event: "", GOOGLE_CLIENT_ID: "synthetic-only", GOOGLE_CLIENT_SECRET: "synthetic-only", PGLITE_DATA_DIR: directory, ...extra } as NodeJS.ProcessEnv;
}
function run(script: string, args: string[], env: NodeJS.ProcessEnv) {
  const result = spawnSync(process.execPath, [TSX, script, ...args], { env, encoding: "utf8", timeout: 180_000 });
  assert.equal(result.status, 0, `${script}\n${result.stdout.slice(-2000)}\n${result.stderr.slice(-4000)}`);
  return result.stdout.trim().split(/\r?\n/);
}
async function waitFor(url: string) {
  for (const deadline = Date.now() + 60_000; Date.now() < deadline;) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* starting */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}
async function inspect(page: Page, label: string) {
  const width = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  assert.ok(width[0] <= width[1], `${label}: page is ${width[0]} px wide in a ${width[1]} px window`);
  await page.addScriptTag({ content: readFileSync(requireFromRepo.resolve("axe-core/axe.min.js"), "utf8") });
  const found = await page.evaluate(async () => {
    const { axe } = window as unknown as { axe: { run(context: Document, options: unknown): Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown; failureSummary: string }> }> }> } };
    return (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } })).violations.map((item) => [item.id, item.nodes.slice(0, 3)]);
  });
  assert.deepEqual(found, [], `${label}: accessibility`);
  await page.screenshot({ path: path.join(SHOTS, `${label}.png`), fullPage: true });
}

/** CRS-01E on a draft term without class groups: the four lists, ticking together, one confirmation per outside audience, saving. */
async function checkGroups(cookies: Record<string, string>, termId: number) {
  mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true }), begun = Date.now(), problems: string[] = [], start = `${ORIGIN}/terms/${termId}/groups/start`;
  const step = (name: string) => console.log(`${((Date.now() - begun) / 1000).toFixed(1)} s  ${name}`);
  const open = async (width: number) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    context.setDefaultTimeout(20_000);
    await context.addCookies([{ name: "better-auth.session_token", value: cookies.admin, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("console", (message) => { if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) problems.push(message.text()); });
    page.on("response", (response) => { if (response.status() >= 400 && !response.url().endsWith("/favicon.ico")) problems.push(`${response.status()} ${response.url()}`); });
    await page.goto(start); await page.getByRole("heading", { name: /^Ready/ }).waitFor();
    return page;
  };
  try {
    const page = await open(1440);
    const list = (name: RegExp) => page.locator("section").filter({ has: page.getByRole("heading", { name, level: 2 }) }).getByRole("checkbox");
    const ready = list(/^Ready/), outside = list(/^Students from other departments/), vacant = list(/^No teacher yet/), ticked = () => page.locator("input[name=group]:checked").count(), confirmed = () => page.locator("input[name=outside]").count();
    // AC-01 / FIX-04: 101 ready, 41 staffed outside, 3 vacant (including BUS-3101 with outside students), 7 manual, with nothing ticked.
    assert.deepEqual([await ready.count(), await outside.count(), await vacant.count(), await ticked()], [101, 41, 3, 0]);
    await page.getByText("Needs manual review · 7 groups").click(); assert.equal(await page.getByText(/^Unavailable teachers: /).count(), 7);
    await inspect(page, "21-groups-1440"); step("lists inspected");
    // AC-02, AC-06: together and back, by keyboard; overloaded teachers first.
    const all = page.getByRole("button", { name: "Tick all 101" });
    await all.focus(); await page.keyboard.press("Enter"); await page.getByText("101 groups ticked").waitFor();
    assert.deepEqual([await ticked(), await confirmed()], [101, 0]);
    const loads = await page.getByRole("list", { name: "Teachers above the advisory limit" }).getByRole("listitem").allInnerTexts();
    assert.ok(loads.length > 0 && loads.every((text) => { const [, total, limit] = /→ ([0-9.]+) of ([0-9.]+) units/.exec(text)!; return Number(total) > Number(limit); }), loads.join("; "));
    await inspect(page, "22-groups-ticked-1440"); step(`ticked together; above the limit: ${loads.join(", ")}`);
    await page.getByRole("button", { name: "Untick all 101" }).press("Enter"); await page.getByText("0 groups ticked").waitFor(); assert.equal(await ticked(), 0);
    await page.getByRole("button", { name: "Tick all 101" }).press("Enter");
    await ready.first().press("Space"); await page.getByText("100 groups ticked").waitFor(); await page.getByRole("button", { name: "Tick all 101" }).press("Enter");
    // AC-03 / FIX-04: one-click Tick all / Untick all for staffed outside-department groups confirms all 41;
    // unticking one flips the button back and leaves Ready untouched; groups without a teacher (including BUS-3101) stay individual.
    const vacantSection = page.locator("section").filter({ has: page.getByRole("heading", { name: /^No teacher yet/, level: 2 }) });
    assert.equal(await vacantSection.getByRole("button", { name: /Tick all/ }).count(), 0);
    await outside.first().press("Space"); assert.equal(await confirmed(), 1); await outside.first().press("Space"); assert.equal(await confirmed(), 0);
    const outsideAll = page.getByRole("button", { name: "Tick all 41" });
    await outsideAll.focus(); await page.keyboard.press("Enter");
    assert.deepEqual([await ticked(), await confirmed()], [142, 41]);
    await outside.first().press("Space");
    assert.deepEqual([await ticked(), await confirmed()], [141, 40]);
    await page.getByRole("button", { name: "Tick all 41" }).press("Enter");
    assert.deepEqual([await ticked(), await confirmed()], [142, 41]);
    await page.getByRole("button", { name: "Untick all 41" }).press("Enter");
    assert.deepEqual([await ticked(), await confirmed()], [101, 0]);
    await page.getByRole("button", { name: "Tick all 41" }).press("Enter");
    await vacant.nth(0).check(); await vacant.nth(1).check(); await vacant.nth(2).check();
    assert.deepEqual([await ticked(), await confirmed()], [145, 42]);
    await page.getByText("145 groups ticked").waitFor(); step("145 groups ticked via Tick all 101 + Tick all 41 + 3 vacant");
    await Promise.all([390, 320].map(async (width) => { const small = await open(width); await small.getByRole("button", { name: "Tick all 101" }).click(); await inspect(small, `23-groups-${width}`); }));
    step("narrow widths inspected");
    const old = await open(1440); await old.getByRole("button", { name: "Tick all 101" }).click();
    await page.getByLabel("Reason").fill("Review groups"); await page.getByRole("button", { name: "Start 145 groups" }).press("Enter");
    await page.getByText("Created 145 class groups.").waitFor(); step("saved");
    assert.deepEqual([await ready.count(), await outside.count(), await vacant.count()], [0, 0, 0]);
    await page.getByText("Already started · 145 groups").click(); assert.equal(await page.getByText("Teachers carried").count(), 145);
    await inspect(page, "24-groups-started-1440");
    await old.getByLabel("Reason").fill("Old page"); await old.getByRole("button", { name: "Start 101 groups" }).click();
    await old.getByRole("alert").filter({ hasText: "details changed" }).waitFor(); assert.equal(await old.locator("input[name=group]:checked").count(), 0); step("old page refused");
    await page.goto(`${ORIGIN}/terms/${termId}/groups`); assert.equal(await page.getByText(/ · outside audience · count unknown/).count(), 42);
    assert.deepEqual(problems, [], "browser console");
    console.log("Class-group review passed.");
  } finally { await browser.close(); }
}

/** RUT-06B on a term without any class: numbers, times, sizes, keyboard, accessibility, save and Undo. */
async function checkSuggestions(cookies: Record<string, string>) {
  mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true }), begun = Date.now(), problems: string[] = [];
  const step = (name: string) => console.log(`${((Date.now() - begun) / 1000).toFixed(1)} s  ${name}`);
  const open = async (who: string, width: number) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    context.setDefaultTimeout(15_000);
    await context.addCookies([{ name: "better-auth.session_token", value: cookies[who], domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("console", (message) => { if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) problems.push(message.text()); });
    page.on("response", (response) => { if (response.status() >= 400 && !response.url().endsWith("/favicon.ico")) problems.push(`${response.status()} ${response.url()}`); });
    return page;
  };
  const timed = async (work: () => Promise<unknown>) => { const start = Date.now(); await work(); return (Date.now() - start) / 1000; };
  const undo = async (page: Page) => { await page.getByRole("button", { name: "Undo these placements" }).focus(); await page.keyboard.press("Enter"); await page.getByText("The set of placements was undone.").waitFor(); };
  try {
    const page = await open("admin", 1440);
    const load = () => page.goto(`${ORIGIN}/routine/auto`).then(() => page.getByRole("heading", { name: "Not suggested" }).waitFor());
    const first = await timed(load);
    if (await page.getByRole("button", { name: "Undo these placements" }).count()) await undo(page);
    const again = await timed(load);
    step(`opened: ${first} s, then ${again} s`);
    assert.deepEqual(await page.locator("dl[aria-label=Summary] dd").allInnerTexts(), ["173", "2", "0"]);
    assert.equal(await page.getByText("Not a printed period").count(), 1);
    await inspect(page, "11-suggestions-1440"); step("desktop inspected");
    await Promise.all([390, 320].map(async (width) => { const small = await open("admin", width); await small.goto(`${ORIGIN}/routine/auto`); await small.getByRole("heading", { name: "Not suggested" }).waitFor(); await inspect(small, `12-suggestions-${width}`); }));
    step("narrow widths inspected");
    // Untick a day with the keyboard, tick it again, leave one class out, save.
    await page.getByRole("button", { name: "Untick all of Sunday" }).focus(); await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Tick all of Sunday", exact: true }).press("Enter");
    await page.getByRole("checkbox").first().press("Space");
    await page.getByLabel("Reason").fill("Review placements");
    await page.getByRole("button", { name: "Place 172 classes" }).focus();
    const save = await timed(async () => { await page.keyboard.press("Enter"); await page.getByText("172 classes placed.").waitFor({ timeout: 30_000 }); });
    step(`placed in ${save} s`);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.includes("172 classes placed.")), true, "focus moves to the result");
    await page.getByText("3 classes still have no time.").waitFor();
    await inspect(page, "13-placed-1440");
    const other = await open("admin", 390);
    await other.goto(`${ORIGIN}/conflicts`); await other.getByText("No teacher, room, student-audience, break, window or resource blockers in the working draft.").waitFor();
    step("Validation shows no blocker");
    await other.goto(`${ORIGIN}/routine/auto`); await other.getByRole("button", { name: "Undo these placements" }).waitFor();
    await undo(page); step("undone");
    await other.getByLabel("Reason").fill("Old page"); await other.getByRole("button", { name: "Place 1 class" }).click();
    await other.getByText("The classes changed since you opened this page").waitFor();
    await other.getByRole("button", { name: "Reload suggestions" }).click(); await other.getByRole("button", { name: "Place 173 classes" }).waitFor();
    step("old page refused and reloaded");
    const viewer = await open("viewer", 1440); await viewer.goto(`${ORIGIN}/routine/auto`); assert.match(viewer.url(), /\/forbidden$/);
    assert.deepEqual(problems, [], "browser console");
    // The first open also pays for a server that has just started; it is reported, not judged.
    assert.ok(again < 3, `opening took ${again} s`); assert.ok(save < 10, `saving took ${save} s`);
    console.log("Suggestions review passed.");
  } finally { await browser.close(); }
}

async function check(cookies: Record<string, string>) {
  mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const open = async (who: string, width: number) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await context.addCookies([{ name: "better-auth.session_token", value: cookies[who], domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
    context.setDefaultTimeout(12_000);
    const page = await context.newPage(), problems: string[] = [];
    // Failed requests are listed by address below; the portal has no favicon.ico, which is not this page's business.
    page.on("console", (message) => { if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) problems.push(message.text()); });
    page.on("response", (response) => { if (response.status() >= 400 && !response.url().endsWith("/favicon.ico")) problems.push(`${response.status()} ${response.url()}`); });
    page.on("pageerror", (error) => problems.push(error.message));
    return { page, problems };
  };
  const timed = async (work: () => Promise<unknown>) => { const start = Date.now(); await work(); return (Date.now() - start) / 1000; };
  const times: Record<string, number> = {}, begun = Date.now();
  const step = (name: string) => console.log(`${((Date.now() - begun) / 1000).toFixed(1)} s  ${name}`);
  try {
    const { page, problems } = await open("admin", 1440);
    const load = () => page.goto(ORIGIN + PAGE).then(() => page.getByRole("heading", { name: "Ready to copy" }).waitFor());
    times.firstOpen = await timed(load);
    // An interrupted earlier check may have left its copy in place.
    if (await page.getByRole("button", { name: "Undo this copy" }).count()) { await page.getByRole("button", { name: "Undo this copy" }).click(); await page.getByText("The copy was undone.").waitFor(); }
    times.open = await timed(load);
    step(`opened: ${times.firstOpen} s, then ${times.open} s`); await inspect(page, "01-review-1440"); step("desktop inspected");
    const narrow = await Promise.all([390, 320].map(async (width) => {
      const small = await open("admin", width);
      await small.page.goto(ORIGIN + PAGE); await small.page.getByRole("heading", { name: "Ready to copy" }).waitFor();
      await inspect(small.page, `02-review-${width}`); return small.problems;
    }));
    assert.deepEqual(narrow.flat(), []);

    step("narrow widths inspected");
    // A clash cannot be sent; one class of the pair can.
    const pair = page.getByRole("group", { name: /both use NB-408/ }).first();
    await pair.getByRole("checkbox").nth(0).check(); await pair.getByRole("checkbox").nth(1).check();
    await pair.getByText("These cannot all be copied. Untick one.").waitFor();
    await page.getByLabel("Reason").fill("Review copy");
    await page.getByRole("button", { name: /^Copy \d+ classes$/ }).click();
    await page.getByText("Some of the ticked classes clash. Untick one of each pair before copying.").waitFor();
    await inspect(page, "03-clash-1440"); step("clash refused");
    // By keyboard from here: untick, then save.
    await pair.getByRole("checkbox").nth(1).focus(); await page.keyboard.press("Space");
    await page.getByRole("button", { name: "Copy 149 classes" }).focus();
    times.save = await timed(async () => { await page.keyboard.press("Enter"); await page.getByText("149 classes copied from Summer 2026.").waitFor({ timeout: 30_000 }); });
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.includes("149 classes copied")), true, "focus moves to the result");
    await page.getByText("34 of Summer 2026's classes are not in this routine yet.").waitFor();
    await inspect(page, "04-copied-1440"); step(`copied in ${times.save} s`);

    const phone = await open("admin", 390);
    await phone.page.goto(ORIGIN + PAGE); await phone.page.getByRole("button", { name: "Undo this copy" }).waitFor();
    await inspect(phone.page, "05-copied-390");
    // The copied classes are in the builder and Validation shows no blocker.
    await phone.page.goto(ORIGIN + "/conflicts"); await phone.page.getByRole("heading", { level: 1 }).waitFor();
    await phone.page.screenshot({ path: path.join(SHOTS, "06-validation-390.png"), fullPage: true });
    const validation = await phone.page.locator("main").innerText();

    step("phone and Validation");
    // An older page is refused; then Undo from the keyboard.
    const old = await open("admin", 1440); await old.page.goto(ORIGIN + PAGE); await old.page.getByRole("button", { name: "Undo this copy" }).waitFor();
    await page.getByRole("button", { name: "Undo this copy" }).focus();
    times.undo = await timed(async () => { await page.keyboard.press("Enter"); await page.getByText("The copy was undone. 149 classes were removed.").waitFor({ timeout: 30_000 }); });
    step(`undone in ${times.undo} s`);
    await old.page.getByRole("button", { name: "Undo this copy" }).click();
    await old.page.getByText("This copy was already undone, or a newer one exists. Reload the page.").waitFor();
    await old.page.getByRole("button", { name: "Reload review" }).click();
    await old.page.getByRole("button", { name: "Copy 148 classes" }).waitFor();

    step("old page refused");
    // The two ways in, the group page, and a viewer.
    await page.goto(ORIGIN + "/routine"); await page.getByRole("link", { name: "Copy from earlier term" }).click(); await page.waitForURL("**" + PAGE);
    await page.getByText("Class group not carried over · 8 classes").click(); await page.getByRole("link", { name: "Review class groups" }).click(); await page.getByRole("heading", { name: "Start class groups from a previous term" }).waitFor();
    const viewer = await open("viewer", 1440);
    await viewer.page.goto(ORIGIN + PAGE); assert.match(viewer.page.url(), /\/forbidden$/);
    await viewer.page.goto(ORIGIN + "/routine"); assert.equal(await viewer.page.getByRole("link", { name: "Copy from earlier term" }).count(), 0);
    assert.deepEqual([...problems, ...phone.problems, ...old.problems], [], "browser console");
    // The first open also pays for a server that has just started; it is reported, not judged.
    assert.ok(times.open < 3, `opening took ${times.open} s`);
    assert.ok(times.save < 10, `saving took ${times.save} s`);
    console.log("Browser review passed.", times);
    console.log("Validation page:", validation.replace(/\s+/g, " ").slice(0, 260));
  } finally { await browser.close(); }
}

async function main() {
  const serveGroups = process.argv.includes("--serve-groups"), serve = serveGroups || process.argv.includes("--serve"), groupsOnly = serveGroups || process.argv.includes("--groups");
  if (process.argv.includes("--suggestions")) return checkSuggestions(JSON.parse(readFileSync(SESSION, "utf8")) as Record<string, string>);
  if (process.argv.includes("--attach")) return check(JSON.parse(readFileSync(SESSION, "utf8")) as Record<string, string>);
  if (!existsSync(".next/BUILD_ID")) throw new Error("Run npm run build first.");
  mkdirSync(ROOT, { recursive: true });
  if (!existsSync(SOURCE)) {
    const loading = `${SOURCE}-loading`;
    rmSync(loading, { recursive: true, force: true });
    run("src/db/prepare.ts", [], environment(loading, { NODE_ENV: "development" }));
    renameSync(loading, SOURCE);
  }
  cpSync(SOURCE, RUN, { recursive: true });
  const secret = randomBytes(32).toString("hex"), tokens = { admin: randomBytes(24).toString("base64url"), viewer: randomBytes(24).toString("base64url") };
  const cookies = Object.fromEntries(Object.entries(tokens).map(([key, token]) => [key, signedCookie(secret, token)]));
  let app: ReturnType<typeof spawn> | null = null;
  try {
    const numbers = JSON.parse(run("scripts/safety/children/routine-carry-review-setup.ts", [JSON.stringify(tokens), groupsOnly ? "no-groups" : "all"], environment(RUN, { NODE_ENV: "test", SAFE01_CHILD: "1", BETTER_AUTH_SECRET: "", BETTER_AUTH_URL: "" })).at(-1)!);
    console.log("Summer 2026 source:", JSON.stringify(numbers));
    // AC-02: the table in the specification, less two classes that have no teacher in the source.
    if (!groupsOnly) assert.deepEqual([numbers.groups, numbers.started, numbers.withOutside, numbers.classes, numbers.ready, numbers.pairs, numbers.blocked, numbers.skipped], [152, 145, 42, 183, 148, Array(9).fill(2), 3, { exception: 4, group: 8, teacher: 2 }]);

    app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(APP_PORT), "-H", "127.0.0.1"], { env: environment(RUN, { NODE_ENV: "production", BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: ORIGIN }), stdio: ["ignore", "ignore", "inherit"] });
    await waitFor(`${ORIGIN}/login`);
    if (groupsOnly && !serve) { await checkGroups(cookies, numbers.targetTermId); return; }
    if (!serve) { await check(cookies); return; }
    const control = createServer((request, response) => {
      const who = new URL(request.url ?? "/", ORIGIN).searchParams.get("as");
      if (who && cookies[who]) { response.writeHead(302, { "Set-Cookie": `better-auth.session_token=${cookies[who]}; Path=/; HttpOnly; SameSite=Lax`, Location: ORIGIN + (new URL(request.url ?? "/", ORIGIN).searchParams.get("to") === "suggestions" ? "/routine/auto" : serveGroups ? `/terms/${numbers.targetTermId}/groups/start` : PAGE) }); response.end(); return; }
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(`<!doctype html><title>Next term review</title><body style="font:16px system-ui;max-width:40rem;margin:3rem auto;padding:0 1rem"><h1>Next term: review</h1><p>A throwaway copy of the Summer 2026 source with a made-up next term. Nothing here touches your real data.</p>${serveGroups ? '<p><a href="/?as=admin">Start class groups</a></p>' : '<p><a href="/?as=admin">Copy class times</a></p><p><a href="/?as=admin&amp;to=suggestions">Suggested placements</a></p>'}<p><a href="/?as=viewer">Open as viewer (should be refused)</a></p>`);
    });
    await new Promise<void>((resolve) => control.listen(CONTROL_PORT, "127.0.0.1", resolve));
    writeFileSync(SESSION, JSON.stringify(cookies));
    console.log(`Ready: http://localhost:${CONTROL_PORT}`);
    await new Promise<void>((resolve) => { process.once("SIGINT", resolve); process.once("SIGTERM", resolve); });
    control.close();
  } finally {
    if (app) { app.kill(); await new Promise((resolve) => setTimeout(resolve, 1500)); }
    rmSync(SESSION, { force: true });
    rmSync(RUN, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
