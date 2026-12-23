/**
 * DEP-01B2 (docs/specs/DEP-01B2/spec.md): rehearse `db:move` on a copy of the real data, on this computer only.
 *
 *   npx tsx scripts/rehearse-move.ts backup --to "<new folder>" --portal-stopped
 *   npx tsx scripts/rehearse-move.ts rehearse --backup "<backup folder>"
 *   npx tsx scripts/rehearse-move.ts rehearse --synthetic [--fault refused-row | open-log | page]
 *
 * backup: copy the stopped institutional folder and write the runbook's list of file hashes. It is never opened.
 * rehearse: follow the deployment runbook against a temporary PostgreSQL server (SAFE01_PG_BIN as for
 *   test:safety), then open the compiled app on the result. Needs a current `npm run build`.
 * --synthetic does the same with invented records; --fault makes that run fail, to show that it is noticed.
 *
 * The output holds table names, counts and times, never contents (D-5). It is searched for stored names, phone
 * numbers and addresses before it is shown. The server and every copy are removed at the end, also after a failure.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { Client } from "pg";
import { withoutValues } from "../src/db/error-privacy";
import { BackupRefusedError, copyVerifiedBackup, leftoverCopies, resolveBackup } from "../src/db/move-source";
import { postgresChildEnv } from "./safety/app-env";
import { pgliteFactory, withHandle, type Queryable } from "./safety/database";
import { populateEveryTable } from "./safety/every-table";
import { withDisposableCluster, type PgCluster } from "./safety/pg-cluster";
import { inventoryFiles } from "./safety/pglite-backup";
import { createOwnedRun, removeOwnedRun, type OwnedRun } from "./safety/pglite";
import { DEFAULT_PGLITE_DIR, REPO_ROOT, SCRATCH_ROOT, isWithin, resolvePostgresTarget, type PostgresTarget } from "./safety/targets";
import { signedCookie } from "./ux-review";

const LIVE = path.join(REPO_ROOT, ".data");
const RESULTS = path.join(REPO_ROOT, ".tmp", "dep-01b2");
const APP = path.join(REPO_ROOT, "src", "app");
const TSX_LOADER = pathToFileURL(path.join(REPO_ROOT, "node_modules/tsx/dist/loader.mjs")).href;
const FAULTS = ["refused-row", "open-log", "page"] as const;
type Fault = (typeof FAULTS)[number];

/** A finding or a refusal in words of this script. Other errors are shown without the values they may hold. */
class RehearsalError extends Error {}
const need = (condition: unknown, message: string) => { if (!condition) throw new RehearsalError(message); };

const argument = (name: string) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const count = (value: number, word: string) => `${value.toLocaleString("en-US")} ${word}${value === 1 ? "" : "s"}`;
const seconds = (since: number) => Math.round((performance.now() - since) / 100) / 10;

// ---------------------------------------------------------------- the live folder and the backup

/** Names, sizes and times of the files. Nothing is opened. */
function describeFiles(root: string): string {
  const lines: string[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      const { size, mtimeMs } = statSync(full);
      lines.push(`${path.relative(root, full)}|${size}|${mtimeMs}`);
    }
  };
  if (existsSync(root)) walk(root);
  return lines.sort().join("\n");
}

/** A cold copy with the runbook's list. The list is written last, so a copy that failed is never accepted as a backup. */
function takeBackup(source: string, destination: string): { files: number; bytes: number } {
  need(!existsSync(destination) && !existsSync(`${destination}.sha256.csv`), "The backup folder must not exist yet.");
  const [names, before] = [describeFiles(source), inventoryFiles(source)];
  cpSync(source, destination, { recursive: true, errorOnExist: true, force: false });
  const copied = inventoryFiles(destination);
  const same = JSON.stringify(before);
  need(JSON.stringify(copied) === same, `The copy is not the same as its source. Do not use it: ${destination}`);
  need(describeFiles(source) === names && JSON.stringify(inventoryFiles(source)) === same, `The source changed while it was copied, so something is using it. Do not use this copy: ${destination}`);
  const lines = copied.map((file) => `"SHA256","${file.sha256.toUpperCase()}","${path.join(destination, file.path)}"`);
  writeFileSync(`${destination}.sha256.csv`, ['"Algorithm","Hash","Path"', ...lines, ""].join("\r\n"), { flag: "wx" });
  return { files: copied.length, bytes: copied.reduce((sum, file) => sum + file.size, 0) };
}

