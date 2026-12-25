/**
 * DEP-01B3 (docs/specs/DEP-01B3/spec.md): hosted staging preflight, live HTTPS smoke checks,
 * and encrypted PostgreSQL backup/restore drill (matching safe-01-pg-dump-aes256gcm-v1).
 *
 *   npx tsx scripts/verify-staging.ts check-db [--env DATABASE_URL] [--expect-loaded] [--allow-local]
 *   npx tsx scripts/verify-staging.ts smoke --url "https://<staging>.vercel.app" [--password-only] [--bypass-env VAR]
 *     Use the site's main address: Vercel adds its own noindex header to the addresses of single builds.
 *   npx tsx scripts/verify-staging.ts backup-drill --source-env VAR --restore-env VAR --confirm-restore "host:port/db" [--keep-dir "<outside repo>" --key-file "<outside repo and keep-dir>"]
 *   npx tsx scripts/verify-staging.ts self-test   (disposable local PG 17 + compiled app; never opens .data/)
 *
 * backup-drill needs direct (not pooled) owner addresses. Without --keep-dir the encrypted copy and its key are deleted.
 * Output contains labels, counts, timings and pass/fail only — never credentials, connection strings,
 * cookies, keys or database row values.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { rootCertificates } from "node:tls";
import { Client } from "pg";
import { withoutValues } from "../src/db/error-privacy";
import { journalEntries, migrationStatus } from "../src/db/migration-status";
import { tlsProblem } from "../src/db/tls";
import { postgresChildEnv } from "./safety/app-env";
import { pgExe, toolEnv } from "./safety/cluster-control";
import { postgresDatabase, type SafetyHandle } from "./safety/database";
import { fingerprintDatabase, fingerprintDifferences } from "./safety/fingerprint";
import { populateSummerFixture } from "./safety/fixture";
import { PG_BACKUP_FORMAT, type PgBackupManifest } from "./safety/pg-backup";
import { resolvePgBin, withDisposableCluster } from "./safety/pg-cluster";
import { REPO_ROOT, UnsafeTargetError, isWithin } from "./safety/targets";

const SCRATCH = path.join(REPO_ROOT, ".tmp", "dep-01b3");
const REQUIRED_PG_MAJOR = "17";
const APPLICATION_NAME = "portal verify-staging";
const LOCAL_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)$/i;

class StagingRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StagingRefusal";
  }
}

function need(condition: unknown, message: string): asserts condition {
  if (!condition) throw new StagingRefusal(message);
}

/** What pg_dump/pg_restore said, without credentials, row content or anything after the first DETAIL/CONTEXT line. */
export function scrubToolStderr(stderr: string): string {
  const lines = stderr.split(/\r?\n/);
  const end = lines.findIndex((line) => /\b(?:DETAIL|CONTEXT|STATEMENT|QUERY|HINT|Command was):/.test(line));
  return (end < 0 ? lines : lines.slice(0, end))
    .join("\n")
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, "[url hidden]")
    .replace(/\bpassword\s*=\s*\S+/gi, "password=[hidden]")
    // For example: ERROR:  invalid input syntax for type integer: "the value"
    .replace(/(\bERROR:\s+[^:\n]*:).*$/gm, "$1 [hidden]")
    .trim()
    .slice(-800);
}

const arg = (name: string): string | undefined => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const hasFlag = (name: string) => process.argv.includes(name);
const seconds = (since: number) => Math.round((performance.now() - since) / 100) / 10;
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

class Digest extends Transform {
  readonly hash = createHash("sha256");
  bytes = 0;
  _transform(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null, data?: Buffer) => void) {
    this.hash.update(chunk);
    this.bytes += chunk.length;
    done(null, chunk);
  }
}

/** Anything else could redirect a tool or weaken TLS for libpq only (ssl=true overrides sslmode there). */
const ALLOWED_PG_PARAMS = new Set(["sslmode", "channel_binding", "connect_timeout"]);

interface ParsedPgTarget {
  url: string;
  toolUrl: string;
  password: string;
  label: string;
  canonicalKey: string;
  database: string;
  local: boolean;
  pooled: boolean;
}

export function parsePgTarget(rawUrl: string | undefined, opts: { allowLocal?: boolean; name?: string } = {}): ParsedPgTarget {
  const labelName = opts.name ?? "DATABASE_URL";
  need(rawUrl && rawUrl.trim().length > 0, `${labelName} is not set.`);
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new StagingRefusal(`${labelName} is not a valid URL.`);
  }
  need(parsed.protocol === "postgres:" || parsed.protocol === "postgresql:", `${labelName} must use postgres:// or postgresql://.`);
  const rawHost = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  need(rawHost.length > 0, `${labelName} must name a host.`);
  need(/^\/[^/]+$/.test(parsed.pathname), `${labelName} must name a single database path.`);
  const database = decodeURIComponent(parsed.pathname.slice(1));
  need(database.length > 0 && !database.includes("/"), `${labelName} must name a database.`);
  for (const key of parsed.searchParams.keys()) {
    need(ALLOWED_PG_PARAMS.has(key), `${labelName} may not set "${key}" as a query parameter. Allowed: ${[...ALLOWED_PG_PARAMS].join(", ")}.`);
  }
  const sslModes = parsed.searchParams.getAll("sslmode");
  need(sslModes.length <= 1, `${labelName} may not set sslmode more than once.`);

  const local = LOCAL_HOST.test(rawHost);
  if (!local) {
    const problem = tlsProblem(parsed.toString());
    need(!problem, `${labelName} ${problem}`);
  } else {
    need(opts.allowLocal, `${labelName} points at a local host. Pass --allow-local only for local tests.`);
  }
  const password = parsed.password ? decodeURIComponent(parsed.password) : "";
  need(password.length > 0, `${labelName} has no password.`);
  const clean = new URL(parsed.toString());
  clean.password = "";
  const port = parsed.port || "5432";
  const canonicalHost = local ? "loopback" : rawHost;
  return {
    url: parsed.toString(),
    toolUrl: clean.toString(),
    password,
    label: `${rawHost}:${port}/${database}`,
    canonicalKey: `${canonicalHost}:${port}/${database}`,
    database,
    local,
    pooled: /(?:^|[.-])pooler\./.test(rawHost),
  };
}

