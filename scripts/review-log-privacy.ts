/**
 * BUG-LOG-PRIVACY AC-03: the compiled app with deliberate faults behind real pages and forms. None of
 * the synthetic private values may reach its log, and each fault must still be recognizable there.
 * Disposable databases only; needs a current `npm run build`.
 *
 *   npx tsx scripts/review-log-privacy.ts      (SAFE01_PG_BIN as for test:safety; Edge; about a minute)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { newLinkToken } from "../src/lib/auth/links";
import { appChildEnv, postgresChildEnv } from "./safety/app-env";
import { postgresDatabase, type SafetyHandle } from "./safety/database";
import { populateSummerFixture } from "./safety/fixture";
import { withDisposableCluster } from "./safety/pg-cluster";
import { createOwnedRun, migratePgliteDb, openOwnedPglite, removeOwnedRun } from "./safety/pglite";
import { REPO_ROOT } from "./safety/targets";
import { signedCookie } from "./ux-review";

const LOGS = path.join(REPO_ROOT, ".tmp", "bug-log-privacy");
const EMAIL = "canary.person@example.invalid", PASSWORD = "Canary-Password-91x", COOKIE = "better-auth.session_token";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = net.createServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => { const { port } = probe.address() as net.AddressInfo; probe.close(() => resolve(port)); });
});

async function start(env: Record<string, string | undefined>, name: string) {
  const port = await freePort(), origin = `http://localhost:${port}`, secret = randomBytes(32).toString("hex");
  let log = "", mark = 0;
  const app = spawn(process.execPath, [path.join(REPO_ROOT, "node_modules/next/dist/bin/next"), "start", "-p", String(port), "-H", "127.0.0.1"], {
    cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"], env: { ...env, NODE_ENV: "production", BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: origin } as NodeJS.ProcessEnv,
  });
  app.stdout!.on("data", (chunk) => { log += chunk; });
  app.stderr!.on("data", (chunk) => { log += chunk; });
  const stop = async () => {
    if (app.exitCode === null) { const ended = new Promise((resolve) => app.once("exit", resolve)); app.kill(); await ended; }
    mkdirSync(LOGS, { recursive: true });
    writeFileSync(path.join(LOGS, `${name}.log`), log);
  };
  try {
    for (const end = Date.now() + 60_000; !await fetch(`${origin}/public/routine`).then((answer) => answer.status < 500, () => false); await sleep(250)) {
      if (Date.now() > end) throw new Error(`${name} did not become ready.\n${log.slice(-2000)}`);
    }
  } catch (error) { await stop(); throw error; }
  return {
    origin, secret, stop,
    /** What was logged since the last call: it must name the fault and hold none of the values. */
    async check(step: string, expected: RegExp[], values: (string | RegExp)[]): Promise<string> {
      let part = "";
      for (const end = Date.now() + 10_000; ; await sleep(200)) {
        part = log.slice(mark);
        if (expected.every((pattern) => pattern.test(part)) || Date.now() > end) break;
      }
      await sleep(500);
      part = log.slice(mark);
      mark = log.length;
      for (const value of values) assert.ok(typeof value === "string" ? !part.includes(value) : !value.test(part), `${name}, ${step}: a private value is in the log\n${part.slice(0, 3000)}`);
      for (const pattern of expected) assert.match(part, pattern, `${name}, ${step}`);
      console.log(`AC-03, ${name}: ${step}: the log names the fault and holds none of the values`);
      return part;
    },
  };
}
type Server = Awaited<ReturnType<typeof start>>;

