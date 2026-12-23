/**
 * DEP-01B1: moving the portal's data into PostgreSQL. The source is an owned PGlite run with a row in
 * every table; the targets are disposable databases owned by an ordinary account. The command runs
 * as an operator runs it, in a project folder of its own. `.data` there is synthetic too.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { appChildEnv, postgresChildEnv, type ChildInputs } from "./app-env";
import { openPostgres, pgliteFactory, withHandle, type Queryable } from "./database";
import { AWKWARD, populateEveryTable } from "./every-table";
import { canonicalJson, fingerprintDatabase } from "./fingerprint";
import { withDisposableCluster, type PgCluster } from "./pg-cluster";
import { inventoryFiles } from "./pglite-backup";
import { createOwnedRun, removeOwnedRun, type OwnedRun } from "./pglite";
import { REPO_ROOT, type PostgresTarget } from "./targets";

const TSX_LOADER = pathToFileURL(path.join(REPO_ROOT, "node_modules/tsx/dist/loader.mjs")).href;
const MOVE = path.join(REPO_ROOT, "src/db/move.ts"), CHILD = path.join(REPO_ROOT, "scripts/safety/children/move-scenarios.ts");
const AUTH: ChildInputs = { BETTER_AUTH_SECRET: "dep01b1-synthetic-secret-0123456789abcdef", BETTER_AUTH_URL: "http://dep01b1.safe01.invalid" };
const OWNER = { user: "portal_owner", password: "dep01b1SyntheticOnly" };
/** Nothing the command prints may hold a stored value. */
const STORED = /Synthetic|SYN-|example\.invalid|tab, |[\u0980-\u09ff]|dep01b1SyntheticOnly/;

const ONE_BEHIND = "delete from drizzle.__drizzle_migrations where created_at = (select max(created_at) from drizzle.__drizzle_migrations)";
const ONE_AHEAD = "insert into drizzle.__drizzle_migrations (hash, created_at) select 'future', max(created_at) + 1 from drizzle.__drizzle_migrations";

interface Result { status: number | null; stdout: string; stderr: string }
const label = (target: PostgresTarget) => `${target.host}:${target.port}/${target.database}`;

function runScript(script: string, args: string[], env: Record<string, string | undefined>, cwd: string): Promise<Result> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", TSX_LOADER, script, ...args], { cwd, env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (status) => resolve({ status, stdout, stderr }));
  });
}
async function scenario(env: Record<string, string | undefined>, ...args: string[]): Promise<Record<string, string | number>> {
  const result = await runScript(CHILD, args, { ...env, ...AUTH }, REPO_ROOT);
  assert.equal(result.status, 0, `${args[0]}: ${result.stderr.slice(-3000)}`);
  return JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1)!);
}

/** The runbook's list of file hashes, as PowerShell writes it. */
function writeList(folder: string): void {
  const lines = inventoryFiles(folder).map((file) => `"SHA256","${file.sha256.toUpperCase()}","${path.join(folder, file.path)}"`);
  writeFileSync(`${folder}.sha256.csv`, ['"Algorithm","Hash","Path"', ...lines, ""].join("\r\n"));
}
const folderDigest = (folder: string) => createHash("sha256").update(JSON.stringify(inventoryFiles(folder))).digest("hex");