/** Node processes that belong to this project, apart from this command. Embedded PGlite has no lock to ask instead. */
function otherProcesses(): number {
  need(process.platform === "win32", "This check is written for Windows. Confirm by hand that nothing uses the database.");
  const listed = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "ConvertTo-Json -Compress @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, CommandLine)"], { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  need(listed.status === 0, "The running processes could not be listed.");
  const all = JSON.parse(listed.stdout) as { ProcessId: number; ParentProcessId: number; Name: string; CommandLine: string | null }[];
  const own = new Set<number>();
  for (let id: number | undefined = process.pid; id && !own.has(id); id = all.find((entry) => entry.ProcessId === id)?.ParentProcessId) own.add(id);
  const project = path.basename(REPO_ROOT).toLowerCase();
  return all.filter(({ ProcessId, ParentProcessId, Name, CommandLine }) => {
    if (!/^node(\.exe)?$/i.test(Name) || own.has(ProcessId) || own.has(ParentProcessId)) return false;
    const line = (CommandLine ?? "").toLowerCase();
    return !line || line.includes(project) || /next|playwright|npm|tsx|db:|src[\\/]db/.test(line);
  }).length;
}

function backup(): void {
  const destination = path.resolve(argument("--to") ?? "");
  need(argument("--to"), 'Name the new backup folder: --to "<folder>".');
  need(!isWithin(destination, REPO_ROOT), "The backup must be outside the repository.");
  const others = otherProcesses();
  need(!others, `${count(others, "Node process")} may be using the database. Stop the portal first.`);
  need(process.argv.includes("--portal-stopped"), "No process seems to use the database. If the portal is stopped, repeat this with --portal-stopped.");
  const started = performance.now();
  const { files, bytes } = takeBackup(DEFAULT_PGLITE_DIR, destination);
  console.log(`Backup: ${destination}\n${count(files, "file")}, ${bytes.toLocaleString("en-US")} bytes, ${seconds(started)} s. Every file equals its source, which did not change. The list of hashes is beside it.`);
}

// ---------------------------------------------------------------- what the backup holds

const TABLES = "select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1";
async function countRows(session: Queryable): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const { name } of (await session.query<{ name: string }>(TABLES)).rows) {
    counts[name] = (await session.query<{ n: number }>(`select count(*)::int as n from "${name}"`)).rows[0].n;
  }
  return counts;
}

/** Tables about people. Their text is what no output may hold. */
const PEOPLE = ["teachers", "class_representatives", "department_contacts", "students", "portal_users", "auth_user", "auth_account", "auth_session"];
const PRIVATE_COLUMN = "(full_name|^name$|display_name|phone|email|student_code|password$|token$|account_id)";

interface Source { counts: Record<string, number>; left: Record<string, number>; values: string[]; seconds: number }

/** Read apart from `db:move`, so its counts are checked by something else. */
async function readSource(folder: string): Promise<Source> {
  const started = performance.now();
  const copy = copyVerifiedBackup(folder);
  try {
    const database = new PGlite(copy.directory);
    try {
      const session = database as unknown as Queryable;
      const counts = await countRows(session);
      const { rows: [links] } = await session.query<{ n: number }>("select count(*)::int as n from account_links where used_at is null and revoked_at is null");
      const { rows: columns } = await session.query<{ t: string; c: string }>(
        "select table_name as t, column_name as c from information_schema.columns where table_schema = 'public' and table_name = any($1) and data_type = 'text' and column_name ~ $2", [PEOPLE, PRIVATE_COLUMN]);
      const values = new Set<string>();
      for (const { t, c } of columns) {
        // Shorter values, such as initials, would also match ordinary words.
        for (const { v } of (await session.query<{ v: string }>(`select distinct "${c}" as v from "${t}" where length("${c}") >= 5`)).rows) values.add(v);
      }
      return { counts, left: { auth_session: counts.auth_session, auth_verification: counts.auth_verification, account_links: links.n }, values: [...values], seconds: seconds(started) };
    } finally { await database.close(); }
  } finally {
    if (!copy.remove()) console.error(`A private temporary copy could not be removed. Delete it: ${copy.directory}`);
  }
}

// ---------------------------------------------------------------- the runbook, step by step

interface Result { status: number | null; output: string; seconds: number }
function runCommand(script: string, args: string[], env: Record<string, string | undefined>): Promise<Result> {
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", TSX_LOADER, path.join(REPO_ROOT, script), ...args], { cwd: REPO_ROOT, env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; });
    child.once("error", reject);
    child.once("close", (status) => resolve({ status, output, seconds: seconds(started) }));
  });
}

