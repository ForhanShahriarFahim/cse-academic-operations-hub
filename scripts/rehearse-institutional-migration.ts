/**
 * INST-MIG-01 (docs/specs/INST-MIG-01/spec.md): rehearse and verify migrating
 * the institutional PGlite database to the newest migration, on COPIES only.
 *
 *   npx tsx scripts/rehearse-institutional-migration.ts rehearse --backup <cold backup folder>
 *   npx tsx scripts/rehearse-institutional-migration.ts verify   --backup <cold backup folder> --writers-stopped
 *
 * rehearse: checks the backup against its SHA-256 manifest, copies it into an
 *   owned run under .tmp/safe-01, reads the migration level, applies every pending
 *   migration exactly as `npm run db:migrate` does, and compares each table. A
 *   second copy proves the backup reopens with the pre-migration fingerprint
 *   (rollback, AC-07). The summary goes to .tmp/inst-mig-01/rehearsal.json.
 * verify: after the real migration, copies the migrated institutional folder and
 *   the backup into owned runs and requires the same summary as the rehearsal.
 *
 * Nothing here opens .data: the institutional folder is only copied (verify).
 * Output holds table names, counts and hashes only, never row content (D-2).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_PGLITE_DIR, REPO_ROOT, isWithin } from "./safety/targets";
import { MIGRATIONS_FOLDER, createOwnedRun, migratePgliteDb, openOwnedPglite, removeOwnedRun, withWriterLock, type OwnedPglite, type OwnedRun } from "./safety/pglite";
import { inventoryFiles } from "./safety/pglite-backup";
import { fingerprintDatabase, fingerprintDifferences, selectFingerprint, type TableFingerprint } from "./safety/fingerprint";
import type { Queryable } from "./safety/database";

const OUT_DIR = path.join(REPO_ROOT, ".tmp", "inst-mig-01");
const REHEARSAL_FILE = path.join(OUT_DIR, "rehearsal.json");

/** Pre-existing columns a pending migration is written to change (spec, Expected data changes). */
const BACKFILLED: Record<string, string[]> = {
  batch_term_placements: ["student_count", "count_source", "count_origin"], // 0015
};
/** Tables whose pre-existing rows may grow: the journal, and the RUT-04 grid backfill run by db:migrate. */
const MAY_GROW = new Set(["drizzle.__drizzle_migrations", "public.period_patterns", "public.day_plans"]);

const rows = async <T>(client: Queryable, query: string, params: unknown[] = []) => (await client.query<T>(query, params)).rows;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

// ---------------------------------------------------------------- arguments

function argument(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
}

function resolveBackup(): string {
  const given = argument("--backup");
  if (!given) throw new Error("Pass --backup <folder of the INST-MIG-01 cold backup>.");
  const folder = path.resolve(given);
  if (isWithin(folder, path.join(REPO_ROOT, ".data")) || isWithin(folder, REPO_ROOT)) throw new Error("The backup must be outside the repository.");
  if (!existsSync(path.join(folder, "PG_VERSION"))) throw new Error(`${folder} is not a PGlite data folder.`);
  if (!existsSync(`${folder}.sha256.csv`)) throw new Error(`No manifest ${folder}.sha256.csv beside the backup.`);
  return folder;
}

// ---------------------------------------------------------------- backup manifest

