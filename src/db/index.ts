import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres } from "drizzle-orm/node-postgres";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { mkdirSync } from "node:fs";
import path from "node:path";
import * as schema from "./schema";
import { isBuildProcess } from "./environment";
import { keepValuesOutOfErrors } from "./error-privacy";
import { databaseTarget, loadDatabaseEnvironment } from "./target";
import { AsyncLocalStorage } from "node:async_hooks";

// Standalone children use Next's supported loader; initialized Next runtimes keep their environment.
loadDatabaseEnvironment();

// Before anything can fail: query errors never carry the values of the query (BUG-LOG-PRIVACY).
keepValuesOutOfErrors();

const target = databaseTarget();
// Next's build workers load every route to list it. They never need application data, so a build
// gets an isolated in-memory database whatever is configured, and can open no real one (DEP-01A D-2).
const isBuild = isBuildProcess(process.env);
const databaseUrl = target.mode === "postgresql" && !isBuild ? target.url : undefined;

const globalForDb = globalThis as typeof globalThis & {
  __pundraPostgresqlRuntime?: { url: string; pool: Pool };
  __pundraPgliteRuntime?: { directory: string; client: PGlite };
};

export const databaseMode = databaseUrl ? "postgresql" : "pglite";

let database: NodePgDatabase<typeof schema>;

/** A dropped connection is reported here; without listeners it would be an uncaught exception (DEP-01A F-7). */
function openPool(connectionString: string): Pool {
  const pool = new Pool({ connectionString, max: process.env.VERCEL ? 5 : 10, connectionTimeoutMillis: 10_000 });
  // The pool listens only while a connection is idle, so each connection also gets its own listener.
  pool.on("connect", (client) => client.on("error", (error) => {
    console.error(`A database connection was lost and will be replaced: ${error.message}`);
  }));
  pool.on("error", () => {});
  return pool;
}

if (databaseUrl) {
  // Next compiles this module into several server bundles. They share one pool in production too, or
  // each would open its own and the limit would not hold (DEP-01A F-6).
  const cached = globalForDb.__pundraPostgresqlRuntime;
  if (cached && cached.url !== databaseUrl) {
    throw new Error("PostgreSQL target changed; restart the process before selecting another database.");
  }
  const pool = cached?.pool ?? openPool(databaseUrl);
  globalForDb.__pundraPostgresqlRuntime = { url: databaseUrl, pool };

  database = drizzlePostgres(pool, { schema });
} else {
  // Zero-configuration local development database. Production deployments can
  // keep using a normal PostgreSQL DATABASE_URL without changing application code.
  const dataDirectory = isBuild
    ? "memory://"
    : (target as Extract<typeof target, { mode: "pglite" }>).directory;
  // Next can compile this bootstrap into multiple server modules. Embedded
  // clients must share one live store in production too, before readiness awaits.
  // Build workers must neither consume nor replace that runtime client.
  const cached = isBuild ? undefined : globalForDb.__pundraPgliteRuntime;
  if (cached && cached.directory !== dataDirectory) {
    throw new Error("PGlite target changed; restart the process before selecting another database.");
  }
  if (!cached && !isBuild && !dataDirectory.startsWith("memory://")) mkdirSync(path.dirname(dataDirectory), { recursive: true });
  const client = cached?.client ?? new PGlite(dataDirectory);

  if (!isBuild && !cached) {
    globalForDb.__pundraPgliteRuntime = { directory: dataDirectory, client };
  }

  database = drizzlePglite(client, { schema }) as unknown as NodePgDatabase<typeof schema>;
}

type Transaction = Parameters<Parameters<typeof database.transaction>[0]>[0];
const transactionScope = new AsyncLocalStorage<Transaction>();

/**
 * Term actions enclose their existing readers, guards and audited savepoints in
 * one transaction. The scope is asynchronous-request-local, never process-wide.
 * Outside that scope the original database is used unchanged. Nested transaction
 * calls remain real Drizzle savepoints, so caught domain errors roll back writes.
 */
export function inDatabaseTransaction<T>(tx: Transaction, work: () => Promise<T>): Promise<T> {
  return transactionScope.run(tx, work);
}
/** pg 8.20 deprecates concurrent queries on one client. Keep pool reads
 * parallel, but explicitly sequence lazy reads on a transaction connection. */
export async function databaseReadBatch<T extends readonly (() => unknown)[]>(reads: [...T], forceSerial = false): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const values: unknown[] = [];
  if (forceSerial || transactionScope.getStore()) {
    for (const read of reads) values.push(await read());
  } else values.push(...await Promise.all(reads.map(read => read())));
  return values as { [K in keyof T]: Awaited<ReturnType<T[K]>> };
}
export const db: typeof database = new Proxy(database, {
  get(target, property) {
    const reader = transactionScope.getStore() ?? target;
    const value = Reflect.get(reader, property, reader);
    return typeof value === "function" ? value.bind(reader) : value;
  },
});
