/**
 * BUG-UI-TEST-TARGET: `npm run test:ui` runs the browser tests on its own disposable databases.
 *
 * Every run rebuilds two PGlite folders in .tmp/ux-review/ui-test from the source fixture: one with
 * nothing published, one with a published routine. Playwright then runs once per folder against its
 * own server on :3200. The institutional database, the `ux:review` database and servers that are
 * already running are never used. Playwright stops its server without letting it close the
 * database, which is safe only because the next run rebuilds these folders.
 *
 * Extra arguments go to Playwright, for example `-g "sign-in"`.
 */
import { spawn } from "node:child_process";
import { cpSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import path from "node:path";
import { REPO_ROOT } from "./safety/targets";
import { REVIEW_ROOT, UnsafeReviewTarget, resolveReviewTarget, reviewEnvironment } from "./ux-review";

export const UI_TEST_ROOT = path.join(REVIEW_ROOT, "ui-test");
export const UI_TEST_PORT = 3200;
export const UI_TEST_ORIGIN = `http://localhost:${UI_TEST_PORT}`;
export const UI_TEST_STATES = ["unpublished", "published"] as const;
export type UiTestState = (typeof UI_TEST_STATES)[number];

/**
 * Route types that `next dev` generates. Next.js can write them twice at once while it starts and
 * leave a file that does not parse, which then breaks `npm run typecheck` and `npm run build`.
 */
const GENERATED_TYPES = path.join(REPO_ROOT, ".next", "dev", "types");
const DEV_SERVER_LOCK = path.join(REPO_ROOT, ".next", "dev", "lock");
const TSX_CLI = path.join(REPO_ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const PLAYWRIGHT_CLI = path.join(REPO_ROOT, "node_modules", "@playwright", "test", "cli.js");

/** The state the launcher asked for. Playwright started any other way has none, and must not start a server. */
export function requestedState(env: Record<string, string | undefined> = process.env): UiTestState {
  const state = UI_TEST_STATES.find((item) => item === env.UI_TEST_STATE);
  if (!state) throw new Error("Run `npm run test:ui`. It prepares the disposable databases these browser tests need; no server was started.");
  return state;
}

/** The only database a state can use. It is derived, never passed in, so nothing can redirect it. */
export const uiTestTarget = (state: UiTestState, env: Record<string, string | undefined> = process.env) =>
  resolveReviewTarget(path.join(UI_TEST_ROOT, state), env);

export const uiTestEnvironment = (target: string, secret: string) => reviewEnvironment(target, { secret }, UI_TEST_ORIGIN);

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

const answers = (host: string, port: number) => new Promise<boolean>((resolve) => {
  const socket = connect({ host, port });
  const finish = (result: boolean) => { socket.destroy(); resolve(result); };
  socket.setTimeout(1_000, () => finish(false));
  socket.once("connect", () => finish(true));
  socket.once("error", () => finish(false));
});

/**
 * The address of a server that would get in the way: a `next dev` of this checkout (Next.js allows
 * one, and records it in its lock file) or anything on the test port.
 */
export async function blockingServer(lockFile = DEV_SERVER_LOCK, port = UI_TEST_PORT): Promise<string | null> {
  try {
    const { pid, appUrl } = JSON.parse(readFileSync(lockFile, "utf8")) as { pid?: number; appUrl?: string };
    if (pid && isRunning(pid)) return appUrl ?? `process ${pid}`;
  } catch {
    // No lock file, or one without server details: no dev server to report.
  }
  const taken = await Promise.all(["127.0.0.1", "::1"].map((host) => answers(host, port)));
  return taken.includes(true) ? `http://localhost:${port}` : null;
}

function run(args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: REPO_ROOT, env, stdio: "inherit" });
    child.once("error", (error) => { console.error(error.message); resolve(1); });
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

async function main(playwrightArgs: string[]): Promise<number> {
  // Every refusal comes before the first folder is removed.
  const targets = { unpublished: uiTestTarget("unpublished"), published: uiTestTarget("published") };
  const blocking = await blockingServer();
  if (blocking) {
    throw new UnsafeReviewTarget(`A server is already running at ${blocking}. Stop it with Ctrl+C in its own terminal, then run this again. Do not force-stop it: that can damage the database it has open. Nothing was changed.`);
  }

  // Only the database tools use this secret; the server gets its own in playwright.config.ts.
  const environment = (state: UiTestState) => uiTestEnvironment(targets[state], "ui-test-database-tools-only");
  for (const state of UI_TEST_STATES) rmSync(targets[state], { recursive: true, force: true });
  console.log(`Browser test databases: ${path.relative(REPO_ROOT, UI_TEST_ROOT)} (PGlite, disposable)`);
  if (await run([TSX_CLI, "src/db/prepare.ts"], environment("unpublished"))) throw new Error("Preparing the browser test database failed.");
  cpSync(targets.unpublished, targets.published, { recursive: true });

  // The published copy is a different folder, so it can be made ready while the first pass runs.
  const publishing = run([TSX_CLI, "src/db/review-publishable.ts"], environment("published"));
  const failed: UiTestState[] = [];
  for (const state of UI_TEST_STATES) {
    if (state === "published" && (await publishing)) throw new Error("Publishing the browser test routine failed; see the message above.");
    console.log(`\nBrowser tests: ${state} routine`);
    if (await run([PLAYWRIGHT_CLI, "test", ...playwrightArgs], { ...process.env, UI_TEST_STATE: state })) failed.push(state);
    // The server has stopped. Nothing needs these types, and the next dev server writes them again.
    rmSync(GENERATED_TYPES, { recursive: true, force: true });
  }
  if (failed.length) console.error(`\nBrowser tests failed for: ${failed.join(", ")} routine.`);
  else console.log("\nBrowser tests passed for an unpublished and a published routine.");
  return failed.length ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
