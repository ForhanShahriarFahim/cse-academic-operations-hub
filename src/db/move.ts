/**
 * DEP-01B1: move the portal's data from a verified PGlite backup into a new PostgreSQL database.
 *
 *   npm run db:move '--' --from "<backup folder>" --confirm "<target>"
 *   npm run db:move '--' --from "<backup folder>" --check          compares only
 *   npm run db:move '--' --show-target                             opens nothing
 *
 * The target must be named exactly, empty and at this app's migration level. Everything happens in
 * one transaction, and it is kept only if every table reads back the same. Output holds table names
 * and counts, never contents. It uses its own connections, not the app's database module.
 */
import type { PGlite } from "@electric-sql/pglite";
import type { Client } from "pg";
import { databaseCommand, isCommand } from "./command";
import { DatabaseConfigurationError } from "./environment";
import { journalEntries, migrationStatus, type MigrationStatus } from "./migration-status";
import { BackupRefusedError, copyVerifiedBackup, leftoverCopies, resolveBackup, type PrivateCopy } from "./move-source";
import type { Session, Table } from "./move-copy";
import { confirmsTarget, type DatabaseTarget } from "./target";
import { tlsProblem } from "./tls";

type PostgresTarget = Extract<DatabaseTarget, { mode: "postgresql" }>;
const RUNBOOK = "docs/operations/DEPLOYMENT.md";
/** Rows that the migrations themselves create. Any later change to them would also be in the audit history. */
const CREATED_BY_MIGRATIONS = new Set(["institution_profile", "institutional_decisions", "term_context"]);
const UNCHANGED = "The target was not changed.";

class MoveRefusedError extends Error {
  constructor(message: string) { super(message); this.name = "MoveRefusedError"; }
}

/** What was being done, for a fault whose own message may not name the table. Never holds a value. */
let step = "starting";

const plural = (count: number, word: string) => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
const some = (names: string[]) => names.length > 5 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : names.join(", ");

function requireLevel(status: MigrationStatus, which: "backup" | "target", label: string): void {
  if (status.ahead) throw new MoveRefusedError(`Refused: the ${which} is newer than this version of the app. Use the version that matches it.`);
  if (!status.pending.length) return;
  throw new MoveRefusedError(which === "backup"
    ? `Refused: the backup is older than this version of the app (${plural(status.pending.length, "migration")} behind). Migrate the local database first, then take a new backup.`
    : `Refused: the target needs ${plural(status.pending.length, "migration")} first. Run: npm run db:migrate '--' --confirm "${label}"`);
}

/** D-3, D-7: how the target was made, and which migrations it has. */
async function requireSuitableTarget(target: Session, label: string): Promise<void> {
  const { rows: [database] } = await target.query<{ encoding: string; about: Record<string, string | null> }>(
    "select pg_encoding_to_char(d.encoding) as encoding, to_jsonb(d) as about from pg_database d where d.datname = current_database()");
  // The names of these columns differ between versions. "b" is PostgreSQL 17's built-in provider, "i" is ICU.
  const { datlocprovider: provider = "c", datcollate, datlocale } = database.about;
  const order = provider === "b" ? datlocale : provider === "c" ? datcollate : `${provider} ${datlocale ?? database.about.daticulocale}`;
  if (database.encoding !== "UTF8" || !/^(?:C|POSIX|C\.UTF-?8)$/i.test(order ?? "")) {
    throw new MoveRefusedError([
      `Refused: the target must use UTF-8 and sort by character code, as the portal does today. It uses ${database.encoding} and ${order}.`,
      "Create a new database with:",
      `  create database "${label.slice(label.indexOf("/") + 1)}" template template0 encoding 'UTF8' lc_collate 'C' lc_ctype 'C';`,
    ].join("\n"));
  }
  requireLevel(await migrationStatus((text) => target.query(text), journalEntries()), "target", label);
}

/** D-3: nothing is replaced. Returns the target's own checks, all of them on. */
async function requireEmptyTarget(target: Session, tables: Table[]) {
  const copy = await import("./move-copy");
  const { rows: [access] } = await target.query<{ owner: boolean }>("select coalesce(bool_and(pg_has_role(current_user, relowner, 'usage')), false) as owner from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')");
  if (!access.owner) throw new MoveRefusedError(`Refused: this account does not own the tables. Use the owner account (${RUNBOOK}, Database accounts).`);
  const used = (await copy.tablesWithRows(target, tables)).filter((name) => !CREATED_BY_MIGRATIONS.has(name));
  if (used.length) throw new MoveRefusedError(`Refused: the target already holds data (${some(used)}). Use a new, empty database.`);
  const guards = await copy.readGuards(target);
  if (guards.some((guard) => guard.state !== "O")) throw new MoveRefusedError("Refused: some of the target's own checks are switched off. Use a new, empty database.");
  return guards;
}