async function withClient<T>(target: PostgresTarget, work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: target.url });
  await client.connect();
  try { return await work(client); } finally { await client.end(); }
}
const as = (target: PostgresTarget, user: string, password: string): PostgresTarget => {
  const url = new URL(target.url);
  url.username = user;
  url.password = password;
  return { ...target, url: url.href };
};
/** The statements exactly as the deployment runbook gives them. */
function runbookStatements(database: string, password: string): string {
  const text = readFileSync(path.join(REPO_ROOT, "docs/operations/DEPLOYMENT.md"), "utf8").replaceAll("\r\n", "\n");
  return text.split("<!-- least-privilege -->")[1].match(/```sql\n([\s\S]+?)```/)![1].replaceAll("CHOOSE_A_LONG_RANDOM_PASSWORD", password).replaceAll("DATABASE_NAME", database);
}

/** Everything that was printed or logged. It is searched before any of it is shown. */
class Printed {
  private readonly parts = new Map<string, string>();
  constructor(private readonly values: string[]) {}
  add(name: string, text: string) { this.parts.set(name, (this.parts.get(name) ?? "") + text); }
  holding(): string[] { return [...this.parts].filter(([, text]) => this.values.some((value) => text.includes(value))).map(([name]) => name); }
  show(name: string) {
    if (this.holding().includes(name)) throw new RehearsalError(`The ${name} holds a stored name, number or address, so it is not shown.`);
    console.log(this.parts.get(name)!.trim().split(/\r?\n/).map((line) => `  | ${line}`).join("\n"));
  }
}

async function follow(cluster: PgCluster, folder: string, source: Source, printed: Printed, fault: Fault | undefined) {
  const [ownerPassword, appPassword] = [0, 1].map(() => randomBytes(24).toString("base64url"));
  const superuser = await cluster.createDatabase("safe01_operator");
  const database = "safe01_rehearsal";
  await withClient(superuser, async (client) => {
    // The runbook's log settings: PostgreSQL otherwise writes part of a failed row to its own log.
    if (fault !== "open-log") for (const setting of ["log_error_verbosity = terse", "log_parameter_max_length = 0", "log_parameter_max_length_on_error = 0"]) await client.query(`alter system set ${setting}`);
    await client.query("select pg_reload_conf()");
    await client.query(`create role portal_owner login password '${ownerPassword}' nosuperuser createrole`);
    await client.query(`create database ${database} owner portal_owner template template0 encoding 'UTF8' lc_collate 'C' lc_ctype 'C'`);
  });
  const url = new URL(superuser.url);
  url.pathname = `/${database}`;
  const admin = resolvePostgresTarget(url.href, database);
  const owner = as(admin, "portal_owner", ownerPassword);
  const label = `${owner.host}:${owner.port}/${database}`;
  const operator = { ...postgresChildEnv(owner), NODE_ENV: "production" };
  const step = async (name: string, script: string, args: string[]) => {
    const result = await runCommand(script, args, operator);
    printed.add(name, result.output);
    console.log(`${name}: ${result.status === 0 ? "done" : "FAILED"}, ${result.seconds} s`);
    printed.show(name);
    need(result.status === 0, `${name} failed. No real record was changed.`);
    return result;
  };

  const migrate = await step("db:migrate", "src/db/migrate.ts", ["--confirm", label]);
  await withClient(owner, (client) => client.query(runbookStatements(database, appPassword)));
  const move = await step("db:move", "src/db/move.ts", ["--from", folder, "--confirm", label]);
  const check = await step("db:move --check", "src/db/move.ts", ["--from", folder, "--check"]);

  const counts = await withClient(owner, (client) => countRows(client as unknown as Queryable));
  const unexplained = [...new Set([...Object.keys(source.counts), ...Object.keys(counts)])].filter((name) => source.counts[name] - (source.left[name] ?? 0) !== counts[name]);
  need(!unexplained.length, `Counted apart from db:move, these tables differ: ${unexplained.join(", ")}.`);
  const total = (all: Record<string, number>) => Object.values(all).reduce((sum, value) => sum + value, 0);
  console.log(`Counted apart from db:move: ${count(total(source.counts), "row")} in the backup, ${count(total(source.left), "sign-in row")} left behind, ${count(total(counts), "row")} in PostgreSQL; ${Object.values(counts).filter(Boolean).length} of ${Object.keys(counts).length} tables hold records`);

  const app = await openPages(admin, as(admin, "portal_app", appPassword), printed, fault);
  return { counts, seconds: { migrate: migrate.seconds, move: move.seconds, check: check.seconds, ...app } };
}