/** What each table holds, asked in SQL and in stored order. Written apart from the command's own comparison. */
async function contents(session: Queryable, asMoved: boolean): Promise<Record<string, { rows: number; digest: string }>> {
  await session.query("set timezone = 'UTC'");
  const { rows: tables } = await session.query<{ t: string }>("select relname as t from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1");
  const found: Record<string, { rows: number; digest: string }> = {};
  for (const { t } of tables) {
    const where = !asMoved ? "true" : ["auth_session", "auth_verification"].includes(t) ? "false" : t === "account_links" ? "used_at is not null" : "true";
    const row = asMoved && t === "auth_account"
      ? "(id, account_id, provider_id, user_id, null::text, null::text, null::text, null::timestamptz, null::timestamptz, scope, password, created_at, updated_at)::text" : "x::text";
    found[t] = (await session.query<{ rows: number; digest: string }>(`select count(*)::int as rows, md5(coalesce(string_agg(md5(${row}), '' order by ctid), '')) as digest from "${t}" x where ${where}`)).rows[0];
  }
  const counters = await session.query<{ n: string; v: string }>("select sequencename as n, last_value::text as v from pg_sequences where schemaname = 'public' order by 1");
  found["(counters)"] = { rows: counters.rows.length, digest: JSON.stringify(counters.rows) };
  return found;
}
async function withClient<T>(target: PostgresTarget, work: (client: Queryable) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: target.url });
  await client.connect();
  try { return await work(client as unknown as Queryable); } finally { await client.end(); }
}
const query = <T>(target: PostgresTarget, text: string) => withClient(target, async (client) => (await client.query<T>(text)).rows);
/** Structure, triggers, counters and rows: a refused or failed move leaves all of it alone. */
async function state(target: PostgresTarget): Promise<string> {
  const handle = openPostgres(target);
  try {
    const guards = await handle.client.query("select tgrelid::regclass::text as t, tgname, tgenabled from pg_trigger where not tgisinternal order by 1, 2");
    return canonicalJson([await fingerprintDatabase(handle.client), guards.rows]);
  } finally { await handle.close(); }
}

/** Stands between the command and the server. `change` may alter what is sent, or cut the connection. */
async function withRelay<T>(port: number, change: (chunk: Buffer) => Buffer | "cut" | "cut-after", work: (port: number) => Promise<T>): Promise<T> {
  const relay = net.createServer((client) => {
    const server = net.connect(port, "127.0.0.1");
    const close = () => { client.destroy(); server.destroy(); };
    for (const socket of [client, server]) { socket.on("error", close); socket.on("close", close); }
    let silent = false;
    client.on("data", (chunk) => {
      const next = change(chunk);
      if (next === "cut") return close();
      if (next === "cut-after") { silent = true; server.write(chunk, () => setTimeout(close, 500)); } else server.write(next);
    });
    server.on("data", (chunk) => { if (!silent) client.write(chunk); });
  });
  await new Promise<void>((resolve, reject) => { relay.once("error", reject); relay.listen(0, "127.0.0.1", resolve); });
  try { return await work((relay.address() as net.AddressInfo).port); } finally { await new Promise((resolve) => relay.close(resolve)); }
}

interface Setup {
  cluster: PgCluster;
  scratch: OwnedRun;
  project: string;
  backup: string;
  older: string;
  newer: string;
  source: Awaited<ReturnType<typeof contents>>;
  token: string;
  request: string;
  outputs: string[];
  create(name: string, options?: string): Promise<PostgresTarget>;
  superuser(target: PostgresTarget): PostgresTarget;
  move(target: PostgresTarget, args?: string[], change?: Record<string, string | undefined>): Promise<Result>;
}

/** One connection string per target, for the ordinary account that owns it. */
const asOwner = (target: PostgresTarget): PostgresTarget => {
  const url = new URL(target.url);
  url.username = OWNER.user;
  url.password = OWNER.password;
  return { ...target, url: url.href };
};