async function withPgClient<T>(url: string, work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 10_000, keepAlive: true, application_name: APPLICATION_NAME });
  // A lost connection also fails the query that is running, which reports it; unhandled, it would end the process before cleanup.
  client.on("error", () => {});
  try {
    await client.connect();
    return await work(client);
  } finally {
    await client.end().catch(() => {});
  }
}

function majorVersion(versionText: string): string {
  const match = /^(\d+)/.exec(versionText.trim());
  need(match, `Could not parse PostgreSQL version: ${versionText}`);
  return match[1];
}

// ---------------------------------------------------------------- check-db

export interface DbCheckReport {
  target: string;
  serverVersion: string;
  encoding: string;
  collation: string;
  collationCompatible: boolean;
  migrationsApplied: number;
  migrationsPending: number;
  migrationsAhead: boolean;
  portalApp: PortalAppAccess | null;
  counts: Record<string, number>;
}

export interface PortalAppAccess {
  canLogin: boolean;
  /** Superuser, CREATEDB, CREATEROLE, REPLICATION or BYPASSRLS. */
  elevated: boolean;
  memberOfRoles: number;
  createInDatabase: boolean;
  createInSchemas: boolean;
  schemaUsage: boolean;
  tablesWithoutReadWrite: number;
  tablesItCanTruncate: number;
  sequencesWithoutUse: number;
  journalRead: boolean;
  journalWrite: boolean;
}

const LOADED_TABLES = ["academic_terms", "teachers", "courses", "meetings"];

/** Effective rights, so rights that arrive through PUBLIC, ownership or another role count too. */
async function portalAppAccess(client: Client): Promise<PortalAppAccess | null> {
  const { rows } = await client.query<PortalAppAccess>(`
    with app as (select * from pg_roles where rolname = 'portal_app'),
    spaces as (select n.oid, n.nspname from pg_namespace n where n.nspname in ('public', 'drizzle')),
    relations as (select c.oid, c.relkind, s.nspname from pg_class c join spaces s on s.oid = c.relnamespace where c.relkind in ('r', 'p', 'S'))
    select app.rolcanlogin as "canLogin",
      (app.rolsuper or app.rolcreatedb or app.rolcreaterole or app.rolreplication or app.rolbypassrls) as "elevated",
      (select count(*)::int from pg_auth_members m where m.member = app.oid) as "memberOfRoles",
      has_database_privilege(app.oid, current_database(), 'CREATE') as "createInDatabase",
      (select coalesce(bool_or(has_schema_privilege(app.oid, oid, 'CREATE')), false) from spaces) as "createInSchemas",
      (select count(*) = 2 and bool_and(has_schema_privilege(app.oid, oid, 'USAGE')) from spaces) as "schemaUsage",
      (select count(*)::int from relations where nspname = 'public' and relkind <> 'S' and not (
        has_table_privilege(app.oid, oid, 'SELECT') and has_table_privilege(app.oid, oid, 'INSERT')
        and has_table_privilege(app.oid, oid, 'UPDATE') and has_table_privilege(app.oid, oid, 'DELETE'))) as "tablesWithoutReadWrite",
      (select count(*)::int from relations where relkind <> 'S' and has_table_privilege(app.oid, oid, 'TRUNCATE')) as "tablesItCanTruncate",
      (select count(*)::int from relations where nspname = 'public' and relkind = 'S' and not (
        has_sequence_privilege(app.oid, oid, 'USAGE') and has_sequence_privilege(app.oid, oid, 'SELECT'))) as "sequencesWithoutUse",
      (select coalesce(bool_and(has_table_privilege(app.oid, oid, 'SELECT')), false) from relations where nspname = 'drizzle' and relkind <> 'S') as "journalRead",
      (select coalesce(bool_or(has_table_privilege(app.oid, oid, 'INSERT, UPDATE, DELETE')), false) from relations where nspname = 'drizzle' and relkind <> 'S') as "journalWrite"
    from app`);
  return rows[0] ?? null;
}

/** Everything that must be put right before the staging app uses this database (AC-02). */
export function dbProblems(report: DbCheckReport, expectLoaded = false): string[] {
  const problems: string[] = [];
  const bad = (condition: boolean, text: string) => { if (condition) problems.push(text); };
  bad(majorVersion(report.serverVersion) !== REQUIRED_PG_MAJOR, `The server is PostgreSQL ${report.serverVersion}; ${REQUIRED_PG_MAJOR} is required.`);
  bad(!report.collationCompatible, "The database must use UTF8 with C, POSIX or C.UTF-8 order.");
  bad(report.migrationsPending > 0, `${report.migrationsPending} migration(s) are pending.`);
  bad(report.migrationsAhead, "The database is ahead of this version of the app.");
  const app = report.portalApp;
  if (!app) problems.push("The portal_app role does not exist.");
  else {
    bad(!app.canLogin, "portal_app cannot sign in.");
    bad(app.elevated || app.memberOfRoles > 0, "portal_app has elevated attributes or belongs to another role. Create it with the SQL in DEPLOYMENT.md, not in the provider's console.");
    bad(app.createInDatabase || app.createInSchemas, "portal_app can create objects.");
    bad(app.tablesItCanTruncate > 0, `portal_app can empty ${app.tablesItCanTruncate} table(s).`);
    bad(app.journalWrite, "portal_app can change the migration journal.");
    bad(!app.schemaUsage || !app.journalRead || app.tablesWithoutReadWrite > 0 || app.sequencesWithoutUse > 0, "portal_app lacks some grants from DEPLOYMENT.md.");
  }
  if (expectLoaded) {
    const empty = LOADED_TABLES.filter((table) => !report.counts[table]);
    bad(empty.length > 0, `No rows in: ${empty.join(", ")}.`);
  }
  return problems;
}

