/**
 * BUG-LOG-PRIVACY D-1, D-2: a failed query must not carry the values it was using, because whatever
 * catches the error may log it. Drizzle creates every query error in one method, for both adapters
 * and also inside transactions, so the values are removed there. What remains is an allow-list: a new
 * error is built from it, and nothing else is copied. There is deliberately no switch to show values (D-4).
 */
import { PgPreparedQuery } from "drizzle-orm/pg-core";

const CLEANED = Symbol.for("academic-portal.database-error-without-values");
const PROTECTED = Symbol.for("academic-portal.database-errors-protected");

/** Fields that name database objects, places in code or network addresses, never row content. */
const SAFE_FIELDS = ["code", "severity", "schema", "table", "column", "dataType", "constraint", "file", "line", "routine", "position", "errno", "syscall", "address", "port"] as const;

/**
 * PostgreSQL error classes whose messages name only database objects or connection states. P0001 is a
 * message written in this app's own triggers; the safety group checks that those add only a status.
 */
const NAMES_ONLY = /^(?:08|23|25|28|3D|40|53|55|57|58)...$|^P0001$/;
const QUOTED = /"([^"]*)"/g;
const QUOTE_OR_COLON = /["'`:\u2018-\u201f\u00ab\u00bb\u2039\u203a\u300c\u300d]/;

/** Fixed texts of the PostgreSQL driver and its pool. They have no code, so they are listed. */
const DRIVER_MESSAGES = new Set([
  "Connection terminated", "Connection terminated unexpectedly", "Connection terminated due to connection timeout",
  "timeout expired", "timeout exceeded when trying to connect", "Query read timeout",
  "Client has encountered a connection error and is not queryable", "Client was closed and is not queryable",
  "Cannot use a pool after calling end on the pool",
  "The server does not support SSL connections", "There was an error establishing an SSL connection",
  "SASL: SCRAM-SERVER-FIRST-MESSAGE: client password must be a string",
  "SASL: SCRAM-SERVER-FIRST-MESSAGE: client password must be a non-empty string",
]);

function safeMessage(error: Error & { code?: unknown; syscall?: unknown }, query: string): string {
  const { message } = error;
  const code = typeof error.code === "string" ? error.code : "";
  // Node.js network errors: "connect ECONNREFUSED 127.0.0.1:5432". Several at once have no message.
  if (/^E[A-Z0-9_]+$/.test(code) && (typeof error.syscall === "string" || !message)) return message || code;
  if (/^[0-9A-Z]{5}$/.test(code)) {
    if (NAMES_ONLY.test(code)) return message;
    // Names in the query are printed with it anyway; a name made from a value is not among them.
    if (code.startsWith("42")) return message.replace(QUOTED, (quoted, name: string) => query.includes(name) ? quoted : '"[hidden]"');
    // For example: invalid input syntax for type integer: "the value". The text before it may be in any language.
    const end = message.search(QUOTE_OR_COLON);
    return end < 0 ? message : `${message.slice(0, end).trimEnd()} [rest hidden]`.trimStart();
  }
  return DRIVER_MESSAGES.has(message) ? message : "[message hidden]";
}

/** The code locations of a stack. Its first lines repeat the message, which may itself look like a location. */
export function stackLocations(error: Error): string[] {
  const stack = typeof error.stack === "string" ? error.stack : "";
  const start = stack.indexOf(error.message);
  if (start < 0) return [];
  return stack.slice(start + error.message.length).split("\n").filter((line) => /^\s+at /.test(line));
}

function rebuilt(original: Error, name: string, message: string, fields: Record<string, unknown>): Error {
  const clean = new Error(message);
  Object.defineProperty(clean, "name", { value: name, configurable: true, writable: true });
  Object.defineProperty(clean, "stack", { value: [`${name}: ${message}`, ...stackLocations(original)].join("\n"), configurable: true, writable: true });
  Object.defineProperty(clean, CLEANED, { value: true });
  return Object.assign(clean, fields);
}

function databaseCause(cause: unknown, query: string): Error {
  if (!(cause instanceof Error)) return rebuilt(new Error(), "Error", "[message hidden]", {});
  const fields: Record<string, unknown> = {};
  for (const field of SAFE_FIELDS) {
    const value = (cause as unknown as Record<string, unknown>)[field];
    if (typeof value === "string" || typeof value === "number") fields[field] = value;
  }
  return rebuilt(cause, /^\w{1,40}$/.test(cause.name) ? cause.name : "Error", safeMessage(cause, query), fields);
}

/** True for an error that came through here, so it can be logged whole. */
export const holdsNoValues = (error: unknown): error is Error => error instanceof Error && CLEANED in error;

/** The same failure without the values: query text with placeholders, their number, and what the database named. */
export function withoutValues(error: unknown): Error {
  if (holdsNoValues(error)) return error;
  const failed = error as Error & { query?: unknown; params?: unknown };
  if (!(error instanceof Error) || typeof failed.query !== "string") return databaseCause(error, "");
  const hidden = Array.isArray(failed.params) ? failed.params.length : 0;
  const message = `Failed query: ${failed.query}\nparams: [${hidden} hidden]`;
  return rebuilt(error, "DatabaseQueryError", message, {
    query: failed.query,
    ...(failed.cause === undefined ? {} : { cause: databaseCause(failed.cause, failed.query) }),
  });
}

type RunQuery = (this: unknown, ...args: unknown[]) => Promise<unknown>;

/**
 * Called by the database module before it opens anything. The method is internal to Drizzle, so an
 * update may remove it; then the app must not start and log values again (D-5).
 */
export function keepValuesOutOfErrors(): void {
  const prototype = PgPreparedQuery.prototype as unknown as { queryWithCache?: RunQuery & { [PROTECTED]?: true } };
  const run = prototype.queryWithCache;
  if (typeof run !== "function") {
    throw new Error("The database module will not start: this version of drizzle-orm has no PgPreparedQuery.queryWithCache, the method used to keep private values out of the server logs. Use the pinned version, or adapt src/db/error-privacy.ts (docs/specs/BUG-LOG-PRIVACY/spec.md, D-5).");
  }
  // Compiled copies of this module may share one copy of the library.
  if (run[PROTECTED]) return;
  const protectedRun: RunQuery = async function (...args) {
    try {
      return await run.apply(this, args);
    } catch (error) {
      throw withoutValues(error);
    }
  };
  prototype.queryWithCache = Object.assign(protectedRun, { [PROTECTED]: true as const });
}
