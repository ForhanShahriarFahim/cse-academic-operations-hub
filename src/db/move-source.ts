/**
 * DEP-01B1 D-2: the source of a move is a cold backup that matches its SHA-256 list, never the live
 * folder. PGlite changes files even when it only reads, so a private temporary copy is opened instead.
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import path from "node:path";

/** The backup cannot be used; the message is for the operator. */
export class BackupRefusedError extends Error {
  constructor(message: string) { super(message); this.name = "BackupRefusedError"; }
}

const COPIES = () => path.join(process.cwd(), ".tmp", "db-move");
const comparable = (value: string) => process.platform === "win32" || process.platform === "darwin" ? value.toLowerCase() : value;

function overlaps(folder: string, other: string): boolean {
  if (!existsSync(other)) return false;
  const [a, b] = [folder, other].map((value) => comparable(realpathSync.native(value)) + path.sep);
  return a.startsWith(b) || b.startsWith(a);
}

/** Check where the backup is before reading it. The live folder is refused however it is reached. */
export function resolveBackup(input: string | undefined): string {
  if (!input || input.startsWith("--")) throw new BackupRefusedError('Name the backup to read: --from "<backup folder>".');
  const folder = path.resolve(input);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new BackupRefusedError("The backup folder does not exist.");
  const live = [path.join(process.cwd(), ".data"), process.env.PGLITE_DATA_DIR].filter((value): value is string => !!value && !value.startsWith("memory://"));
  if (live.some((other) => overlaps(folder, path.resolve(other)))) {
    throw new BackupRefusedError("That is where the live database is kept. Take a cold backup outside it and name the backup.");
  }
  if (!existsSync(path.join(folder, "PG_VERSION"))) throw new BackupRefusedError("That folder is not a PGlite backup.");
  if (!existsSync(`${folder}.sha256.csv`)) throw new BackupRefusedError("The backup has no list of file hashes beside it (<backup folder>.sha256.csv), so it cannot be checked.");
  return folder;
}

/** The runbook's list: Get-FileHash | Export-Csv. Its paths are where the backup was made, which may have changed since. */
function readList(file: string): Map<string, string> {
  const unusable = () => new BackupRefusedError("The list of file hashes beside the backup cannot be read.");
  const [header, ...lines] = readFileSync(file, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
  const cells = (line: string) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((match) => match[1].replaceAll('""', '"'));
  const columns = cells(header ?? "");
  const [hashAt, pathAt] = [columns.indexOf("Hash"), columns.indexOf("Path")];
  if (hashAt < 0 || pathAt < 0) throw unusable();
  const entries = lines.map((line) => ({ name: (cells(line)[pathAt] ?? "").replaceAll("\\", "/"), hash: (cells(line)[hashAt] ?? "").toLowerCase() }));
  // The shortest PG_VERSION path is the one at the top of the database folder.
  const top = entries.map((entry) => entry.name).filter((name) => name.endsWith("/PG_VERSION")).sort((a, b) => a.length - b.length)[0];
  if (!top) throw unusable();
  const root = top.slice(0, -"PG_VERSION".length);
  const list = new Map<string, string>();
  for (const { name, hash } of entries) {
    if (!name.startsWith(root) || !/^[0-9a-f]{64}$/.test(hash)) throw unusable();
    list.set(name.slice(root.length), hash);
  }
  return list;
}

function hashFiles(root: string): Map<string, string> {
  const found = new Map<string, string>();
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) found.set(path.relative(root, full).replaceAll("\\", "/"), createHash("sha256").update(readFileSync(full)).digest("hex"));
      else throw new BackupRefusedError("The backup holds something that is neither a file nor a folder, such as a link.");
    }
  };
  walk(root);
  return found;
}

export interface PrivateCopy {
  directory: string;
  files: number;
  /** Delete the copy. False when something still holds it; the caller then names it, because it is private. */
  remove(): boolean;
}

/** Copy the backup and check the copy itself, so the bytes that are opened are the bytes that were listed. */
export function copyVerifiedBackup(folder: string): PrivateCopy {
  const list = readList(`${folder}.sha256.csv`);
  mkdirSync(COPIES(), { recursive: true });
  const holder = mkdtempSync(path.join(COPIES(), "copy-"));
  const directory = path.join(holder, "pgdata");
  const remove = () => {
    try { rmSync(holder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* reported by the caller */ }
    return !existsSync(holder);
  };
  try {
    cpSync(folder, directory, { recursive: true });
    const actual = hashFiles(directory);
    const missing = [...list.keys()].filter((name) => !actual.has(name)).length;
    const extra = [...actual.keys()].filter((name) => !list.has(name)).length;
    const changed = [...list].filter(([name, hash]) => actual.has(name) && actual.get(name) !== hash).length;
    if (missing || extra || changed) {
      throw new BackupRefusedError(`The backup does not match its list of file hashes: ${missing} missing, ${extra} unexpected and ${changed} changed file(s). Use another backup.`);
    }
    return { directory, files: actual.size, remove };
  } catch (error) {
    if (!remove()) console.error(`A private temporary copy could not be removed. Delete it: ${holder}`);
    throw error;
  }
}

/** Copies left by a run that was killed. They hold private data, so the operator is told about them. */
export function leftoverCopies(): string[] {
  return existsSync(COPIES()) ? readdirSync(COPIES()).map((name) => path.join(COPIES(), name)) : [];
}
