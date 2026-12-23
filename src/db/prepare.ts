import { databaseCommand, isCommand } from "./command";
import { DEPLOYMENT_RUNBOOK, DatabaseRefusedError, reportDatabaseError } from "./migrate";
import { databaseTarget, isProductionPostgres } from "./target";

export async function prepareDatabase() {
  const { and, eq, sql } = await import("drizzle-orm");
  const { academicTerms, auditEvents } = await import("./schema");
  const { db, databaseMode } = await import("./index");
  const { migrateDatabase } = await import("./migrate");
  const { seedDatabase } = await import("./seed");
  await migrateDatabase();
  const existingTerms = await db.select({ id: academicTerms.id }).from(academicTerms).limit(1);

  const target = databaseTarget();
  if (existingTerms.length === 0 && isProductionPostgres(target)) {
    // DEP-01A D-3: the development dataset must never appear in a real database by itself.
    throw new DatabaseRefusedError([
      "Stopped: this production PostgreSQL database has no academic terms. The development dataset is never loaded into one automatically.",
      `Target: ${target.label}`,
      "Nothing was loaded.",
      "",
      "Restore or move the real data into it, or, to start from the Summer 2026 source routine, run:",
      `  npm run db:load-source '--' --confirm "${target.label}"`,
      `See ${DEPLOYMENT_RUNBOOK}.`,
    ].join("\n"));
  }
  if (existingTerms.length === 0) {
    console.log(`No academic terms found; loading the verified development dataset (${databaseMode}).`);
    await seedDatabase();
  } else {
    // The source load writes many tables one after another and marks itself completed at the end.
    const [unfinished] = await db.select({ id: auditEvents.id }).from(auditEvents)
      .where(and(eq(auditEvents.action, "database.reset"), sql`${auditEvents.detail}->>'state' = 'started'`)).limit(1);
    if (unfinished) {
      console.warn(`WARNING: an earlier load of the source data into this database (${databaseMode}) did not finish, so its records may be incomplete.`);
      console.warn("Nothing was changed. If this is a development database, delete its folder or use db:reset, then load it again.");
    } else console.log(`Database ready (${databaseMode}); existing academic data preserved.`);
  }
}

if (isCommand("/src/db/prepare.ts")) {
  Promise.resolve().then(async () => {
    if (!databaseCommand("db:prepare", process.argv.slice(2)).preview) await prepareDatabase();
  })
    .then(() => process.exit(0))
    .catch((error) => {
      reportDatabaseError(error);
      process.exit(1);
    });
}
