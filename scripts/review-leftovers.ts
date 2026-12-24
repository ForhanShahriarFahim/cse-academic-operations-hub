/**
 * FIX-01 compiled review: the portal's own dialogs on the course and room forms, and the fonts of the certificate ZIP.
 * Uses made-up records on a throwaway copy of the Summer 2026 source under .tmp, never the institutional database.
 * The ZIP part needs the internet, because the portal loads its fonts from Google. Build first (npm run build).
 *
 *   npx tsx scripts/review-leftovers.ts --check   dialogs, keyboard, sizes, accessibility, ZIP fonts, blocked fonts
 *   npx tsx scripts/review-leftovers.ts --serve   stays up for the owner: http://localhost:3303
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { unzipSync } from "fflate";
import { chromium, type Browser, type Page } from "playwright";
import * as schema from "../src/db/schema";
import { overlapsDefaultPglite } from "../src/db/target";
import { signedCookie } from "./ux-review";

const PORT = 3302, CONTROL = 3303, ORIGIN = `http://localhost:${PORT}`;
// The loaded source is shared with the next-term reviews.
const SOURCE = path.resolve(".tmp/rut-06a/source"), ROOT = path.resolve(".tmp/fix-01"), RUN = path.join(ROOT, `run-${process.pid}`), SHOTS = path.join(ROOT, "browser");
const requireFromRepo = createRequire(import.meta.url);
const COURSE = "FIX-1000", ROOM = "FIX-101";
type Ids = { course: number; room: number; runs: { serif: number; sans: number; latin: number } };

function environment(directory: string, extra: Record<string, string>): NodeJS.ProcessEnv {
  if (overlapsDefaultPglite(directory)) throw new Error("Refused: the review only uses its own folder.");
  return { ...process.env, DATABASE_URL: "", VERCEL: "", npm_lifecycle_event: "", GOOGLE_CLIENT_ID: "synthetic-only", GOOGLE_CLIENT_SECRET: "synthetic-only", PGLITE_DATA_DIR: directory, ...extra } as NodeJS.ProcessEnv;
}

/** One unused course, one unused room, and three issued runs: Bangla serif, Bangla sans and Latin only. */
async function seed(token: string, artwork: Buffer): Promise<Ids> {
  const client = new PGlite(RUN), db = drizzle(client, { schema });
  try {
    const email = "fix01-review@example.invalid";
    await db.insert(schema.authUser).values({ id: "fix01-review", name: "Review Administrator", email, emailVerified: true });
    await db.insert(schema.authSession).values({ id: "fix01-review", token, userId: "fix01-review", expiresAt: new Date(Date.now() + 86_400_000 * 7) });
    const [user] = await db.insert(schema.portalUsers).values({ email, displayName: "Review Administrator", status: "active" }).returning();
    await db.insert(schema.roleAssignments).values({ userId: user.id, role: "system_administrator", departmentId: null, activeFrom: new Date("2026-01-01T00:00:00Z") });
    const [cse] = await db.select().from(schema.departments).where(eq(schema.departments.code, "CSE"));
    const [course] = await db.insert(schema.courses).values({ code: COURSE, title: "Synthetic unused course", credits: "3", courseType: "theory", semester: 4, owningDepartmentId: cse.id }).returning();
    const [room] = await db.insert(schema.rooms).values({ code: ROOM, building: "Synthetic", owningDepartmentId: cse.id }).returning();
    const [file] = await db.insert(schema.certificateFiles).values({ departmentId: cse.id, kind: "background", label: "Synthetic artwork", fileName: "synthetic.png", contentType: "image/png", byteSize: artwork.byteLength, widthPx: 1200, heightPx: 848, sha256: createHash("sha256").update(artwork).digest("hex"), content: artwork, uploadedByUserId: user.id }).returning();
    const run = async (prefix: string, fontFamily: string, heading: string, names: string[]) => {
      const field = (id: string, y: number, fontSizePt: number, extra: object) => ({ id, kind: "standard", key: "", label: id, text: "", sampleText: "", required: false, x: 12, y, width: 76, fontFamily, fontSizePt, fontWeight: 400, italic: false, uppercase: false, color: "#101d16", align: "center", lineHeight: 1.25, ...extra });
      const layout = { schemaVersion: 1, overlays: [], fields: [field("heading", 15, 24, { kind: "fixed", text: heading, fontWeight: 700 }), field("name", 36, 30, { key: "recipient_name", required: true }), field("reason", 54, 15, { key: "event_reason", fontWeight: 600 }), field("serial", 80, 10, { key: "serial_number" })] };
      const [template] = await db.insert(schema.certificateTemplates).values({ departmentId: cse.id, name: `Synthetic ${prefix}`, category: "participation", serialPrefix: prefix, createdByUserId: user.id }).returning();
      const [version] = await db.insert(schema.certificateTemplateVersions).values({ templateId: template.id, versionNumber: 1, status: "active", backgroundFileId: file.id, layout, createdByUserId: user.id, activatedByUserId: user.id, activatedAt: new Date() }).returning();
      const serials = names.map((_, index) => `${prefix}-2026-000${index + 1}`), issued = { departmentId: cse.id, templateId: template.id, templateVersionId: version.id, issueDate: "2026-12-24" };
      const [bulk] = await db.insert(schema.certificateBulkRuns).values({ ...issued, title: `Synthetic ${prefix}`, sourceKind: "csv", sourceLabel: "synthetic.csv", issuedCount: names.length, firstSerial: serials[0], lastSerial: serials.at(-1)!, reviewDigest: createHash("sha256").update(prefix).digest("hex"), createdByUserId: user.id }).returning();
      await db.insert(schema.issuedCertificates).values(names.map((name, index) => ({ ...issued, serialNumber: serials[index], recipientName: name, bulkRunId: bulk.id, issuedByUserId: user.id, fieldValues: { recipient_name: name, event_reason: heading, serial_number: serials[index], issue_date: "2026-12-24" } })));
      return bulk.id;
    };
    const bangla = ["মোঃ আব্দুল্লাহ আল মামুন চৌধুরী", "নুসরাত জাহান"];
    return { course: course.id, room: room.id, runs: {
      serif: await run("FIX-SERIF", "noto-serif-bn", "অংশগ্রহণ সনদপত্র · Certificate", bangla),
      sans: await run("FIX-SANS", "noto-sans-bn", "অংশগ্রহণ সনদপত্র · Certificate", bangla),
      latin: await run("FIX-LATIN", "source-serif", "Certificate of Participation", ["Synthetic Student"]),
    } };
  } finally { await client.close(); }
}

