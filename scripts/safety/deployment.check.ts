/**
 * DEP-01A: the portal is safe to deploy. Build contents, deployment settings, and the rules for
 * production PostgreSQL. Everything runs on synthetic files, owned PGlite runs and one disposable
 * PostgreSQL cluster. A database that is "not on this computer" is imitated by a relay on ::1 that
 * is addressed as `localhost.`, a spelling the app does not accept as local.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { mayBeServed } from "../../src/db/build-files";
import { databaseTarget, isProductionPostgres } from "../../src/db/target";
import { inspectBuildFiles } from "../check-build-files";
import { inspectDeployment } from "../deploy-check";
import { appChildEnv, postgresChildEnv, type ChildInputs } from "./app-env";
import { withHandle, openPostgres, pgliteFactory, postgresDatabase } from "./database";
import { canonicalJson, fingerprintDatabase } from "./fingerprint";
import { populateSummerFixture } from "./fixture";
import { withDisposableCluster, type PgCluster } from "./pg-cluster";
import { createOwnedRun, removeOwnedRun } from "./pglite";
import { REPO_ROOT, type PostgresTarget } from "./targets";

const TSX_LOADER = pathToFileURL(path.join(REPO_ROOT, "node_modules/tsx/dist/loader.mjs")).href;
const at = (file: string) => path.join(REPO_ROOT, file);
const PREPARE = at("src/db/prepare.ts"), MIGRATE = at("src/db/migrate.ts"), LOAD = at("src/db/load-source.ts");
const BOOTSTRAP = at("scripts/bootstrap-admin.ts"), PROBE = at("scripts/safety/children/deployment-probe.ts");
const JOURNAL = path.join("drizzle", "meta", "_journal.json");
const ENTRIES = (JSON.parse(readFileSync(at(JOURNAL), "utf8")) as { entries: { tag: string; when: number }[] }).entries;
const NEWEST = ENTRIES.length;

type Environment = Record<string, string | undefined>;
interface Result { status: number | null; stdout: string; stderr: string }

/** Asynchronous, so that several commands can run at once. A synchronous child would also stall the relay below. */
function run(script: string, args: string[], env: Environment, options: { cwd?: string; preload?: string } = {}): Promise<Result> {
  const preload = options.preload ? ["--import", pathToFileURL(options.preload).href] : [];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", TSX_LOADER, ...preload, script, ...args], {
      cwd: options.cwd ?? REPO_ROOT, env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000,
    });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (status) => resolve({ status, stdout, stderr }));
  });
}
const lastJson = <T>(result: Result): T => {
  assert.equal(result.status, 0, result.stderr.slice(-3000));
  return JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1)!) as T;
};
const plainly = (result: Result, pattern: RegExp) => {
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, pattern);
  assert.doesNotMatch(result.stderr, /^\s+at /m, "no stack trace");
};

// ---------------------------------------------------------------------------
// Without PostgreSQL
// ---------------------------------------------------------------------------

/** AC-01: the list check passes a clean build, refuses planted files, and never passes for lack of lists. */
async function buildFiles(root: string, lines: string[]): Promise<void> {
  const write = (file: string, text = "x") => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  const list = (files: string[]) => write(".next/server/app/page.js.nft.json", JSON.stringify({ version: 1, files: files.map((file) => `../../../${file}`) }));
  const command = () => run(at("scripts/check-build-files.ts"), [], cleanEnv(), { cwd: root });
  plainly(await command(), /No build was found/);
  write(".next/BUILD_ID");
  plainly(await command(), /no file lists/);

  const served = ["node_modules/next/index.js", "package.json", "src/app/page.tsx", "drizzle/0000.sql", ".next/server/chunks/a.js"];
  served.forEach((file) => write(file));
  list(served);
  assert.deepEqual(inspectBuildFiles(root).refused, []);
  const clean = await command();
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /1 lists, 5 files/);

  // One from each D-2 folder, an environment file at any depth, and a file nobody thought of.
  const private_ = [".data/pglite-summer-2026/PG_VERSION", ".tmp/x", "output/a.png", "docs/b.md", "scripts/c.ts", "tests/d.ts", ".env.local", "src/.env", "students.xlsx"];
  for (const file of private_) {
    write(file);
    list([...served, file]);
    assert.deepEqual(inspectBuildFiles(root).refused, [file]);
  }
  list([...served, private_[0]]);
  const refused = await command();
  plainly(refused, /Build refused: it lists 1 file/);
  assert.match(refused.stderr, /\.data\/pglite-summer-2026/);
  assert.equal(mayBeServed("../outside.txt"), false);
  const build = (JSON.parse(readFileSync(at("package.json"), "utf8")) as { scripts: Record<string, string> }).scripts.build;
  assert.equal(build, "next build && tsx scripts/check-build-files.ts", "npm run build fails with the check");
  lines.push(`Build check: a clean list passes; each of ${private_.length} planted files (institutional database, .env at any depth, an unknown spreadsheet) fails the build command; a build without lists never passes`);
}

