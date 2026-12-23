/**
 * DEP-01B1: copy every table from one database to another exactly, and compare them.
 *
 * Values travel and are compared as PostgreSQL's own text. The two drivers turn the same stored date
 * into different JavaScript dates and cut times to milliseconds, so driver values can do neither.
 * Tables are read from the database, never from a list here, so a later table is included (D-8).
 */
import { createHash } from "node:crypto";
import type { Client } from "pg";

export interface Session { query<T>(text: string, values?: unknown[]): Promise<{ rows: T[] }> }

/** Sign-in data that stays behind (D-5): the rows that do move, or the columns that arrive empty. */
const LEFT_BEHIND: Record<string, { rows?: string; columns?: string[] }> = {
  auth_session: { rows: "false" },
  auth_verification: { rows: "false" },
  account_links: { rows: "used_at is not null or revoked_at is not null" },
  auth_account: { columns: ["access_token", "refresh_token", "id_token", "access_token_expires_at", "refresh_token_expires_at"] },
};

export interface Table { name: string; columns: { name: string; type: string; required: boolean }[] }

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
const inPublic = (name: string) => `public.${quoted(name)}`;
const rowsOf = async <T>(session: Session, text: string, values?: unknown[]) => (await session.query<T>(text, values)).rows;

/** The same value must give the same text on both sides, whatever the server's own settings are. */
export const TEXT_SETTINGS = ["timezone = 'UTC'", "datestyle = 'ISO, YMD'", "intervalstyle = 'postgres'", "bytea_output = 'hex'", "extra_float_digits = 1"];

export async function readTables(session: Session): Promise<Table[]> {
  return rowsOf<Table>(session, `
    select c.relname as name, json_agg(json_build_object('name', a.attname,
      'type', format_type(a.atttypid, a.atttypmod) || case when a.attgenerated <> '' then ' generated' else '' end, 'required', a.attnotnull) order by a.attnum) as columns
    from pg_class c join pg_attribute a on a.attrelid = c.oid
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped
    group by c.relname order by c.relname`);
}

/** Tables whose columns are not the same on both sides, including tables that only one side has. */
export function differentTables(source: Table[], target: Table[]): string[] {
  const shape = (tables: Table[]) => new Map(tables.map((table) => [table.name, JSON.stringify(table.columns)]));
  const [a, b] = [shape(source), shape(target)];
  return [...new Set([...a.keys(), ...b.keys()])].filter((name) => a.get(name) !== b.get(name));
}

/** Tables in an order that fills every table before the ones that refer to it. */
export async function fillingOrder(session: Session, tables: Table[]): Promise<Table[]> {
  const links = await rowsOf<{ child: string; parent: string }>(session, `
    select r.relname as child, f.relname as parent from pg_constraint k
    join pg_class r on r.oid = k.conrelid join pg_class f on f.oid = k.confrelid
    where k.contype = 'f' and k.connamespace = 'public'::regnamespace and k.conrelid <> k.confrelid`);
  const waiting = new Map(tables.map((table) => [table.name, table]));
  const ordered: Table[] = [];
  while (waiting.size) {
    const ready = [...waiting.values()].filter((table) => !links.some((link) => link.child === table.name && waiting.has(link.parent)));
    if (!ready.length) throw new Error("Tables refer to each other in a circle.");
    for (const table of ready) { ordered.push(table); waiting.delete(table.name); }
  }
  return ordered;
}

/** `source`: only what moves. `target`: everything there, so an unexpected row or token is a difference. */
export type Side = "source" | "target";

/** Rows as text in the order they are stored, a few at a time. Needs an open transaction. */
async function* storedRows(session: Session, table: Table, side: Side): AsyncGenerator<(string | null)[][]> {
  const left = LEFT_BEHIND[table.name];
  const columns = table.columns.map((column, index) => `${side === "source" && left?.columns?.includes(column.name) ? "null" : quoted(column.name)}::text as c${index}`);
  await session.query(`declare move_rows no scroll cursor for select ${columns.join(", ")} from ${inPublic(table.name)}${side === "source" && left?.rows ? ` where ${left.rows}` : ""} order by ctid`);
  // Files are up to 5 MB each and twice that as text.
  const step = table.columns.some((column) => column.type === "bytea") ? 4 : 1000;
  for (;;) {
    const rows = await rowsOf<Record<string, string | null>>(session, `fetch ${step} from move_rows`);
    if (rows.length) yield rows.map((row) => table.columns.map((_, index) => row[`c${index}`]));
    if (rows.length < step) break;
  }
  await session.query("close move_rows");
}

export interface Contents { rows: number; inOrder: string; anyOrder: string }

export async function contentsOf(session: Session, table: Table, side: Side): Promise<Contents> {
  const all = createHash("sha256");
  const each: string[] = [];
  for await (const rows of storedRows(session, table, side)) {
    for (const row of rows) {
      const digest = createHash("sha256").update(JSON.stringify(row)).digest("hex");
      all.update(digest);
      each.push(digest);
    }
  }
  return { rows: each.length, inOrder: all.digest("hex"), anyOrder: createHash("sha256").update(each.sort().join("\n")).digest("hex") };
}

const ESCAPES: Record<string, string> = { "\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t" };
/** One row in PostgreSQL's COPY text format. \N is an empty field; a stored "\N" is escaped and stays text. */
export const copyLine = (row: (string | null)[]) => `${row.map((value) => value === null ? "\\N" : value.replace(/[\\\n\r\t]/g, (character) => ESCAPES[character])).join("\t")}\n`;

