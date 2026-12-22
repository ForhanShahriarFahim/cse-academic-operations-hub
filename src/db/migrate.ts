import { existsSync } from "node:fs";
import path from "node:path";
import { databaseCommand, isCommand } from "./command";
import { journalEntries, migrationStatus, type MigrationStatus, type ReadQuery } from "./migration-status";
import { isBuildProcess } from "./environment";
import { confirmsTarget, databaseTarget, isProductionPostgres, isProtectedTarget, loadDatabaseEnvironment, type DatabaseTarget } from "./target";
import { backfillTimeGrids, type GridDb } from "./time-grid-backfill";

const RUNBOOK = "docs/operations/DATABASE_RECOVERY.md";
export const DEPLOYMENT_RUNBOOK = "docs/operations/DEPLOYMENT.md";
/** Any constant works; every checkout must use the same one. */
const MIGRATION_LOCK = "portal-database-migration";

/** A database command stopped on purpose and changed nothing; the message is for the operator. */
export class DatabaseRefusedError extends Error {
  constructor(message: string) { super(message); this.name = "DatabaseRefusedError"; }
}

/** BUG-AUTO-MIGRATE, DEP-01A D-4: automatic preparation found pending migrations on a protected database. */
export class MigrationRefusedError extends DatabaseRefusedError {
  constructor(message: string) { super(message); this.name = "MigrationRefusedError"; }
}

const confirmCommand = (label: string) => `npm run db:migrate '--' --confirm "${label}"`;

function refusal(target: DatabaseTarget, status: MigrationStatus): string {
  const first = status.pending[0]?.tag;
  const last = status.pending.at(-1)?.tag;
  if (target.mode === "postgresql") {
    return [
      "Refused: this production PostgreSQL database needs migrations, and only db:migrate applies them there.",
      `Target: ${target.label}`,
      `Applied: ${status.empty ? "none; the database is empty" : status.journal ? `${status.applied} migration(s), last ${status.lastApplied}` : "no migration journal found"}`,
      `Pending: ${status.pending.length} (${first === last ? first : `${first} … ${last}`})`,
      "Nothing was changed.",
      "",
      `Follow ${DEPLOYMENT_RUNBOOK}: take and verify a backup, then run`,
      `  ${confirmCommand(target.label)}`,
    ].join("\n");
  }
  return [
    "Refused: this checkout would migrate the institutional database, and automatic preparation never does that.",
    `Target: ${target.label}`,
    status.journal
      ? `Applied: ${status.applied} migration(s), last ${status.lastApplied}`
      : "Applied: no migration journal found (an existing database the migrations have never been recorded on)",
    `Pending: ${status.pending.length} (${first === last ? first : `${first} … ${last}`})`,
    "Nothing was changed.",
    "",
    `Migrating the institutional database is a separate, backed-up operation (${RUNBOOK}):`,
    "  1. Stop every writer: npm run dev, npm start, db:* and auth:bootstrap commands, Playwright.",
    "  2. Take a cold backup and verify it, as the runbook describes.",
    `  3. ${confirmCommand(target.label)}`,
    "  4. Start the server again.",
    "",
    "To work on this branch without institutional data, set PGLITE_DATA_DIR to a disposable copy or run npm run ux:review.",
  ].join("\n");
}

/**
 * Apply pending migrations to the selected database. On the institutional PGlite
 * directory (D-1) it first checks, without writing, whether anything is pending
 * and refuses unless `confirmed` (only `db:migrate --confirm` sets it). Production
 * PostgreSQL (DEP-01A D-4) is treated the same way, even when it is empty.
 */
