/**
 * DEP-01B1 AC-10: the compiled app on a database filled by `db:move`, with the runbook's app account.
 * Synthetic data and disposable databases only. Needs a current `npm run build`.
 *
 *   npx tsx scripts/review-move.ts      (SAFE01_PG_BIN as for test:safety; Edge; about two minutes)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { chromium } from "playwright";
import { postgresChildEnv } from "./safety/app-env";
import { MOVED_ACCOUNT } from "./safety/children/move-account";
import { openPostgres } from "./safety/database";
import { BANGLA, LARGEST_FILE } from "./safety/every-table";
import { withSetup } from "./safety/move.check";
import { REPO_ROOT } from "./safety/targets";
import { signedCookie } from "./ux-review";

const CAPTURES = path.join(REPO_ROOT, ".tmp", "dep-01b1", "browser");
const PASSWORD = "dep01b1SyntheticOnly";
const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = net.createServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => { const { port } = probe.address() as net.AddressInfo; probe.close(() => resolve(port)); });
});

async function main() {
  await withSetup(process.env.SAFE01_PG_BIN, async ({ create, move, superuser, token }) => {
    const target = await create("move_review");
    const moved = await move(target);
    assert.equal(moved.status, 0, moved.stderr);
    console.log(moved.stdout.trim().split(/\r?\n/).slice(-2).join("\n"));

    const runbook = readFileSync(path.join(REPO_ROOT, "docs/operations/DEPLOYMENT.md"), "utf8").replaceAll("\r\n", "\n");
    const statements = runbook.split("<!-- least-privilege -->")[1].match(/```sql\n([\s\S]+?)```/)![1];
    const owner = openPostgres(superuser(target));
    await owner.exec(statements.replaceAll("CHOOSE_A_LONG_RANDOM_PASSWORD", PASSWORD).replaceAll("DATABASE_NAME", target.database));
    const url = new URL(target.url);
    url.username = "portal_app";
    url.password = PASSWORD;

    const port = await freePort(), origin = `http://localhost:${port}`, secret = randomBytes(32).toString("hex");
    let log = "";
    const app = spawn(process.execPath, [path.join(REPO_ROOT, "node_modules/next/dist/bin/next"), "start", "-p", String(port), "-H", "127.0.0.1"], {
      cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"],
      env: { ...postgresChildEnv({ ...target, url: url.href }), NODE_ENV: "production", BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: origin } as NodeJS.ProcessEnv,
    });
    app.stdout!.on("data", (chunk) => { log += chunk; });
    app.stderr!.on("data", (chunk) => { log += chunk; });
    const browser = await chromium.launch({ channel: "msedge" });
    try {
      for (const deadline = Date.now() + 60_000; ; await new Promise((resolve) => setTimeout(resolve, 300))) {
        const answer = await fetch(`${origin}/api/health`).catch(() => null);
        if (answer?.status === 200) { assert.deepEqual(await answer.json(), { ok: true, status: "ready" }); break; }
        if (Date.now() > deadline) throw new Error(`The app did not become ready.\n${log.slice(-2000)}`);
      }
      const old = await fetch(`${origin}/students`, { headers: { cookie: `better-auth.session_token=${signedCookie(secret, token)}` }, redirect: "manual" });
      assert.ok(old.status >= 300 && old.status < 400, `a session from before the move gives ${old.status}`);

      mkdirSync(CAPTURES, { recursive: true });
      const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
      assert.equal((await page.goto(`${origin}/public/routine`))!.status(), 200);
      await page.screenshot({ path: path.join(CAPTURES, "public-routine.png") });
      await page.goto(`${origin}/login`);
      await page.waitForLoadState("networkidle");
      await page.locator("input[name=email]").fill(MOVED_ACCOUNT.email);
      await page.locator("input[name=password]").fill(MOVED_ACCOUNT.password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.waitForURL((address) => !address.pathname.startsWith("/login"), { timeout: 30_000 });
      const [roll] = (await owner.client.query<{ id: number; group: number; student: string }>(`select a.id, a.teaching_group_id as "group", s.full_name as student from attendance_sessions a
        join academic_terms t on t.id = a.term_id and t.status = 'active' join attendance_records r on r.session_id = a.id join students s on s.id = r.student_id order by a.id, s.id limit 1`)).rows;
      for (const [name, route, text] of [["attendance", `/attendance?group=${roll.group}&session=${roll.id}`, roll.student], ["students", "/students", BANGLA]] as const) {
        assert.equal((await page.goto(`${origin}${route}`))!.status(), 200, route);
        const shown = await page.getByText(text).first().waitFor({ state: "attached", timeout: 15_000 }).then(() => true, () => false);
        await page.screenshot({ path: path.join(CAPTURES, `${name}.png`), fullPage: true });
        assert.ok(shown, `${route} does not show the expected record; see ${name}.png`);
      }
      const [stored] = (await owner.client.query<{ id: number; sha256: string }>("select id, sha256 from certificate_files")).rows;
      const file = await page.request.get(`${origin}/certificates/files/${stored.id}`);
      const bytes = await file.body();
      assert.equal(bytes.length, LARGEST_FILE);
      assert.equal(createHash("sha256").update(bytes).digest("hex"), stored.sha256);
      assert.doesNotMatch(log, /uncaught|unhandled|Failed query/i);
      console.log("AC-10: with the least-privilege account the compiled app is ready, refuses the old session, signs in with the moved password, and opens the public routine, a roll-call, the students (Bangla name) and a 5 MB certificate file");
    } finally {
      await browser.close();
      if (app.exitCode === null) { const ended = new Promise((resolve) => app.once("exit", resolve)); app.kill(); await ended; }
      await owner.close();
    }
  }, { otherLevels: false });
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