/** `otherLevels`: also make the backups that are one migration behind and ahead. */
export async function withSetup<T>(bin: string | undefined, work: (setup: Setup) => Promise<T>, { otherLevels = true } = {}): Promise<T> {
  const origin = await pgliteFactory("dep01b1 source");
  const scratch = createOwnedRun("dep01b1 project");
  const project = path.join(scratch.root, "project"), backup = path.join(scratch.root, "backup");
  let steps: Promise<Record<string, string | number>> | undefined;
  try {
    await withHandle(origin, async (handle) => { await origin.migrate(handle); await populateEveryTable(handle); });
    // Starting the server takes about half a minute, so these steps run meanwhile.
    steps = scenario(appChildEnv({ root: path.dirname(dataOf(origin.label)), dataDir: dataOf(origin.label) }), "before");
    steps.catch(() => {});
    return await withDisposableCluster(bin, async (cluster) => {
      const { token, request } = await steps!;
      const source = await withHandle(origin, (handle) => contents(handle.client, true));
      const template = asOwner(await cluster.createDatabase("safe01_move_template"));
      const adminUrl = (await cluster.createDatabase("safe01_move_admin")).url;
      const admin = new Client({ connectionString: adminUrl });
      await admin.connect();
      try {
        await admin.query(`create role ${OWNER.user} login password '${OWNER.password}' nosuperuser`);
        await admin.query(`alter database safe01_move_template owner to ${OWNER.user}`);
        const client = new Client({ connectionString: template.url });
        await client.connect();
        try { await migrate(drizzle(client), { migrationsFolder: path.join(REPO_ROOT, "drizzle") }); } finally { await client.end(); }

        // Every backup is made here: copying files would stall the relay that the later parts use.
        mkdirSync(path.join(project, "drizzle"), { recursive: true });
        cpSync(path.join(REPO_ROOT, "drizzle", "meta"), path.join(project, "drizzle", "meta"), { recursive: true });
        cpSync(dataOf(origin.label), backup, { recursive: true });
        writeList(backup);
        const [older, newer] = [path.join(scratch.root, "older-backup"), path.join(scratch.root, "newer-backup")];
        for (const [folder, change] of otherLevels ? [[older, ONE_BEHIND], [newer, ONE_AHEAD]] : []) {
          cpSync(backup, folder, { recursive: true });
          const altered = new PGlite(folder);
          await altered.exec(change);
          await altered.close();
          writeList(folder);
        }
        const outputs: string[] = [];
        let making: Promise<unknown> = Promise.resolve();
        return await work({
          cluster, scratch, project, backup, older, newer, source, token: String(token), request: String(request), outputs,
          superuser(target) {
            const url = new URL(adminUrl);
            url.pathname = `/${target.database}`;
            return { ...target, url: url.href };
          },
          async create(name, options = "template safe01_move_template") {
            // One connection makes them all, one after another.
            making = making.then(() => admin.query(`create database safe01_${name} owner ${OWNER.user} ${options}`));
            await making;
            const url = new URL(template.url);
            url.pathname = `/safe01_${name}`;
            return { ...template, database: `safe01_${name}`, url: url.href };
          },
          async move(target, args = ["--from", backup, "--confirm", label(target)], change = {}) {
            const result = await runScript(MOVE, args, { ...postgresChildEnv(target), ...change }, project);
            outputs.push(result.stdout, result.stderr);
            return result;
          },
        });
      } finally { await admin.end(); }
    });
  } finally {
    await steps?.catch(() => {});
    await origin.dispose();
    removeOwnedRun(scratch);
  }
}
const dataOf = (origin: string) => path.join(origin.replace(/^PGlite /, ""), "pgdata");

const refused = (result: Result, pattern: RegExp) => {
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, pattern);
  assert.match(result.stderr, /The target was not changed\./);
  assert.doesNotMatch(result.stderr, /^\s+at /m, "no stack trace");
};

/** A folder that passes for a backup until its files are checked. */
function smallBackup(scratch: OwnedRun, name: string, change: (folder: string) => void, list = true): string {
  const folder = path.join(scratch.root, name);
  mkdirSync(path.join(folder, "base"), { recursive: true });
  for (const file of ["PG_VERSION", "base/one", "base/two"]) writeFileSync(path.join(folder, file), file);
  if (list) writeList(folder);
  change(folder);
  return folder;
}