export async function migrateDatabase(options: { confirmed?: boolean } = {}) {
  loadDatabaseEnvironment();
  const target = databaseTarget();
  const migrationsFolder = path.join(process.cwd(), "drizzle");
  // Decided before opening: an absent or uninitialized folder is a first-time setup (D-3a).
  const existed = isProtectedTarget(target) && !isBuildProcess()
    && existsSync(path.join(target.directory, "PG_VERSION"));
  const { db, databaseMode } = await import("./index");

  if (isProtectedTarget(target) && !isBuildProcess()) {
    const { sql } = await import("drizzle-orm");
    const query: ReadQuery = (text) => db.execute(sql.raw(text)) as unknown as ReturnType<ReadQuery>;
    const status = await migrationStatus(query, journalEntries(migrationsFolder));
    if (status.ahead) {
      console.warn(`Warning: the institutional database has a migration newer than this checkout's newest (${journalEntries(migrationsFolder).at(-1)?.tag}). Nothing will be migrated; check out the branch that matches it.`);
    }
    // A store with no journal and no tables is new, even if it was created just now by this process.
    const fresh = !existed || status.empty;
    if (status.pending.length > 0 && !fresh && !options.confirmed) throw new MigrationRefusedError(refusal(target, status));
  }

  if (isProductionPostgres(target) && !options.confirmed && !isBuildProcess()) {
    const { sql } = await import("drizzle-orm");
    const status = await migrationStatus((text) => db.execute(sql.raw(text)) as unknown as ReturnType<ReadQuery>, journalEntries(migrationsFolder));
    if (status.ahead) console.warn("Warning: this database has a migration newer than this checkout's newest. Use the version of the app that matches it.");
    if (status.pending.length > 0) throw new MigrationRefusedError(refusal(target, status));
    // Up to date: write nothing, so an account that cannot change tables is enough.
    return;
  }

  if (databaseMode === "pglite") {
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder });
  } else {
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const { sql } = await import("drizzle-orm");
    // Runs started together take turns (DEP-01A F-4). The lock lives in its own transaction beside the
    // migration's, so it ends with this process and also holds through a transaction-pooling proxy.
    await db.transaction(async (lock) => {
      await lock.execute(sql`select pg_advisory_xact_lock(hashtext(${MIGRATION_LOCK}))`);
      await migrate(db, { migrationsFolder });
      await fillTimeGrids(db);
    });
    return;
  }
  await fillTimeGrids(db);
}

/** RUT-04: terms created before term grids get the periods they were drawn with. */
async function fillTimeGrids(db: unknown) {
  const filled = await backfillTimeGrids(db as GridDb);
  if (filled.length) console.log(`Term grids created for ${filled.length} existing term(s).`);
}

/** Print a refusal plainly; anything else keeps its stack. */
export function reportDatabaseError(error: unknown) {
  console.error(error instanceof DatabaseRefusedError ? error.message : error);
}

/** Decide before any database module is imported, so a refused migration opens nothing (D-4). */
async function migrateCommand(args: string[]): Promise<number> {
  const { target, preview } = databaseCommand("db:migrate", args);
  if (preview) return 0;
  let confirmed = false;
  if (isProtectedTarget(target)) {
    const flag = args.indexOf("--confirm");
    const confirmation = flag >= 0 ? args[flag + 1] : undefined;
    if (!confirmsTarget(target, confirmation)) {
      console.error(confirmation
        ? "Refused: --confirm does not match the target above. Nothing was changed."
        : "Refused: this is the institutional database (the default directory). Nothing was changed.");
      console.error(`Migrating it is a separate, backed-up operation (${RUNBOOK}): stop every writer and take a verified cold backup first.`);
      console.error("Then repeat the target exactly (the quoted '--' also survives PowerShell):");
      console.error(`  ${confirmCommand(target.label)}`);
      console.error("Preview the target without opening it: npm run db:show-target");
      return 1;
    }
    confirmed = true;
  } else if (isProductionPostgres(target)) {
    const flag = args.indexOf("--confirm");
    const confirmation = flag >= 0 ? args[flag + 1] : undefined;
    if (!confirmsTarget(target, confirmation)) {
      console.error(confirmation
        ? "Refused: --confirm does not match the target above. Nothing was changed."
        : "Refused: this is a production PostgreSQL database. Nothing was changed.");
      console.error(`Take and verify a backup first (${DEPLOYMENT_RUNBOOK}). Then repeat the target exactly (the quoted '--' also survives PowerShell):`);
      console.error(`  ${confirmCommand(target.label)}`);
      console.error("Preview the target without opening it: npm run db:show-target");
      return 1;
    }
    confirmed = true;
  }
  await migrateDatabase({ confirmed });
  const { databaseMode } = await import("./index");
  console.log(`Database migrations applied (${databaseMode}).`);
  return 0;
}

if (isCommand("/src/db/migrate.ts")) {
  migrateCommand(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      reportDatabaseError(error);
      process.exit(1);
    });
}
