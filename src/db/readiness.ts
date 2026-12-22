/**
 * DEP-01A D-6: whether the running app can use its database. The migration list is imported, so it
 * is part of the build and always the list this version of the app was made with.
 */
import { sql } from "drizzle-orm";
import journal from "../../drizzle/meta/_journal.json";
import { db } from "./index";
import { migrationStatus, type ReadQuery } from "./migration-status";

export type Readiness = "ready" | "unreachable" | "behind" | "ahead";

export async function databaseReadiness(): Promise<Readiness> {
  const query: ReadQuery = (text) => db.execute(sql.raw(text)) as unknown as ReturnType<ReadQuery>;
  try {
    const status = await migrationStatus(query, journal.entries);
    return status.ahead ? "ahead" : status.pending.length > 0 ? "behind" : "ready";
  } catch (error) {
    // The reason stays in the server log; the public answer says only that the database cannot be used.
    console.error("Database health check failed", error);
    return "unreachable";
  }
}