/** AC-04 before anything is opened. The address answers nothing, so opening it would show a different message. */
async function refusalsBeforeOpening({ project, backup, scratch, move }: Setup, lines: string[]): Promise<void> {
  const nowhere: PostgresTarget = { url: "postgresql://portal_owner:dep01b1SyntheticOnly@127.0.0.1:1/safe01_nowhere", host: "127.0.0.1", port: "1", database: "safe01_nowhere" };
  const from = (folder: string) => ["--from", folder, "--confirm", label(nowhere)];
  const elsewhere = (parameters: string) => ({ DATABASE_URL: `postgresql://portal_owner:dep01b1SyntheticOnly@db.remote.invalid/portal${parameters}` });

  const live = path.join(project, ".data", "pglite-summer-2026");
  mkdirSync(live, { recursive: true });
  writeFileSync(path.join(live, "PG_VERSION"), "18");
  writeList(live);
  symlinkSync(path.join(project, ".data"), path.join(scratch.root, "disguised"), "junction");
  const cases: [string, string[], RegExp, Record<string, string | undefined>?][] = [
    ["no confirmation", ["--from", backup], /must be new and empty/],
    ["confirmation without a value", ["--from", backup, "--confirm"], /must be new and empty/],
    ["another target", ["--from", backup, "--confirm", "127.0.0.1:1/other"], /--confirm does not match/],
    ["local database as target", from(backup), /must be a PostgreSQL database/, { DATABASE_URL: "", PGLITE_DATA_DIR: "memory://" }],
    ["another computer without TLS", ["--from", backup, "--confirm", "db.remote.invalid:5432/portal"], /sslmode=verify-full/, elsewhere("")],
    ["another computer with weaker TLS", ["--from", backup, "--check"], /sslmode=verify-full/, elsewhere("?sslmode=require")],
    ["no backup named", ["--confirm", label(nowhere)], /Name the backup/],
    ["missing backup", from(path.join(scratch.root, "absent")), /does not exist/],
    ["live folder", from(live), /where the live database is kept/],
    ["live folder through a link", from(path.join(scratch.root, "disguised", "pglite-summer-2026")), /where the live database is kept/],
    ["folder that holds the live folder", from(project), /where the live database is kept/],
    ["live folder set elsewhere", from(backup), /where the live database is kept/, { PGLITE_DATA_DIR: backup }],
    ["no list", from(smallBackup(scratch, "unlisted", () => {}, false)), /no list of file hashes/],
  ];
  const waiting = [...cases];
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const [name, args, pattern, change] = next;
      try { refused(await move(nowhere, args, change), pattern); } catch (error) { throw new Error(`${name}: ${(error as Error).message}`); }
    }
  }));
  const preview = await move(nowhere, ["--show-target"]);
  assert.equal(preview.status, 0);
  assert.match(preview.stdout, /Target: 127\.0\.0\.1:1\/safe01_nowhere\r?\nPreview only; no database opened\./);
  lines.push(`Refused before anything is opened, each with its reason: ${cases.length} cases, including the live folder reached directly, through a link and through its parent`);
}