/** The parts of the driver's connection that a bulk copy uses. The driver hands them to any object with `submit`. */
interface Connection {
  query(text: string): void;
  sendCopyFromChunk(chunk: Buffer): void;
  endCopyFrom(): void;
  sendCopyFail(message: string): void;
  stream: { writableNeedDrain: boolean; once(event: "drain", listener: () => void): void };
}

/** COPY ... FROM STDIN through the driver, without another package. */
class BulkCopy {
  readonly finished: Promise<void>;
  private settle!: { resolve(): void; reject(error: unknown): void };
  private failure: { error: unknown } | null = null;
  private wake: () => void = () => {};
  constructor(private readonly text: string, private readonly chunks: AsyncIterable<string>) {
    this.finished = new Promise((resolve, reject) => { this.settle = { resolve, reject }; });
  }
  submit(connection: Connection) { connection.query(this.text); }
  handleCopyInResponse(connection: Connection) { void this.send(connection); }
  handleCommandComplete() {}
  handleReadyForQuery() { this.settle.resolve(); }
  handleError(error: unknown) {
    this.failure ??= { error };
    this.wake();
    this.settle.reject(this.failure.error);
  }
  private async send(connection: Connection) {
    try {
      for await (const chunk of this.chunks) {
        if (this.failure) return;
        connection.sendCopyFromChunk(Buffer.from(chunk));
        if (connection.stream.writableNeedDrain) await new Promise<void>((resolve) => { this.wake = resolve; connection.stream.once("drain", resolve); });
      }
      if (!this.failure) connection.endCopyFrom();
    } catch (error) {
      // Reading failed. The server is told to stop, and its answer ends the copy with the first error.
      if (this.failure) return;
      this.failure = { error };
      connection.sendCopyFail("reading the backup failed");
    }
  }
}

/** The target table must have been emptied in this transaction: PostgreSQL then only appends, which keeps the order. */
export async function copyTable(source: Session, target: Client, table: Table): Promise<void> {
  async function* lines() {
    for await (const rows of storedRows(source, table, "source")) yield rows.map(copyLine).join("");
  }
  const copy = new BulkCopy(`copy ${inPublic(table.name)} (${table.columns.map((column) => quoted(column.name)).join(", ")}) from stdin`, lines());
  target.query(copy as never);
  await copy.finished;
}

export interface Counter { name: string; value: string | null; first: string }
export const readCounters = (session: Session) => rowsOf<Counter>(session,
  "select sequencename as name, last_value::text as value, start_value::text as first from pg_sequences where schemaname = 'public' order by 1");

/** A rollback does not undo setval by itself. Restarting gives the counter new storage in this transaction, which it does undo. */
export async function setCounters(session: Session, counters: Counter[]): Promise<void> {
  for (const { name, value, first } of counters) {
    await session.query(`alter sequence ${inPublic(name)} restart`);
    await session.query("select setval(format('public.%I', $1::text)::regclass, $2::bigint, $3)", [name, value ?? first, value !== null]);
  }
}

export function differentCounters(a: Counter[], b: Counter[]): string[] {
  const [left, right] = [a, b].map((counters) => new Map(counters.map((counter) => [counter.name, String(counter.value)])));
  return [...new Set([...left.keys(), ...right.keys()])].filter((name) => left.get(name) !== right.get(name));
}

/** The app's own triggers. PostgreSQL's triggers for links between tables are not listed and always stay on. */
export const readGuards = (session: Session) => rowsOf<{ table: string; name: string; state: string; onInsert: boolean }>(session, `
  select c.relname as "table", g.tgname as name, g.tgenabled::text as state, (g.tgtype & 4) <> 0 as "onInsert"
  from pg_trigger g join pg_class c on c.oid = g.tgrelid
  where not g.tgisinternal and c.relnamespace = 'public'::regnamespace order by 1, 2`);

export const switchGuard = (session: Session, guard: { table: string; name: string }, on: boolean) =>
  session.query(`alter table ${inPublic(guard.table)} ${on ? "enable" : "disable"} trigger ${quoted(guard.name)}`);

export const tableList = (tables: Table[]) => tables.map((table) => inPublic(table.name)).join(", ");

export async function tablesWithRows(session: Session, tables: Table[]): Promise<string[]> {
  const found: string[] = [];
  for (const { name } of tables) {
    if ((await rowsOf<{ present: boolean }>(session, `select exists (select 1 from ${inPublic(name)}) as present`))[0].present) found.push(name);
  }
  return found;
}

/** How much sign-in data stays behind, for the operator. */
export async function countLeftBehind(session: Session): Promise<{ sessions: number; signIns: number; links: number; tokens: number }> {
  const count = async (table: string, where: string) => Number((await rowsOf<{ n: number }>(session, `select count(*)::int as n from ${inPublic(table)} where ${where}`))[0].n);
  return {
    sessions: await count("auth_session", "true"),
    signIns: await count("auth_verification", "true"),
    links: await count("account_links", `not (${LEFT_BEHIND.account_links.rows})`),
    tokens: await count("auth_account", LEFT_BEHIND.auth_account.columns!.map((column) => `${column} is not null`).join(" or ")),
  };
}
