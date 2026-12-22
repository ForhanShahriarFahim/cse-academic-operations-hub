/**
 * BUG-UI-TEST-TARGET: `npm run test:ui` can only reach its own disposable databases and its own
 * server. Refusals, pinned variables and the Playwright config are checked without starting a
 * browser, a server or a database.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { UI_TEST_ORIGIN, UI_TEST_ROOT, UI_TEST_STATES, blockingServer, requestedState, uiTestEnvironment, uiTestTarget } from "../ui-test";
import { REVIEW_ORIGIN, REVIEW_ROOT, UnsafeReviewTarget, reviewEnvironment } from "../ux-review";
import { createOwnedRun, removeOwnedRun } from "./owned-run";
import { DEFAULT_PGLITE_DIR, REPO_ROOT, isWithin, overlaps } from "./targets";

const TSX_LOADER = pathToFileURL(path.join(REPO_ROOT, "node_modules/tsx/dist/loader.mjs")).href;
const PLAYWRIGHT_CLI = path.join(REPO_ROOT, "node_modules/@playwright/test/cli.js");
const PROBE = path.join(__dirname, "children/environment-probe.ts");

type Environment = Record<string, string | undefined>;

/** Names and times of the test folders, to show that a refusal touched nothing. */
const folderState = () => JSON.stringify(existsSync(UI_TEST_ROOT)
  ? readdirSync(UI_TEST_ROOT).sort().map((name) => [name, statSync(path.join(UI_TEST_ROOT, name)).mtimeMs])
  : null);

function child(args: string[], env: Environment, cwd = REPO_ROOT) {
  const result = spawnSync(process.execPath, args, { cwd, env: { ...process.env, ...env } as NodeJS.ProcessEnv, encoding: "utf8", timeout: 30_000 });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr };
}

export async function checkUiTestTarget(): Promise<string[]> {
  const clean: Environment = { DATABASE_URL: undefined, PGLITE_DATA_DIR: undefined };
  const refuses = (env: Environment, pattern: RegExp) =>
    assert.throws(() => uiTestTarget("unpublished", env), (error: unknown) => error instanceof UnsafeReviewTarget && pattern.test(error.message));

  // Targets: one folder per state, apart from the institutional and the ux:review databases.
  const targets = UI_TEST_STATES.map((state) => uiTestTarget(state, clean));
  assert.equal(new Set(targets).size, UI_TEST_STATES.length);
  for (const target of targets) {
    assert.ok(isWithin(target, UI_TEST_ROOT));
    assert.ok(!overlaps(target, DEFAULT_PGLITE_DIR));
    assert.ok(!overlaps(target, path.join(REVIEW_ROOT, "pglite")));
  }
  refuses({ ...clean, DATABASE_URL: "postgresql://user@db.example/app" }, /DATABASE_URL/);
  refuses({ ...clean, PGLITE_DATA_DIR: UI_TEST_ROOT }, /protected/);
  refuses({ ...clean, PGLITE_DATA_DIR: path.join(UI_TEST_ROOT, "unpublished") }, /protected/);

  // The launcher itself refuses before it removes or creates a folder.
  const before = folderState();
  for (const env of [
    { DATABASE_URL: "postgresql://user:password@db.invalid/app", PGLITE_DATA_DIR: "" },
    { DATABASE_URL: "", PGLITE_DATA_DIR: UI_TEST_ROOT },
  ]) {
    const launched = child(["--import", TSX_LOADER, path.join(REPO_ROOT, "scripts/ui-test.ts")], env);
    assert.equal(launched.status, 1, launched.output);
    assert.match(launched.output, /DATABASE_URL is set|protected PGlite location/);
    assert.doesNotMatch(launched.output, /password|Browser test databases/);
  }
  assert.equal(folderState(), before, "a refusal must not touch the test folders");

  const run = createOwnedRun("ui test target");
  try {
    // Hostile .env files cannot redirect the pinned target.
    for (const file of [".env", ".env.local", ".env.development.local"]) {
      writeFileSync(path.join(run.root, file), "DATABASE_URL=postgresql://u:p@wrong.invalid/app\nPGLITE_DATA_DIR=./wrong\nBETTER_AUTH_URL=http://wrong.invalid\n");
    }
    const pinned = uiTestEnvironment(targets[0], "synthetic-secret");
    assert.equal(pinned.BETTER_AUTH_URL, UI_TEST_ORIGIN);
    assert.equal(reviewEnvironment(targets[0], { secret: "synthetic-secret" }).BETTER_AUTH_URL, REVIEW_ORIGIN, "ux:review keeps its own address");
    for (const loader of ["--next", "--ours"]) {
      const probe = child(["--import", TSX_LOADER, PROBE, loader], { ...pinned, NODE_ENV: "development" }, run.root);
      assert.equal(probe.status, 0, probe.output);
      assert.equal((JSON.parse(probe.output.trim()) as { label: string }).label, targets[0]);
    }

    // Another server: a live `next dev` of this checkout, or anything on the test port.
    const lock = path.join(run.root, "lock");
    const listener = createServer();
    await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
    const { port } = listener.address() as { port: number };
    assert.equal(await blockingServer(lock, port), `http://localhost:${port}`);
    await new Promise((resolve) => listener.close(resolve));
    assert.equal(await blockingServer(lock, port), null);
    writeFileSync(lock, JSON.stringify({ pid: process.pid, appUrl: "http://localhost:3000" }));
    assert.equal(await blockingServer(lock, port), "http://localhost:3000");
    const ended = spawnSync(process.execPath, ["-e", ""]);
    writeFileSync(lock, JSON.stringify({ pid: ended.pid, appUrl: "http://localhost:3000" }));
    assert.equal(await blockingServer(lock, port), null, "a lock left by a stopped server does not block");
  } finally {
    removeOwnedRun(run);
  }

  // Playwright without the launcher. `--list` never starts a server, so a regression here cannot open one.
  assert.throws(() => requestedState({}), /npm run test:ui/);
  assert.throws(() => requestedState({ UI_TEST_STATE: "anything" }), /npm run test:ui/);
  const direct = child([PLAYWRIGHT_CLI, "test", "--list"], { UI_TEST_STATE: "" });
  assert.notEqual(direct.status, 0);
  assert.match(direct.output, /Run `npm run test:ui`/);
  const config = readFileSync(path.join(REPO_ROOT, "playwright.config.ts"), "utf8");
  assert.doesNotMatch(config, /npm run dev|localhost:3000|reuseExistingServer: true/);
  assert.match(config, /reuseExistingServer: false/);

  return [
    "Each publication state has its own folder in .tmp/ux-review/ui-test, apart from .data and the ux:review database",
    "DATABASE_URL and an overlapping PGLITE_DATA_DIR are refused before any folder is touched; .env files cannot redirect the target",
    "A running next dev of this checkout or a busy test port is reported; a lock left by a stopped server is not",
    "Playwright started without npm run test:ui stops before a server starts",
  ];
}
