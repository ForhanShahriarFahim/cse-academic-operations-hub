/**
 * DEP-01B3 (docs/specs/DEP-01B3/spec.md): hosted staging preflight, live HTTPS smoke checks,
 * and encrypted PostgreSQL backup/restore drill (matching safe-01-pg-dump-aes256gcm-v1).
 *
 *   npx tsx scripts/verify-staging.ts check-db [--env DATABASE_URL] [--allow-local]
 *   npx tsx scripts/verify-staging.ts smoke --url "https://<staging>.vercel.app" [--password-only] [--bypass-env VAR]
 *   npx tsx scripts/verify-staging.ts backup-drill --source-env VAR --restore-env VAR --confirm-restore "host:port/db" [--keep-dir "<outside repo>"]
 *   npx tsx scripts/verify-staging.ts self-test   (disposable local PG 17 + compiled app; never opens .data/)
 *
 * Output contains labels, counts, timings and pass/fail only — never credentials, connection strings,
 * cookies, keys or database row values.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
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
import { REPO_ROOT, isWithin } from "./safety/targets";

const SCRATCH = path.join(REPO_ROOT, ".tmp", "dep-01b3");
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

/** Strip URLs with credentials or DETAIL/CONTEXT/STATEMENT row payloads from child tool stderr before displaying. */
function scrubToolStderr(stderr: string): string {
  return stderr
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, "[url hidden]")
    .replace(/\bpassword\s*=\s*\S+/gi, "password=[hidden]")
    .replace(/^(?:\s*(?:DETAIL|CONTEXT|STATEMENT|QUERY):).*$/gim, "[hidden]")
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

const FORBIDDEN_PG_PARAMS = new Set(["host", "hostaddr", "port", "dbname", "user", "password", "passfile", "service"]);

interface ParsedPgTarget {
  url: string;
  toolUrl: string;
  password: string;
  label: string;
  canonicalKey: string;
  database: string;
  local: boolean;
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
    need(!FORBIDDEN_PG_PARAMS.has(key.toLowerCase()), `${labelName} may not set "${key}" as a query parameter.`);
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
  };
}