/** AC-04 once the target or the backup copy is open. */
async function refusalsAfterOpening({ scratch, create, move, superuser }: Setup, lines: string[]): Promise<void> {
  const targetCase = async (name: string, change: string | null, pattern: RegExp, options?: string) => {
    const target = await create(name, options);
    if (change) await query(target, change);
    const before = await state(target);
    refused(await move(target), pattern);
    assert.equal(await state(target), before, `${name} changed nothing`);
  };
  const damagedBackups = async () => {
    const target = await create("move_damaged");
    const before = await state(target);
    const damaged: [string, (folder: string) => void, RegExp][] = [
      ["bad-list", (folder) => writeFileSync(`${folder}.sha256.csv`, "nothing"), /cannot be read/],
      ["changed", (folder) => writeFileSync(path.join(folder, "base/one"), "base/onE"), /0 missing, 0 unexpected and 1 changed/],
      ["missing", (folder) => writeFileSync(`${folder}.sha256.csv`, `${readFileSync(`${folder}.sha256.csv`, "utf8")}"SHA256","${"A".repeat(64)}","${path.join(folder, "base", "three")}"\r\n`), /1 missing, 0 unexpected and 0 changed/],
      ["extra", (folder) => writeFileSync(path.join(folder, "base/three"), "x"), /0 missing, 1 unexpected and 0 changed/],
    ];
    await Promise.all(damaged.map(async ([name, change, pattern]) => refused(await move(target, ["--from", smallBackup(scratch, name, change), "--confirm", label(target)]), pattern)));
    assert.equal(await state(target), before);
  };
  /** The account the running app uses may not move data. Made with the runbook's own statements. */
  const appAccount = async () => {
    const target = await create("move_app_account");
    const runbook = readFileSync(path.join(REPO_ROOT, "docs/operations/DEPLOYMENT.md"), "utf8").replaceAll("\r\n", "\n");
    const statements = runbook.split("<!-- least-privilege -->")[1].match(/```sql\n([\s\S]+?)```/)![1];
    await query(superuser(target), statements.replaceAll("CHOOSE_A_LONG_RANDOM_PASSWORD", OWNER.password).replaceAll("DATABASE_NAME", target.database));
    const url = new URL(target.url);
    url.username = "portal_app";
    const before = await state(target);
    refused(await move({ ...target, url: url.href }), /this account does not own the tables\. Use the owner account/);
    assert.equal(await state(target), before);
  };
  const cases = [
    () => targetCase("move_used", "insert into rooms (code, building, room_type) values ('KEEP', 'B', 'classroom')", /already holds data \(rooms\)/),
    () => targetCase("move_behind", ONE_BEHIND, /the target needs 1 migration first/),
    () => targetCase("move_ahead", ONE_AHEAD, /the target is newer/),
    () => targetCase("move_sorted", null, /sort by character code[\s\S]*create database "safe01_move_sorted" template template0/, "template template0 locale_provider icu icu_locale 'en-US'"),
    () => targetCase("move_ascii", null, /must use UTF-8/, "template template0 encoding 'SQL_ASCII'"),
    // PostgreSQL 17's built-in order is accepted, so this one gets as far as the missing migrations.
    () => targetCase("move_builtin", null, /the target needs \d+ migrations first/, "template template0 locale_provider builtin builtin_locale 'C.UTF-8'"),
    () => targetCase("move_unguarded", "alter table issued_certificates disable trigger user", /own checks are switched off/),
    appAccount,
    damagedBackups,
  ];
  await Promise.all([1, 2].map(async () => { for (let next = cases.shift(); next; next = cases.shift()) await next(); }));
  lines.push("Refused after opening, with nothing changed: a target with one record, one migration behind or ahead, a language sort order, another encoding, checks switched off, or the running app's own account; a backup with a changed, missing or unexpected file, or an unreadable list");
}

/** AC-05: every failure leaves the target as it was, fit for the move that follows. */
async function faults({ cluster, create, move, backup, older, newer }: Setup, lines: string[]): Promise<void> {
  const target = await create("move_main");
  const empty = await state(target);
  const through = (change: (chunk: Buffer) => Buffer | "cut" | "cut-after") => withRelay(cluster.port, change, async (port) => {
    const url = new URL(target.url);
    url.port = String(port);
    const relayed = { ...target, url: url.href, port: String(port) };
    return move(relayed);
  });

  refused(await move(target, ["--from", older, "--confirm", label(target)]), /the backup is older than this version of the app \(1 migration behind\)/);
  refused(await move(target, ["--from", newer, "--confirm", label(target)]), /the backup is newer/);
  assert.equal(await state(target), empty);
  lines.push("Refused with nothing changed: a backup one migration behind or ahead");

  refused(await through((chunk) => chunk.includes("SYN-0001") ? "cut" : chunk), /Stopped while copying students: (?:Connection terminated unexpectedly|read ECONNRESET)/);
  assert.equal(await state(target), empty, "a lost connection changed nothing");

  const altered = Buffer.from("Synthetic Student One"), swapped = Buffer.from("Synthetic Student Eno");
  let changes = 0;
  refused(await through((chunk) => {
    const at = chunk.indexOf(altered);
    if (at >= 0) { swapped.copy(chunk, at); changes++; }
    return chunk;
  }), /the copy is not the same as the backup \(students\)/);
  assert.equal(changes, 1, "exactly one value was altered on the way");
  assert.equal(await state(target), empty, "an altered value changed nothing");

  await query(target, "alter table students add constraint probe_ck check (student_code <> 'SYN-0002') not valid");
  const blocked = await state(target);
  refused(await move(target), /Stopped while copying students: new row for relation "students" violates check constraint "probe_ck" \(23514, students, probe_ck\)/);
  assert.equal(await state(target), blocked, "a refused row changed nothing");
  await query(target, "alter table students drop constraint probe_ck");
  assert.equal(await state(target), empty);
  lines.push("Stopped partway with nothing changed: a connection lost while copying, one value altered on the way (named by the comparison), and a row the database refuses. The same database then takes the real move");

  // The last answer is lost: the command must not claim either result.
  const unsure = await through((chunk) => chunk.includes("commit\0") ? "cut-after" : chunk);
  assert.equal(unsure.status, 1);
  assert.match(unsure.stderr, /it is not known whether the move was kept[\s\S]*--check/);
  assert.doesNotMatch(unsure.stderr, /not changed/);
  const settled = await state(target);
  const kept = await move(target, ["--from", backup, "--check"]);
  assert.equal(kept.status, 0, kept.stderr);
  assert.match(kept.stdout, /The same: 70 tables and every counter/);
  assert.equal(await state(target), settled, "--check wrote nothing");
  lines.push("When only the last answer is lost, the command says the result is unknown, and --check settles it without writing");
}