/** AC-10: every fault is named, no value is printed, and no database module is loaded. */
async function settings(root: string, tripwire: string, lines: string[]): Promise<void> {
  const valid: Environment = {
    DATABASE_URL: "postgresql://portal_app:planted-password@db.planted-host.net:5432/portal?sslmode=verify-full",
    BETTER_AUTH_URL: "https://portal.planted-origin.net", BETTER_AUTH_SECRET: "planted-S3cret-0123456789-abcdefghij",
    GOOGLE_CLIENT_ID: "planted-client", GOOGLE_CLIENT_SECRET: "planted-google-secret",
  };
  const problems = (change: Environment, node?: string) => inspectDeployment({ ...valid, ...change }, node).filter((finding) => !finding.ok).map((finding) => finding.setting);
  assert.deepEqual(problems({}), []);
  assert.deepEqual(problems({ GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" }), [], "Google is optional");
  const url = valid.DATABASE_URL!;
  const faults: [string, Environment, string?][] = [
    ["DATABASE_URL", { DATABASE_URL: "" }], ["DATABASE_URL", { DATABASE_URL: "not a url" }],
    ["DATABASE_URL", { DATABASE_URL: "postgresql://USER:PASSWORD@HOST:5432/DATABASE" }],
    ["DATABASE_URL", { DATABASE_URL: url.replace("db.planted-host.net", "127.0.0.1") }],
    ["DATABASE_URL", { DATABASE_URL: url.replace("?sslmode=verify-full", "") }],
    ["DATABASE_URL", { DATABASE_URL: url.replace("verify-full", "disable") }],
    ["DATABASE_URL", { DATABASE_URL: url.replace("verify-full", "no-verify") }],
    ["DATABASE_URL", { DATABASE_URL: `${url}&uselibpqcompat=true` }],
    ["DATABASE_URL", { DATABASE_URL: `${url}&host=elsewhere.net` }],
    ["DATABASE_URL", { DATABASE_URL: url.replace(":planted-password", "") }],
    ["BETTER_AUTH_URL", { BETTER_AUTH_URL: "" }], ["BETTER_AUTH_URL", { BETTER_AUTH_URL: "http://portal.planted-origin.net" }],
    ["BETTER_AUTH_URL", { BETTER_AUTH_URL: "https://localhost" }], ["BETTER_AUTH_URL", { BETTER_AUTH_URL: "https://portal.planted-origin.net/login" }],
    ["BETTER_AUTH_SECRET", { BETTER_AUTH_SECRET: "" }], ["BETTER_AUTH_SECRET", { BETTER_AUTH_SECRET: "planted-short" }],
    ["BETTER_AUTH_SECRET", { BETTER_AUTH_SECRET: "a".repeat(40) }],
    ["BETTER_AUTH_SECRET", { BETTER_AUTH_SECRET: "replace-with-a-random-secret-at-least-32-characters" }],
    ["Google sign-in", { GOOGLE_CLIENT_SECRET: "" }], ["Node.js", {}, "v18.20.0"],
  ];
  for (const [setting, change, node] of faults) assert.deepEqual(problems(change, node), [setting], JSON.stringify(Object.keys(change)));

  const cwd = path.join(root, "settings");
  mkdirSync(cwd);
  const good = await run(at("scripts/deploy-check.ts"), [], cleanEnv(valid), { cwd, preload: tripwire });
  assert.equal(good.status, 0, good.stdout + good.stderr);
  const bad = await run(at("scripts/deploy-check.ts"), [], cleanEnv({ ...valid, DATABASE_URL: url.replace("verify-full", "disable"), BETTER_AUTH_SECRET: "planted-short", BETTER_AUTH_URL: "http://portal.planted-origin.net" }), { cwd, preload: tripwire });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /3 problem\(s\)/);
  for (const result of [good, bad]) assert.doesNotMatch(result.stdout + result.stderr, /planted|TRIPWIRE/, "no value printed and no database module loaded");
  lines.push(`deploy:check: a complete set passes; ${faults.length} single faults are each named; no value is printed and no database module is loaded`);
}

/** AC-03/AC-04 before any connection: what counts as production, and refusals that open nothing. */
async function targets(root: string, tripwire: string, lines: string[]): Promise<void> {
  const production = (url: string, mode: string) => isProductionPostgres(databaseTarget({ DATABASE_URL: url, NODE_ENV: mode } as NodeJS.ProcessEnv), { NODE_ENV: mode } as NodeJS.ProcessEnv);
  for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
    assert.equal(production(`postgresql://u:p@${host}/app`, "development"), false, host);
    assert.equal(production(`postgresql://u:p@${host}/app`, "production"), true, host);
  }
  for (const host of ["db.example.net", "10.0.0.5", "localhost.", "localhost.example.net", "127.0.0.1.example.net"]) {
    for (const mode of ["development", "production", "test"]) assert.equal(production(`postgresql://u:p@${host}/app`, mode), true, host);
  }
  assert.equal(isProductionPostgres(databaseTarget({ PGLITE_DATA_DIR: "memory://", NODE_ENV: "production" } as NodeJS.ProcessEnv), { NODE_ENV: "production" } as NodeJS.ProcessEnv), false);
  for (const parameter of ["host=db.example.net", "hostaddr=10.0.0.5", "port=6000"]) {
    assert.throws(() => databaseTarget({ DATABASE_URL: `postgresql://u:p@localhost/app?${parameter}` } as unknown as NodeJS.ProcessEnv), /not as parameters/);
  }

  const cwd = path.join(root, "targets");
  mkdirSync(cwd);
  const remote = cleanEnv({ DATABASE_URL: "postgresql://user:planted-password@db.remote.invalid/portal" });
  for (const [script, message] of [[MIGRATE, /Refused: this is a production PostgreSQL database\. Nothing was changed\./], [LOAD, /^Nothing was changed\./]] as const) {
    for (const args of [[], ["--confirm"], ["--confirm", "db.remote.invalid"], ["--confirm", "db.remote.invalid:5432/other"]]) {
      const refused = await run(script, args, remote, { cwd, preload: tripwire });
      plainly(refused, args.length === 2 ? /Refused: --confirm does not match the target above\. Nothing was changed\./ : message);
      assert.match(refused.stderr, /'--' --confirm "db\.remote\.invalid:5432\/portal"/);
      assert.doesNotMatch(refused.stdout + refused.stderr, /TRIPWIRE|planted/);
    }
  }
  plainly(await run(LOAD, ["--confirm", "memory://"], cleanEnv({ PGLITE_DATA_DIR: "memory://" }), { cwd, preload: tripwire }), /only for PostgreSQL/);
  const armed = await run(MIGRATE, ["--confirm", "db.remote.invalid:5432/portal"], remote, { cwd, preload: tripwire });
  assert.match(armed.stderr, /DEP01A_TRIPWIRE/, "the exact target passes the guard and hits the armed tripwire");
  lines.push("Targets: PostgreSQL elsewhere is production in every mode, on this computer only in production mode; an address hidden in parameters is refused; db:migrate and db:load-source without the exact target refuse before any database module loads");
}

function cleanEnv(extra: Environment = {}): Environment {
  const env: Environment = {};
  for (const key of ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "COMSPEC", "TEMP", "TMP", "HOME", "USERPROFILE", "PATHEXT"]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return { ...env, DATABASE_URL: "", PGLITE_DATA_DIR: "", VERCEL: "", ...extra };
}

function writeTripwire(root: string): string {
  const driver = String.raw`/[\\/]src[\\/]db[\\/]index\.ts|node_modules[\\/](?:pg|@electric-sql[\\/]pglite)[\\/]/`;
  writeFileSync(path.join(root, "tripwire-hooks.mjs"), `export async function load(url, context, nextLoad) {
  if (${driver}.test(url)) throw new Error('DEP01A_TRIPWIRE');
  return nextLoad(url, context);
}\n`);
  const file = path.join(root, "tripwire.mjs");
  writeFileSync(file, `import Module, { register } from 'node:module';
register('./tripwire-hooks.mjs', import.meta.url);
const original = Module._load;
Module._load = function(request, parent, ...rest) {
  if (${driver}.test(String(Module._resolveFilename(request, parent)))) throw new Error('DEP01A_TRIPWIRE');
  return original.call(this, request, parent, ...rest);
};\n`);
  return file;
}

const probeHealth = async (env: Environment) => lastJson<{ code: number; body: { ok: boolean; status: string }; cache: string }>(await run(PROBE, ["health"], env));
const healthIs = (actual: Awaited<ReturnType<typeof probeHealth>>, status: string) =>
  assert.deepEqual(actual, { code: status === "ready" ? 200 : 503, body: { ok: status === "ready", status }, cache: "no-store" });

export async function checkDeployment(): Promise<string[]> {
  const lines: string[] = [];
  const owned = createOwnedRun("dep01a files");
  try {
    const tripwire = writeTripwire(owned.root);
    const project = path.join(owned.root, "project");
    mkdirSync(project);
    await Promise.all([buildFiles(project, lines), settings(owned.root, tripwire, lines), targets(owned.root, tripwire, lines)]);
  } finally {
    removeOwnedRun(owned);
  }
  // AC-05 on PGlite: an empty store is behind, a migrated one is ready.
  const store = createOwnedRun("dep01a health");
  try { healthIs(await probeHealth(appChildEnv(store)), "behind"); } finally { removeOwnedRun(store); }
  const database = await pgliteFactory("dep01a health ready");
  try {
    await withHandle(database, (handle) => database.migrate(handle));
    const ready = await database.runChild(PROBE, ["health"]);
    assert.equal(ready.status, 0, ready.stderr);
    healthIs(ready.report as never, "ready");
  } finally {
    await database.dispose();
  }
  lines.push("Health (PGlite): empty is 503 behind; migrated is 200 ready");
  return lines;
}

// ---------------------------------------------------------------------------
// PostgreSQL
// ---------------------------------------------------------------------------

/** A project root whose migrations stop one short, for commands run from an older or newer checkout. */
function shorterCheckout(root: string): string {
  const cwd = path.join(root, "one-behind");
  cpSync(at("drizzle"), path.join(cwd, "drizzle"), { recursive: true });
  const journal = JSON.parse(readFileSync(path.join(cwd, JOURNAL), "utf8")) as { entries: unknown[] };
  journal.entries.pop();
  writeFileSync(path.join(cwd, JOURNAL), JSON.stringify(journal));
  return cwd;
}

async function withRelay<T>(port: number, work: (port: number) => Promise<T>): Promise<T> {
  const sockets = new Set<net.Socket>();
  const relay = net.createServer((client) => {
    const server = net.connect(port, "127.0.0.1");
    for (const socket of [client, server]) { sockets.add(socket); socket.on("error", () => {}); }
    client.pipe(server).pipe(client);
  });
  await new Promise<void>((resolve, reject) => { relay.once("error", reject); relay.listen(0, "::1", resolve); });
  try {
    return await work((relay.address() as net.AddressInfo).port);
  } finally {
    sockets.forEach((socket) => socket.destroy());
    await new Promise((resolve) => relay.close(resolve));
  }
}

async function query<T extends Record<string, unknown>>(target: PostgresTarget, text: string): Promise<T[]> {
  const handle = openPostgres(target);
  try { return (await handle.client.query<T>(text)).rows; } finally { await handle.close(); }
}
const fingerprint = async (target: PostgresTarget) => {
  const handle = openPostgres(target);
  try { return canonicalJson(await fingerprintDatabase(handle.client)); } finally { await handle.close(); }
};
/** As an operator's terminal: the sign-in settings are absent, not empty (the library refuses an empty secret in production mode). */
const production = (target: PostgresTarget): Environment => ({ ...postgresChildEnv(target), NODE_ENV: "production", BETTER_AUTH_SECRET: undefined, BETTER_AUTH_URL: undefined });
const label = (target: PostgresTarget) => `${target.host}:${target.port}/${target.database}`;
const operator = { PORTAL_BOOTSTRAP_ADMIN_EMAIL: "admin@example.invalid", BETTER_AUTH_URL: "http://dep01a.safe01.invalid" };
const automatic = (env: Environment): [string, string, Environment][] => [
  ["db:prepare", PREPARE, env],
  ["prestart", PREPARE, { ...env, NODE_ENV: "production", npm_lifecycle_event: "prestart" }],
  ["auth:bootstrap", BOOTSTRAP, { ...env, ...operator }],
];

/** AC-03, AC-04: an empty production database, from nothing to loaded, one deliberate step at a time. */
async function emptyDatabase(cluster: PgCluster, lines: string[]): Promise<void> {
  const target = await cluster.createDatabase("safe01_dep_empty");
  const nothing = await fingerprint(target);
  await Promise.all(automatic(production(target)).map(async ([, script, env]) =>
    plainly(await run(script, [], env), /Refused: this production PostgreSQL database needs migrations[\s\S]*the database is empty[\s\S]*Nothing was changed/)));

  // The same database reached as one on another computer, in development mode.
  await withRelay(cluster.port, async (port) => {
    const url = new URL(target.url);
    url.hostname = "localhost.";
    url.port = String(port);
    const remote = { ...postgresChildEnv(target), DATABASE_URL: url.href, NODE_ENV: "development" };
    for (const [, script, env] of automatic(remote)) {
      const refused = await run(script, [], env);
      plainly(refused, /Refused: this production PostgreSQL database needs migrations/);
      assert.ok(refused.stdout.includes(`Target: localhost.:${port}/${target.database}`), refused.stdout);
    }
    assert.equal(await fingerprint(target), nothing, "refusals wrote nothing, not even a journal");

    // AC-04: three operators at once.
    const together = await Promise.all([1, 2, 3].map(() => run(MIGRATE, ["--confirm", label(target)], production(target))));
    for (const result of together) assert.equal(result.status, 0, result.stderr.slice(-2000));
    assert.deepEqual(await query(target, "select count(*)::int as applied, count(distinct created_at)::int as distinct from drizzle.__drizzle_migrations"), [{ applied: NEWEST, distinct: NEWEST }]);

    const migrated = await fingerprint(target);
    for (const env of [production(target), { ...production(target), npm_lifecycle_event: "prestart" }, remote]) {
      plainly(await run(PREPARE, [], env), /Stopped: this production PostgreSQL database has no academic terms[\s\S]*Nothing was loaded[\s\S]*npm run db:load-source '--' --confirm "/);
    }
    assert.equal(await fingerprint(target), migrated, "no development data");
  });

  // One record of any kind is enough to refuse the load.
  await query(target, "insert into rooms (code, building, room_type) values ('KEEP', 'B', 'classroom')");
  plainly(await run(LOAD, ["--confirm", label(target)], production(target)), /Refused: rooms already has records/);
  await query(target, "delete from rooms");
  const loaded = await run(LOAD, ["--confirm", label(target)], production(target));
  assert.equal(loaded.status, 0, loaded.stderr.slice(-2000));
  assert.deepEqual(await query(target, "select count(*)::int as terms from academic_terms"), [{ terms: 1 }]);
  assert.deepEqual(await query(target, "select detail->>'command' as command from audit_events where action = 'database.reset'"), [{ command: "db:load-source" }]);
  const full = await fingerprint(target);
  plainly(await run(LOAD, ["--confirm", label(target)], production(target)), /already has records/);
  const ready = await run(PREPARE, [], production(target));
  assert.equal(ready.status, 0, ready.stderr);
  assert.match(ready.stdout, /Database ready \(postgresql\); existing academic data preserved\./);
  assert.equal(await fingerprint(target), full, "preparing a ready database writes nothing");
  await cluster.dropDatabase(target);
  lines.push(`Empty production PostgreSQL: db:prepare, prestart and auth:bootstrap refuse and write nothing, in production mode and for another computer in development mode; three db:migrate runs at once all succeed with ${NEWEST} migrations applied once`);
  lines.push("Development data: never loaded by preparation; db:load-source needs the exact target and an empty database, is audited under its own name, and never replaces records");
}

/** AC-04, AC-05: one migration behind, ahead and unreachable. */
async function levels(cluster: PgCluster, lines: string[]): Promise<void> {
  const target = await cluster.createDatabase("safe01_dep_levels");
  const scratch = createOwnedRun("dep01a one behind");
  try {
    const older = shorterCheckout(scratch.root);
    const pool = new Pool({ connectionString: target.url, max: 2 });
    try { await migrate(drizzle(pool), { migrationsFolder: path.join(older, "drizzle") }); } finally { await pool.end(); }
    const behind = await fingerprint(target);
    await Promise.all(automatic(production(target)).map(async ([name, script, env]) => {
      const refused = await run(script, [], env);
      plainly(refused, new RegExp(`Applied: ${NEWEST - 1} migration\\(s\\), last ${ENTRIES[NEWEST - 2].tag}`));
      assert.match(refused.stderr, new RegExp(`Pending: 1 \\(${ENTRIES[NEWEST - 1].tag}\\)`), name);
    }));
    healthIs(await probeHealth(production(target)), "behind");
    assert.equal(await fingerprint(target), behind);

    assert.equal((await run(MIGRATE, ["--confirm", label(target)], production(target))).status, 0);
    healthIs(await probeHealth(production(target)), "ready");
    const warned = await run(PREPARE, [], production(target), { cwd: older });
    assert.match(warned.stderr, /migration newer than this checkout's newest/);

    await query(target, `insert into drizzle.__drizzle_migrations (hash, created_at) values ('future', ${ENTRIES[NEWEST - 1].when + 1})`);
    healthIs(await probeHealth(production(target)), "ahead");
    const gone = new URL(target.url);
    gone.port = "1";
    const unreachable = await run(PROBE, ["health"], { ...production(target), DATABASE_URL: gone.href });
    healthIs(lastJson(unreachable), "unreachable");
    assert.ok(!(unreachable.stdout + unreachable.stderr).includes(decodeURIComponent(gone.password)), "the password is not logged");
  } finally {
    removeOwnedRun(scratch);
    await cluster.dropDatabase(target);
  }
  lines.push("One migration behind: the same three commands refuse by name and change nothing. Health: 503 behind, 200 ready, 503 ahead, 503 unreachable; only the status is returned and no password is logged");
}

/** AC-03: development on this computer still prepares itself, including two starts at once. */
async function localDevelopment(cluster: PgCluster, lines: string[]): Promise<void> {
  const target = await cluster.createDatabase("safe01_dep_local");
  const env = { ...postgresChildEnv(target), NODE_ENV: "development" };
  const prepared = await run(PREPARE, [], env);
  assert.equal(prepared.status, 0, prepared.stderr.slice(-2000));
  assert.match(prepared.stdout, /loading the verified development dataset \(postgresql\)/);
  assert.match((await run(PREPARE, [], env)).stdout, /existing academic data preserved/);
  assert.equal((await run(MIGRATE, [], env)).status, 0, "no confirmation needed");
  await cluster.dropDatabase(target);
  lines.push("Local development PostgreSQL: still migrated and seeded automatically; db:migrate needs no confirmation");
}

/** AC-06, AC-07: the shared pool, and an account that can read and write rows but change no table. */
async function connectionsAndAccount(cluster: PgCluster, lines: string[]): Promise<void> {
  const target = await cluster.createDatabase("safe01_dep_account");
  const database = postgresDatabase(target, async () => undefined);
  await withHandle(database, (handle) => database.migrate(handle));

  // The statements DEPLOYMENT.md gives the operator, run as written there.
  const runbook = readFileSync(at("docs/operations/DEPLOYMENT.md"), "utf8").replaceAll("\r\n", "\n");
  const block = runbook.split("<!-- least-privilege -->")[1]?.match(/```sql\n([\s\S]+?)```/)?.[1];
  assert.ok(block, "the runbook's account statements");
  const password = "dep01aSyntheticOnly";
  await withHandle(database, (handle) => handle.exec(block.replaceAll("CHOOSE_A_LONG_RANDOM_PASSWORD", password).replaceAll("DATABASE_NAME", target.database)));
  const url = new URL(target.url);
  url.username = "portal_app";
  url.password = password;
  const limited: PostgresTarget = { ...target, url: url.href };
  for (const statement of ["create table public.nope (id int)", "alter table rooms add column nope int", "drop table rooms", "truncate rooms", "create schema nope", "delete from drizzle.__drizzle_migrations"]) {
    await assert.rejects(query(limited, statement), /permission denied|must be owner/, statement);
  }

  const pool = await run(PROBE, ["connections"], production(limited));
  const report = lastJson<{ open: number; lost: string; uncaught: string[] }>(pool);
  assert.ok(report.open > 1 && report.open <= 10, `${report.open} connections`);
  assert.deepEqual([report.lost, report.uncaught], ["lost", []]);
  assert.match(pool.stderr, /A database connection was lost and will be replaced/);
  assert.ok(!pool.stderr.includes(password));
  healthIs(await probeHealth(production(limited)), "ready");

  const scratch = createOwnedRun("dep01a account secrets");
  try {
    const inputs: ChildInputs = { BETTER_AUTH_SECRET: "dep01a-synthetic-secret-0123456789abcdef", BETTER_AUTH_URL: "http://auth02.safe01.invalid" };
    const signIn = await run(at("scripts/safety/children/auth-scenarios.ts"), ["all", path.join(scratch.root, "secrets.json")], { ...postgresChildEnv(limited), ...inputs });
    assert.equal(signIn.status, 0, signIn.stderr.slice(-3000));
  } finally {
    removeOwnedRun(scratch);
  }
  await cluster.dropDatabase(target);

  const second = await cluster.createDatabase("safe01_dep_publish");
  const owner = postgresDatabase(second, async () => undefined);
  await withHandle(owner, async (handle) => {
    await owner.migrate(handle);
    await populateSummerFixture(handle.db);
    await handle.exec(block.replace(/^create role[^;]+;/im, "").replaceAll("DATABASE_NAME", second.database));
  });
  const secondUrl = new URL(second.url);
  secondUrl.username = "portal_app";
  secondUrl.password = password;
  const published = lastJson<{ ok: boolean }>(await run(at("scripts/safety/children/term-scenario.ts"),
    ["publish", "admin@example.invalid", "Synthetic least-privilege publication"], postgresChildEnv({ ...second, url: secondUrl.href })));
  assert.equal(published.ok, true, JSON.stringify(published));
  assert.deepEqual(await query(second, "select count(*)::int as published from schedule_versions where state = 'published'"), [{ published: 1 }]);
  await cluster.dropDatabase(second);
  lines.push(`Connections: three copies of the database module and 60 parallel queries stay within ${report.open} connections; dropped idle and in-use connections are replaced without an uncaught exception`);
  lines.push("Least-privilege account, created by the runbook's own statements: cannot create, alter, drop or empty tables or edit the journal; completes the full sign-in and account scenarios with audits, and a routine publication");
}

export async function checkDeploymentPostgres(bin: string | undefined): Promise<string[]> {
  return withDisposableCluster(bin, async (cluster) => {
    const lines = [`Disposable PostgreSQL ${cluster.version} cluster`];
    const parts: string[][] = [[], [], [], []];
    await Promise.all([emptyDatabase(cluster, parts[0]), levels(cluster, parts[1]), localDevelopment(cluster, parts[2]), connectionsAndAccount(cluster, parts[3])]);
    return [...lines, ...parts.flat()];
  });
}

// ---------------------------------------------------------------------------
// AC-02: real Next.js builds
// ---------------------------------------------------------------------------

/** Build a small app around the real database module, configured to use a database that must stay untouched. */
export async function checkBuildIsolation(): Promise<string[]> {
  const owned = createOwnedRun("dep01a builds");
  let connections = 0;
  const trap = net.createServer((socket) => { connections++; socket.destroy(); });
  await new Promise<void>((resolve) => trap.listen(0, "127.0.0.1", resolve));
  const port = (trap.address() as net.AddressInfo).port;
  const next = at("node_modules/next/dist/bin/next");
  const cases: [string, string, Environment][] = [
    ["direct next build, PGlite folder", "PGLITE_DATA_DIR=./configured-store", {}],
    ["direct next build, PostgreSQL", `DATABASE_URL=postgresql://user:password@127.0.0.1:${port}/portal`, {}],
    ["npm run build, default folder", "", { npm_lifecycle_event: "build" }],
  ];
  try {
    await Promise.all(cases.map(async ([name, setting, env], index) => {
      const root = path.join(owned.root, `build-${index}`);
      mkdirSync(path.join(root, "src/app/probe"), { recursive: true });
      cpSync(at("src/db"), path.join(root, "src/db"), { recursive: true });
      cpSync(at("drizzle/meta/_journal.json"), path.join(root, JOURNAL));
      rmSync(path.join(root, "src/db/seed-summer-2026.ts"));
      const log = path.join(root, "modes.log");
      writeFileSync(path.join(root, ".env.production.local"), `${setting}\n`);
      writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "dep01a-build-probe", private: true }));
      writeFileSync(path.join(root, "next.config.mjs"), `export default { serverExternalPackages: ["@electric-sql/pglite"], turbopack: { root: ${JSON.stringify(REPO_ROOT)} }, typescript: { ignoreBuildErrors: true } };\n`);
      writeFileSync(path.join(root, "src/app/layout.tsx"), "export default function Layout({ children }: { children: React.ReactNode }) { return <html><body>{children}</body></html>; }\n");
      // Loading the module opens it; the prerendered page also queries it.
      const record = `import { appendFileSync } from "node:fs";\nimport { databaseMode, db } from "../DEPTH/db";\nappendFileSync(${JSON.stringify(log)}, databaseMode + "\\n");\n`;
      writeFileSync(path.join(root, "src/app/page.tsx"), `import { sql } from "drizzle-orm";\n${record.replace("../DEPTH/db", "../db")}export default async function Page() { await db.execute(sql\`select 1\`); return <p>built</p>; }\n`);
      writeFileSync(path.join(root, "src/app/probe/route.ts"), `${record.replace("../DEPTH/db", "../../db")}export const dynamic = "force-dynamic";\nexport async function GET() { await db.execute("select 1"); return new Response("ok"); }\n`);
      const result = await new Promise<Result>((resolve, reject) => {
        const child = spawn(process.execPath, [next, "build"], { cwd: root, env: { ...cleanEnv(env), DATABASE_URL: undefined, PGLITE_DATA_DIR: undefined, NEXT_TELEMETRY_DISABLED: "1" } as unknown as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"], timeout: 240_000 });
        let stdout = "", stderr = "";
        child.stdout.on("data", (chunk) => { stdout += chunk; });
        child.stderr.on("data", (chunk) => { stderr += chunk; });
        child.once("error", reject);
        child.once("close", (status) => resolve({ status, stdout, stderr }));
      });
      assert.equal(result.status, 0, `${name}: ${(result.stdout + result.stderr).slice(-3000)}`);
      const modes = readFileSync(log, "utf8").trim().split("\n");
      assert.ok(modes.length >= 2 && modes.every((mode) => mode === "pglite"), `${name}: ${modes}`);
      for (const folder of ["configured-store", ".data"]) assert.equal(existsSync(path.join(root, folder)), false, `${name}: ${folder} was created`);
    }));
    assert.equal(connections, 0, "a build connected to the configured PostgreSQL address");
    return ["Three real Next.js builds of a small app around the real database module (next build directly with a PGlite folder and with PostgreSQL configured, and npm run build): each loads and queries it, uses only memory, creates no folder and makes no connection"];
  } finally {
    await new Promise((resolve) => trap.close(resolve));
    removeOwnedRun(owned);
  }
}