async function check(browser: Browser, cookie: string, ids: Ids) {
  rmSync(SHOTS, { recursive: true, force: true }); mkdirSync(SHOTS, { recursive: true });
  const begun = Date.now(), problems: string[] = [];
  const step = (name: string) => console.log(`${((Date.now() - begun) / 1000).toFixed(1)} s  ${name}`);
  const open = async (popups: string[], block?: RegExp) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    context.setDefaultTimeout(20_000);
    await context.addCookies([{ name: "better-auth.session_token", value: cookie, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
    if (block) await context.route(block, (route) => route.abort());
    const page = await context.newPage();
    // Any pop-up of the browser itself, its leave-page warning included, is recorded and must be expected.
    page.on("dialog", async (dialog) => { popups.push(dialog.type()); await dialog.accept(); });
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => { if (!block && message.type() === "error" && !message.text().startsWith("Failed to load resource")) problems.push(message.text()); });
    return page;
  };
  const dialog = (page: Page) => page.getByRole("dialog");
  const inspect = async (page: Page, label: string) => {
    await page.addScriptTag({ content: readFileSync(requireFromRepo.resolve("axe-core/axe.min.js"), "utf8") });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const [content, window] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      assert.ok(content <= window, `${label}: page is ${content} px wide in a ${window} px window`);
      const found = await page.evaluate(async () => {
        const { axe } = globalThis as unknown as { axe: { run(context: Document, options: unknown): Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown }> }> }> } };
        return (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } })).violations.map((item) => [item.id, item.nodes.slice(0, 3).map((node) => node.target)]);
      });
      assert.deepEqual(found, [], `${label} at ${width} px: accessibility`);
      await page.screenshot({ path: path.join(SHOTS, `${label}-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  /** The dialog is open with this title and text, its Cancel has the focus, and Esc closes it. */
  const asks = async (page: Page, title: string, body: string, label: string) => {
    await dialog(page).getByRole("heading", { name: title, exact: true }).waitFor();
    assert.ok(await dialog(page).getByText(body, { exact: true }).isVisible(), body);
    await page.waitForFunction(() => document.activeElement?.textContent === "Cancel" && !!document.activeElement.closest("dialog"));
    await inspect(page, label);
    await page.keyboard.press("Escape"); await dialog(page).waitFor({ state: "hidden" });
  };
  const answer = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true }).press("Enter");

  const form = async (kind: "course" | "room") => {
    const popups: string[] = [];
    const id = kind === "course" ? ids.course : ids.room, home = `/${kind}s/${id}`, code = kind === "course" ? COURSE : ROOM;
    const edit = `${ORIGIN}${home}/edit`, field = (page: Page) => page.getByLabel(kind === "course" ? "Title" : "Notes", { exact: true });
    const at = (page: Page, where: string) => page.waitForURL((url) => url.pathname === where);
    const save = async (page: Page, value: string) => {
      await field(page).fill(value);
      if (kind === "course") await page.getByLabel("Administrative reason (required)", { exact: true }).fill("Synthetic change");
      await page.getByRole("button", { name: "Save changes", exact: true }).click();
    };
    const page = await open(popups), other = await open(popups), cancel = page.getByRole("link", { name: "Cancel", exact: true }), again = page.getByRole("button", { name: "Reload latest", exact: true });

    await page.goto(edit, { waitUntil: "networkidle" }); await cancel.click(); await at(page, home);
    await page.goto(edit, { waitUntil: "networkidle" }); await field(page).fill("Typed and kept"); await cancel.press("Enter");
    await asks(page, "Leave without saving?", `Your changes to this ${kind} will be lost.`, `${kind}-leave`);
    assert.equal(await field(page).inputValue(), "Typed and kept"); assert.ok(page.url().endsWith("/edit"));
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Cancel", "focus returns to the link");
    await cancel.press("Enter"); await answer(page, "Leave without saving"); await at(page, home);

    await page.goto(edit, { waitUntil: "networkidle" }); await other.goto(edit, { waitUntil: "networkidle" });
    await save(other, `Saved by someone else, ${kind}`); await at(other, home);
    // The save is held on its way and then refused: a question opened meanwhile stays until it is answered.
    let release = () => {}; const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/edit*", async (route) => { if (route.request().method() === "POST") await held; await route.continue(); });
    await save(page, "Typed too late"); await cancel.click(); await dialog(page).getByRole("heading", { name: "Leave without saving?", exact: true }).waitFor();
    release(); await page.locator("button", { hasText: "Reload latest" }).waitFor({ state: "attached" });
    assert.ok(await dialog(page).isVisible(), "a refused save does not close the question"); await page.keyboard.press("Escape"); await dialog(page).waitFor({ state: "hidden" }); await page.unroute("**/edit*");
    await again.press("Enter");
    await asks(page, `Reload the latest ${kind}?`, "What you entered will be lost, and the saved version will be shown.", `${kind}-reload`);
    assert.equal(await field(page).inputValue(), "Typed too late");
    await again.press("Enter"); await answer(page, "Reload");
    await page.waitForFunction((value) => [...document.querySelectorAll("input, textarea")].some((item) => (item as HTMLInputElement).value === value), `Saved by someone else, ${kind}`);

    await page.goto(`${ORIGIN}${home}`, { waitUntil: "networkidle" });
    await other.goto(edit, { waitUntil: "networkidle" }); await save(other, `Saved again, ${kind}`); await at(other, home);
    const reason = page.getByLabel(kind === "course" ? "Reason (required)" : "Reason (required, 1–300 characters)", { exact: true });
    await reason.fill("Synthetic reason");
    if (kind === "course") { await page.getByLabel(`Type ${code} to confirm`).fill(code); await page.getByLabel("I reviewed this course").check(); }
    await page.getByRole("button", { name: `Deactivate ${kind}`, exact: true }).click(); await again.press("Enter");
    await asks(page, `Reload the latest ${kind}?`, `Your ${kind === "course" ? "confirmation" : "reason"} will be cleared.`, `${kind}-lifecycle`);
    assert.equal(await reason.inputValue(), "Synthetic reason");
    await again.press("Enter"); await answer(page, "Reload"); await again.waitFor({ state: "detached" }); assert.equal(await reason.inputValue(), "");
    assert.deepEqual(popups, [], `${kind}: the browser asks nothing itself`);

    // Closing the tab is the one question that only the browser can ask.
    await page.goto(edit, { waitUntil: "networkidle" }); await field(page).pressSequentially("x");
    await page.close({ runBeforeUnload: true }); for (const until = Date.now() + 5000; !popups.length && Date.now() < until;) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(popups.splice(0), ["beforeunload"], `${kind}: closing the tab still warns`);
    await other.context().close();
    step(`${kind}: three questions in the portal's dialog, kept or left by keyboard, each asked once`);
  };

  const zip = async (page: Page, runId: number, label?: string) => {
    if (!page.url().endsWith(`/${runId}`)) await page.goto(`${ORIGIN}/certificates/bulk/${runId}`, { waitUntil: "networkidle" });
    const waiting = page.waitForEvent("download"); await page.getByRole("button", { name: /^Download ZIP/ }).click();
    const files = unzipSync(new Uint8Array(readFileSync(await (await waiting).path())));
    const pdfs = Object.entries(files).filter(([name]) => name.endsWith(".pdf")).map(([, bytes]) => Buffer.from(bytes));
    if (label) writeFileSync(path.join(SHOTS, `${label}.jpg`), pdfs[0].subarray(pdfs[0].indexOf(Buffer.from([0xff, 0xd8, 0xff]))));
    return pdfs;
  };
  const refused = async (page: Page, runId: number, label: string) => {
    let downloads = 0; page.on("download", () => { downloads += 1; });
    await page.goto(`${ORIGIN}/certificates/bulk/${runId}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /^Download ZIP/ }).click();
    await page.getByText("A certificate font could not be loaded, so no ZIP was made. Check the internet connection, reload this page and try again.", { exact: true }).waitFor();
    assert.equal(downloads, 0, `${label}: no ZIP`); await page.screenshot({ path: path.join(SHOTS, `${label}.png`) });
  };
  const popups: string[] = [];
  const fontsOf = async (name: "serif" | "sans", runId: number) => {
    const page = await open(popups), fonts: string[] = []; page.on("requestfinished", (request) => { if (request.url().includes("fonts.gstatic.com")) fonts.push(request.url()); });
    await page.goto(`${ORIGIN}/certificates/bulk/${runId}`, { waitUntil: "networkidle" });
    assert.equal(fonts.some((url) => url.includes(`noto${name}bengali`)), false, "the Bangla font is not there before the download");
    const first = await zip(page, runId, `zip-${name}-first`), second = await zip(page, runId, `zip-${name}-second`);
    assert.ok(fonts.some((url) => url.includes(`noto${name}bengali`)), "the chosen Bangla font was fetched");
    assert.equal(first.length, 2); assert.ok(first.every((pdf, index) => pdf.equals(second[index])), `${name}: the first ZIP equals the second`);
    await page.context().close();
    step(`Bangla ${name}: the first ZIP with an empty font cache equals the second`);
  };
  const blocked = async () => {
    const noBangla = await open(popups, /fonts\.gstatic\.com.*bengali/), noStyles = await open(popups, /fonts\.googleapis\.com/);
    await refused(noBangla, ids.runs.serif, "blocked-bangla"); assert.equal((await zip(noBangla, ids.runs.latin)).length, 1, "a Latin-only template does not need the Bangla files");
    await refused(noStyles, ids.runs.latin, "blocked-stylesheet");
    step("without the font no ZIP is made, and the page says why; a Latin-only template still works");
  };
  // Separate records and browser contexts, so the parts can run side by side.
  await Promise.all([form("course"), form("room"), (async () => { await fontsOf("serif", ids.runs.serif); await fontsOf("sans", ids.runs.sans); await blocked(); })()]);
  assert.deepEqual(popups, []); assert.deepEqual(problems, [], "browser console");
  console.log("FIX-01 review passed.");
}

async function main() {
  if (!existsSync(".next/BUILD_ID") || !existsSync(".next/prerender-manifest.json")) throw new Error("Run npm run build first.");
  mkdirSync(ROOT, { recursive: true });
  if (!existsSync(SOURCE)) {
    const loading = `${SOURCE}-loading`; rmSync(loading, { recursive: true, force: true }); mkdirSync(path.dirname(SOURCE), { recursive: true });
    const made = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "src/db/prepare.ts"], { env: environment(loading, { NODE_ENV: "development" }), encoding: "utf8", timeout: 180_000 });
    assert.equal(made.status, 0, made.stderr.slice(-2000)); renameSync(loading, SOURCE);
  }
  cpSync(SOURCE, RUN, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  let app: ReturnType<typeof spawn> | null = null;
  try {
    const drawing = await browser.newPage({ viewport: { width: 1200, height: 848 } });
    await drawing.setContent('<body style="margin:0"><div style="box-sizing:border-box;height:848px;border:24px double #134228;background:#fffdf6"></div>');
    const artwork = await drawing.screenshot({ type: "png" }); await drawing.close();
    const token = randomBytes(24).toString("base64url"), secret = randomBytes(32).toString("hex"), cookie = signedCookie(secret, token), ids = await seed(token, artwork);
    app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT), "-H", "127.0.0.1"], { env: environment(RUN, { NODE_ENV: "production", BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: ORIGIN }), stdio: ["ignore", "ignore", "inherit"], windowsHide: true });
    for (const deadline = Date.now() + 60_000; ;) {
      try { if ((await fetch(`${ORIGIN}/login`)).status < 500) break; } catch { /* starting */ }
      if (app.exitCode !== null || Date.now() > deadline) throw new Error("The app did not start. Is the last npm run build complete?");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!process.argv.includes("--serve")) { await check(browser, cookie, ids); return; }
    const links: Record<string, [string, string]> = {
      "/course": [`/courses/${ids.course}/edit`, "Course form: change the title, then choose Cancel"], "/room": [`/rooms/${ids.room}/edit`, "Room form: change the notes, then choose Cancel"],
      "/serif": [`/certificates/bulk/${ids.runs.serif}`, "Certificates in Bangla serif: Download ZIP"], "/sans": [`/certificates/bulk/${ids.runs.sans}`, "Certificates in Bangla sans: Download ZIP"],
      "/problems": ["/conflicts", "Validation: the new messages"],
    };
    const control = createServer((request, response) => {
      const link = links[request.url ?? ""];
      if (link) { response.writeHead(302, { "Set-Cookie": `better-auth.session_token=${cookie}; Path=/; HttpOnly; SameSite=Lax`, Location: `${ORIGIN}${link[0]}` }); response.end(); return; }
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(`<!doctype html><title>FIX-01 review</title><body style="font:16px system-ui;max-width:40rem;margin:3rem auto;padding:0 1rem"><h1>Three small leftovers: review</h1><p>Made-up records on a throwaway copy. Nothing here reaches the real data.</p><ul>${Object.entries(links).map(([href, [, text]]) => `<li><a href="${href}">${text}</a>`).join("")}</ul><p>For “Reload latest”, open the same form in two tabs, save one, then save the other.</p>`);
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