/** AC-01 to AC-03 and AC-06 to AC-09. */
async function completeMove(setup: Setup, lines: string[]): Promise<void> {
  const { create, move, backup, source, project } = setup;
  // AC-01: a complete move, compared by SQL of its own.
  const moved = await create("move_done");
  const done = await move(moved);
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.match(done.stdout, /every table and counter reads back the same/);
  assert.match(done.stdout, /Left behind: 2 sessions, 1 unfinished sign-in, 1 unused setup or reset link, and Google tokens of 1 account\./);
  assert.deepEqual(Object.entries(source).filter(([name, table]) => !table.rows && !["auth_session", "auth_verification"].includes(name)).map(([name]) => name), [], "every table has a synthetic row");
  const arrived = await withClient(moved, (client) => contents(client, false));
  assert.deepEqual(arrived, source);
  const rows = Object.values(source).reduce((sum, table) => sum + table.rows, 0) - source["(counters)"].rows;
  assert.match(done.stdout, new RegExp(`Moved ${rows.toLocaleString("en-US")} rows in ${Object.keys(source).length - 1} tables`));
  lines.push(`Moved by an ordinary owner account: ${rows} rows in ${Object.keys(source).length - 1} tables and ${source["(counters)"].rows} counters, equal in stored order by a separate SQL comparison; no table was empty`);

  // AC-08: --check names one changed character. That it passes and writes nothing is shown with the faults.
  await query(moved, "update students set full_name = replace(full_name, 'One', 'Onf') where student_code = 'SYN-0001'");
  const different = await move(moved, ["--from", backup, "--check"]);
  assert.equal(different.status, 1);
  assert.match(different.stdout, /different: students \(backup 3, target 3 rows\)/);
  assert.match(different.stderr, /1 table and 0 counters differ/);
  await query(moved, "update students set full_name = replace(full_name, 'Onf', 'One') where student_code = 'SYN-0001'");
  refused(await move(moved), /already holds data/);
  lines.push("--check names the table when one character differs; a second move is refused");

  // AC-02: read as an operator would, not through the comparison.
  assert.deepEqual(await query(moved, "select at at time zone 'UTC' = '2025-12-31 18:00:00.123456' as exact, detail = 'null'::jsonb and detail is not null as json_null from audit_events where action = 'fixture.exact'"), [{ exact: true, json_null: true }]);
  assert.deepEqual(await query(moved, "select home_department_label = '' as empty_text, full_name ~ '^[\u0980-\u09ff ]+$' as bangla from students where student_code = 'SYN-0002'"), [{ empty_text: true, bangla: true }]);
  assert.deepEqual(await query(moved, "select reason from leave_requests"), [{ reason: AWKWARD }]);
  assert.deepEqual(await query(moved, "select byte_size, encode(sha256(content), 'hex') = sha256 as intact from certificate_files"), [{ byte_size: 5 * 1024 * 1024, intact: true }]);
  assert.deepEqual(await query(moved, "select array_agg(id order by ctid) <> array_agg(id order by id) as kept from teachers"), [{ kept: true }], "stored order differs from the numbers, and was kept");
  lines.push("Exact: microseconds, JSON null, empty text, Bangla, tabs, line breaks and backslashes, a 5 MB file, and rows stored out of number order");

  // AC-01, AC-03: next numbers, old records, and rules that still hold.
  assert.deepEqual(await query(moved, "select nextval('class_changes_id_seq')::int as next"), [{ next: 8 }]);
  assert.deepEqual(await query(moved, "insert into rooms (code, building, room_type) values ('NEXT', 'B', 'classroom') returning id = (select max(id) + 1 from rooms) as next"), [{ next: true }]);
  assert.deepEqual(await query(moved, "select (select count(*)::int from batch_term_placements where semester = 9) as placements, (select count(*)::int from extra_load_claims c join portal_users u on u.id = c.reviewed_by_user_id and u.teacher_id = c.teacher_id) as claims, (select count(*)::int from pg_trigger where tgenabled <> 'O') as off"), [{ placements: 1, claims: 1, off: 0 }]);
  const columns = (table: string) => query<{ list: string }>(moved, `select string_agg(quote_ident(attname), ', ' order by attnum) as list from pg_attribute where attrelid = '${table}'::regclass and attnum > 0 and attname <> 'id' and not attisdropped`).then(([row]) => row.list);
  for (const [table, where] of [["batch_term_placements", "semester = 9"], ["extra_load_claims", "true"]]) {
    const list = await columns(table);
    await assert.rejects(query(moved, `insert into ${table} (${list}) select ${list} from ${table} where ${where}`), /Semester must be|own extra-load claim/, table);
  }
  await assert.rejects(query(moved, "delete from academic_policy_versions"), /append-only/);
  await assert.rejects(query(moved, "update issued_certificates set recipient_name = 'x'"), /cannot be edited|can only move/);
  lines.push("The next records get the next free numbers. An old batch record and an old claim moved unchanged, every check is on, and the same records are refused when entered again");

  // AC-06, AC-07 with the app's own code.
  const app = postgresChildEnv(moved);
  assert.deepEqual(await query(moved, "select (select count(*)::int from auth_session) as sessions, (select count(*)::int from auth_verification) as verifications, (select count(*)::int from account_links where used_at is null) as links, (select count(*)::int from auth_account where coalesce(access_token, refresh_token, id_token) is not null or access_token_expires_at is not null) as tokens"), [{ sessions: 0, verifications: 0, links: 0, tokens: 0 }]);
  await scenario(app, "account-after", setup.token);
  await scenario(app, "routine-after", setup.request);
  lines.push("Sessions, unfinished sign-ins, unused links and Google tokens are absent; the same password signs in and the old session does not. A routine approved before the move is published after it without a new approval");

  const copies = path.join(project, ".tmp", "db-move");
  assert.deepEqual(existsSync(copies) ? readdirSync(copies) : [], [], "no private copy is left");
}