// ---------------------------------------------------------------- the compiled app

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = net.createServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => { const { port } = probe.address() as net.AddressInfo; probe.close(() => resolve(port)); });
});

/** Every page that needs no record number, read from the project so that a new page is included. */
function pagesWithoutNumber(): string[] {
  const found: string[] = [];
  const walk = (folder: string, route: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith("[")) walk(path.join(folder, entry.name), entry.name.startsWith("(") ? route : `${route}/${entry.name}`);
      else if (entry.name === "page.tsx") found.push(route || "/");
    }
  };
  walk(path.join(APP, "(portal)"), "");
  walk(path.join(APP, "public"), "/public");
  return found.sort();
}

/** What a page answered. Next.js sends a page in parts, so a late failure or redirect is only in the text. */
function outcome(status: number, location: string | null, body: string): string {
  if (status >= 300 && status < 400) return `redirects to ${new URL(location ?? "/", "http://localhost").pathname}`;
  if (status !== 200) return `answers ${status}`;
  // The page's data arrives as pieces of text that can be cut anywhere, so they are joined first.
  const data = [...body.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)].map((match) => JSON.parse(match[1]) as string).join("");
  const digests = [...body.matchAll(/data-dgst="([^"]*)"/g), ...data.matchAll(/E\{"digest":"([^"]*)"/g)].map((match) => match[1]);
  const redirect = digests.find((digest) => digest.startsWith("NEXT_REDIRECT"));
  if (redirect) return `redirects to ${redirect.split(";")[2].split("?")[0]}`;
  if (digests.some((digest) => digest.includes("404"))) return "answers 404";
  // Parts that are drawn in the browser on purpose also leave a mark here.
  if (digests.some((digest) => digest !== "BAILOUT_TO_CLIENT_SIDE_RENDERING")) return "shows its error message";
  return "opens";
}

