/**
 * BUG-LOG-PRIVACY child, run only against a pinned disposable database with the Summer fixture:
 *   errors — faulty queries through the real database module; no synthetic value may remain in the error
 *   guard  — the database module without the library method it relies on
 *   auth   — Better Auth's own log lines through the real provider
 * Reports one JSON line: { lines: string[] }.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { format, inspect } from "node:util";
import { eq, sql, type SQL } from "drizzle-orm";
import { PgPreparedQuery } from "drizzle-orm/pg-core";
import { pinnedTarget } from "./pinned";
import type * as DbModule from "../../../src/db";
import type * as LogModule from "../../../src/lib/auth/log-privacy";
import type * as RouteModule from "../../../src/app/api/auth/[...all]/route";
import * as s from "../../../src/db/schema";
import { isForeignKeyViolation, isUniqueViolation } from "../../../src/lib/db-errors";

if (!pinnedTarget()) throw new Error("The log privacy scenarios only run inside a pinned child process.");
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const load = <T>(file: string) => require(path.join(REPO_ROOT, file)) as T;
const VALUE = "CANARY7f3a";
const EMAIL = `${VALUE}@example.invalid`;
const bytes = Buffer.from(`${VALUE} text of a file`);
/** The value as text, and as the byte lists and hexadecimal a printed file could take. */
const FORMS = [VALUE, VALUE.toLowerCase(), Buffer.from(VALUE).toString("hex"), [...Buffer.from(VALUE)].join(","), [...Buffer.from(VALUE)].join(", "), Buffer.from(VALUE).toString("hex").replace(/..(?=.)/g, "$& ")];
const holdsValue = (text: string) => FORMS.some((form) => text.includes(form));

/** Everything a logger could reach: the printed form, and every own field, hidden ones and causes included. */
function everything(error: unknown): string {
  const seen = new Set<unknown>(), parts = [inspect(error), inspect(error, { depth: 20, showHidden: true, maxStringLength: null, maxArrayLength: null })];
  const walk = (value: unknown) => {
    if (!value || typeof value !== "object" || seen.has(value)) { parts.push(String(value)); return; }
    seen.add(value);
    for (const key of Reflect.ownKeys(value)) walk((value as Record<PropertyKey, unknown>)[key]);
  };
  walk(error);
  return parts.join("\n");
}
type Failed = Error & { query?: string; cause?: Error & { code?: string; table?: string; constraint?: string } };
/** The error of a query that must fail; one that never answers is named instead of stopping the run. */
const failure = (work: Promise<unknown>, label = "query") => new Promise<Failed | null>((resolve, reject) => {
  const limit = setTimeout(() => reject(new Error(`${label}: no answer after 15 seconds`)), 15_000);
  work.then(() => resolve(null), (error: unknown) => resolve(error as Failed)).finally(() => clearTimeout(limit));
});