/** The runbook manifest (PowerShell Get-FileHash | Export-Csv): every file present, none extra, every hash equal. */
function verifyManifest(folder: string): { files: number; bytes: number; digest: string } {
  const text = readFileSync(`${folder}.sha256.csv`, "utf8").replace(/^\uFEFF/, "");
  const [header, ...lines] = text.split(/\r?\n/).filter(Boolean);
  const columns = header.split(",").map((c) => c.replace(/"/g, ""));
  const hashAt = columns.indexOf("Hash");
  const pathAt = columns.indexOf("Path");
  assert.ok(hashAt >= 0 && pathAt >= 0, "manifest has Hash and Path columns");
  const expected = new Map<string, string>();
  for (const line of lines) {
    const cells = line.match(/"([^"]*)"/g)!.map((c) => c.slice(1, -1));
    const relative = path.relative(folder, cells[pathAt]).split(path.sep).join("/");
    assert.ok(!relative.startsWith(".."), `manifest entry outside the backup: ${relative}`);
    expected.set(relative, cells[hashAt].toLowerCase());
  }
  const actual = inventoryFiles(folder);
  const missing = [...expected.keys()].filter((p) => !actual.some((f) => f.path === p));
  const extra = actual.filter((f) => !expected.has(f.path)).map((f) => f.path);
  const changed = actual.filter((f) => expected.has(f.path) && expected.get(f.path) !== f.sha256).map((f) => f.path);
  assert.deepEqual({ missing, extra, changed }, { missing: [], extra: [], changed: [] }, "backup matches its manifest");
  return { files: actual.length, bytes: actual.reduce((n, f) => n + f.size, 0), digest: sha256(readFileSync(`${folder}.sha256.csv`)).toUpperCase() };
}

// ---------------------------------------------------------------- owned copies

async function copyInto(run: OwnedRun, source: string, live: boolean): Promise<number> {
  const before = inventoryFiles(source);
  await withWriterLock(run, async () => {
    cpSync(source, run.dataDir, { recursive: true, errorOnExist: true, force: false });
  });
  if (live) assert.deepEqual(inventoryFiles(source), before, "The institutional folder changed while it was copied; a writer is active. Stop it and run again.");
  assert.deepEqual(inventoryFiles(run.dataDir), before, "The copy differs from its source.");
  return before.length;
}

async function withOwned<T>(run: OwnedRun, work: (handle: OwnedPglite) => Promise<T>): Promise<T> {
  const handle = await openOwnedPglite(run);
  try { return await work(handle); } finally { await handle.close(); }
}

// ---------------------------------------------------------------- migration level

interface JournalEntry { tag: string; when: number }
const journal = (): JournalEntry[] => JSON.parse(readFileSync(path.join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8")).entries;

interface Level { applied: number; last: string; hashes: string; pending: string[] }

/** Applied rows must be exactly the first N journal entries (same `when`, same SQL hash with CRLF or LF endings). */
async function migrationLevel(q: Queryable): Promise<Level> {
  const applied = await rows<{ hash: string; created_at: string }>(q, "select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id");
  const entries = journal();
  let crlf = 0;
  applied.forEach((row, i) => {
    const entry = entries[i];
    assert.ok(entry, `applied migration ${i} has no journal entry`);
    assert.equal(Number(row.created_at), entry.when, `applied migration ${i} is not ${entry.tag} (different timestamp)`);
    const raw = readFileSync(path.join(MIGRATIONS_FOLDER, `${entry.tag}.sql`)).toString();
    const lf = raw.replace(/\r\n/g, "\n");
    const variants = new Set([sha256(raw), sha256(lf), sha256(lf.replace(/\n/g, "\r\n"))]);
    assert.ok(variants.has(row.hash), `applied ${entry.tag} has different SQL from this checkout's file`);
    if (row.hash === sha256(lf.replace(/\n/g, "\r\n"))) crlf++;
  });
  const lastWhen = applied.length ? Number(applied.at(-1)!.created_at) : -1;
  return {
    applied: applied.length,
    last: applied.length ? entries[applied.length - 1].tag : "none",
    hashes: `${applied.length - crlf} LF, ${crlf} CRLF; all equal this checkout's files`,
    pending: entries.filter((e) => e.when > lastWhen).map((e) => e.tag),
  };
}

// ---------------------------------------------------------------- comparison

interface Columns { [table: string]: string[] }

async function columnsOf(q: Queryable): Promise<Columns> {
  const found = await rows<{ t: string; c: string }>(q, `select table_schema || '.' || table_name as t, column_name as c
    from information_schema.columns where table_schema in ('public', 'drizzle') order by 1, ordinal_position`);
  const tables = await rows<{ t: string }>(q, `select table_schema || '.' || table_name as t from information_schema.tables
    where table_schema in ('public', 'drizzle') and table_type = 'BASE TABLE'`);
  const result: Columns = {};
  for (const { t } of tables) result[t] = found.filter((r) => r.t === t).map((r) => r.c);
  return result;
}

const keptColumns = (table: string, columns: string[]) => columns.filter((c) => !(BACKFILLED[table.split(".")[1]] ?? []).includes(c));
const quoted = (table: string) => table.split(".").map((p) => `"${p}"`).join(".");

/** Pre-existing columns of every pre-existing table (minus approved backfills), as count + digest. */
async function oldColumnPrints(q: Queryable, before: Columns): Promise<Record<string, TableFingerprint>> {
  const result: Record<string, TableFingerprint> = {};
  for (const [table, columns] of Object.entries(before)) {
    const kept = keptColumns(table, columns);
    result[table] = await selectFingerprint(q, `select ${kept.map((c) => `"${c}"`).join(", ")} from ${quoted(table)}`);
  }
  return result;
}

interface Summary {
  before: { applied: number; last: string; tables: number; rows: number };
  after: { applied: number; last: string; tables: number };
  pending: string[];
  /** Pre-existing tables: rows before → after, columns added; `unchanged` = every pre-existing column row-identical. */
  existing: Record<string, { rows: string; added: string[]; unchanged: boolean }>;
  /** Tables the migrations created, with their row counts. */
  created: Record<string, number>;
  removedTables: string[];
  removedColumns: string[];
}

async function compare(beforeRun: OwnedRun, afterRun: OwnedRun, level: { before: Level; after: Level }): Promise<{ summary: Summary; problems: string[] }> {
  const old = await withOwned(beforeRun, async ({ client }) => {
    const q = client as unknown as Queryable;
    const columns = await columnsOf(q);
    return { columns, prints: await oldColumnPrints(q, columns) };
  });
  const now = await withOwned(afterRun, async ({ client }) => {
    const q = client as unknown as Queryable;
    const columns = await columnsOf(q);
    const kept = Object.fromEntries(Object.entries(old.columns).filter(([t]) => columns[t]));
    const created: Record<string, number> = {};
    for (const t of Object.keys(columns).filter((t) => !old.columns[t])) created[t] = (await rows<{ n: number }>(q, `select count(*)::int as n from ${quoted(t)}`))[0].n;
    const removedColumns = Object.entries(kept).flatMap(([t, cs]) => cs.filter((c) => !columns[t].includes(c)).map((c) => `${t}.${c}`));
    const usable = Object.fromEntries(Object.entries(kept).map(([t, cs]) => [t, cs.filter((c) => columns[t].includes(c))]));
    return { columns, created, removedColumns, prints: await oldColumnPrints(q, usable) };
  });

  const problems: string[] = [];
  const existing: Summary["existing"] = {};
  for (const [table, print] of Object.entries(old.prints)) {
    const after = now.prints[table];
    if (!after) continue;
    const unchanged = after.rows === print.rows && after.digest === print.digest;
    existing[table] = { rows: `${print.rows} → ${after.rows}`, added: now.columns[table].filter((c) => !old.columns[table].includes(c)), unchanged };
    if (!unchanged && !(MAY_GROW.has(table) && after.rows >= print.rows)) problems.push(`${table}: pre-existing data changed`);
  }
  const removedTables = Object.keys(old.columns).filter((t) => !now.columns[t]);
  for (const t of removedTables) problems.push(`${t}: table removed`);
  for (const c of now.removedColumns) problems.push(`${c}: column removed`);
  if (level.after.pending.length) problems.push(`still pending after migrating: ${level.after.pending.join(", ")}`);
  if (level.after.applied !== journal().length) problems.push(`journal has ${level.after.applied} rows, expected ${journal().length}`);

  const summary: Summary = {
    before: { applied: level.before.applied, last: level.before.last, tables: Object.keys(old.columns).length, rows: Object.values(old.prints).reduce((n, p) => n + p.rows, 0) },
    after: { applied: level.after.applied, last: level.after.last, tables: Object.keys(now.columns).length },
    pending: level.before.pending,
    existing,
    created: now.created,
    removedTables,
    removedColumns: now.removedColumns,
  };
  return { summary, problems };
}

function report(summary: Summary, lines: string[]) {
  const changed = Object.entries(summary.existing).filter(([, e]) => !e.unchanged);
  const widened = Object.entries(summary.existing).filter(([, e]) => e.added.length);
  lines.push(`Before: ${plural(summary.before.applied, "migration")} applied (last ${summary.before.last}); ${plural(summary.before.tables, "table")}, ${plural(summary.before.rows, "row")}`);
  lines.push(`Pending (${summary.pending.length}): ${summary.pending.join(", ") || "none"}`);
  lines.push(`After: ${plural(summary.after.applied, "migration")} applied (last ${summary.after.last}); ${plural(summary.after.tables, "table")}`);
  lines.push(`Pre-existing tables with every pre-existing column row-identical: ${Object.keys(summary.existing).length - changed.length} of ${Object.keys(summary.existing).length}`);
  for (const [t, e] of changed) lines.push(`  changed (allowed growth only): ${t} rows ${e.rows}`);
  for (const [t, cs] of Object.entries(BACKFILLED)) if (summary.existing[`public.${t}`]) lines.push(`  backfill columns excluded from the comparison: public.${t} (${cs.join(", ")})`);
  lines.push(`Columns added to pre-existing tables (${widened.length} tables):`);
  for (const [t, e] of widened) lines.push(`  ${t}: ${e.added.join(", ")}`);
  const created = Object.entries(summary.created);
  lines.push(`Tables created (${created.length}); rows inserted by migrations: ${created.filter(([, n]) => n).map(([t, n]) => `${t} ${n}`).join(", ") || "none"}`);
  lines.push(`Removed tables: ${summary.removedTables.length}; removed columns: ${summary.removedColumns.length}`);
}

/** Error text without DETAIL/WHERE, which could quote row values (D-2). */
const safeError = (error: unknown) => {
  const e = error as { message?: string; code?: string; cause?: { message?: string; code?: string } };
  const inner = e.cause ?? e;
  return `${inner.code ?? "?"}: ${(inner.message ?? String(error)).split("\n")[0]}`;
};

// ---------------------------------------------------------------- commands

async function rehearse(backup: string) {
  const lines: string[] = [];
  const manifest = verifyManifest(backup);
  lines.push(`Backup ${path.basename(backup)}: ${plural(manifest.files, "file")}, ${manifest.bytes.toLocaleString("en-US")} bytes; every file matches the manifest (SHA-256 ${manifest.digest.slice(0, 8)}…${manifest.digest.slice(-6)})`);
  const pre = createOwnedRun("inst-mig-01 pre-migration copy");
  const copy = createOwnedRun("inst-mig-01 rehearsal copy");
  const restored = createOwnedRun("inst-mig-01 restore check");
  try {
    await copyInto(pre, backup, false);
    await copyInto(copy, backup, false);
    const before = await withOwned(copy, async ({ client }) => {
      const q = client as unknown as Queryable;
      const zone = (await rows<{ zone: string }>(q, "select current_setting('TimeZone') as zone"))[0].zone;
      return { zone, level: await migrationLevel(q), print: await fingerprintDatabase(q) };
    });
    lines.push(`Copy opened: session zone ${before.zone}; applied migrations verified against this checkout (${before.level.hashes})`);

    let failure: string | null = null;
    await withOwned(copy, async (handle) => {
      try { await migratePgliteDb(handle.db); } catch (error) { failure = safeError(error); }
    });
    if (failure) {
      lines.push(`MIGRATION REFUSED on the copy (D-3): ${failure}`);
      lines.push(`Before: ${plural(before.level.applied, "migration")} applied (last ${before.level.last}); pending: ${before.level.pending.join(", ")}`);
      const unchanged = await withOwned(copy, async ({ client }) => fingerprintDifferences(before.print, await fingerprintDatabase(client as unknown as Queryable)));
      lines.push(`Copy after the refusal: ${unchanged.length ? `differs (${unchanged.join(", ")})` : "identical to before (transaction rolled back)"}`);
      console.log(lines.join("\n"));
      process.exitCode = 2;
      return;
    }
    const after = await withOwned(copy, async ({ client }) => migrationLevel(client as unknown as Queryable));
    const { summary, problems } = await compare(pre, copy, { before: before.level, after });
    report(summary, lines);

    // AC-07: the backup itself reopens with the pre-migration fingerprint.
    await copyInto(restored, backup, false);
    const restoredPrint = await withOwned(restored, async ({ client }) => fingerprintDatabase(client as unknown as Queryable));
    const restoreDiff = fingerprintDifferences(before.print, restoredPrint);
    if (restoreDiff.length) problems.push(`restore check differs: ${restoreDiff.join(", ")}`);
    else lines.push(`Restore check: a fresh copy of the backup opens with the pre-migration fingerprint (schema, sequences, every table's rows)`);

    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(REHEARSAL_FILE, `${JSON.stringify({ backup: path.basename(backup), manifest: manifest.digest, summary }, null, 2)}\n`);
    lines.push(problems.length ? `PROBLEMS:\n  ${problems.join("\n  ")}` : `No unexpected change. Summary saved to ${path.relative(REPO_ROOT, REHEARSAL_FILE)}`);
    if (problems.length) process.exitCode = 1;
  } finally {
    for (const run of [pre, copy, restored]) removeOwnedRun(run);
    lines.push("Removed the copies from .tmp/safe-01");
    console.log(lines.join("\n"));
  }
}

async function verify(backup: string) {
  if (!process.argv.includes("--writers-stopped")) throw new Error("Stop every writer of .data/pglite-summer-2026, then pass --writers-stopped.");
  if (process.env.DATABASE_URL || process.env.PGLITE_DATA_DIR) throw new Error("Unset DATABASE_URL and PGLITE_DATA_DIR.");
  assert.ok(existsSync(REHEARSAL_FILE), "Run the rehearsal first.");
  const rehearsal = JSON.parse(readFileSync(REHEARSAL_FILE, "utf8")) as { backup: string; manifest: string; summary: Summary };
  const manifest = verifyManifest(backup);
  assert.equal(rehearsal.manifest, manifest.digest, "the rehearsal used a different backup");
  const lines: string[] = [`Backup ${path.basename(backup)} still matches its manifest`];
  const pre = createOwnedRun("inst-mig-01 backup copy");
  const live = createOwnedRun("inst-mig-01 migrated copy");
  try {
    await copyInto(pre, backup, false);
    lines.push(`Copied ${plural(await copyInto(live, DEFAULT_PGLITE_DIR, true), "file")} of the migrated institutional folder (unchanged during the copy)`);
    const beforeLevel = await withOwned(pre, async ({ client }) => migrationLevel(client as unknown as Queryable));
    const afterLevel = await withOwned(live, async ({ client }) => migrationLevel(client as unknown as Queryable));
    lines.push(`Migrated folder: applied migrations verified against this checkout (${afterLevel.hashes})`);
    const { summary, problems } = await compare(pre, live, { before: beforeLevel, after: afterLevel });
    report(summary, lines);
    const same = JSON.stringify(summary) === JSON.stringify(rehearsal.summary);
    if (!same) problems.push("the real migration's summary differs from the rehearsal's");
    lines.push(problems.length ? `PROBLEMS:\n  ${problems.join("\n  ")}` : "Identical to the rehearsal: same level, same tables, same row counts, same added columns, no other change");
    if (problems.length) process.exitCode = 1;
  } finally {
    for (const run of [pre, live]) removeOwnedRun(run);
    lines.push("Removed the copies from .tmp/safe-01");
    console.log(lines.join("\n"));
  }
}

const command = process.argv[2];
const backup = resolveBackup();
(command === "rehearse" ? rehearse(backup) : command === "verify" ? verify(backup) : Promise.reject(new Error("Command: rehearse | verify")))
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((error) => { console.error(safeError(error)); process.exit(1); });