/** /login with a session cookie while auth_session is missing. The page's reference leads to the query and code. */
async function sessionFault(server: Server, browser: Browser, token: string) {
  const context = await browser.newContext();
  await context.addCookies([{ name: COOKIE, value: signedCookie(server.secret, token), url: server.origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  const response = await page.goto(`${server.origin}/login`);
  assert.equal(response!.status(), 500);
  assert.ok(!(await response!.text()).includes(token), "the page does not hold the session token");
  const reference = (await page.getByText("quote reference").locator(".font-mono").innerText()).trim();
  const part = await server.check("session lookup, table missing", [/Failed query: [\s\S]*auth_session/, /params: \[\d+ hidden\]/, /42P01/], [token]);
  assert.ok(part.includes(reference), `the reference ${reference} is in the log\n${part.slice(0, 4000)}`);
  console.log("  the error page's reference is in the same part of the log");
  await context.close();
}

async function signInFault(server: Server, browser: Browser, breakTable: () => Promise<void>) {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${server.origin}/login`);
  await page.waitForLoadState("networkidle");
  await breakTable();
  await page.locator("input[name=email]").fill(EMAIL);
  await page.locator("input[name=password]").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await server.check("sign-in form, table missing", [/Failed query: [\s\S]*portal_users/, /42P01/], [EMAIL, PASSWORD]);
  await page.context().close();
}

async function onPglite(browser: Browser) {
  const run = createOwnedRun("bug-log-privacy-review");
  try {
    const handle = await openOwnedPglite(run);
    await migratePgliteDb(handle.db as never);
    await populateSummerFixture(handle.db as never);
    await handle.client.exec("alter table auth_session rename to auth_session_away; alter table portal_users rename to portal_users_away;");
    await handle.close();
    const server = await start(appChildEnv(run), "PGlite");
    try {
      await sessionFault(server, browser, randomBytes(24).toString("base64url"));
      await signInFault(server, browser, async () => undefined);
    } finally { await server.stop(); }
  } finally { await sleep(500); removeOwnedRun(run); }
}

async function onPostgres(browser: Browser) {
  await withDisposableCluster(process.env.SAFE01_PG_BIN, async (cluster) => {
    const target = await cluster.createDatabase("safe01_log_privacy_review");
    const database = postgresDatabase(target, async () => undefined);
    const owner: SafetyHandle = await database.open();
    try {
      await database.migrate(owner);
      const summer = await populateSummerFixture(owner.db);
      const token = randomBytes(24).toString("base64url"), link = newLinkToken();
      await owner.client.query("insert into auth_session(id, expires_at, token, user_id) values('probe', now() + interval '1 day', $1, 'synthetic-auth-user')", [token]);
      await owner.client.query("insert into leave_types(department_id, name) values($1, 'Medical leave')", [summer.departmentIds.cse]);
      await owner.client.query("insert into account_links(user_id, purpose, token_hash, expires_at) values($1, 'setup', $2, now() + interval '1 day')", [summer.teacherUserId, createHash("sha256").update(link).digest("hex")]);
      await owner.exec("update portal_users set password_enabled = true");
      const refuse = (table: string) => owner.exec(`alter table ${table} add constraint probe_ck check (false) not valid`);
      const accept = (table: string) => owner.exec(`alter table ${table} drop constraint probe_ck`);
      const server = await start(postgresChildEnv(target), "PostgreSQL");
      try {
        await owner.exec("alter table auth_session rename to auth_session_away");
        await sessionFault(server, browser, token);
        await owner.exec("alter table auth_session_away rename to auth_session");
        await signInFault(server, browser, () => owner.exec("alter table portal_users rename to portal_users_away"));
        await owner.exec("alter table portal_users_away rename to portal_users");

        const context = await browser.newContext();
        await context.addCookies([{ name: COOKIE, value: signedCookie(server.secret, token), url: server.origin, httpOnly: true, sameSite: "Lax" }]);
        const page = await context.newPage();
        const apply = async (text?: string) => {
          await page.goto(`${server.origin}/leave/apply`);
          await page.waitForLoadState("networkidle");
          await page.getByLabel(/^Teacher/).selectOption({ index: 1 });
          await page.getByLabel(/^Leave type/).selectOption({ index: 1 });
          await page.getByLabel(/^First date/).fill("2026-07-06");
          await page.getByLabel(/^Last date/).fill("2026-07-06");
          await page.getByLabel(/^Reason/).fill("CANARYREASON surgery in Dhaka");
          if (text) await page.locator("input[name=files]").setInputFiles([{ name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n${text.repeat(2000)}`) }]);
          await page.getByRole("button", { name: /application$/ }).click();
          await page.getByText("The result could not be confirmed").first().waitFor({ timeout: 10_000 });
        };
        const refused = (table: string) => [new RegExp(`Failed query: insert into "${table}"`), /params: \[\d+ hidden\]/, /23514/, /probe_ck/];
        await refuse("leave_requests");
        await apply();
        await server.check("leave application refused", refused("leave_requests"), ["CANARYREASON", "surgery"]);
        await accept("leave_requests");
        await refuse("leave_attachments");
        await apply("CANARYFILE ");
        const file = "CANARYFILE", decimals = [...Buffer.from(file)].join(",");
        await server.check("leave attachment refused", refused("leave_attachments"), [file, decimals, Buffer.from(file).toString("hex"), Buffer.from(file).toString("hex").replace(/..(?=.)/g, "$& "), "CANARYREASON"]);

        await refuse("auth_account");
        const visitor = await (await browser.newContext()).newPage();
        await visitor.goto(`${server.origin}/set-password#t=${link}`);
        await visitor.locator("input[name=password]").fill(PASSWORD);
        await visitor.locator("input[name=confirm]").fill(PASSWORD);
        await visitor.getByRole("button", { name: /Save password/ }).click();
        await server.check("setting a password refused", refused("auth_account"), [/[0-9a-f]{32}:[0-9a-f]{16}/, PASSWORD, link]);

        const social = (callbackURL: string) => fetch(`${server.origin}/api/auth/sign-in/social`, { method: "POST", headers: { "content-type": "application/json", origin: server.origin }, body: JSON.stringify({ provider: "google", callbackURL }) });
        assert.equal((await social(`https://elsewhere.invalid/?email=${EMAIL}&x=CANARYURL`)).status, 403);
        await server.check("sign-in with a foreign address", [/Invalid callbackURL: https:\/\/elsewhere\.invalid\/\?\[hidden\]/], ["CANARYURL", EMAIL]);
      } finally { await server.stop(); }
    } finally { await owner.close(); }
  });
}

(async () => {
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const results = await Promise.allSettled([onPglite(browser), onPostgres(browser)]);
    const failed = results.filter((result) => result.status === "rejected");
    for (const result of failed) console.error(result.reason);
    if (failed.length) throw new Error(`${failed.length} of ${results.length} parts failed.`);
    console.log("All faults passed on both adapters. The logs are in .tmp/bug-log-privacy.");
  } finally { await browser.close(); }
})().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