export async function checkDb(rawUrl: string | undefined, opts: { allowLocal?: boolean; name?: string } = {}): Promise<DbCheckReport> {
  const target = parsePgTarget(rawUrl, opts);
  return withPgClient(target.url, async (client) => {
    const version = (await client.query<{ server_version: string }>("show server_version")).rows[0].server_version;
    const { rows: [dbInfo] } = await client.query<{ encoding: string; about: Record<string, string | null> }>(
      "select pg_encoding_to_char(d.encoding) as encoding, to_jsonb(d) as about from pg_database d where d.datname = current_database()",
    );
    const provider = dbInfo.about.datlocprovider ?? "c";
    const collation = provider === "b"
      ? (dbInfo.about.datlocale ?? "")
      : provider === "c"
        ? (dbInfo.about.datcollate ?? "")
        : `${provider} ${dbInfo.about.datlocale ?? dbInfo.about.daticulocale ?? ""}`.trim();
    const collationCompatible = dbInfo.encoding === "UTF8" && /^(?:C|POSIX|C\.UTF-?8)$/i.test(collation);

    const mig = await migrationStatus((text) => client.query(text), journalEntries(path.join(REPO_ROOT, "drizzle")));
    const portalApp = await portalAppAccess(client);

    const counts: Record<string, number> = {};
    if (mig.applied > 0) {
      for (const table of [...LOADED_TABLES, "portal_users"]) {
        const { rows: [existsRow] } = await client.query<{ present: boolean }>(
          `select to_regclass($1) is not null as present`,
          [`public.${table}`],
        );
        if (existsRow.present) {
          counts[table] = (await client.query<{ n: number }>(`select count(*)::int as n from "public"."${table}"`)).rows[0].n;
        }
      }
    }

    return {
      target: target.label,
      serverVersion: version,
      encoding: dbInfo.encoding,
      collation,
      collationCompatible,
      migrationsApplied: mig.applied,
      migrationsPending: mig.pending.length,
      migrationsAhead: mig.ahead,
      portalApp,
      counts,
    };
  });
}

// ---------------------------------------------------------------- smoke

export interface SmokeReport {
  origin: string;
  https: boolean;
  healthMs: number;
  routesChecked: number;
  passwordOnlyChecked: boolean;
}

export async function runSmoke(
  rawOrigin: string | undefined,
  opts: { allowHttp?: boolean; passwordOnly?: boolean; bypassSecret?: string } = {},
): Promise<SmokeReport> {
  need(rawOrigin && rawOrigin.trim().length > 0, "Pass --url https://<staging-host>.");
  let parsed: URL;
  try {
    parsed = new URL(rawOrigin.trim());
  } catch {
    throw new StagingRefusal("The --url value is not a valid URL.");
  }
  const isHttps = parsed.protocol === "https:";
  if (!isHttps) need(opts.allowHttp && parsed.protocol === "http:", "Staging --url must start with https:// (use --allow-http only for local self-test).");
  need(parsed.pathname === "/" && !parsed.search && !parsed.hash, "Pass only the origin (no path, query or hash).");
  const origin = parsed.origin;

  const baseHeaders: Record<string, string> = {};
  if (opts.bypassSecret) baseHeaders["x-vercel-protection-bypass"] = opts.bypassSecret;
  const get = (route: string) => fetch(`${origin}${route}`, { headers: baseHeaders, redirect: "manual" });

  const t0 = performance.now();
  const health = await get("/api/health");
  const healthMs = Math.round(performance.now() - t0);
  need(health.status === 200, `/api/health returned ${health.status} (expected 200).`);
  const healthJson = (await health.json()) as { ok?: unknown; status?: unknown };
  need(healthJson.ok === true && healthJson.status === "ready", `/api/health body was unexpected: ${JSON.stringify(healthJson)}`);
  checkSecurityHeaders("/api/health", health, isHttps, "strict-origin-when-cross-origin");
  need((health.headers.get("cache-control") ?? "").includes("no-store"), "/api/health did not send Cache-Control: no-store.");

  const pub = await get("/public/routine");
  need(pub.status === 200, `/public/routine returned ${pub.status} (expected 200).`);
  checkSecurityHeaders("/public/routine", pub, isHttps, "strict-origin-when-cross-origin");
  const pubHtml = await pub.text();
  need(pubHtml.includes("Official Class Routine"), "/public/routine did not render the public routine shell.");
  need(!pubHtml.includes("Routine temporarily unavailable"), "/public/routine says the routine is temporarily unavailable.");

  // DEP-01C D-6: only the page with contacts asks search engines not to list it.
  need(pub.headers.get("x-robots-tag") === null, "/public/routine sent X-Robots-Tag, so search engines may leave it out.");
  const official = await get("/public/routine/official");
  need(official.status === 200, `/public/routine/official returned ${official.status} (expected 200).`);
  checkSecurityHeaders("/public/routine/official", official, isHttps, "strict-origin-when-cross-origin");
  need(official.headers.get("x-robots-tag") === "noindex", "/public/routine/official did not send X-Robots-Tag: noindex.");
  // Vercel serves the same content as data at this address; another host may answer 404, with the header all the same.
  need((await get("/public/routine/official.rsc")).headers.get("x-robots-tag") === "noindex", "/public/routine/official.rsc did not send X-Robots-Tag: noindex.");
  need(!(await official.text()).includes("Routine temporarily unavailable"), "/public/routine/official says the routine is temporarily unavailable.");

  const login = await get("/login");
  need(login.status === 200, `/login returned ${login.status} (expected 200).`);
  checkSecurityHeaders("/login", login, isHttps, "strict-origin-when-cross-origin");
  const loginHtml = await login.text();
  need(!loginHtml.includes("Sign-in is not set up on this server yet"), "/login shows sign-in is unconfigured (BETTER_AUTH_SECRET or BETTER_AUTH_URL missing).");
  need(loginHtml.includes('name="email"') && loginHtml.includes('name="password"'), "/login did not render the password sign-in form.");
  if (opts.passwordOnly) {
    need(!/Continue with Google|Sign in with Google/i.test(loginHtml), "/login unexpectedly showed a Google sign-in button in --password-only mode.");
  }

  const setPw = await get("/set-password");
  need(setPw.status === 200, `/set-password returned ${setPw.status} (expected 200).`);
  checkSecurityHeaders("/set-password", setPw, isHttps, "no-referrer");
  need((setPw.headers.get("cache-control") ?? "").includes("no-store"), "/set-password did not send Cache-Control: no-store.");

  const priv = await get("/publications");
  need([302, 303, 307, 308].includes(priv.status), `Anonymous /publications returned ${priv.status} (expected redirect to /login).`);
  const location = priv.headers.get("location") ?? "";
  need(location.includes("/login"), `Anonymous /publications redirected to "${location}" instead of /login.`);

  return { origin, https: isHttps, healthMs, routesChecked: 6, passwordOnlyChecked: Boolean(opts.passwordOnly) };
}