async function errors(lines: string[]) {
  const { db, databaseMode } = load<typeof DbModule>("src/db/index.ts");
  type Runner = Pick<typeof db, "execute" | "insert" | "query">;
  const [user] = await db.select().from(s.portalUsers).limit(1);
  const [teacher] = await db.select().from(s.teachers).limit(1);
  const [type] = await db.insert(s.leaveTypes).values({ departmentId: teacher.homeDepartmentId!, name: "Medical leave" }).returning();
  const leave = { teacherId: teacher.id, leaveTypeId: type.id, firstDate: "2026-07-01", lastDate: "2026-07-01", days: "1.0", reason: `${VALUE} private reason` };
  const raw = (text: SQL) => (on: Runner) => on.execute(text);
  const postgres = databaseMode === "postgresql";
  const cases: { path: string; name: string; run: (on: Runner) => Promise<unknown>; code?: string; table?: string; constraint?: string; message?: RegExp }[] = [
    { path: "P-1", name: "missing table", run: raw(sql`select * from no_such_table where token = ${VALUE}`), code: "42P01", message: /^relation "no_such_table" does not exist$/ },
    { path: "P-1", name: "relational query", run: (on) => on.query.portalUsers.findFirst({ where: eq(sql`no_such(${s.portalUsers.email})`, VALUE) }), code: "42883", message: /no_such/ },
    { path: "P-1", name: "value used as an object name", run: raw(sql`select ${VALUE}::text::regclass`), code: "42P01", message: /^relation "\[hidden\]" does not exist$/ },
    { path: "P-2", name: "duplicate email", run: (on) => on.insert(s.portalUsers).values([{ email: EMAIL, displayName: "x" }, { email: EMAIL, displayName: "y" }]), code: "23505", table: "portal_users", constraint: "email", message: /^duplicate key value violates unique constraint "/ },
    { path: "P-2", name: "missing required value beside a private reason", run: (on) => on.insert(s.leaveRequests).values({ ...leave, recordedByUserId: sql`null` as never }), code: "23502", table: "leave_requests", message: /^null value in column "recorded_by_user_id"/ },
    { path: "P-2", name: "unknown reference", run: (on) => on.insert(s.authSession).values({ id: "p", token: VALUE, userId: VALUE, expiresAt: new Date() }), code: "23503", table: "auth_session", constraint: "user_id" },
    { path: "P-2", name: "file content", run: (on) => on.insert(s.leaveAttachments).values({ requestId: 999_999, fileName: "a.pdf", contentType: "application/pdf", byteSize: bytes.length, sha256: "x", content: bytes, uploadedByUserId: user.id }), table: "leave_attachments" },
    { path: "P-3", name: "wrong number", run: raw(sql`select ${VALUE}::text::int`), code: "22P02", message: /^invalid input syntax for type integer \[rest hidden\]$/ },
    { path: "P-3", name: "wrong date", run: raw(sql`select ${VALUE}::text::date`), code: "22007", message: /\[rest hidden\]$/ },
    { path: "P-3", name: "wrong JSON", run: raw(sql`select ${`{"a": ${VALUE}}`}::text::jsonb`), code: "22P02" },
    ...(postgres ? [{ path: "P-5", name: "value that cannot be converted", run: raw(sql`select ${{ toPostgres() { throw new Error(`bad ${VALUE}\n    at ${VALUE} (x.ts:1:1)`); } }}`), message: /^\[message hidden\]$/ }] : []),
  ];
  // Control: the same check does find the value in an error that did not pass through the protection.
  const direct = (db as unknown as { $client: import("../database").Queryable }).$client;
  const unprotected = await failure(direct.query("select $1::text::int", [VALUE]));
  assert.ok(unprotected && holdsValue(everything(unprotected)), "the check recognizes a value");
  for (const { path: id, name, run, code, table, constraint, message } of cases) {
    // After P-5 the driver leaves its connection waiting, so the rollback never ends. The error is
    // therefore read where the query fails, inside the transaction; the process exit closes the connection.
    const inside = (start: (query: (on: unknown) => Promise<unknown>) => Promise<unknown>) => id !== "P-5" ? start((on) => run(on as Runner))
      : new Promise((resolve, reject) => { void start((on) => { const query = run(on as Runner); query.then(resolve, reject); return query; }).catch(() => undefined); });
    const settings: [string, () => Promise<unknown>][] = [
      ["alone", () => run(db)], ["in a transaction", () => inside((query) => db.transaction((tx) => query(tx)))],
      ["in a savepoint", () => inside((query) => db.transaction((tx) => tx.transaction((inner) => query(inner))))],
    ];
    for (const [setting, work] of settings) {
      const label = `${id} ${name}, ${setting}`;
      const error = await failure(work(), label);
      assert.ok(error instanceof Error, `${label}: must fail`);
      const text = everything(error);
      assert.ok(!holdsValue(text), `${label}: the value is in the error\n${text.slice(0, 3000)}`);
      // AC-02: what helps to find the fault is still there, also in the printed form.
      const printed = inspect(error), cause = error.cause!;
      assert.match(printed, /Failed query: \S[\s\S]*\nparams: \[\d+ hidden\]/, label);
      assert.match(printed, /\n\s+at .+:\d+:\d+/, `${label}: place in the code`);
      assert.match(error.query!, /\$1/, label);
      if (code) { assert.equal(cause.code, code, label); assert.ok(printed.includes(code), label); }
      if (table) assert.equal(cause.table, table, label);
      if (constraint) assert.ok(cause.constraint?.includes(constraint), `${label}: ${cause.constraint}`);
      if (message) assert.match(cause.message, message, label);
      if (code === "23505" || code === "23503") assert.deepEqual([isUniqueViolation(error), isForeignKeyViolation(error)], [code === "23505", code === "23503"], label);
    }
  }
  lines.push(`AC-01, AC-02, AC-04: ${cases.length} faults (${[...new Set([...cases.map((item) => item.path), ...(postgres ? [] : ["P-4"])])].join(", ")}), each alone, in a transaction and in a savepoint: no value in any field, stack, cause or printed form; query, count, code, table, constraint and place remain`);
  if (postgres) await droppedConnection(db, leave, user.id, lines);
}

/**
 * AC-05: the server ends the connection while a save is running, alone and in a transaction. In a
 * transaction Drizzle then reports its failed rollback instead of the save, so both errors are read.
 */
async function droppedConnection(db: typeof DbModule.db, leave: object, userId: number, lines: string[]) {
  const logged = capture();
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const save = (on: Pick<typeof db, "insert">) => failure(Promise.resolve(on.insert(s.leaveRequests)
    .values({ ...leave, recordedByUserId: sql`(select ${userId}::int from pg_sleep(10))` } as never)), "save on a dropped connection");
  const drop = async () => {
    for (let attempt = 0; attempt < 50; attempt++) {
      await wait(100);
      const { rows } = await db.execute(sql`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and state = 'active' and query like 'insert into "leave_requests"%'`);
      if (rows.length) return;
    }
    throw new Error("the running save was not found");
  };
  const found: (Failed | null)[] = [];
  try {
    found.push((await Promise.all([save(db), drop()]))[0]);
    let inner: Failed | null = null;
    const outer = failure(db.transaction(async (tx) => { inner = await save(tx); throw inner; }), "transaction on a dropped connection");
    await drop();
    const reported = await outer;
    found.push(inner, reported);
    await wait(200);
  } finally { logged.stop(); }
  for (const [index, error] of found.entries()) {
    assert.ok(error instanceof Error);
    assert.ok(!holdsValue(everything(error)), everything(error).slice(0, 2000));
    assert.match(inspect(error), index < 2 ? /Failed query: insert into "leave_requests"/ : /Failed query: rollback/);
    assert.match(error.cause!.message, /terminat|not queryable/);
  }
  assert.match(logged.text(), /A database connection was lost and will be replaced/);
  assert.ok(!holdsValue(logged.text()));
  lines.push(`AC-05: a connection dropped during a save, alone and in a transaction, says so without the values (${[...new Set(found.map((error) => `"${error!.cause!.message}"`))].join(", ")})`);
}

function capture() {
  const parts: string[] = [], original = { log: console.log, warn: console.warn, error: console.error };
  for (const key of ["log", "warn", "error"] as const) console[key] = (...args: unknown[]) => { parts.push(format(...args)); };
  return { text: () => parts.join("\n"), take: () => parts.splice(0).join("\n"), stop: () => { Object.assign(console, original); } };
}

function guard(lines: string[]) {
  const prototype = PgPreparedQuery.prototype as unknown as { queryWithCache?: unknown };
  assert.equal(typeof prototype.queryWithCache, "function", "the installed library has the method");
  delete prototype.queryWithCache;
  assert.throws(() => load("src/db/index.ts"), /^Error: The database module will not start: this version of drizzle-orm has no PgPreparedQuery\.queryWithCache.*private values/);
  assert.equal((globalThis as { __pundraPgliteRuntime?: unknown }).__pundraPgliteRuntime, undefined, "nothing was opened");
  lines.push("AC-08: without the library method the database module refuses to load, says why, and opens nothing");
}

async function auth(lines: string[]) {
  const { db } = load<typeof DbModule>("src/db/index.ts");
  // The library checks no addresses in test mode. The pinned database is already open at this point.
  Object.assign(process.env, { NODE_ENV: "production" });
  const { POST, GET } = load<typeof RouteModule>("src/app/api/auth/[...all]/route.ts");
  const { writeAuthLog } = load<typeof LogModule>("src/lib/auth/log-privacy.ts");
  const origin = process.env.BETTER_AUTH_URL!;
  const logged = capture();
  const report: string[] = [];
  try {
    const post = async (body: string, headers: Record<string, string> = {}) => {
      const response = await POST(new Request(`${origin}/api/auth/sign-in/social`, { method: "POST", headers: { "content-type": "application/json", origin, "x-forwarded-for": "198.51.100.7", ...headers }, body }));
      return { status: response.status, text: logged.take() };
    };
    const clean = (text: string, name: string) => assert.ok(!holdsValue(text) && !/example\.invalid/.test(text), `${name}: ${text}`);
    const addresses: [string, string][] = [
      [`https://elsewhere.invalid/page?email=${EMAIL}&reason=${VALUE} in words`, "https://elsewhere.invalid/page?[hidden]"],
      [`https://${VALUE}:${VALUE}@elsewhere.invalid/#${VALUE}`, "https://elsewhere.invalid/#[hidden]"],
      [`//elsewhere.invalid/${EMAIL}`, "//elsewhere.invalid/[email hidden]"],
      [`data:text/plain,${VALUE}`, "[hidden]"], [`${VALUE} is not an address`, "[hidden]"],
    ];
    for (const [url, shown] of addresses) {
      const { status, text } = await post(JSON.stringify({ provider: "google", callbackURL: url }));
      assert.equal(status, 403, url);
      clean(text, url);
      assert.ok(text.includes(`ERROR [Better Auth]: Invalid callbackURL: ${shown}`), `${url}: ${text}`);
    }
    const foreign = await post(JSON.stringify({ provider: "google" }), { origin: `https://${VALUE}@elsewhere.invalid`, cookie: "a=b" });
    assert.equal(foreign.status, 403);
    clean(foreign.text, "origin");
    assert.match(foreign.text, /Invalid origin: https:\/\/elsewhere\.invalid/);
    // Input the library itself cannot read must not be repeated either.
    for (const body of [`{"provider": ${VALUE}`, JSON.stringify({ provider: VALUE }), JSON.stringify({ provider: { a: VALUE } })]) clean((await post(body)).text, body);
    await GET(new Request(`${origin}/api/auth/callback/google?state=${VALUE}&error=${VALUE}&code=${VALUE}`, { headers: { "x-forwarded-for": "198.51.100.8" } }));
    clean(logged.take(), "callback");
    report.push(`AC-06: Better Auth's lines for ${addresses.length} foreign addresses and a foreign origin name the site and hide the rest; unreadable input and a false callback add nothing`);

    // Attached data. The database error is the real one and stays whole; the others are synthetic Google ones.
    const database = await failure(db.execute(sql`select * from no_such_table where token = ${VALUE}`));
    writeAuthLog("error", "INTERNAL_SERVER_ERROR", database);
    const whole = logged.take();
    clean(whole, "database error");
    assert.match(whole, /ERROR \[Better Auth\]: INTERNAL_SERVER_ERROR[\s\S]*Failed query: select \* from no_such_table[\s\S]*42P01/);
    const refused = Object.assign(new Error(`profile of ${EMAIL} refused`, { cause: new TypeError(VALUE) }), { status: "UNAUTHORIZED", body: { email: EMAIL } });
    writeAuthLog("error", `Unable to link ${EMAIL} %o`, refused, { provider: VALUE, email: EMAIL }, VALUE, "access_denied");
    const line = logged.take();
    clean(line, "attached data");
    assert.match(line, /Unable to link \[email hidden\] %o Error UNAUTHORIZED \[message hidden\]\n\s+at [\s\S]+caused by TypeError \[message hidden\][\s\S]+\[hidden: provider, email\] \[text hidden\] access_denied$/);
    writeAuthLog("warn", refused);
    clean(logged.take(), "error as the message");
    writeAuthLog("warn", "Invalid id token", { provider: "google" });
    assert.match(logged.take(), /WARN \[Better Auth\]: Invalid id token \[hidden: provider\]$/);
    report.push("AC-06: an attached error keeps its name, code and place, attached data only its field names, and a database error its query and code");
  } finally { logged.stop(); }
  lines.push(...report);
}

(async () => {
  const lines: string[] = [], mode = process.argv[2];
  if (mode === "errors") await errors(lines);
  else if (mode === "guard") guard(lines);
  else if (mode === "auth") await auth(lines);
  else throw new Error(`Unknown mode ${mode}`);
  console.log(JSON.stringify({ lines }));
})().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
