/**
 * Which database the application and the database CLI open. Kept free of any
 * database import so a command can name and check its target before connecting.
 */
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { DatabaseConfigurationError } from "./environment";
export { loadDatabaseEnvironment } from "./environment";

const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/** The default local directory. It holds the institutional database and is never reset. */
export const defaultPgliteDirectory = () => path.join(process.cwd(), ".data", "pglite-summer-2026");

export type DatabaseTarget =
  | { mode: "postgresql"; url: string; label: string; local: boolean }
  | { mode: "pglite"; directory: string; label: string };

export function databaseTarget(env: NodeJS.ProcessEnv = process.env): DatabaseTarget {
  if (env.DATABASE_URL) {
    let url: URL;
    let database: string;
    try {
      url = new URL(env.DATABASE_URL);
      database = decodeURIComponent(url.pathname.slice(1));
      if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !database) throw new Error();
    } catch {
      throw new DatabaseConfigurationError("DATABASE_URL must be a valid PostgreSQL URL with a host and database name.");
    }
    // The driver lets these replace the address before the "?", so the label would name the wrong database.
    if (["host", "hostaddr", "port"].some((name) => url.searchParams.has(name))) {
      throw new DatabaseConfigurationError("DATABASE_URL must give its host and port in the address, not as parameters.");
    }
    // host:port/database, never credentials or parameters.
    const safeDatabase = database.replace(/[\x00-\x1f\x7f]/g, (value) => encodeURIComponent(value));
    return { mode: "postgresql", url: env.DATABASE_URL, label: `${url.hostname}:${url.port || "5432"}/${safeDatabase}`, local: LOOPBACK.test(url.hostname) };
  }
  if (env.VERCEL) throw new DatabaseConfigurationError("DATABASE_URL is required on Vercel; embedded PGlite storage is for local development only.");
  const configured = env.PGLITE_DATA_DIR || defaultPgliteDirectory();
  if (configured.includes("\0")) throw new DatabaseConfigurationError("PGLITE_DATA_DIR must be a valid directory path or memory://.");
  // memory:// is PGlite's in-memory store, not a path.
  const directory = configured.startsWith("memory://") ? configured : path.resolve(configured);
  return { mode: "pglite", directory, label: directory };
}

/** Resolve through existing ancestors so a junction or symlink cannot disguise the default directory. */
function physicalPath(input: string): string {
  let current = path.resolve(input);
  const missing: string[] = [];
  while (!existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    missing.unshift(path.basename(current));
    current = parent;
  }
  const resolved = path.join(realpathSync.native(current), ...missing);
  return process.platform === "win32" || process.platform === "darwin" ? resolved.toLowerCase() : resolved;
}

/** True when the directory is, contains or lies inside the default institutional directory. */
export function overlapsDefaultPglite(directory: string): boolean {
  if (directory.startsWith("memory://")) return false;
  const target = physicalPath(directory);
  const protectedDirectory = physicalPath(defaultPgliteDirectory());
  const inside = (child: string, parent: string) => {
    const relative = path.relative(parent, child);
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
  };
  return inside(target, protectedDirectory) || inside(protectedDirectory, target);
}

/** BUG-AUTO-MIGRATE D-1: the institutional PGlite directory, however it is reached. Never PostgreSQL or memory://. */
export function isProtectedTarget(target: DatabaseTarget): target is Extract<DatabaseTarget, { mode: "pglite" }> {
  return target.mode === "pglite" && overlapsDefaultPglite(target.directory);
}

/**
 * DEP-01A: a PostgreSQL database that is opened in production mode or is not on this computer.
 * The mode alone would not do: operator commands default to development. Preparation never loads
 * development data into one (D-3) or migrates it without the operator naming it (D-4).
 */
export function isProductionPostgres(target: DatabaseTarget, env: NodeJS.ProcessEnv = process.env): boolean {
  return target.mode === "postgresql" && (env.NODE_ENV === "production" || !target.local);
}

/** Whether `confirmation` names `target` exactly (paths compared after resolving). */
export function confirmsTarget(target: DatabaseTarget, confirmation: string | undefined): boolean {
  if (!confirmation) return false;
  if (target.mode === "postgresql" || target.directory.startsWith("memory://")) return confirmation === target.label;
  return physicalPath(confirmation) === physicalPath(target.directory);
}