function checkSecurityHeaders(route: string, response: Response, isHttps: boolean, expectedReferrer: string): void {
  need(response.headers.get("x-content-type-options") === "nosniff", `${route}: missing X-Content-Type-Options: nosniff`);
  need(response.headers.get("x-frame-options") === "DENY", `${route}: missing X-Frame-Options: DENY`);
  need(response.headers.get("referrer-policy") === expectedReferrer, `${route}: Referrer-Policy was "${response.headers.get("referrer-policy")}" (expected ${expectedReferrer})`);
  need(response.headers.get("x-powered-by") === null, `${route}: X-Powered-By must not be sent`);
  if (isHttps) {
    // The host may send its own, longer value on its own domain.
    const hsts = response.headers.get("strict-transport-security");
    need(Number(/(?:^|;)\s*max-age=(\d+)/i.exec(hsts ?? "")?.[1] ?? 0) >= 31_536_000, `${route}: Strict-Transport-Security was "${hsts}" (expected max-age of at least 31536000)`);
  }
}

// ---------------------------------------------------------------- backup-drill

export interface BackupDrillReport {
  source: string;
  restore: string;
  serverVersion: string;
  toolVersion: string;
  tables: number;
  totalRows: number;
  plaintextBytes: number;
  ciphertextBytes: number;
  timingsSeconds: {
    fingerprintSource: number;
    dumpAndEncrypt: number;
    verifyEncrypted: number;
    decryptAndRestore: number;
    compareRestored: number;
    total: number;
  };
  keptBackupDir: string | null;
  keptKeyFile: string | null;
}

/** Remove one path; Windows may hold a file briefly after its process ends. */
function removed(target: string): boolean {
  try {
    rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    return true;
  } catch {
    return false;
  }
}

const scratchEntries = () => existsSync(SCRATCH) ? readdirSync(SCRATCH).map((name) => path.join(SCRATCH, name)) : [];

/** Resolves for a failed launch too, so cleanup always runs. */
const finished = (child: ChildProcess) => new Promise<string>((resolve) => {
  child.on("error", (error: NodeJS.ErrnoException) => resolve(error.code ?? "could not start"));
  child.on("close", (code, signal) => resolve(String(code ?? signal)));
});

async function userObjectCount(client: Client): Promise<number> {
  const { rows } = await client.query<{ count: number }>(`
    select count(*)::int as count from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast') and n.nspname not like 'pg_temp%'`);
  return rows[0].count;
}

