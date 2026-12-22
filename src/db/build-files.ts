/**
 * DEP-01A D-2: which project files may be part of a build. Shared by next.config.ts, which leaves
 * the rest out of the file lists Next.js writes, and scripts/check-build-files.ts, which fails the
 * build if one appears anyway. Free of imports, because the configuration loads it.
 */

/** Folders and files the running app never reads. Private data comes first. */
export const UNSERVED = [
  ".data", ".tmp", "tmp", "output", "docs", "scripts", "tests", "test-results", "playwright-report",
  ".git", ".github", ".claude", ".playwright-cli", ".vercel",
] as const;

/** Glob patterns for `outputFileTracingExcludes`, relative to the project root. */
export const UNSERVED_FILES = [
  ...UNSERVED.map((folder) => `./${folder}/**/*`),
  "./.env*", "./*.log", "./*.md", "./*.tsbuildinfo", "./playwright*.ts",
];

/** The top-level names a build may use. Anything else is reported, including files added later. */
const SERVED = new Set([".next", "node_modules", "src", "drizzle", "public"]);
const SERVED_FILES = /^(?:package(?:-lock)?\.json|tsconfig\.json|drizzle\.config\.json|next-env\.d\.ts|(?:next|postcss|eslint)\.config\.(?:ts|mjs|js))$/;

/** Whether a path, relative to the project root, may be listed in a build. */
export function mayBeServed(relative: string): boolean {
  const parts = relative.replaceAll("\\", "/").split("/");
  if (parts[0] === ".." || /^[a-z]:$/i.test(parts[0]) || parts[0] === "") return false;
  if (parts.some((part) => part.startsWith(".env"))) return false;
  return parts.length === 1 ? SERVED_FILES.test(parts[0]) : SERVED.has(parts[0]);
}
