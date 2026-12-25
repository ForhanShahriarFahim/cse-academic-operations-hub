/**
 * DEP-01A: the compiled app on a disposable PostgreSQL database, as a host would run it (AC-05 to
 * AC-09). Uses the app account from the deployment runbook. Needs a current `npm run build`.
 *
 *   npx tsx scripts/review-deployment.ts      (SAFE01_PG_BIN as for test:safety; Edge; about a minute)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { postgresChildEnv } from "./safety/app-env";
import { postgresDatabase, withHandle, type SafetyHandle } from "./safety/database";
import { populateSummerFixture } from "./safety/fixture";
import { withDisposableCluster } from "./safety/pg-cluster";
import { REPO_ROOT } from "./safety/targets";
import { signedCookie } from "./ux-review";

const CAPTURES = path.join(REPO_ROOT, ".tmp", "dep-01a", "browser");
const AXE = path.join(REPO_ROOT, "node_modules/axe-core/axe.min.js");
const PASSWORD = "dep01aSyntheticOnly";
const MB = 1024 * 1024;

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = net.createServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => { const { port } = probe.address() as net.AddressInfo; probe.close(() => resolve(port)); });
});

/** A PNG the app accepts by content, padded to an exact size. Random, so no cache or compression can hide a fault. */
function paddedPng(size: number): Buffer {
  const bytes = randomBytes(size);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(bytes);
  bytes.writeUInt32BE(1200, 16);
  bytes.writeUInt32BE(848, 20);
  return bytes;
}
const paddedPdf = (size: number) => { const bytes = Buffer.alloc(size, 32); bytes.write("%PDF-1.7\n"); return bytes; };