export async function runBackupDrill(opts: {
  sourceUrl: string | undefined;
  restoreUrl: string | undefined;
  confirmRestore: string | undefined;
  pgBin: string | undefined;
  allowLocal?: boolean;
  keepDir?: string;
  keyFile?: string;
}): Promise<BackupDrillReport> {
  const totalStart = performance.now();
  const bin = resolvePgBin(opts.pgBin);
  const source = parsePgTarget(opts.sourceUrl, { allowLocal: opts.allowLocal, name: "source database URL" });
  const restore = parsePgTarget(opts.restoreUrl, { allowLocal: opts.allowLocal, name: "restore database URL" });
  for (const target of [source, restore]) {
    need(!target.pooled, `Refused: ${target.label} is a pooled address. Use the direct owner address for backup and restore.`);
  }
  need(source.canonicalKey !== restore.canonicalKey, "Refused: source and restore databases must be different.");
  need(
    opts.confirmRestore === restore.label,
    `Refused: repeat the restore target exactly with --confirm-restore "${restore.label}".`,
  );

  need(Boolean(opts.keepDir) === Boolean(opts.keyFile), "Refused: pass --keep-dir and --key-file together. A kept backup is unreadable without its key.");
  const keepDir = opts.keepDir ? path.resolve(opts.keepDir) : null;
  const keepKey = opts.keyFile ? path.resolve(opts.keyFile) : null;
  if (keepDir && keepKey) {
    need(!isWithin(keepDir, REPO_ROOT), "Refused: --keep-dir must be outside the repository.");
    need(!isWithin(keepKey, REPO_ROOT) && !isWithin(keepKey, keepDir), "Refused: --key-file must be outside the repository and outside --keep-dir.");
    need(!existsSync(keepDir), `Refused: --keep-dir already exists: ${keepDir}`);
    need(!existsSync(keepKey), `Refused: --key-file already exists: ${keepKey}`);
    need(existsSync(path.dirname(keepKey)), "Refused: the folder for --key-file does not exist.");
  }
  for (const old of scratchEntries()) console.error(`Note: files of an earlier drill are still here. If no other drill is running, delete them: ${old}`);

  const drillId = `${Date.now()}-${randomBytes(4).toString("hex")}`;
  const workDir = keepDir ?? path.join(SCRATCH, `drill-${drillId}`);
  const keyDir = path.join(SCRATCH, `key-${drillId}`);
  const plainDir = path.join(SCRATCH, `plain-${drillId}`);
  const keyFile = keepKey ?? path.join(keyDir, "backup.key");
  const caFile = path.join(keyDir, "ca-roots.pem");
  const plainFile = path.join(plainDir, "restore.dump");
  const encFile = path.join(workDir, "dump.enc");
  const manifestFile = path.join(workDir, "manifest.json");
  const manifestShaFile = path.join(workDir, "manifest.sha256");

  let child: ChildProcess | undefined;
  let keyWritten = false;
  let succeeded = false;
  // Each path separately: one that cannot be removed must not keep the others, and none may hide the original error.
  const tidy = () => {
    child?.kill();
    const unwanted = [plainDir, keyDir];
    if (!keepDir || !succeeded) unwanted.push(workDir);
    if (keepKey && keyWritten && !succeeded) unwanted.push(keepKey);
    for (const target of unwanted) if (!removed(target)) console.error(`Private temporary files could not be removed. Delete them: ${target}`);
    try { rmdirSync(SCRATCH); } catch { /* another drill's files, or already gone */ }
  };
  const interrupted = () => {
    console.error("Interrupted. The restore database may hold data; use a new empty one next time.");
    tidy();
    process.exit(130);
  };
  const signals: NodeJS.Signals[] = process.platform === "win32" ? ["SIGINT", "SIGTERM", "SIGBREAK"] : ["SIGINT", "SIGTERM", "SIGHUP"];
  for (const signal of signals) process.once(signal, interrupted);

  try {
    for (const directory of [workDir, keyDir, plainDir]) mkdirSync(directory, { recursive: true });

    // Provide Node's bundled root CAs to portable Windows pg_dump/pg_restore when sslmode=verify-full is used,
    // unless the operator explicitly set PGSSLROOTCERT.
    const explicitRootCert = process.env.PGSSLROOTCERT?.trim();
    let sslEnv: Record<string, string> = {};
    if (explicitRootCert) {
      sslEnv = { PGSSLROOTCERT: explicitRootCert };
    } else if (!source.local || !restore.local) {
      writeFileSync(caFile, `${rootCertificates.join("\n")}\n`, { flag: "wx", mode: 0o600 });
      sslEnv = { PGSSLROOTCERT: caFile };
    }

    // Verify server versions & restore emptiness before dumping.
    const sourceServerVersion = await withPgClient(source.url, async (client) => {
      const level = await migrationStatus((text) => client.query(text), journalEntries(path.join(REPO_ROOT, "drizzle")));
      need(level.pending.length === 0 && !level.ahead, `Refused: source ${source.label} is not at this app's migrations (${level.applied} applied). Check that it is the staging database.`);
      const { rows: [terms] } = await client.query<{ n: number }>('select count(*)::int as n from "public"."academic_terms"');
      need(terms.n > 0, `Refused: source ${source.label} holds no academic terms, so the drill would prove nothing.`);
      return (await client.query<{ server_version: string }>("show server_version")).rows[0].server_version;
    });
    const restoreServerVersion = await withPgClient(restore.url, async (client) => {
      const objects = await userObjectCount(client);
      need(objects === 0, `Refused: restore target ${restore.label} is not empty (${objects} user object(s)). Use a new empty database.`);
      return (await client.query<{ server_version: string }>("show server_version")).rows[0].server_version;
    });
    const toolMajor = majorVersion(bin.version);
    need(
      majorVersion(sourceServerVersion) === toolMajor && majorVersion(restoreServerVersion) === toolMajor,
      `Refused: pg_dump/pg_restore major version (${toolMajor}) must match source (${sourceServerVersion}) and restore (${restoreServerVersion}).`,
    );

    // 1. Fingerprint source.
    let t = performance.now();
    const sourceFp = await withPgClient(source.url, (client) => fingerprintDatabase(client));
    const fingerprintSourceSec = seconds(t);

    // 2. Stream pg_dump straight through AES-256-GCM (no plaintext dump on disk).
    t = performance.now();
    const key = randomBytes(32);
    writeFileSync(keyFile, `${key.toString("hex")}\n`, { flag: "wx", mode: 0o600 });
    keyWritten = true;
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const plainDigest = new Digest();
    const encDigest = new Digest();

    const dump = spawn(
      pgExe(bin.bin, "pg_dump"),
      ["--format=custom", "--no-password", "--no-owner", "--no-privileges", `--dbname=${source.toolUrl}`],
      { env: toolEnv({ PGPASSWORD: source.password, ...sslEnv }), stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    child = dump;
    let dumpErr = "";
    dump.stderr.on("data", (chunk) => { dumpErr += chunk; });
    const dumpExit = finished(dump);
    await pipeline(dump.stdout, plainDigest, cipher, encDigest, createWriteStream(encFile, { flags: "wx", mode: 0o600 }));
    const dumpCode = await dumpExit;
    need(dumpCode === "0", `pg_dump failed (${dumpCode}): ${scrubToolStderr(dumpErr)}`);

    const manifest: PgBackupManifest = {
      format: PG_BACKUP_FORMAT,
      createdAt: new Date().toISOString(),
      source: source.label,
      serverVersion: sourceServerVersion,
      toolVersion: bin.version,
      cipher: "aes-256-gcm",
      iv: iv.toString("hex"),
      authTag: cipher.getAuthTag().toString("hex"),
      plaintextSha256: plainDigest.hash.digest("hex"),
      plaintextBytes: plainDigest.bytes,
      ciphertextSha256: encDigest.hash.digest("hex"),
      fingerprint: sourceFp,
    };
    const manifestText = JSON.stringify(manifest, null, 2);
    writeFileSync(manifestFile, manifestText, { flag: "wx", mode: 0o600 });
    writeFileSync(manifestShaFile, `${sha(manifestText)}\n`, { flag: "wx", mode: 0o600 });
    const dumpAndEncryptSec = seconds(t);

    // 3. Verify manifest + ciphertext digests.
    t = performance.now();
    const savedManifestText = readFileSync(manifestFile, "utf8");
    need(sha(savedManifestText) === readFileSync(manifestShaFile, "utf8").trim(), "Manifest SHA-256 mismatch.");
    const parsedManifest = JSON.parse(savedManifestText) as PgBackupManifest;
    need(parsedManifest.format === PG_BACKUP_FORMAT, "Unsupported backup format.");
    need(sha(readFileSync(encFile)) === parsedManifest.ciphertextSha256, "Ciphertext SHA-256 mismatch.");
    const verifyEncryptedSec = seconds(t);

    // 4. Decrypt (verifying GCM auth tag + plaintext digest) and restore into the empty target.
    t = performance.now();
    const keyBytes = Buffer.from(readFileSync(keyFile, "utf8").trim(), "hex");
    const decipher = createDecipheriv("aes-256-gcm", keyBytes, Buffer.from(parsedManifest.iv, "hex"));
    decipher.setAuthTag(Buffer.from(parsedManifest.authTag, "hex"));
    const restoredPlainDigest = new Digest();
    await pipeline(createReadStream(encFile), decipher, restoredPlainDigest, createWriteStream(plainFile, { flags: "wx", mode: 0o600 }));
    need(restoredPlainDigest.hash.digest("hex") === parsedManifest.plaintextSha256, "Decrypted plaintext SHA-256 mismatch.");

    const restoreProc = spawn(
      pgExe(bin.bin, "pg_restore"),
      ["--single-transaction", "--exit-on-error", "--no-password", "--no-owner", "--no-privileges", `--dbname=${restore.toolUrl}`, plainFile],
      { env: toolEnv({ PGPASSWORD: restore.password, ...sslEnv }), stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    child = restoreProc;
    let restoreErr = "";
    restoreProc.stderr.on("data", (chunk) => { restoreErr += chunk; });
    const restoreCode = await finished(restoreProc);
    need(restoreCode === "0", `pg_restore failed (${restoreCode}): ${scrubToolStderr(restoreErr)}`);
    const decryptAndRestoreSec = seconds(t);

    // 5. Fingerprint restored target and assert exact parity.
    t = performance.now();
    const restoreFp = await withPgClient(restore.url, (client) => fingerprintDatabase(client));
    const diffs = fingerprintDifferences(sourceFp, restoreFp);
    need(diffs.length === 0, `Restored database differs from source: ${diffs.join(", ")}`);
    const compareRestoredSec = seconds(t);

    succeeded = true;
    const tables = Object.keys(sourceFp.tables).length;
    const totalRows = Object.values(sourceFp.tables).reduce((sum, item) => sum + item.rows, 0);
    return {
      source: source.label,
      restore: restore.label,
      serverVersion: sourceServerVersion,
      toolVersion: bin.version,
      tables,
      totalRows,
      plaintextBytes: parsedManifest.plaintextBytes,
      ciphertextBytes: encDigest.bytes,
      timingsSeconds: {
        fingerprintSource: fingerprintSourceSec,
        dumpAndEncrypt: dumpAndEncryptSec,
        verifyEncrypted: verifyEncryptedSec,
        decryptAndRestore: decryptAndRestoreSec,
        compareRestored: compareRestoredSec,
        total: seconds(totalStart),
      },
      keptBackupDir: keepDir,
      keptKeyFile: keepKey,
    };
  } finally {
    for (const signal of signals) process.off(signal, interrupted);
    tidy();
  }
}

// ---------------------------------------------------------------- self-test (disposable local PG 17 + compiled app)

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = net.createServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => {
    const { port } = probe.address() as net.AddressInfo;
    probe.close(() => resolve(port));
  });
});

async function runSelfTest(): Promise<void> {
  const pgBin = process.env.SAFE01_PG_BIN;
  need(pgBin, "Set SAFE01_PG_BIN to your local PostgreSQL 17 bin folder for self-test.");

  // TLS & target-parser refusal checks (no database opened).
  assert.throws(() => parsePgTarget("postgresql://user:pass@ep-demo.aws.neon.tech:5432/neondb?sslmode=require"), /verify-full/);
  assert.throws(() => parsePgTarget("postgresql://user:pass@/neondb?sslmode=verify-full"), /not a valid URL|must name a host/);
  assert.throws(() => parsePgTarget("postgresql://user:pass@ep.neon.tech:5432/db?sslmode=verify-full&host=other.neon.tech"), /query parameter/);
  assert.throws(() => parsePgTarget("postgresql://user:pass@ep.neon.tech:5432//db?sslmode=verify-full"), /single database path/);
  assert.throws(() => parsePgTarget("postgresql://user:pass@ep.neon.tech/db?sslmode=verify-full&ssl=true"), /query parameter/);
  assert.equal(parsePgTarget("postgresql://user:pass@ep-demo-pooler.aws.neon.tech/db?sslmode=verify-full&channel_binding=require").pooled, true);
  assert.equal(parsePgTarget("postgresql://user:pass@ep-demo.aws.neon.tech/db?sslmode=verify-full").pooled, false);
  await assert.rejects(() => runBackupDrill({
    sourceUrl: "postgresql://user:pass@ep-demo-pooler.aws.neon.tech/db?sslmode=verify-full",
    restoreUrl: "postgresql://user:pass@ep-demo.aws.neon.tech/restore?sslmode=verify-full", confirmRestore: "ep-demo.aws.neon.tech:5432/restore", pgBin,
  }), /pooled address/);
  const scrubbed = scrubToolStderr('pg_restore: error: COPY failed: ERROR:  invalid input syntax for type integer: "PRIVATE1"\nDETAIL:  Failing row contains (PRIVATE2,\nPRIVATE3).');
  assert.match(scrubbed, /invalid input syntax/);
  assert.doesNotMatch(scrubbed, /PRIVATE/);
  const localA = parsePgTarget("postgresql://u:p@127.0.0.1:5432/mydb", { allowLocal: true });
  const localB = parsePgTarget("postgresql://u:p@localhost:5432/mydb", { allowLocal: true });
  assert.equal(localA.canonicalKey, localB.canonicalKey);
  const dotA = parsePgTarget("postgresql://u:p@ep-demo.aws.neon.tech:5432/neondb?sslmode=verify-full");
  const dotB = parsePgTarget("postgresql://u:p@ep-demo.aws.neon.tech.:5432/neondb?sslmode=verify-full");
  assert.equal(dotA.canonicalKey, dotB.canonicalKey);

  await withDisposableCluster(pgBin, async (cluster) => {
    const srcTarget = await cluster.createDatabase("safe01_staging_src");
    const restoreTarget = await cluster.createDatabase("safe01_staging_restore");
    const lostTarget = await cluster.createDatabase("safe01_staging_lost");
    const keepRoot = mkdtempSync(path.join(os.tmpdir(), "dep-01b3-self-test-")); // synthetic data, outside the repository
    const database = postgresDatabase(srcTarget, async () => undefined);
    const owner: SafetyHandle = await database.open();
    const appPassword = `stageSelf_${randomBytes(12).toString("hex")}`;
    const secret = randomBytes(32).toString("hex");
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    let app: ReturnType<typeof spawn> | undefined;
    let appLog = "";
    try {
      await database.migrate(owner);
      await populateSummerFixture(owner.db);
      const block = readFileSync(path.join(REPO_ROOT, "docs/operations/DEPLOYMENT.md"), "utf8")
        .replaceAll("\r\n", "\n")
        .split("<!-- least-privilege -->")[1]
        .match(/```sql\n([\s\S]+?)```/)![1];
      const grants = block.split("\n").filter((line) => !/^create role /i.test(line)).join("\n");
      await owner.exec(block.replaceAll("CHOOSE_A_LONG_RANDOM_PASSWORD", appPassword).replaceAll("DATABASE_NAME", srcTarget.database));

      // 1. check-db
      const dbReport = await checkDb(srcTarget.url, { allowLocal: true });
      assert.equal(dbReport.encoding, "UTF8");
      assert.equal(dbReport.collationCompatible, true);
      assert.equal(dbReport.migrationsPending, 0);
      assert.equal(dbReport.migrationsAhead, false);
      assert.deepEqual(dbProblems(dbReport, true), []);
      assert.match(dbProblems({ ...dbReport, serverVersion: "16.4" }).join(), /17 is required/);
      assert.match(dbProblems({ ...dbReport, counts: {} }, true).join(), /No rows in/);
      // Rights a provider's console might add, and a missing grant, must each be reported.
      const problemsAfter = async (change: string, undo: string) => {
        await owner.exec(change);
        try { return dbProblems(await checkDb(srcTarget.url, { allowLocal: true })).join(); } finally { await owner.exec(undo); }
      };
      assert.match(await problemsAfter("grant pg_read_all_data to portal_app", "revoke pg_read_all_data from portal_app"), /belongs to another role/);
      assert.match(await problemsAfter("grant truncate on academic_terms to portal_app", "revoke truncate on academic_terms from portal_app"), /can empty 1 table/);
      assert.match(await problemsAfter("revoke delete on academic_terms from portal_app", "grant delete on academic_terms to portal_app"), /lacks some grants/);
      assert.match(await problemsAfter("alter role portal_app createdb", "alter role portal_app nocreatedb"), /elevated attributes/);
      assert.deepEqual(dbProblems(await checkDb(srcTarget.url, { allowLocal: true })), []);
      console.log(`self-test check-db: PASS (${dbReport.target}, PG ${dbReport.serverVersion}, ${dbReport.migrationsApplied} migrations, portal_app least-privilege verified)`);

      // 2. smoke against compiled Next.js server running as portal_app (password-only)
      const appUrl = new URL(srcTarget.url);
      appUrl.username = "portal_app";
      appUrl.password = appPassword;
      app = spawn(process.execPath, [path.join(REPO_ROOT, "node_modules/next/dist/bin/next"), "start", "-p", String(port), "-H", "127.0.0.1"], {
        cwd: REPO_ROOT,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...postgresChildEnv({ ...srcTarget, url: appUrl.href }), NODE_ENV: "production", BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: origin } as NodeJS.ProcessEnv,
      });
      app.stdout!.on("data", (chunk) => { appLog += chunk; });
      app.stderr!.on("data", (chunk) => { appLog += chunk; });
      for (const deadline = Date.now() + 60_000; ;) {
        const res = await fetch(`${origin}/api/health`).catch(() => null);
        if (res?.status === 200) break;
        if (Date.now() > deadline) throw new Error(`Compiled server did not become ready.\n${appLog.slice(-1500)}`);
        await new Promise((r) => setTimeout(r, 300));
      }
      const smokeReport = await runSmoke(origin, { allowHttp: true, passwordOnly: true });
      assert.equal(smokeReport.routesChecked, 6);
      console.log(`self-test smoke: PASS (${smokeReport.routesChecked} routes, /api/health ${smokeReport.healthMs} ms, password-only verified)`);

      // 3. backup-drill into empty restore DB + negative refusals
      const srcParsed = parsePgTarget(srcTarget.url, { allowLocal: true });
      const restoreParsed = parsePgTarget(restoreTarget.url, { allowLocal: true });
      await assert.rejects(
        () => runBackupDrill({ sourceUrl: srcTarget.url, restoreUrl: srcTarget.url, confirmRestore: srcParsed.label, pgBin, allowLocal: true }),
        /must be different/,
      );
      await assert.rejects(
        () => runBackupDrill({ sourceUrl: srcTarget.url, restoreUrl: restoreTarget.url, confirmRestore: "wrong", pgBin, allowLocal: true }),
        /--confirm-restore/,
      );
      await assert.rejects(
        () => runBackupDrill({ sourceUrl: lostTarget.url, restoreUrl: restoreTarget.url, confirmRestore: restoreParsed.label, pgBin, allowLocal: true }),
        /not at this app's migrations/,
      );
      const keepDir = path.join(keepRoot, "backup");
      const keyFile = path.join(keepRoot, "backup.key");
      await assert.rejects(
        () => runBackupDrill({ sourceUrl: srcTarget.url, restoreUrl: restoreTarget.url, confirmRestore: restoreParsed.label, pgBin, allowLocal: true, keepDir }),
        /--key-file together/,
      );
      const drill = await runBackupDrill({
        sourceUrl: srcTarget.url,
        restoreUrl: restoreTarget.url,
        confirmRestore: restoreParsed.label,
        pgBin,
        allowLocal: true,
        keepDir,
        keyFile,
      });
      const kept = JSON.parse(readFileSync(path.join(keepDir, "manifest.json"), "utf8")) as PgBackupManifest;
      const opened = createDecipheriv("aes-256-gcm", Buffer.from(readFileSync(keyFile, "utf8").trim(), "hex"), Buffer.from(kept.iv, "hex"));
      opened.setAuthTag(Buffer.from(kept.authTag, "hex"));
      assert.equal(sha(Buffer.concat([opened.update(readFileSync(path.join(keepDir, "dump.enc"))), opened.final()])), kept.plaintextSha256);
      assert.deepEqual(scratchEntries(), []);
      assert.ok(drill.tables >= 70, `Expected >= 70 tables, got ${drill.tables}`);
      assert.ok(drill.totalRows > 0);
      console.log(`self-test backup-drill: PASS (kept copy opens with its key, ${drill.tables} tables, ${drill.totalRows} rows, ${drill.ciphertextBytes} B encrypted, total ${drill.timingsSeconds.total} s)`);

      // The restored copy has no grants; the documented block must make it usable by the app.
      const restored = postgresDatabase(restoreTarget, async () => undefined);
      const restoredOwner = await restored.open();
      try {
        assert.match(dbProblems(await checkDb(restoreTarget.url, { allowLocal: true })).join(), /lacks some grants/);
        await restoredOwner.exec(grants.replaceAll("DATABASE_NAME", restoreTarget.database));
        assert.deepEqual(dbProblems(await checkDb(restoreTarget.url, { allowLocal: true }), true), []);
      } finally {
        await restoredOwner.close();
      }
      console.log("self-test restored copy: PASS (usable by portal_app after the documented grants)");

      // A connection lost while the decrypted dump and the key are on disk: an error, and nothing left behind.
      const lostDir = path.join(keepRoot, "lost");
      const lostKey = path.join(keepRoot, "lost.key");
      let dropped = 0;
      await withPgClient(srcTarget.url, async (watcher) => {
        let watching = true;
        const watch = (async () => {
          while (watching && dropped === 0) {
            dropped += (await watcher.query(
              `select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and application_name = $2 and query like 'select * from "public"%'`,
              [lostTarget.database, APPLICATION_NAME],
            )).rowCount ?? 0;
          }
        })();
        try {
          await assert.rejects(() => runBackupDrill({
            sourceUrl: srcTarget.url, restoreUrl: lostTarget.url, confirmRestore: parsePgTarget(lostTarget.url, { allowLocal: true }).label, pgBin, allowLocal: true, keepDir: lostDir, keyFile: lostKey,
          }), /terminat/i);
        } finally {
          watching = false;
          await watch;
        }
      });
      assert.ok(dropped > 0, "The connection was not dropped.");
      assert.deepEqual(scratchEntries(), []);
      assert.equal(existsSync(lostDir) || existsSync(lostKey), false);
      console.log("self-test lost connection: PASS (reported; no key, dump or backup left behind)");

      // Running a second drill into the now-populated restore DB must refuse.
      await assert.rejects(
        () => runBackupDrill({ sourceUrl: srcTarget.url, restoreUrl: restoreTarget.url, confirmRestore: restoreParsed.label, pgBin, allowLocal: true }),
        /not empty/,
      );
      console.log("self-test refusals: PASS (non-empty restore target, wrong --confirm-restore, same target, missing verify-full all refused)");
    } finally {
      if (app && app.exitCode === null) {
        const exited = new Promise((resolve) => app!.once("exit", resolve));
        app.kill();
        await exited;
      }
      await owner.close();
      rmSync(keepRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
}

// ---------------------------------------------------------------- CLI entry

async function main() {
  const command = process.argv[2];
  if (command === "check-db") {
    const envName = arg("--env") ?? "DATABASE_URL";
    const report = await checkDb(process.env[envName], { allowLocal: hasFlag("--allow-local"), name: envName });
    console.log(JSON.stringify(report, null, 2));
    const problems = dbProblems(report, hasFlag("--expect-loaded"));
    for (const problem of problems) console.error(`Problem: ${problem}`);
    if (problems.length > 0) process.exitCode = 1;
    return;
  }
  if (command === "smoke") {
    const bypassEnv = arg("--bypass-env");
    let bypassSecret: string | undefined;
    if (bypassEnv) {
      bypassSecret = process.env[bypassEnv]?.trim();
      need(bypassSecret && bypassSecret.length > 0, `Environment variable ${bypassEnv} (passed via --bypass-env) is not set.`);
    }
    const report = await runSmoke(arg("--url"), {
      allowHttp: hasFlag("--allow-http"),
      passwordOnly: hasFlag("--password-only"),
      bypassSecret,
    });
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (command === "backup-drill") {
    const sourceEnv = arg("--source-env");
    const restoreEnv = arg("--restore-env");
    need(sourceEnv && restoreEnv, "Pass --source-env <VAR> and --restore-env <VAR>.");
    const report = await runBackupDrill({
      sourceUrl: process.env[sourceEnv],
      restoreUrl: process.env[restoreEnv],
      confirmRestore: arg("--confirm-restore"),
      pgBin: process.env.SAFE01_PG_BIN,
      allowLocal: hasFlag("--allow-local"),
      keepDir: arg("--keep-dir"),
      keyFile: arg("--key-file"),
    });
    console.log(JSON.stringify(report, null, 2));
    console.log("The restored copy has no grants. Before the app can use it, run the DEPLOYMENT.md account statements on it without the first line (create role).");
    return;
  }
  if (command === "self-test") {
    await runSelfTest();
    return;
  }
  throw new StagingRefusal("Usage: npx tsx scripts/verify-staging.ts <check-db | smoke | backup-drill | self-test> [options]");
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/scripts/verify-staging.ts")) {
  main().catch((error) => {
    const isSelfTestAssertion = process.argv[2] === "self-test" && error instanceof assert.AssertionError;
    if (error instanceof StagingRefusal || error instanceof UnsafeTargetError || isSelfTestAssertion) {
      console.error(error.message);
    } else {
      // fetch hides the reason (refused, unknown host, bad certificate) in the cause; its code names no values.
      const clean = withoutValues(error instanceof TypeError && error.cause instanceof Error ? error.cause : error) as Error & { code?: string };
      console.error(clean.code && !clean.message.includes(clean.code) ? `${clean.message} (${clean.code})` : clean.message);
    }
    process.exit(1);
  });
}