async function withPgClient<T>(url: string, work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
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
  portalAppExists: boolean;
  portalAppHasPublicUsage: boolean | null;
  portalAppCanCreateInPublic: boolean | null;
  counts: Record<string, number>;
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
    const { rows: [roleRow] } = await client.query<{ present: boolean; has_usage: boolean | null; can_create: boolean | null }>(
      `select exists(select 1 from pg_roles where rolname = 'portal_app') as present,
              case when exists(select 1 from pg_roles where rolname = 'portal_app')
                   then has_schema_privilege('portal_app', 'public', 'USAGE')
                   else null end as has_usage,
              case when exists(select 1 from pg_roles where rolname = 'portal_app')
                   then has_schema_privilege('portal_app', 'public', 'CREATE')
                   else null end as can_create`,
    );

    const counts: Record<string, number> = {};
    if (mig.applied > 0) {
      for (const table of ["academic_terms", "teachers", "courses", "meetings", "portal_users"]) {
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
      portalAppExists: roleRow.present,
      portalAppHasPublicUsage: roleRow.has_usage,
      portalAppCanCreateInPublic: roleRow.can_create,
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

  return { origin, https: isHttps, healthMs, routesChecked: 5, passwordOnlyChecked: Boolean(opts.passwordOnly) };
}

function checkSecurityHeaders(route: string, response: Response, isHttps: boolean, expectedReferrer: string): void {
  need(response.headers.get("x-content-type-options") === "nosniff", `${route}: missing X-Content-Type-Options: nosniff`);
  need(response.headers.get("x-frame-options") === "DENY", `${route}: missing X-Frame-Options: DENY`);
  need(response.headers.get("referrer-policy") === expectedReferrer, `${route}: Referrer-Policy was "${response.headers.get("referrer-policy")}" (expected ${expectedReferrer})`);
  need(response.headers.get("x-powered-by") === null, `${route}: X-Powered-By must not be sent`);
  if (isHttps) {
    need(response.headers.get("strict-transport-security") === "max-age=31536000", `${route}: missing HSTS header over HTTPS`);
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
}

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
}): Promise<BackupDrillReport> {
  const totalStart = performance.now();
  const bin = resolvePgBin(opts.pgBin);
  const source = parsePgTarget(opts.sourceUrl, { allowLocal: opts.allowLocal, name: "source database URL" });
  const restore = parsePgTarget(opts.restoreUrl, { allowLocal: opts.allowLocal, name: "restore database URL" });
  need(source.canonicalKey !== restore.canonicalKey, "Refused: source and restore databases must be different.");
  need(
    opts.confirmRestore === restore.label,
    `Refused: repeat the restore target exactly with --confirm-restore "${restore.label}".`,
  );

  let workDir: string;
  let removeWorkDir = true;
  if (opts.keepDir) {
    const resolved = path.resolve(opts.keepDir);
    need(!isWithin(resolved, REPO_ROOT), "Refused: --keep-dir must be outside the repository.");
    need(!existsSync(resolved), `Refused: --keep-dir already exists: ${resolved}`);
    workDir = resolved;
    removeWorkDir = false;
  } else {
    workDir = path.join(SCRATCH, `drill-${Date.now()}-${randomBytes(4).toString("hex")}`);
  }

  const keyDir = path.join(SCRATCH, `key-${Date.now()}-${randomBytes(4).toString("hex")}`);
  const plainDir = path.join(SCRATCH, `plain-${Date.now()}-${randomBytes(4).toString("hex")}`);
  mkdirSync(workDir, { recursive: true });
  mkdirSync(keyDir, { recursive: true });
  mkdirSync(plainDir, { recursive: true });

  const keyFile = path.join(keyDir, "backup.key");
  const caFile = path.join(keyDir, "ca-roots.pem");
  const plainFile = path.join(plainDir, "restore.dump");
  const encFile = path.join(workDir, "dump.enc");
  const manifestFile = path.join(workDir, "manifest.json");
  const manifestShaFile = path.join(workDir, "manifest.sha256");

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

  try {
    // Verify server versions & restore emptiness before dumping.
    const sourceServerVersion = await withPgClient(source.url, async (client) =>
      (await client.query<{ server_version: string }>("show server_version")).rows[0].server_version,
    );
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
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const plainDigest = new Digest();
    const encDigest = new Digest();

    const dump = spawn(
      pgExe(bin.bin, "pg_dump"),
      ["--format=custom", "--no-password", "--no-owner", "--no-privileges", `--dbname=${source.toolUrl}`],
      { env: toolEnv({ PGPASSWORD: source.password, ...sslEnv }), stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    let dumpErr = "";
    dump.stderr.on("data", (chunk) => { dumpErr += chunk; });
    const dumpExit = new Promise<number | null>((resolve) => dump.on("close", resolve));
    await pipeline(dump.stdout, plainDigest, cipher, encDigest, createWriteStream(encFile, { flags: "wx", mode: 0o600 }));
    const dumpCode = await dumpExit;
    need(dumpCode === 0, `pg_dump failed (${dumpCode}): ${scrubToolStderr(dumpErr)}`);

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
    let restoreErr = "";
    restoreProc.stderr.on("data", (chunk) => { restoreErr += chunk; });
    const restoreCode = await new Promise<number | null>((resolve) => restoreProc.on("close", resolve));
    need(restoreCode === 0, `pg_restore failed (${restoreCode}): ${scrubToolStderr(restoreErr)}`);
    const decryptAndRestoreSec = seconds(t);

    // 5. Fingerprint restored target and assert exact parity.
    t = performance.now();
    const restoreFp = await withPgClient(restore.url, (client) => fingerprintDatabase(client));
    const diffs = fingerprintDifferences(sourceFp, restoreFp);
    need(diffs.length === 0, `Restored database differs from source: ${diffs.join(", ")}`);
    const compareRestoredSec = seconds(t);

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
      keptBackupDir: removeWorkDir ? null : workDir,
    };
  } finally {
    rmSync(plainDir, { recursive: true, force: true });
    rmSync(keyDir, { recursive: true, force: true });
    if (removeWorkDir) rmSync(workDir, { recursive: true, force: true });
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
  const localA = parsePgTarget("postgresql://u:p@127.0.0.1:5432/mydb", { allowLocal: true });
  const localB = parsePgTarget("postgresql://u:p@localhost:5432/mydb", { allowLocal: true });
  assert.equal(localA.canonicalKey, localB.canonicalKey);
  const dotA = parsePgTarget("postgresql://u:p@ep-demo.aws.neon.tech:5432/neondb?sslmode=verify-full");
  const dotB = parsePgTarget("postgresql://u:p@ep-demo.aws.neon.tech.:5432/neondb?sslmode=verify-full");
  assert.equal(dotA.canonicalKey, dotB.canonicalKey);

  await withDisposableCluster(pgBin, async (cluster) => {
    const srcTarget = await cluster.createDatabase("safe01_staging_src");
    const restoreTarget = await cluster.createDatabase("safe01_staging_restore");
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
      await owner.exec(block.replaceAll("CHOOSE_A_LONG_RANDOM_PASSWORD", appPassword).replaceAll("DATABASE_NAME", srcTarget.database));

      // 1. check-db
      const dbReport = await checkDb(srcTarget.url, { allowLocal: true });
      assert.equal(dbReport.encoding, "UTF8");
      assert.equal(dbReport.collationCompatible, true);
      assert.equal(dbReport.migrationsPending, 0);
      assert.equal(dbReport.migrationsAhead, false);
      assert.equal(dbReport.portalAppExists, true);
      assert.equal(dbReport.portalAppHasPublicUsage, true);
      assert.equal(dbReport.portalAppCanCreateInPublic, false);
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
      assert.equal(smokeReport.routesChecked, 5);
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
      const drill = await runBackupDrill({
        sourceUrl: srcTarget.url,
        restoreUrl: restoreTarget.url,
        confirmRestore: restoreParsed.label,
        pgBin,
        allowLocal: true,
      });
      assert.ok(drill.tables >= 70, `Expected >= 70 tables, got ${drill.tables}`);
      assert.ok(drill.totalRows > 0);
      console.log(`self-test backup-drill: PASS (${drill.tables} tables, ${drill.totalRows} rows, ${drill.ciphertextBytes} B encrypted, total ${drill.timingsSeconds.total} s)`);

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
      rmSync(SCRATCH, { recursive: true, force: true });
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
    if (!report.collationCompatible || report.migrationsPending > 0 || report.migrationsAhead || !report.portalAppExists || report.portalAppHasPublicUsage !== true || report.portalAppCanCreateInPublic !== false) {
      process.exitCode = 1;
    }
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
    });
    console.log(JSON.stringify(report, null, 2));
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
    const text = error instanceof StagingRefusal || isSelfTestAssertion ? error.message : withoutValues(error).message;
    console.error(text);
    process.exit(1);
  });
}