async function readBoth(source: Session, target: Session): Promise<Table[]> {
  const { differentTables, readTables } = await import("./move-copy");
  const [ours, theirs] = [await readTables(source), await readTables(target)];
  const different = differentTables(ours, theirs);
  if (different.length) throw new MoveRefusedError(`Refused: these tables are not the same in the backup and the target: ${some(different)}.`);
  return theirs;
}

async function move(source: Session, target: Client, label: string): Promise<void> {
  const copy = await import("./move-copy");
  step = "locking the target's tables";
  const tables = await readBoth(source, target);
  await target.query(`lock table ${copy.tableList(tables)} in access exclusive mode`);
  const guards = await requireEmptyTarget(target, tables);

  // D-4: rows the portal accepted under older rules move as they are. Links between tables stay checked.
  const paused = guards.filter((guard) => guard.onInsert);
  await target.query(`truncate ${copy.tableList(tables)}`);
  for (const guard of paused) await copy.switchGuard(target, guard, false);
  const ordered = await copy.fillingOrder(target, tables);
  for (const table of ordered) {
    step = `copying ${table.name}`;
    await copy.copyTable(source, target, table);
  }
  step = "setting the counters";
  const counters = await copy.readCounters(source);
  await copy.setCounters(target, counters);
  for (const guard of paused) await copy.switchGuard(target, guard, true);

  // D-6: read everything again on both sides, inside the same transaction.
  const different: string[] = [];
  let rows = 0;
  for (const table of tables) {
    step = `comparing ${table.name}`;
    const [ours, theirs] = [await copy.contentsOf(source, table, "source"), await copy.contentsOf(target, table, "target")];
    if (ours.rows !== theirs.rows || ours.inOrder !== theirs.inOrder) different.push(table.name);
    rows += theirs.rows;
    if (theirs.rows) console.log(`  ${table.name}: ${theirs.rows.toLocaleString("en-US")}`);
  }
  step = "comparing the counters and checks";
  different.push(...copy.differentCounters(counters, await copy.readCounters(target)));
  if (JSON.stringify(await copy.readGuards(target)) !== JSON.stringify(guards)) different.push("the target's own checks");
  if (different.length) throw new MoveRefusedError(`Stopped: the copy is not the same as the backup (${some(different)}).`);
  const left = await copy.countLeftBehind(source);

  step = "finishing";
  try {
    await target.query("commit");
  } catch {
    throw new Error(`The connection failed while finishing, so it is not known whether the move was kept. Run the same command with --check instead of --confirm "${label}". If the target holds no data, start again.`);
  }
  console.log(`Moved ${plural(rows, "row")} in ${plural(tables.length, "table")}; every table and counter reads back the same.`);
  console.log(`Left behind: ${plural(left.sessions, "session")}, ${plural(left.signIns, "unfinished sign-in")}, ${plural(left.links, "unused setup or reset link")}, and Google tokens of ${plural(left.tokens, "account")}. Everyone signs in again.`);
}

/** D-6: the same comparison later. Row order is not compared, because ordinary use changes it. */
async function check(source: Session, target: Session): Promise<number> {
  const copy = await import("./move-copy");
  const tables = await readBoth(source, target);
  const different: string[] = [];
  for (const table of tables) {
    step = `comparing ${table.name}`;
    // What was left behind is not expected in the target, and new sign-ins there are not a fault.
    const [ours, theirs] = [await copy.contentsOf(source, table, "source"), await copy.contentsOf(target, table, "source")];
    if (ours.rows === theirs.rows && ours.anyOrder === theirs.anyOrder) continue;
    different.push(table.name);
    console.log(`  different: ${table.name} (backup ${ours.rows.toLocaleString("en-US")}, target ${theirs.rows.toLocaleString("en-US")} rows)`);
  }
  const counters = copy.differentCounters(await copy.readCounters(source), await copy.readCounters(target));
  for (const name of counters) console.log(`  different: counter ${name}`);
  if (different.length + counters.length) {
    console.error(`Not the same: ${plural(different.length, "table")} and ${plural(counters.length, "counter")} differ. This is expected once people use the new database. Nothing was changed.`);
    return 1;
  }
  console.log(`The same: ${plural(tables.length, "table")} and every counter. Nothing was changed.`);
  return 0;
}

