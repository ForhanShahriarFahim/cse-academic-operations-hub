/**
 * AUDIT-01: the reviewer agent's fast gate. It runs exactly the project's own
 * typecheck, lint and test:domain steps, but side by side: typecheck then lint in
 * one lane, the domain scripts three at a time in the other. Every step runs even
 * when one fails. No database is prepared or opened.
 *
 * Usage: npm run audit:checks          (all steps)
 *        npm run audit:checks domain   (one lane: "static" or "domain")
 *
 * The production build and test:safety are not here: both need the memory and the
 * disk to themselves (docs/operations/AUDIT_AGENT.md).
 */
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

const DOMAIN_WORKERS = 3;
const root = path.resolve(__dirname, "..");
const logs = path.join(root, ".tmp", "audit", "checks");

type Step = { name: string; args: string[] };
type Result = { name: string; ok: boolean; seconds: number };

const bin = (relative: string) => path.join(root, "node_modules", relative);
const tsx = bin("tsx/dist/cli.mjs");

function domainSteps(): Step[] {
  const { scripts } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
  return scripts["test:domain"].split("&&").map((command) => {
    const match = /^tsx (scripts\/([\w-]+)\.ts)$/.exec(command.trim());
    // A step this script cannot read must fail loudly, never be skipped.
    if (!match) throw new Error(`test:domain has a step this script does not understand: ${command.trim()}`);
    return { name: match[2], args: [tsx, match[1]] };
  });
}

function run(step: Step): Promise<Result> {
  const started = Date.now();
  return new Promise((resolve) => {
    const log = createWriteStream(path.join(logs, `${step.name}.log`));
    const child = spawn(process.execPath, step.args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    const finish = (ok: boolean) => {
      log.end();
      const seconds = Math.round((Date.now() - started) / 100) / 10;
      if (!ok) console.log(`FAIL  ${step.name} (${seconds}s) — see .tmp/audit/checks/${step.name}.log`);
      resolve({ name: step.name, ok, seconds });
    };
    child.once("error", (error) => { log.write(`${error.message}\n`); finish(false); });
    child.once("close", (code) => finish(code === 0));
  });
}

async function lane(queue: Step[], workers: number): Promise<Result[]> {
  const pending = [...queue];
  const results: Result[] = [];
  await Promise.all(Array.from({ length: workers }, async () => {
    for (let step = pending.shift(); step; step = pending.shift()) results.push(await run(step));
  }));
  return results;
}

async function main() {
  const only = process.argv[2];
  if (only && only !== "static" && only !== "domain") throw new Error(`Unknown lane "${only}". Use "static" or "domain".`);
  mkdirSync(logs, { recursive: true });
  const started = Date.now();
  const staticSteps: Step[] = [
    { name: "typecheck", args: [bin("typescript/bin/tsc"), "--noEmit"] },
    { name: "lint", args: [bin("eslint/bin/eslint.js"), "."] },
  ];
  const lanes: Promise<Result[]>[] = [];
  if (only !== "domain") lanes.push(lane(staticSteps, 1));
  if (only !== "static") lanes.push(lane(domainSteps(), DOMAIN_WORKERS));
  const results = (await Promise.all(lanes)).flat();
  const failed = results.filter((result) => !result.ok);
  for (const name of ["typecheck", "lint"]) {
    const result = results.find((item) => item.name === name);
    if (result) console.log(`${result.ok ? "pass" : "FAIL"}  ${name} (${result.seconds}s)`);
  }
  console.log(`${results.length - failed.length} of ${results.length} steps passed in ${Math.round((Date.now() - started) / 1000)}s`);
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
