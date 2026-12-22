/**
 * DEP-01A child probe, run only against a pinned disposable database:
 *   health      — the real health route's status and body
 *   connections — the real database module: one shared pool, and recovery from dropped connections
 */
import assert from "node:assert/strict";
import path from "node:path";
import { sql } from "drizzle-orm";
import { pinnedTarget } from "./pinned";
import type * as DbModule from "../../../src/db";

if (!pinnedTarget()) throw new Error("The deployment probe only runs inside a pinned child process.");
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const INDEX = path.join(REPO_ROOT, "src/db/index.ts");
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A fresh copy of the database module, as each compiled server bundle has its own. */
function copyOfDatabaseModule(): typeof DbModule {
  delete require.cache[INDEX];
  return require(INDEX) as typeof DbModule;
}

async function health() {
  const route = require(path.join(REPO_ROOT, "src/app/api/health/route.ts")) as { GET(): Promise<Response> };
  const response = await route.GET();
  console.log(JSON.stringify({ code: response.status, body: await response.json(), cache: response.headers.get("cache-control") }));
}

async function connections() {
  const uncaught: string[] = [];
  process.on("uncaughtException", (error) => uncaught.push(error.message));
  const copies = [copyOfDatabaseModule(), copyOfDatabaseModule(), copyOfDatabaseModule()];
  assert.notEqual(copies[0], copies[1]);
  await Promise.all(copies.flatMap(({ db }) => Array.from({ length: 20 }, () => db.execute(sql`select pg_sleep(0.05)`))));
  const { db } = copies[0];
  const others = sql`from pg_stat_activity where datname = current_database() and usename = current_user and pid <> pg_backend_pid()`;
  const open = Number((await db.execute<{ n: number }>(sql`select count(*)::int as n ${others}`)).rows[0].n) + 1;

  // Every idle connection is dropped by the server.
  await db.execute(sql`select pg_terminate_backend(pid) ${others}`);
  await wait(400);
  await Promise.all(Array.from({ length: 10 }, () => db.execute(sql`select 1`)));

  // A connection is dropped while a transaction holds it and no query is running.
  const lost = await db.transaction(async (tx) => {
    const pid = Number((await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)).rows[0].pid);
    await copies[1].db.execute(sql`select pg_terminate_backend(${pid})`);
    await wait(400);
    await tx.execute(sql`select 1`);
  }).then(() => "kept", () => "lost");
  await Promise.all(Array.from({ length: 10 }, () => copies[2].db.execute(sql`select 1`)));
  await wait(200);
  console.log(JSON.stringify({ open, lost, uncaught }));
}

const work = process.argv[2] === "health" ? health : connections;
work().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
