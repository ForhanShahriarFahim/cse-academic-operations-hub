/**
 * DEP-01A D-3: load the Summer 2026 source routine into an empty PostgreSQL database on purpose.
 *
 * `npm run db:prepare` does this by itself only on local development databases. Anywhere else the
 * operator names the target here. It never replaces data: one existing record is enough to refuse.
 */
import { databaseCommand, isCommand } from "./command";
import { DEPLOYMENT_RUNBOOK, DatabaseRefusedError, reportDatabaseError } from "./migrate";
import { confirmsTarget } from "./target";

const MUST_BE_EMPTY = ["academic_terms", "teachers", "courses", "rooms", "batches", "students", "meetings"] as const;

/** Decide before any database module is imported, so a refusal opens nothing. */
async function loadSourceCommand(args: string[]): Promise<number> {
  const { target, preview } = databaseCommand("db:load-source", args);
  if (preview) return 0;
  if (target.mode !== "postgresql") {
    console.error("Refused: this command is only for PostgreSQL. An empty local database is filled by npm run db:prepare. Nothing was changed.");
    return 1;
  }
  const flag = args.indexOf("--confirm");
  const confirmation = flag >= 0 ? args[flag + 1] : undefined;
  if (!confirmsTarget(target, confirmation)) {
    console.error(confirmation ? "Refused: --confirm does not match the target above. Nothing was changed." : "Nothing was changed.");
    console.error(`This loads the Summer 2026 source routine into an empty database (${DEPLOYMENT_RUNBOOK}). To go ahead, repeat the target exactly:`);
    console.error(`  npm run db:load-source '--' --confirm "${target.label}"`);
    return 1;
  }

  const { migrateDatabase } = await import("./migrate");
  await migrateDatabase();
  const { db } = await import("./index");
  const { sql } = await import("drizzle-orm");
  for (const table of MUST_BE_EMPTY) {
    const { rows } = await db.execute<{ present: boolean }>(sql`select exists (select 1 from ${sql.identifier(table)}) as present`);
    if (rows[0]?.present) throw new DatabaseRefusedError(`Refused: ${table} already has records, and this command never replaces data. Nothing was changed.`);
  }
  const { seedDatabase } = await import("./seed");
  await seedDatabase("db:load-source");
  return 0;
}

if (isCommand("/src/db/load-source.ts")) {
  loadSourceCommand(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      reportDatabaseError(error);
      process.exit(1);
    });
}
