/**
 * BUG-AUTO-MIGRATE: automatic preparation never migrates the institutional
 * directory. Every case runs a child process in a synthetic project root inside
 * an owned run, whose own `.data/pglite-summer-2026` plays the institutional
 * folder. The real `.data` is never a target.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { canonicalJson, fingerprintDatabase } from "./fingerprint";
import { createOwnedRun, removeOwnedRun, type OwnedRun } from "./pglite";
import { REPO_ROOT } from "./targets";
import { reviewEnvironment, reviewSession } from "../ux-review";

const TSX_LOADER = pathToFileURL(path.join(REPO_ROOT, "node_modules/tsx/dist/loader.mjs")).href;
const PREPARE = path.join(REPO_ROOT, "src/db/prepare.ts");
const MIGRATE = path.join(REPO_ROOT, "src/db/migrate.ts");
const BOOTSTRAP = path.join(REPO_ROOT, "scripts/bootstrap-admin.ts");
const INSTITUTIONAL = path.join(".data", "pglite-summer-2026");
const SOURCE = path.join("docs", "source", "CSE_SUMMER_2026_ROUTINE_V1_6.md");
const JOURNAL = path.join("drizzle", "meta", "_journal.json");
const ENTRIES = (JSON.parse(readFileSync(path.join(REPO_ROOT, JOURNAL), "utf8")) as { entries: { tag: string }[] }).entries;
const NEWEST = ENTRIES.length;
const NEWEST_TAG = ENTRIES[NEWEST - 1].tag;

type Environment = Record<string, string | undefined>;

function cleanEnv(extra: Environment = {}): Environment {
  // OS execution context only: no inherited database, auth, Next cache or Node preload.
  const env: Environment = {};
  for (const key of ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "COMSPEC", "TEMP", "TMP", "HOME", "USERPROFILE", "PATHEXT"]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return { ...env, DATABASE_URL: "", PGLITE_DATA_DIR: "", VERCEL: "", ...extra };
}

/** A project root with this checkout's migrations (optionally only the first `keep`) and the seed source. */
function projectRoot(run: OwnedRun, name: string, keep = NEWEST): string {
  const root = path.join(run.root, name);
  mkdirSync(path.join(root, "docs", "source"), { recursive: true });
  cpSync(path.join(REPO_ROOT, "drizzle"), path.join(root, "drizzle"), { recursive: true });
  cpSync(path.join(REPO_ROOT, SOURCE), path.join(root, SOURCE));
  if (keep < NEWEST) {
    const journal = JSON.parse(readFileSync(path.join(root, JOURNAL), "utf8")) as { entries: unknown[] };
    journal.entries = journal.entries.slice(0, keep);
    writeFileSync(path.join(root, JOURNAL), JSON.stringify(journal, null, 2));
  }
  return root;
}

const copyStore = (from: string, to: string) =>
  cpSync(from, to, { recursive: true, filter: (file) => path.basename(file) !== "postmaster.pid" });

async function withStore<T>(directory: string, work: (client: PGlite) => Promise<T>): Promise<T> {
  mkdirSync(path.dirname(directory), { recursive: true });
  const client = new PGlite(directory);
  try {
    await client.waitReady;
    return await work(client);
  } finally {
    await client.close();
  }
}

async function journalRows(directory: string): Promise<number | null> {
  return withStore(directory, async (client) => {
    const present = await client.query<{ present: boolean }>("select to_regclass('drizzle.__drizzle_migrations') is not null as present");
    if (!present.rows[0].present) return null;
    return (await client.query<{ n: number }>("select count(*)::int as n from drizzle.__drizzle_migrations")).rows[0].n;
  });
}

const storeFingerprint = (directory: string) => withStore(directory, async (client) => canonicalJson(await fingerprintDatabase(client)));

