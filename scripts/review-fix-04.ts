/**
 * FIX-04 compiled review:
 *  1. /batches/new and /batches/[id]/edit 2-column grid alignment (Stream/Batch label and
 *     Intake (optional)/Sort order) in clean and validation-error states.
 *  2. /terms/[id]/groups/start one-click Tick all / Untick all for "Students from other departments",
 *     hidden outside confirmation inputs, partial untick, independence from Ready, no tick-all on
 *     "No teacher yet", keyboard access, and saving all 145 groups.
 *  3. 1440 / 390 / 320 px horizontal overflow (0 px) and WCAG 2.1 A/AA axe checks (0 violations).
 *
 * Uses disposable synthetic PGlite under .tmp/fix-04; never touches .data/.
 * Build first (`CIRCLE_NODE_TOTAL=4 npm run build`).
 *
 *   npx tsx scripts/review-fix-04.ts --check
 *   npx tsx scripts/review-fix-04.ts --serve   (owner preview: http://localhost:3309)
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { asc } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { chromium, type Page } from "playwright";
import * as schema from "../src/db/schema";
import { overlapsDefaultPglite } from "../src/db/target";
import { signedCookie } from "./ux-review";

const APP_PORT = 3308, CONTROL_PORT = 3309, ORIGIN = `http://localhost:${APP_PORT}`;
const SOURCE = path.resolve(".tmp/rut-06a/source");
const ROOT = path.resolve(".tmp/fix-04");
const RUN = path.join(ROOT, `run-${process.pid}`);
const SHOTS = path.join(ROOT, "browser");
const TSX = path.resolve("node_modules/tsx/dist/cli.mjs");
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

function run(script: string, args: string[], env: NodeJS.ProcessEnv) {
  const result = spawnSync(process.execPath, [TSX, script, ...args], { env, encoding: "utf8", timeout: 180_000 });
  assert.equal(result.status, 0, `${script}\n${result.stdout.slice(-2000)}\n${result.stderr.slice(-4000)}`);
  return result.stdout.trim().split(/\r?\n/);
}

async function waitFor(url: string) {
  for (const deadline = Date.now() + 60_000; Date.now() < deadline;) {
    try { if ((await fetch(url)).ok) return; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function inspect(page: Page, label: string) {
  await page.evaluate(() => document.fonts.ready);
  const [scrollWidth, innerWidth] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  assert.ok(scrollWidth <= innerWidth, `${label}: horizontal overflow ${scrollWidth} > ${innerWidth}`);
  await page.addScriptTag({ content: readFileSync(requireFromRepo.resolve("axe-core/axe.min.js"), "utf8") });
  const violations = await page.evaluate(async () => {
    const { axe } = window as unknown as { axe: { run(c: Document, o: unknown): Promise<{ violations: Array<{ id: string; nodes: Array<{ target: unknown; failureSummary: string }> }> }> } };
    return (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } }))
      .violations.map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3) }));
  });
  assert.deepEqual(violations, [], `${label}: WCAG 2.1 A/AA violations`);
  await page.screenshot({ path: path.join(SHOTS, `${label}.png`), fullPage: true });
}

type FieldBox = { labelTop: number; controlTop: number; controlHeight: number };

async function measureIdentityRow(page: Page, labelText: string): Promise<FieldBox> {
  const control = page.getByLabel(labelText, { exact: true });
  const id = await control.getAttribute("id");
  assert.ok(id, `Control for "${labelText}" must have an id`);
  const label = page.locator(`label[for="${id}"]`);
  const [labelRect, controlRect] = await Promise.all([label.boundingBox(), control.boundingBox()]);
  assert.ok(labelRect && controlRect, `Bounding boxes missing for "${labelText}"`);
  return {
    labelTop: Math.round(labelRect.y * 10) / 10,
    controlTop: Math.round(controlRect.y * 10) / 10,
    controlHeight: Math.round(controlRect.height * 10) / 10,
  };
}

function assertAligned(context: string, leftName: string, left: FieldBox, rightName: string, right: FieldBox) {
  assert.ok(
    Math.abs(left.labelTop - right.labelTop) <= 1,
    `${context}: ${leftName} labelTop (${left.labelTop}) != ${rightName} labelTop (${right.labelTop})`,
  );
  assert.ok(
    Math.abs(left.controlTop - right.controlTop) <= 1,
    `${context}: ${leftName} controlTop (${left.controlTop}) != ${rightName} controlTop (${right.controlTop})`,
  );
  assert.ok(
    Math.abs(left.controlHeight - right.controlHeight) <= 1,
    `${context}: ${leftName} height (${left.controlHeight}) != ${rightName} height (${right.controlHeight})`,
  );
}

async function checkAlignment(page: Page, context: string) {
  const [stream, batchLabel, intake, sortOrder] = await Promise.all([
    measureIdentityRow(page, "Stream"),
    measureIdentityRow(page, "Batch label"),
    measureIdentityRow(page, "Intake (optional)"),
    measureIdentityRow(page, "Sort order"),
  ]);
  assertAligned(context, "Stream", stream, "Batch label", batchLabel);
  assertAligned(context, "Intake (optional)", intake, "Sort order", sortOrder);
  console.log(`  aligned (${context}): Stream/Label y=${stream.controlTop}/${batchLabel.controlTop}, Intake/SortOrder y=${intake.controlTop}/${sortOrder.controlTop}`);
}

async function checkAll(cookie: string, targetTermId: number, firstBatchId: number) {
  mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const problems: string[] = [];
  const open = async (width: number) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    context.setDefaultTimeout(20_000);
    await context.addCookies([{ name: "better-auth.session_token", value: cookie, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) problems.push(m.text()); });
    page.on("response", (r) => { if (r.status() >= 400 && !r.url().endsWith("/favicon.ico")) problems.push(`${r.status()} ${r.url()}`); });
    page.on("pageerror", (e) => problems.push(e.message));
    return page;
  };

  try {
    // 1. /batches/new: clean and validation-error alignment + 1440/390/320 overflow & axe
    const batchPage = await open(1440);
    await batchPage.goto(`${ORIGIN}/batches/new`);
    await batchPage.getByRole("heading", { name: "Add a batch" }).waitFor();
    await checkAlignment(batchPage, "/batches/new clean");
    await inspect(batchPage, "01-batches-new-1440");

    // Trigger validation errors on Batch label (blank) and Sort order (non-integer) while Stream & Intake remain valid
    await batchPage.getByLabel("Sort order", { exact: true }).fill("1.5");
    await batchPage.getByLabel("Reason", { exact: true }).fill("Check alignment with field errors");
    await batchPage.getByRole("button", { name: "Add batch" }).click();
    await batchPage.getByText("Enter a batch label of 1–40 characters without control characters.").waitFor();
    await batchPage.getByText("Enter a signed 32-bit whole number.").waitFor();
    await checkAlignment(batchPage, "/batches/new validation-error");
    await inspect(batchPage, "02-batches-new-errors-1440");

    for (const width of [390, 320]) {
      const small = await open(width);
      await small.goto(`${ORIGIN}/batches/new`);
      await small.getByRole("heading", { name: "Add a batch" }).waitFor();
      await inspect(small, `03-batches-new-${width}`);
    }

    // 2. /batches/[id]/edit: same BatchForm identity layout (clean + protected Stream validation error)
    const editPage = await open(1440);
    await editPage.goto(`${ORIGIN}/batches/${firstBatchId}/edit`);
    await editPage.getByRole("heading", { name: "Edit batch identity" }).waitFor();
    await checkAlignment(editPage, `/batches/${firstBatchId}/edit clean`);
    await inspect(editPage, "04-batches-edit-1440");

    const streamSelect = editPage.getByLabel("Stream", { exact: true });
    const currentStream = await streamSelect.inputValue();
    await streamSelect.selectOption(currentStream === "HSC" ? "DIPLOMA" : "HSC");
    await editPage.getByLabel("Reason", { exact: true }).fill("Verify protected stream error alignment");
    await editPage.getByRole("button", { name: "Save identity" }).click();
    await editPage.getByText("Academic or saved references protect this stream.").waitFor();
    assert.equal(await streamSelect.getAttribute("aria-invalid"), "true");
    const streamDescribedBy = await streamSelect.getAttribute("aria-describedby");
    assert.ok(streamDescribedBy?.includes("-error") && streamDescribedBy.includes("-hint"), `Unexpected Stream aria-describedby: ${streamDescribedBy}`);
    await checkAlignment(editPage, `/batches/${firstBatchId}/edit stream-error`);
    await inspect(editPage, "04b-batches-edit-stream-error-1440");

    // 3. /terms/[id]/groups/start: outside-department Tick all / Untick all (vacant groups stay individual)
    const startUrl = `${ORIGIN}/terms/${targetTermId}/groups/start`;
    const groupsPage = await open(1440);
    await groupsPage.goto(startUrl);
    await groupsPage.getByRole("heading", { name: /^Ready/ }).waitFor();

    const section = (name: RegExp) => groupsPage.locator("section").filter({ has: groupsPage.getByRole("heading", { name, level: 2 }) });
    const readySection = section(/^Ready/), outsideSection = section(/^Students from other departments/), vacantSection = section(/^No teacher yet/);
    const ticked = () => groupsPage.locator("input[name=group]:checked").count();
    const confirmed = () => groupsPage.locator("input[name=outside]").count();

    assert.equal(await readySection.getByRole("checkbox").count(), 101);
    assert.equal(await outsideSection.getByRole("checkbox").count(), 41);
    assert.equal(await vacantSection.getByRole("checkbox").count(), 3);
    assert.equal(await ticked(), 0);
    assert.equal(await vacantSection.getByRole("button", { name: /Tick all/ }).count(), 0, "No teacher yet must not have Tick all");
    assert.equal(await vacantSection.getByText("BUS-3101", { exact: true }).count(), 1, "Teacherless BUS-3101 must stay in No teacher yet");

    const outsideTickAll = outsideSection.getByRole("button", { name: "Tick all 41" });
    assert.equal(await outsideTickAll.getAttribute("aria-describedby"), "start-outside");
    await inspect(groupsPage, "05-groups-start-initial-1440");

    // Keyboard activate Tick all 41 -> 41 ticked & 41 hidden outside confirmations (BUS-3101 stays unticked)
    await outsideTickAll.focus();
    await groupsPage.keyboard.press("Enter");
    await groupsPage.getByText("41 groups ticked").waitFor();
    assert.deepEqual([await ticked(), await confirmed()], [41, 41]);
    await outsideSection.getByRole("button", { name: "Untick all 41" }).waitFor();
    await inspect(groupsPage, "06-groups-start-outside-ticked-1440");

    // Unticking one outside row flips button back to Tick all 41 and removes its hidden confirmation
    await outsideSection.getByRole("checkbox").first().press("Space");
    await groupsPage.getByText("40 groups ticked").waitFor();
    assert.deepEqual([await ticked(), await confirmed()], [40, 40]);
    await outsideSection.getByRole("button", { name: "Tick all 41" }).waitFor();

    // Tick all Ready + Tick all Outside, then Untick all Outside -> Ready stays ticked at 101
    await readySection.getByRole("button", { name: "Tick all 101" }).click();
    await outsideSection.getByRole("button", { name: "Tick all 41" }).click();
    assert.deepEqual([await ticked(), await confirmed()], [142, 41]);
    await outsideSection.getByRole("button", { name: "Untick all 41" }).click();
    assert.deepEqual([await ticked(), await confirmed()], [101, 0]);

    // Check narrow widths with outside Tick all active
    for (const width of [390, 320]) {
      const small = await open(width);
      await small.goto(startUrl);
      await small.getByRole("heading", { name: /^Students from other departments/ }).waitFor();
      await small.getByRole("button", { name: "Tick all 41" }).click();
      await small.getByText("41 groups ticked").waitFor();
      await inspect(small, `07-groups-start-outside-${width}`);
    }

    // Complete full 145-group start in 5 actions (Tick all 101 + Tick all 41 + 3 vacant including BUS-3101)
    await outsideSection.getByRole("button", { name: "Tick all 41" }).click();
    await vacantSection.getByRole("checkbox").nth(0).check();
    await vacantSection.getByRole("checkbox").nth(1).check();
    await vacantSection.getByRole("checkbox").nth(2).check();
    assert.deepEqual([await ticked(), await confirmed()], [145, 42]);
    await groupsPage.getByLabel("Reason").fill("FIX-04 synthetic verification");
    await groupsPage.getByRole("button", { name: "Start 145 groups" }).click();
    await groupsPage.getByText("Created 145 class groups.").waitFor();
    await groupsPage.goto(`${ORIGIN}/terms/${targetTermId}/groups`);
    assert.equal(await groupsPage.getByText(/ · outside audience · count unknown/).count(), 42);

    assert.deepEqual(problems, [], "browser console/network errors");
    console.log("FIX-04 compiled Edge review passed.");
  } finally {
    await browser.close();
  }
}

async function main() {
  const serve = process.argv.includes("--serve");
  if (!existsSync(".next/BUILD_ID")) throw new Error("Run `CIRCLE_NODE_TOTAL=4 npm run build` first.");
  mkdirSync(path.dirname(SOURCE), { recursive: true });
  if (!existsSync(SOURCE)) {
    const loading = `${SOURCE}-loading`;
    rmSync(loading, { recursive: true, force: true });
    run("src/db/prepare.ts", [], environment(loading, { NODE_ENV: "development" }));
    renameSync(loading, SOURCE);
  }
  mkdirSync(ROOT, { recursive: true });
  cpSync(SOURCE, RUN, { recursive: true });

  const secret = randomBytes(32).toString("hex");
  const tokens = { admin: randomBytes(24).toString("base64url"), viewer: randomBytes(24).toString("base64url") };
  const cookies = Object.fromEntries(Object.entries(tokens).map(([k, t]) => [k, signedCookie(secret, t)]));

  let app: ReturnType<typeof spawn> | null = null;
  try {
    const numbers = JSON.parse(
      run("scripts/safety/children/routine-carry-review-setup.ts", [JSON.stringify(tokens), "no-groups"],
        environment(RUN, { NODE_ENV: "test", SAFE01_CHILD: "1", BETTER_AUTH_SECRET: "", BETTER_AUTH_URL: "" })).at(-1)!,
    ) as { targetTermId: number };

    const client = new PGlite(RUN);
    const [firstBatch] = await drizzle(client, { schema }).select({ id: schema.batches.id }).from(schema.batches).orderBy(asc(schema.batches.id)).limit(1);
    await client.close();
    assert.ok(firstBatch, "Expected at least one batch in synthetic fixture");

    app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(APP_PORT), "-H", "127.0.0.1"], {
      env: environment(RUN, { NODE_ENV: "production", BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: ORIGIN }),
      stdio: ["ignore", "ignore", "inherit"],
    });
    await waitFor(`${ORIGIN}/api/health`);

    if (!serve) {
      await checkAll(cookies.admin, numbers.targetTermId, firstBatch.id);
      return;
    }

    const routes: Record<string, string> = {
      new: "/batches/new",
      edit: `/batches/${firstBatch.id}/edit`,
      groups: `/terms/${numbers.targetTermId}/groups/start`,
    };
    const control = createServer((req, res) => {
      const url = new URL(req.url ?? "/", `http://localhost:${CONTROL_PORT}`);
      const to = url.searchParams.get("to");
      if (to && routes[to]) {
        res.writeHead(302, {
          "Set-Cookie": `better-auth.session_token=${cookies.admin}; Path=/; HttpOnly; SameSite=Lax`,
          Location: ORIGIN + routes[to],
        });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="en"><title>FIX-04 owner review</title><body style="font:16px/1.6 system-ui;max-width:42rem;margin:3rem auto;padding:0 1rem"><h1>FIX-04 owner review</h1><p>Disposable synthetic copy under <code>.tmp/fix-04</code>. Never touches <code>.data/</code>.</p><ul><li><a href="/?to=new">Add a batch (<code>/batches/new</code>)</a> — check <b>Intake (optional)</b> aligned with <b>Sort order</b> and <b>Stream</b> aligned with <b>Batch label</b>.</li><li><a href="/?to=edit">Edit batch identity (<code>/batches/${firstBatch.id}/edit</code>)</a> — check the same 2-column alignment (including Stream validation error).</li><li><a href="/?to=groups">Start class groups (<code>/terms/${numbers.targetTermId}/groups/start</code>)</a> — check <b>Tick all 41</b> / <b>Untick all 41</b> on <b>Students from other departments</b> (teacherless BUS-3101 stays in <b>No teacher yet</b>).</li></ul></body></html>`);
    });
    await new Promise<void>((r) => control.listen(CONTROL_PORT, "127.0.0.1", r));
    console.log(`FIX-04 review ready: http://localhost:${CONTROL_PORT} (app ${ORIGIN})`);
    await new Promise<void>((r) => { process.once("SIGINT", r); process.once("SIGTERM", r); });
    control.close();
  } finally {
    if (app) { app.kill(); await new Promise((r) => setTimeout(r, 1500)); }
    rmSync(RUN, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

main().then(() => process.exit(0)).catch((err) => { console.error(err); process.exit(1); });
