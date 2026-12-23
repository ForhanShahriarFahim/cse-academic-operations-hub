/**
 * BUG-LOG-PRIVACY: a failed query, a sign-in log line and a failing database command must not print
 * the values they were using. Synthetic values on owned disposable databases, both adapters.
 * The compiled app is checked by scripts/review-log-privacy.ts (AC-03).
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pgliteFactory, withHandle, type DatabaseFactory, type SafetyDatabase } from "./database";
import { populateSummerFixture } from "./fixture";
import { withDisposableCluster } from "./pg-cluster";
import { MIGRATIONS_FOLDER } from "./pglite";
import { factoryFor } from "./postgres.check";
import { REPO_ROOT } from "./targets";

const SCENARIOS = path.join(REPO_ROOT, "scripts/safety/children/log-privacy-scenarios.ts");
const EMAIL = "canary7f3a.admin@example.invalid", NAME = "Canary Administrator";

async function child(database: SafetyDatabase, mode: string, lines: string[]) {
  const inputs = mode === "auth" ? { BETTER_AUTH_SECRET: randomBytes(32).toString("hex"), BETTER_AUTH_URL: "http://logs.safe01.invalid" } : undefined;
  const result = await database.runChild(SCENARIOS, [mode], inputs);
  assert.equal(result.status, 0, result.stderr.slice(-4000) || result.stdout.slice(-2000));
  lines.push(...(result.report as { lines: string[] }).lines);
}

/** AC-07, first part: the account command, refused by a constraint while it stores an email and a name. */
async function accountCommand(database: SafetyDatabase) {
  await withHandle(database, ({ client }) => client.query("alter table portal_users add constraint probe_ck check (false) not valid"));
  const result = await database.runChild(path.join(REPO_ROOT, "scripts/bootstrap-admin.ts"), [], { PORTAL_BOOTSTRAP_ADMIN_EMAIL: EMAIL, PORTAL_BOOTSTRAP_ADMIN_NAME: NAME });
  const output = result.stdout + result.stderr;
  assert.equal(result.status, 1, output);
  assert.match(output, /Failed query: insert into "portal_users"[\s\S]*params: \[\d+ hidden\][\s\S]*23514/, output.slice(-3000));
  for (const value of [EMAIL, NAME]) assert.ok(!output.toLowerCase().includes(value.toLowerCase()), output.slice(-3000));
}

/** AC-07, second part: db:migrate, refused while it records the first migration. */
async function migrateCommand(database: SafetyDatabase) {
  await withHandle(database, (handle) => handle.exec("create schema drizzle; create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint, constraint probe_ck check (id < 0));"));
  const result = await database.runChild(path.join(REPO_ROOT, "src/db/migrate.ts"));
  const output = result.stdout + result.stderr;
  assert.equal(result.status, 1, output);
  assert.match(output, /Failed query: insert into "drizzle"\."__drizzle_migrations"[\s\S]*23514/, output.slice(-3000));
  const first = readdirSync(MIGRATIONS_FOLDER).filter((name) => /^0000_.*\.sql$/.test(name));
  assert.equal(first.length, 1);
  const hash = createHash("sha256").update(readFileSync(path.join(MIGRATIONS_FOLDER, first[0]), "utf8")).digest("hex");
  assert.ok(!output.includes(hash), output.slice(-3000));
}

/** Messages of the app's own triggers and migrations are logged whole, so they may add only a status, a count or an object name. */
const ADDED = /^(?:(?:OLD|NEW)\."?status"?|future|target\.table_name|target\.column_name|current_setting\('TimeZone'\))$/;
function triggerMessages(lines: string[]) {
  let raised = 0;
  for (const name of readdirSync(MIGRATIONS_FOLDER).filter((file) => file.endsWith(".sql"))) {
    for (const [statement, rest] of readFileSync(path.join(MIGRATIONS_FOLDER, name), "utf8").matchAll(/raise\s+exception\s+'(?:[^']|'')*'([^;]*);/gi)) {
      raised++;
      const added = rest.replace(/\busing\s+errcode\s*=\s*'\w+'\s*$/i, "").split(",").map((item) => item.trim()).filter(Boolean);
      for (const item of added) assert.match(item, ADDED, `${name}: ${statement}`);
    }
  }
  assert.ok(raised >= 40, `${raised} trigger messages found`);
  lines.push(`D-2: the ${raised} messages of the app's own triggers and migrations add only a status, a count or an object name`);
}

async function group(factory: DatabaseFactory): Promise<string[]> {
  const lines: string[] = [];
  const main = await factory("log privacy");
  try {
    await withHandle(main, (handle) => main.migrate(handle));
    await child(main, "auth", lines);
    await accountCommand(main);
    await withHandle(main, async (handle) => { await handle.exec("alter table portal_users drop constraint probe_ck"); await populateSummerFixture(handle.db); });
    await child(main, "errors", lines);
    await child(main, "guard", lines);
  } finally { await main.dispose(); }
  const empty = await factory("log privacy command");
  try { await migrateCommand(empty); } finally { await empty.dispose(); }
  lines.push("AC-07: auth:bootstrap and db:migrate, each refused by a constraint, print the query and code but no email, name or other value");
  return lines;
}

export async function checkLogPrivacy(): Promise<string[]> {
  const lines: string[] = [];
  triggerMessages(lines);
  return [...lines, ...await group(pgliteFactory)];
}

export async function checkLogPrivacyPostgres(binDir: string | undefined): Promise<string[]> {
  return withDisposableCluster(binDir, async (cluster) => [`Disposable PostgreSQL ${cluster.version} cluster`, ...await group(factoryFor(cluster))]);
}