export async function checkAutoMigrate(): Promise<string[]> {
  const run = createOwnedRun("bug-auto-migrate guard");
  const hit = path.join(run.root, "database-import-hit");
  const hooks = path.join(run.root, "tripwire-hooks.mjs");
  const tripwire = path.join(run.root, "tripwire.mjs");
  // As in BUG-24: prove that a refused db:migrate imports no database module.
  writeFileSync(hooks, `import { writeFileSync } from 'node:fs';
export async function load(url, context, nextLoad) {
  if (url.includes('/src/db/index.ts') || /node_modules\\/(?:pg|@electric-sql\\/pglite)\\//.test(url)) {
    writeFileSync(${JSON.stringify(hit)}, 'hit');
    throw new Error('AUTO_MIGRATE_DATABASE_IMPORT_TRIPWIRE');
  }
  return nextLoad(url, context);
}\n`);
  writeFileSync(tripwire, `import Module, { register } from 'node:module';
import { writeFileSync } from 'node:fs';
register('./tripwire-hooks.mjs', import.meta.url);
const original = Module._load;
Module._load = function(request, parent, ...rest) {
  const resolved = Module._resolveFilename(request, parent).replaceAll('\\\\', '/');
  if (resolved.endsWith('/src/db/index.ts') || /node_modules\\/(?:pg|@electric-sql\\/pglite)\\//.test(resolved)) {
    writeFileSync(${JSON.stringify(hit)}, 'hit');
    throw new Error('AUTO_MIGRATE_DATABASE_IMPORT_TRIPWIRE');
  }
  return original.call(this, request, parent, ...rest);
};\n`);

  let children = 0;
  const execute = (cwd: string, script: string, args: string[], env: Environment, armed = false) => {
    const preload = armed ? ["--import", pathToFileURL(tripwire).href] : [];
    const result = spawnSync(process.execPath, ["--import", TSX_LOADER, ...preload, script, ...args], {
      cwd, env: env as NodeJS.ProcessEnv, encoding: "utf8", timeout: 180_000,
    });
    if (result.error) throw result.error;
    children++;
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, output: result.stdout + result.stderr };
  };
  const refusedPlainly = (result: ReturnType<typeof execute>, pending: string) => {
    assert.equal(result.status, 1, result.output);
    assert.match(result.stderr, /Refused: this checkout would migrate the institutional database/);
    assert.match(result.stderr, new RegExp(`Pending: ${pending}`));
    assert.match(result.stderr, /Nothing was changed\./);
    assert.match(result.stderr, /npm run db:migrate '--' --confirm "/);
    assert.match(result.stderr, /DATABASE_RECOVERY\.md/);
    assert.doesNotMatch(result.stderr, /^\s+at /m, "no stack trace");
  };

  try {
    // AC-03: an absent institutional folder is a first-time setup: created, migrated, seeded.
    const fresh = projectRoot(run, "fresh");
    const freshStore = path.join(fresh, INSTITUTIONAL);
    const created = execute(fresh, PREPARE, [], cleanEnv());
    assert.equal(created.status, 0, created.output);
    assert.match(created.stdout, /loading the verified development dataset/);
    assert.equal(await journalRows(freshStore), NEWEST);

    // AC-02: at the newest migration, preparation continues and keeps the data.
    const before = await storeFingerprint(freshStore);
    const ready = execute(fresh, PREPARE, [], cleanEnv({ npm_lifecycle_event: "predev" }));
    assert.equal(ready.status, 0, ready.output);
    assert.match(ready.stdout, /Database ready \(pglite\); existing academic data preserved\./);
    assert.equal(await storeFingerprint(freshStore), before, "nothing changed at the newest level");

    // A store one migration behind, built with a truncated copy of the journal.
    const behindTemplate = path.join(run.root, "behind-template");
    await withStore(behindTemplate, (client) => migrate(drizzle(client), { migrationsFolder: path.join(projectRoot(run, "truncated", NEWEST - 1), "drizzle") }));
    assert.equal(await journalRows(behindTemplate), NEWEST - 1);

    // AC-01: every automatic path refuses; the database is unchanged.
    const behind = projectRoot(run, "behind");
    const behindStore = path.join(behind, INSTITUTIONAL);
    copyStore(behindTemplate, behindStore);
    const behindPrint = await storeFingerprint(behindStore);
    const automatic: [string, string, Environment][] = [
      ["db:prepare", PREPARE, cleanEnv()],
      ["predev", PREPARE, cleanEnv({ npm_lifecycle_event: "predev" })],
      ["prestart", PREPARE, cleanEnv({ npm_lifecycle_event: "prestart" })],
      ["auth:bootstrap", BOOTSTRAP, cleanEnv({ PORTAL_BOOTSTRAP_ADMIN_EMAIL: "admin@example.test", BETTER_AUTH_URL: "http://localhost:3999" })],
    ];
    for (const [label, script, env] of automatic) {
      const refused = execute(behind, script, [], env);
      refusedPlainly(refused, `1 \\(${NEWEST_TAG}\\)`);
      assert.match(refused.stderr, new RegExp(`Applied: ${NEWEST - 1} migration\\(s\\), last ${ENTRIES[NEWEST - 2].tag}`), label);
    }
    assert.equal(await storeFingerprint(behindStore), behindPrint, "refusals changed nothing (schema, sequences, every row)");

    // AC-01: a populated database with no migration journal is refused and gains no drizzle schema.
    const legacy = projectRoot(run, "legacy");
    const legacyStore = path.join(legacy, INSTITUTIONAL);
    await withStore(legacyStore, (client) => client.exec("create table legacy_rows (id integer primary key); insert into legacy_rows values (1);"));
    const noJournal = execute(legacy, PREPARE, [], cleanEnv());
    refusedPlainly(noJournal, `${NEWEST} \\(${ENTRIES[0].tag} … ${NEWEST_TAG}\\)`);
    assert.match(noJournal.stderr, /no migration journal found/);
    assert.equal(await withStore(legacyStore, async (client) =>
      (await client.query<{ n: number }>("select count(*)::int as n from pg_namespace where nspname = 'drizzle'")).rows[0].n), 0);

    // D-3(a): auth:bootstrap opens the database at import, before it migrates; a new store still counts as fresh.
    const bootstrapRoot = projectRoot(run, "bootstrap-fresh");
    const bootstrapped = execute(bootstrapRoot, BOOTSTRAP, [], cleanEnv({ PORTAL_BOOTSTRAP_ADMIN_EMAIL: "admin@example.test", BETTER_AUTH_URL: "http://localhost:3999" }));
    assert.equal(bootstrapped.status, 0, bootstrapped.output);
    assert.equal(await journalRows(path.join(bootstrapRoot, INSTITUTIONAL)), NEWEST);

    // AC-04: the institutional folder is protected however it is spelled or reached.
    const respelled = path.join(behind, ".data", "..", ".data", "PGLITE-SUMMER-2026");
    refusedPlainly(execute(behind, PREPARE, [], cleanEnv({ PGLITE_DATA_DIR: respelled })), `1 \\(${NEWEST_TAG}\\)`);
    const link = path.join(run.root, "junction-to-institutional");
    symlinkSync(behindStore, link, "junction");
    // PGlite itself cannot open a store through a junction, so preparation fails before the guard; it must not migrate.
    const linkedPrepare = execute(behind, PREPARE, [], cleanEnv({ PGLITE_DATA_DIR: link }));
    assert.notEqual(linkedPrepare.status, 0, linkedPrepare.output);
    assert.doesNotMatch(linkedPrepare.output, /Database ready|migrations applied/);
    const linkedMigrate = execute(behind, MIGRATE, [], cleanEnv({ PGLITE_DATA_DIR: link }), true);
    assert.equal(linkedMigrate.status, 1, linkedMigrate.output);
    assert.match(linkedMigrate.stderr, /Refused: this is the institutional database/);
    unlinkSync(link);

    // AC-05/AC-06: db:migrate without, with an empty or a wrong --confirm refuses before any database import.
    // No arguments is also what PowerShell leaves when it drops `--`.
    for (const args of [[], ["--confirm"], ["--confirm", "wrong"], ["--confirm", path.join(fresh, INSTITUTIONAL)]]) {
      if (existsSync(hit)) unlinkSync(hit);
      const refused = execute(behind, MIGRATE, args, cleanEnv(), true);
      assert.equal(refused.status, 1, refused.output);
      assert.match(refused.stderr, args.length === 2 ? /Refused: --confirm does not match the target above\. Nothing was changed\./ : /Refused: this is the institutional database \(the default directory\)\. Nothing was changed\./);
      assert.match(refused.stderr, /npm run db:migrate '--' --confirm "/);
      assert.ok(!existsSync(hit), `no database import for ${JSON.stringify(args)}`);
    }
    // The tripwire is armed: a PostgreSQL target on this computer needs no confirmation (elsewhere it does: DEP-01A) and reaches the driver import.
    const postgres = execute(behind, MIGRATE, [], cleanEnv({ DATABASE_URL: "postgresql://user:password@localhost/fixture" }), true);
    assert.equal(postgres.status, 1);
    assert.ok(existsSync(hit), "PostgreSQL target passes the guard and hits the armed tripwire");
    assert.doesNotMatch(postgres.output, /Refused/);
    assert.equal(await storeFingerprint(behindStore), behindPrint, "refused db:migrate changed nothing");

    // AC-05: the exact target (given relative to the root) migrates everything in one run.
    const confirmed = execute(behind, MIGRATE, ["--confirm", INSTITUTIONAL], cleanEnv());
    assert.equal(confirmed.status, 0, confirmed.output);
    assert.match(confirmed.stdout, /Database migrations applied \(pglite\)\./);
    assert.equal(await journalRows(behindStore), NEWEST);

    // D-3(d): a database newer than the checkout warns and changes nothing.
    const older = projectRoot(run, "older-checkout", NEWEST - 1);
    const olderStore = path.join(older, INSTITUTIONAL);
    copyStore(freshStore, olderStore);
    const olderPrint = await storeFingerprint(olderStore);
    const warned = execute(older, PREPARE, [], cleanEnv());
    assert.equal(warned.status, 0, warned.output);
    assert.match(warned.stderr, new RegExp(`Warning: the institutional database has a migration newer than this checkout's newest \\(${ENTRIES[NEWEST - 2].tag}\\)\\. Nothing will be migrated`));
    assert.match(warned.stdout, /Database ready/);
    const warnedMigrate = execute(older, MIGRATE, ["--confirm", INSTITUTIONAL], cleanEnv());
    assert.equal(warnedMigrate.status, 0, warnedMigrate.output);
    assert.match(warnedMigrate.stderr, /newer than this checkout/);
    assert.equal(await storeFingerprint(olderStore), olderPrint, "nothing applied to a newer database");

    // AC-04: unprotected targets still migrate automatically, with the institutional folder present beside them.
    const elsewhere = path.join(run.root, "disposable-copy");
    copyStore(behindTemplate, elsewhere);
    const disposable = execute(behind, MIGRATE, [], cleanEnv({ PGLITE_DATA_DIR: elsewhere }));
    assert.equal(disposable.status, 0, disposable.output);
    assert.equal(await journalRows(elsewhere), NEWEST);
    const memory = execute(behind, MIGRATE, [], cleanEnv({ PGLITE_DATA_DIR: "memory://" }));
    assert.equal(memory.status, 0, memory.output);
    const reviewCopy = path.join(run.root, "review-copy");
    copyStore(behindTemplate, reviewCopy);
    const review = reviewEnvironment(reviewCopy, reviewSession());
    const reviewEnv = cleanEnv(Object.fromEntries(Object.entries(review).filter(([key]) => /^(DATABASE_URL|PGLITE_DATA_DIR|BETTER_AUTH_|GOOGLE_|VERCEL|npm_lifecycle_event)/.test(key))));
    const reviewed = execute(behind, PREPARE, [], reviewEnv);
    assert.equal(reviewed.status, 0, reviewed.output);
    assert.equal(await journalRows(reviewCopy), NEWEST);

    return [
      `Absent institutional folder: created, migrated to ${NEWEST} and seeded; at the newest level preparation keeps every row`,
      "One migration behind: db:prepare, predev, prestart and auth:bootstrap refuse plainly (no stack); schema, sequences and rows unchanged",
      "Populated database without a journal refused and left without a drizzle schema; a store auth:bootstrap creates at import still counts as fresh",
      "Protected however reached: a respelled path is refused; through a junction PGlite cannot open and nothing migrates; db:migrate refuses before import",
      "db:migrate with no/empty/wrong/other --confirm refuses before any database import; the exact target migrates in one run",
      "A database newer than the checkout warns and is left unchanged; disposable, memory:// and ux:review targets still migrate automatically",
      `${children} child processes, all in synthetic project roots under the owned run`,
    ];
  } finally {
    removeOwnedRun(run);
  }
}