async function main() {
  await withDisposableCluster(process.env.SAFE01_PG_BIN, async (cluster) => {
    const target = await cluster.createDatabase("safe01_dep01a_review");
    const database = postgresDatabase(target, async () => undefined);
    const token = randomBytes(24).toString("base64url"), secret = randomBytes(32).toString("hex");
    const stored = paddedPng(5 * MB);
    const owner: SafetyHandle = await database.open();
    const port = await freePort();
    const origin = `http://localhost:${port}`;
    let log = "";
    let app: ReturnType<typeof spawn> | undefined;
    try {
      await database.migrate(owner);
      const summer = await populateSummerFixture(owner.db);
      const block = readFileSync(path.join(REPO_ROOT, "docs/operations/DEPLOYMENT.md"), "utf8").replaceAll("\r\n", "\n").split("<!-- least-privilege -->")[1].match(/```sql\n([\s\S]+?)```/)![1];
      await owner.exec(block.replaceAll("CHOOSE_A_LONG_RANDOM_PASSWORD", PASSWORD).replaceAll("DATABASE_NAME", target.database));
      await owner.client.query("insert into auth_session(id, expires_at, token, user_id) values('dep01a', now() + interval '1 day', $1, 'synthetic-auth-user')", [token]);
      const [{ id: cse }] = (await owner.client.query<{ id: number }>("select id from departments where code = 'CSE'")).rows;
      await owner.client.query("insert into leave_types(department_id, name) values($1, 'Medical leave')", [cse]);
      const [{ id: background }] = (await owner.client.query<{ id: number }>(
        `insert into certificate_files(department_id, kind, label, file_name, content_type, byte_size, width_px, height_px, sha256, content, uploaded_by_user_id)
         values($1, 'background', 'Stored under the 5 MB limit', 'older.png', 'image/png', $2, 1200, 848, $3, $4, $5) returning id`,
        [cse, stored.length, createHash("sha256").update(stored).digest("hex"), stored, summer.adminUserId])).rows;

      const url = new URL(target.url);
      url.username = "portal_app";
      url.password = PASSWORD;
      app = spawn(process.execPath, [path.join(REPO_ROOT, "node_modules/next/dist/bin/next"), "start", "-p", String(port), "-H", "127.0.0.1"], {
        cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"],
        env: { ...postgresChildEnv({ ...target, url: url.href }), NODE_ENV: "production", BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: origin } as NodeJS.ProcessEnv,
      });
      app.stdout!.on("data", (chunk) => { log += chunk; });
      app.stderr!.on("data", (chunk) => { log += chunk; });
      const cookie = `better-auth.session_token=${signedCookie(secret, token)}`;
      const get = (route: string, headers: Record<string, string> = {}) => fetch(`${origin}${route}`, { headers, redirect: "manual" });
      const signedIn = (route: string) => get(route, { cookie });
      for (const deadline = Date.now() + 60_000; ;) {
        const answer = await get("/api/health").catch(() => null);
        if (answer?.status === 200) { assert.deepEqual(await answer.json(), { ok: true, status: "ready" }); break; }
        if (Date.now() > deadline) throw new Error(`The app did not become ready.\n${log.slice(-2000)}`);
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      console.log("AC-05: the compiled health check answers 200 ready with the least-privilege account");

      // AC-09: headers.
      const pages: [string, Response][] = [];
      for (const route of ["/public/routine", "/public/routine/official", "/login", "/set-password", "/api/health", "/no-such-page"]) pages.push([route, await get(route)]);
      for (const route of ["/", "/routine", "/certificates", "/attendance/roster/print", `/certificates/files/${background}`]) pages.push([route, await signedIn(route)]);
      for (const [route, response] of pages) {
        assert.equal(response.status, route === "/no-such-page" ? 404 : 200, route);
        assert.equal(response.headers.get("x-content-type-options"), "nosniff", route);
        assert.equal(response.headers.get("x-frame-options"), "DENY", route);
        assert.equal(response.headers.get("referrer-policy"), route === "/set-password" ? "no-referrer" : "strict-origin-when-cross-origin", route);
        assert.equal(response.headers.get("x-powered-by"), null, route);
        assert.equal(response.headers.get("x-robots-tag"), route === "/public/routine/official" ? "noindex" : null, `${route}: noindex only where contacts are listed (DEP-01C D-6)`);
        assert.equal(response.headers.get("strict-transport-security"), null, `${route}: not over http`);
      }
      assert.equal((await get("/login", { "x-forwarded-proto": "https" })).headers.get("strict-transport-security"), "max-age=31536000");
      const header = (route: string) => pages.find(([name]) => name === route)![1].headers.get("cache-control") ?? "";
      assert.match(header("/set-password"), /no-store/);
      assert.match(header("/attendance/roster/print"), /private.*no-store/);
      const file = pages.at(-1)![1];
      assert.match(file.headers.get("cache-control")!, /private, no-store/);
      assert.equal(file.headers.get("content-security-policy"), "default-src 'none'; sandbox");
      console.log(`AC-09: security headers on ${pages.length} public, sign-in, portal and file responses; HSTS only over HTTPS; private rules kept; no X-Powered-By`);

      // AC-08: a background stored under the earlier limit.
      assert.equal(file.headers.get("content-length"), null, "sent in parts");
      assert.ok(Buffer.from(await file.arrayBuffer()).equals(stored));
      assert.equal((await get(`/certificates/files/${background}`)).status, 401);
      console.log("AC-08: a stored 5 MB background arrives complete, in parts, and still needs sign-in");

      // AC-06: parallel requests on many routes, then every connection dropped at once.
      const routes = ["/public/routine", "/", "/routine", "/teachers", "/rooms", "/courses", "/certificates", "/leave/all", "/api/health"];
      let most = 0, sampling = true;
      const sampler = (async () => {
        while (sampling) {
          most = Math.max(most, Number((await owner.client.query<{ n: number }>("select count(*)::int as n from pg_stat_activity where usename = 'portal_app'")).rows[0].n));
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      })();
      const load = async () => {
        const answers = await Promise.all(Array.from({ length: 54 }, (_, index) => signedIn(routes[index % routes.length])));
        await Promise.all(answers.map((answer) => answer.arrayBuffer()));
        return answers.map((answer) => answer.status);
      };
      assert.ok((await load()).every((status) => status === 200));
      sampling = false;
      await sampler;
      assert.ok(most >= 2 && most <= 10, `${most} connections`);
      await owner.client.query("select pg_terminate_backend(pid) from pg_stat_activity where usename = 'portal_app'");
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.ok((await load()).every((status) => status === 200));
      assert.match(log, /A database connection was lost and will be replaced/);
      assert.doesNotMatch(log, /uncaught|unhandled/i);
      console.log(`AC-06: at most ${most} connections for 54 parallel requests over ${routes.length} routes; after all were dropped the next 54 succeed, with no uncaught exception`);

      await browserChecks({ origin, owner, cookieValue: signedCookie(secret, token) });
      assert.doesNotMatch(log, /uncaught|unhandled/i);
      // F-12: the browser checks above made queries fail, so the log has errors that could hold their values.
      assert.match(log, /Failed query: [\s\S]*params: \[\d+ hidden\]/);
      for (const value of [PASSWORD, secret, token]) assert.ok(!log.includes(value), "no password, secret or session token in the server log");
      console.log("The server log holds no database password, sign-in secret or session token, also after failed queries");
    } finally {
      if (app && app.exitCode === null) { const ended = new Promise((resolve) => app!.once("exit", resolve)); app.kill(); await ended; }
      await owner.close();
    }
  });
}

async function browserChecks({ origin, owner, cookieValue }: { origin: string; owner: SafetyHandle; cookieValue: string }) {
  mkdirSync(CAPTURES, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const context = await browser.newContext();
    await context.addCookies([{ name: "better-auth.session_token", value: cookieValue, url: origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    const settled = async (name: string) => {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${name} overflows at ${width}px`);
        await axe(page, `${name} at ${width}px`);
        await page.screenshot({ path: path.join(CAPTURES, `${name}-${width}.png`), fullPage: true });
      }
    };

    // AC-09: a public page and a sign-in page whose data cannot be read.
    for (const [name, route, table] of [["public", "/public/routine/official", "schedule_versions"], ["sign-in", "/login", "auth_session"]] as const) {
      await owner.exec(`alter table ${table} rename to ${table}_away`);
      let away = true;
      try {
        const response = await page.goto(`${origin}${route}`);
        assert.equal(response!.status(), 500, route);
        await page.getByRole("heading", { name: "This page could not be loaded" }).waitFor();
        assert.doesNotMatch(await page.locator("body").innerText(), new RegExp(table), "no internal detail");
        await settled(`error-${name}`);
        await owner.exec(`alter table ${table}_away rename to ${table}`);
        away = false;
        await page.getByRole("button", { name: "Try again" }).click();
        await page.getByRole("heading", { name: "This page could not be loaded" }).waitFor({ state: "detached" });
      } finally {
        if (away) await owner.exec(`alter table ${table}_away rename to ${table}`);
      }
    }
    console.log("AC-09: the error page appears for a public and a sign-in page at 1440 and 390 px, with no axe violations, overflow or internal detail; Try again recovers");

    // AC-08: files over the limits are explained in the form, before anything is sent.
    let posts = 0;
    page.on("request", (request) => { if (request.method() === "POST" && request.headers()["content-type"]?.startsWith("multipart/form-data")) posts++; });
    const png = (size: number) => ({ name: "artwork.png", mimeType: "image/png", buffer: paddedPng(size) });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${origin}/certificates/templates/new`);
    await page.getByLabel(/Template name/).fill("Synthetic template");
    await page.getByLabel(/Certificate background artwork \(PNG or JPEG, up to 4 MB\)/).setInputFiles(png(4 * MB + 1));
    await page.getByRole("button", { name: /Create Draft v1/ }).click();
    await page.getByRole("alert").filter({ hasText: "artwork.png is 4.0 MB. Backgrounds can be up to 4 MB." }).waitFor();
    assert.equal(posts, 0, "nothing sent");
    await settled("certificate-too-large");
    await page.getByLabel(/Certificate background artwork/).setInputFiles(png(4 * MB));
    await page.getByRole("button", { name: /Create Draft v1/ }).click();
    await page.getByRole("heading", { name: /Field designer/ }).waitFor();
    assert.equal(posts, 1);

    await page.goto(`${origin}/leave/apply`);
    const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: paddedPdf(2 * MB) });
    await page.locator("input[name=files]").setInputFiles([pdf("a.pdf"), pdf("b.pdf"), pdf("c.pdf")]);
    await page.getByRole("button", { name: /application$/ }).click();
    await page.getByText("These files are 6.0 MB together. Send up to 4 MB at a time and add the rest afterwards.").first().waitFor();
    assert.equal(posts, 1, "nothing sent");
    await settled("leave-too-large");
    console.log("AC-08: a background one byte over 4 MB and three 2 MB leave files are explained in the form with nothing sent; exactly 4 MB is accepted");
  } finally {
    await browser.close();
  }
}

async function axe(page: Page, label: string) {
  await page.addScriptTag({ path: AXE });
  const violations = await page.evaluate(async () => {
    const run = (window as unknown as { axe: { run(node: Document, options: object): Promise<{ violations: { id: string; nodes: { target: unknown }[] }[] }> } }).axe.run;
    return (await run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] })).violations.map(({ id, nodes }) => `${id}: ${JSON.stringify(nodes.map((node) => node.target))}`);
  });
  assert.deepEqual(violations, [], label);
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