export async function checkMovePostgres(bin: string | undefined): Promise<string[]> {
  return withSetup(bin, async (setup) => {
    const digest = folderDigest(setup.backup);
    const parts: string[][] = [[], [], [], []];
    await refusalsBeforeOpening(setup, parts[0]);
    // Each complete run copies about 1,400 files, and several at once only wait for the disk. So those take turns.
    const complete = async () => { await faults(setup, parts[2]); await completeMove(inOwnProject(setup), parts[3]); };
    await Promise.all([refusalsAfterOpening(setup, parts[1]), complete()]);
    assert.equal(folderDigest(setup.backup), digest, "the backup is unchanged");
    for (const output of setup.outputs) assert.doesNotMatch(output, STORED, "no stored value is printed");
    parts[3].push(`The backup is unchanged, every private copy is gone, and none of the ${setup.outputs.length / 2} runs printed a stored value`);
    return parts.flat();
  });
}
/** For a part that counts the private copies left behind, which others would disturb. */
function inOwnProject(setup: Setup): Setup {
  const project = path.join(setup.scratch.root, "project-main");
  cpSync(path.join(setup.project, "drizzle"), path.join(project, "drizzle"), { recursive: true });
  return {
    ...setup, project,
    async move(target, args = ["--from", setup.backup, "--confirm", label(target)], change = {}) {
      const result = await runScript(MOVE, args, { ...postgresChildEnv(target), ...change }, project);
      setup.outputs.push(result.stdout, result.stderr);
      return result;
    },
  };
}