/** One transaction on the target. Without a commit, ending the connection undoes everything. */
async function withTarget<T>(database: PostgresTarget, readOnly: boolean, work: (target: Client) => Promise<T>): Promise<T> {
  const { Client: Remote } = await import("pg");
  const { TEXT_SETTINGS } = await import("./move-copy");
  const target = new Remote({ connectionString: database.url, connectionTimeoutMillis: 15_000, keepAlive: true, application_name: "portal db:move" });
  // A lost connection also fails the query that is running, which reports it.
  target.on("error", () => {});
  try {
    step = "connecting to the target";
    await target.connect();
    await target.query(readOnly ? "begin transaction isolation level repeatable read read only" : "begin");
    for (const setting of [...TEXT_SETTINGS, "statement_timeout = 0", "idle_in_transaction_session_timeout = 0", "lock_timeout = '10s'"]) await target.query(`set local ${setting}`);
    step = "checking the target";
    await requireSuitableTarget(target, database.label);
    return await work(target);
  } finally {
    await target.end().catch(() => {});
  }
}

/** Refuse an unsuitable target before any private data is copied. The move checks again once the tables are locked. */
const inspectTarget = (database: PostgresTarget, checking: boolean) => withTarget(database, true, async (target) => {
  const { rows: [server] } = await target.query<{ version: string }>("select current_setting('server_version') as version");
  console.log(`Server: PostgreSQL ${server.version}`);
  if (!checking) await requireEmptyTarget(target, await (await import("./move-copy")).readTables(target));
});

async function withDatabases(copy: PrivateCopy, database: PostgresTarget, checking: boolean): Promise<number> {
  const { PGlite: Local } = await import("@electric-sql/pglite");
  const { TEXT_SETTINGS } = await import("./move-copy");
  let local: PGlite | undefined;
  try {
    step = "opening the backup copy";
    local = new Local(copy.directory);
    await local.waitReady;
    const source = local as unknown as Session;
    for (const setting of TEXT_SETTINGS) await local.exec(`set ${setting}`);
    await local.exec("begin transaction isolation level repeatable read read only");
    requireLevel(await migrationStatus((text) => local!.query(text), journalEntries()), "backup", database.label);

    return await withTarget(database, checking, async (target) => {
      if (checking) return check(source, target);
      await move(source, target, database.label);
      return 0;
    });
  } finally {
    await local?.close().catch(() => {});
  }
}

/** Decide before any database module is imported, so a refusal opens nothing. */
async function moveCommand(args: string[]): Promise<number> {
  const { target, preview } = databaseCommand("db:move", args);
  if (preview) return 0;
  const refuse = (...lines: string[]) => { console.error([...lines, UNCHANGED].join("\n")); return 1; };
  const value = (name: string) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
  if (target.mode !== "postgresql") return refuse("Refused: the target must be a PostgreSQL database. Set DATABASE_URL to the owner account's address.");
  const problem = target.local ? null : tlsProblem(target.url);
  if (problem) return refuse(`Refused: DATABASE_URL ${problem} The move sends private data to another computer.`);
  const checking = args.includes("--check");
  const confirmation = value("--confirm");
  if (!checking && !confirmsTarget(target, confirmation)) {
    return refuse(confirmation ? "Refused: --confirm does not match the target above." : "This moves the backup's data into the target above, which must be new and empty.",
      `Read ${RUNBOOK} first. To go ahead, repeat the target exactly:`, `  npm run db:move '--' --from "<backup folder>" --confirm "${target.label}"`);
  }

  let copy: PrivateCopy | undefined;
  const tidy = () => {
    if (copy && !copy.remove()) console.error(`A private temporary copy could not be removed. Delete it: ${copy.directory}`);
    copy = undefined;
  };
  process.once("SIGINT", () => { console.error(`Interrupted while ${step}. Run --check to see the state of the target.`); tidy(); process.exit(130); });
  try {
    const folder = resolveBackup(value("--from"));
    for (const old of leftoverCopies()) console.error(`Note: a private copy from an earlier run is still here. If no other move is running, delete it: ${old}`);
    await inspectTarget(target, checking);
    step = "copying the backup";
    copy = copyVerifiedBackup(folder);
    console.log(`Backup: ${folder} (${plural(copy.files, "file")}, all as listed)`);
    return await withDatabases(copy, target, checking);
  } catch (error) {
    if (error instanceof BackupRefusedError) return refuse(`Refused: ${error.message}`);
    if (error instanceof MoveRefusedError) return refuse(error.message);
    if (step === "finishing" && error instanceof Error) { console.error(error.message); return 1; }
    // Database errors can quote the row they failed on (BUG-LOG-PRIVACY).
    const { withoutValues } = await import("./error-privacy");
    const clean = withoutValues(error) as Error & { code?: string; table?: string; constraint?: string };
    const details = [clean.code, clean.table, clean.constraint].filter(Boolean).join(", ");
    return refuse(`Stopped while ${step}: ${clean.message}${details ? ` (${details})` : ""}`);
  } finally {
    tidy();
  }
}

if (isCommand("/src/db/move.ts")) {
  moveCommand(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(error instanceof DatabaseConfigurationError ? error.message : "The command could not start.");
      process.exit(1);
    });
}