async function openPages(admin: PostgresTarget, account: PostgresTarget, printed: Printed, fault: Fault | undefined) {
  const token = randomBytes(24).toString("base64url"), secret = randomBytes(32).toString("hex");
  // A temporary administrator, only in this temporary database. No real account is used (D-6).
  const first = await withClient(admin, async (client) => {
    await client.query("insert into auth_user (id, name, email, email_verified) values ('rehearsal', 'Rehearsal', 'rehearsal@example.invalid', true)");
    await client.query("insert into auth_session (id, expires_at, token, user_id, sign_in_method) values ('rehearsal', now() + interval '1 hour', $1, 'rehearsal', 'password')", [token]);
    const { rows: [user] } = await client.query<{ id: number }>("insert into portal_users (email, display_name, status, password_enabled) values ('rehearsal@example.invalid', 'Rehearsal', 'active', true) returning id");
    await client.query("insert into role_assignments (user_id, role, active_from) values ($1, 'system_administrator', now() - interval '1 day')", [user.id]);
    if (fault === "page") await client.query("revoke select on rooms from portal_app");
    const { rows: [ids] } = await client.query<Record<"teacher" | "course" | "batch" | "room" | "term" | "grp", number | null>>(`select (select min(id) from teachers) as teacher, (select min(id) from courses) as course,
      (select min(id) from batches) as batch, (select min(id) from rooms) as room, t.id as term, (select min(id) from teaching_groups where term_id = t.id) as grp from academic_terms t where t.status = 'active'`);
    return ids;
  });
  need(first && Object.values(first).every(Boolean), "The moved data has no active term with a class group, or no teacher, course, batch or room, so some pages cannot be tried.");
  const parameters: Record<string, string> = {
    "/attendance/ledger": `?term=${first.term}&group=${first.grp}`, "/attendance/ledger/print": `?term=${first.term}&group=${first.grp}`,
    "/attendance/marks": `?term=${first.term}`, "/attendance/roster": `?group=${first.grp}`, "/attendance/roster/print": `?group=${first.grp}`,
  };
  const general = pagesWithoutNumber();
  const pages = [...general, `/teachers/${first.teacher}`, `/courses/${first.course}`, `/batches/${first.batch}`, `/rooms/${first.room}`, `/terms/${first.term}`];

  const port = await freePort(), origin = `http://localhost:${port}`;
  let log = "";
  const started = performance.now();
  const app = spawn(process.execPath, [path.join(REPO_ROOT, "node_modules/next/dist/bin/next"), "start", "-p", String(port), "-H", "127.0.0.1"], {
    cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"],
    env: { ...postgresChildEnv(account), NODE_ENV: "production", BETTER_AUTH_SECRET: secret, BETTER_AUTH_URL: origin } as NodeJS.ProcessEnv,
  });
  for (const stream of [app.stdout!, app.stderr!]) stream.on("data", (chunk) => { log += chunk; });
  try {
    for (const deadline = Date.now() + 60_000; ; await new Promise((resolve) => setTimeout(resolve, 200))) {
      const answer = await fetch(`${origin}/api/health`).catch(() => null);
      if (answer?.status === 200 && (await answer.json()).status === "ready") break;
      need(Date.now() < deadline && app.exitCode === null, "The app did not become ready.");
    }
    const ready = seconds(started);
    const headers = { cookie: `better-auth.session_token=${signedCookie(secret, token)}` };
    const times: number[] = [], redirects: string[] = [], failed: string[] = [];
    const errorLines = () => log.split(/\r?\n/).filter((line) => /error|failed query|unhandled|uncaught/i.test(line));
    for (const page of pages) {
      const asked = performance.now();
      const answer = await fetch(`${origin}${page}${parameters[page] ?? ""}`, { headers, redirect: "manual" });
      // The text stays in memory and is not kept (D-5).
      const known = errorLines().length;
      let result = outcome(answer.status, answer.headers.get("location"), await answer.text());
      times.push(performance.now() - asked);
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (result === "opens" && errorLines().length > known) result = "opens, but the app logs an error";
      if (result === "opens") continue;
      // The leave pages send an account with no teacher record to the first tab it may see.
      if (page.startsWith("/leave") && /^redirects to \/leave/.test(result)) redirects.push(page); else failed.push(`${page} ${result}`);
    }
    printed.add("app log", log);
    const errors = errorLines();
    // The app keeps database values out of its log; the search covers anything else.
    printed.add("app's error lines", errors.slice(0, 10).map((line) => line.slice(0, 300)).join("\n"));
    if (errors.length) printed.show("app's error lines");
    need(!failed.length && !errors.length, `The app did not work on the moved data. ${count(errors.length, "error line")} in its log. Pages: ${failed.join("; ") || "none"}.`);
    const slowest = Math.max(...times), rounded = (ms: number) => Math.round(ms / 10) / 100;
    console.log(`App: ready in ${ready} s; ${general.length} pages without a record number and ${pages.length - general.length} record pages work (${redirects.length} redirect as designed: ${redirects.join(", ") || "none"}); no error in its log; first page ${rounded(times[0])} s, slowest ${rounded(slowest)} s (${pages[times.indexOf(slowest)].replace(/\d+/, "N")})`);
    return { ready, firstPage: rounded(times[0]), slowestPage: rounded(slowest) };
  } finally {
    printed.add("app log", log);
    if (app.exitCode === null) { const ended = new Promise((resolve) => app.once("exit", resolve)); app.kill(); await ended; }
  }
}

// ---------------------------------------------------------------- the rehearsal

/** The compiled app must be this version. File times change with every branch switch, so Git is asked. */
function requireCurrentBuild(): void {
  const built = path.join(REPO_ROOT, ".next", "BUILD_ID");
  need(existsSync(built), "Run npm run build first.");
  const paths = ["src", "drizzle", "package.json", "package-lock.json", "next.config.ts"];
  const git = (...args: string[]) => spawnSync("git", [...args, "--", ...paths], { cwd: REPO_ROOT, encoding: "utf8" }).stdout.trim();
  need(!git("status", "--porcelain") && Number(git("log", "-1", "--format=%ct")) * 1000 < statSync(built).mtimeMs, "The build is older than the code. Run npm run build first.");
}

