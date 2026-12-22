/**
 * DEP-01A D-2: fail a build that lists private or unneeded project files.
 *
 * Next.js writes a `.nft.json` list beside every server file; a host uploads what they name.
 * `npm run build` runs this straight after `next build`. It only reads those lists and file sizes.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { mayBeServed } from "../src/db/build-files";

export interface BuildFilesReport { traces: number; files: number; bytes: number; largestBytes: number; refused: string[] }

function traceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    // `cache` and `dev` belong to this computer, not to the build.
    if (entry.isDirectory()) return entry.name === "cache" || entry.name === "dev" ? [] : traceFiles(full);
    return entry.name.endsWith(".nft.json") ? [full] : [];
  });
}

export function inspectBuildFiles(root: string): BuildFilesReport {
  const output = path.join(root, ".next");
  if (!existsSync(output)) throw new Error("No build was found in .next. Run `npm run build`.");
  const traces = traceFiles(output);
  // Without lists there is nothing to check, which must never look like a pass.
  if (!traces.length) throw new Error("The build has no file lists (.nft.json), so its contents cannot be checked.");
  const sizes = new Map<string, number>();
  const refused = new Set<string>();
  let largestBytes = 0;
  for (const trace of traces) {
    const { files } = JSON.parse(readFileSync(trace, "utf8")) as { files: string[] };
    let bytes = 0;
    for (const file of files) {
      const full = path.resolve(path.dirname(trace), file);
      if (!sizes.has(full)) {
        sizes.set(full, statSync(full, { throwIfNoEntry: false })?.size ?? 0);
        const relative = path.relative(root, full);
        if (!mayBeServed(relative)) refused.add(relative.replaceAll("\\", "/"));
      }
      bytes += sizes.get(full)!;
    }
    largestBytes = Math.max(largestBytes, bytes);
  }
  return { traces: traces.length, files: sizes.size, bytes: [...sizes.values()].reduce((sum, size) => sum + size, 0), largestBytes, refused: [...refused].sort() };
}

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/scripts/check-build-files.ts")) {
  try {
    const report = inspectBuildFiles(process.cwd());
    if (report.refused.length) {
      const folders = [...new Set(report.refused.map((file) => file.split("/").slice(0, 2).join("/")))];
      console.error(`Build refused: it lists ${report.refused.length} file(s) that must not be deployed. Do not upload this build.`);
      for (const folder of folders.slice(0, 20)) console.error(`  ${folder}`);
      if (folders.length > 20) console.error(`  … and ${folders.length - 20} more`);
      console.error("Leave them out in src/db/build-files.ts, or allow them there if the running app needs them.");
      process.exit(1);
    }
    console.log(`Build files checked: ${report.traces} lists, ${report.files} files, ${megabytes(report.bytes)} in total, ${megabytes(report.largestBytes)} for the largest route. No private or unneeded project files.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
