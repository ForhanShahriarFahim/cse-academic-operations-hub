/**
 * BUG-AUTO-MIGRATE: which migrations a database still needs, read without writing.
 * Drizzle's migrator creates its journal schema before it decides, so this check
 * must run first and on its own.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

export interface JournalEntry { tag: string; when: number }

export interface MigrationStatus {
  /** The database has no tables of its own and no journal: a freshly created store. */
  empty: boolean;
  /** `drizzle.__drizzle_migrations` exists. */
  journal: boolean;
  applied: number;
  lastApplied: string;
  pending: JournalEntry[];
  /** The newest applied migration is later than anything this checkout knows. */
  ahead: boolean;
}

type Rows = { rows: Record<string, unknown>[] };
export type ReadQuery = (text: string) => Promise<Rows>;

export const migrationsFolder = () => path.join(process.cwd(), "drizzle");

export function journalEntries(folder = migrationsFolder()): JournalEntry[] {
  const journal = JSON.parse(readFileSync(path.join(folder, "meta", "_journal.json"), "utf8")) as { entries: JournalEntry[] };
  return journal.entries.map(({ tag, when }) => ({ tag, when }));
}

/** Mirrors Drizzle 0.45: a migration is pending when its journal `when` is later than the newest applied `created_at`. */
export async function migrationStatus(query: ReadQuery, entries: JournalEntry[]): Promise<MigrationStatus> {
  const present = await query("select to_regclass('drizzle.__drizzle_migrations') is not null as present");
  if (!present.rows[0]?.present) {
    const tables = await query(
      "select count(*)::int as tables from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace " +
      "where c.relkind in ('r', 'p', 'v', 'm', 'S') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%'",
    );
    return { empty: Number(tables.rows[0]?.tables ?? 0) === 0, journal: false, applied: 0, lastApplied: "none", pending: entries, ahead: false };
  }
  const { rows } = await query("select count(*)::int as applied, max(created_at)::text as last from drizzle.__drizzle_migrations");
  const applied = Number(rows[0]?.applied ?? 0);
  const last = rows[0]?.last == null ? null : Number(rows[0].last);
  const pending = last === null ? entries : entries.filter((entry) => last < entry.when);
  const newest = entries.reduce((max, entry) => Math.max(max, entry.when), 0);
  const ahead = last !== null && last > newest;
  const lastApplied = last === null
    ? "none"
    : entries.find((entry) => entry.when === last)?.tag ?? `an unknown migration (journal time ${new Date(last).toISOString()})`;
  return { empty: false, journal: true, applied, lastApplied, pending, ahead };
}