/** Invented records in a backup made the same way as the real one. */
async function syntheticBackup(scratch: OwnedRun, fault: Fault | undefined): Promise<string> {
  const origin = await pgliteFactory("dep01b2 source");
  const folder = path.join(scratch.root, "backup");
  try {
    await withHandle(origin, async (handle) => {
      await origin.migrate(handle);
      await populateEveryTable(handle);
      // Two records there hold any JSON at all, which the move must carry. The pages need what the app itself stores.
      await handle.exec(`alter table certificate_template_versions disable trigger user;
        update certificate_template_versions set layout = '{"schemaVersion": 1, "fields": [], "overlays": []}';
        update term_rollovers set summary = '{"source": "Synthetic term", "decisions": []}';
        alter table certificate_template_versions enable trigger user`);
      if (fault !== "refused-row" && fault !== "open-log") return;
      // An address used twice, which PostgreSQL refuses and would quote in its log.
      await handle.exec("alter table portal_users drop constraint portal_users_email_key; drop index portal_users_email_normalized_uq; update portal_users set email = (select min(email) from portal_users)");
    });
    takeBackup(path.join(origin.label.replace(/^PGlite /, ""), "pgdata"), folder);
  } finally { await origin.dispose(); }
  return folder;
}

const clusterRuns = () => existsSync(path.join(SCRATCH_ROOT, "runs")) ? readdirSync(path.join(SCRATCH_ROOT, "runs")).sort() : [];

async function rehearse(): Promise<void> {
  const synthetic = process.argv.includes("--synthetic");
  const fault = argument("--fault") as Fault | undefined;
  need(fault === undefined || synthetic && FAULTS.includes(fault), `--fault needs --synthetic and one of: ${FAULTS.join(", ")}.`);
  need(synthetic !== !!argument("--backup"), 'Name the backup with --backup "<folder>", or use --synthetic.');
  requireCurrentBuild();
  const [live, runs, copies, started] = [describeFiles(LIVE), clusterRuns(), leftoverCopies(), performance.now()];
  for (const old of copies) console.error(`Note: a private copy from an earlier run is still here. If nothing else is running, delete it: ${old}`);

  const scratch = synthetic ? createOwnedRun("dep01b2 backup") : null;
  let failure: unknown;
  try {
    const folder = scratch ? await syntheticBackup(scratch, fault) : resolveBackup(argument("--backup"));
    need(scratch || !isWithin(folder, REPO_ROOT), "The backup must be outside the repository.");
    const source = await readSource(folder);
    const printed = new Printed(source.values);
    console.log(`Backup: ${path.basename(folder)}, every file as listed; read in ${source.seconds} s. ${count(source.values.length, "private value")} to look for in the output`);
    await withDisposableCluster(process.env.SAFE01_PG_BIN, async (cluster) => {
      try {
        const { counts, seconds: times } = await follow(cluster, folder, source, printed, fault);
        mkdirSync(RESULTS, { recursive: true });
        writeFileSync(path.join(RESULTS, synthetic ? "synthetic.json" : "rehearsal.json"), `${JSON.stringify({ backup: path.basename(folder), server: cluster.version, seconds: times, counts }, null, 2)}\n`);
      } finally {
        printed.add("PostgreSQL log", readFileSync(path.join(cluster.run.root, "postgres.log"), "utf8"));
        const holding = printed.holding();
        console.log(holding.length ? `PRIVATE VALUES FOUND in: ${holding.join(", ")}` : "No stored name, number or address in the output, the app's log or PostgreSQL's log");
        if (holding.length) process.exitCode = 1;
      }
    });
  } catch (error) { failure = error; } finally { if (scratch) removeOwnedRun(scratch); }

  const remains = [...clusterRuns().filter((name) => !runs.includes(name)), ...leftoverCopies().filter((name) => !copies.includes(name))];
  const untouched = describeFiles(LIVE) === live;
  console.log(remains.length ? `NOT REMOVED: ${remains.join(", ")}` : "Removed: the server, its database and every working copy");
  console.log(untouched ? "Files in .data: the same names, sizes and times as before" : "Files in .data CHANGED during the rehearsal");
  if (failure) throw failure;
  need(!remains.length && untouched && !process.exitCode, "The rehearsal did not pass; see above.");
  console.log(`Rehearsal passed in ${seconds(started)} s`);
}

const command = process.argv[2];
(async () => {
  if (command === "backup") backup();
  else if (command === "rehearse") await rehearse();
  else throw new RehearsalError("Command: backup or rehearse. The first lines of this script show how.");
})().then(() => process.exit(process.exitCode ?? 0), (error) => {
  const known = error instanceof RehearsalError || error instanceof BackupRefusedError || (error as Error)?.name === "UnsafeTargetError";
  const code = (error as { code?: unknown } | null)?.code;
  console.error(`Stopped: ${known ? (error as Error).message : withoutValues(error).message}${typeof code === "string" && !known ? ` (${code})` : ""}`);
  process.exit(1);
});
