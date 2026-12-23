/**
 * TERM-01 (docs/specs/TERM-01/spec.md): rehearse preparing the next term on a copy, on this computer only.
 *
 *   npx tsx scripts/rehearse-next-term.ts --backup "<backup folder>" --facts "<facts.json>"
 *   npx tsx scripts/rehearse-next-term.ts --synthetic [--fault skip-batches | show-name]
 *
 * Take the backup first: npx tsx scripts/rehearse-move.ts backup --to "<new folder>" --portal-stopped
 * --backup opens a checked private copy of the backup, never the backup or .data, and runs each step of the plan
 *   with the portal's own actions. It stops at the first step that the portal refuses.
 * --synthetic does the same with the checked-in Summer 2026 source and invented facts, and compares the totals with
 *   the plan. --fault makes that run fail, to show that it is noticed.
 *
 * The output holds totals, batch names and course codes. It is searched for stored names, phone numbers and addresses
 * before it is shown. The copy is removed at the end, also after a failure.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { withoutValues } from "../src/db/error-privacy";
import { BackupRefusedError, copyVerifiedBackup, leftoverCopies, resolveBackup } from "../src/db/move-source";
import { overlapsDefaultPglite } from "../src/db/target";
import { readFacts, type NextTermFacts } from "./safety/next-term-facts";
import { createOwnedRun, removeOwnedRun } from "./safety/pglite";
import { REPO_ROOT, isWithin } from "./safety/targets";

class RehearsalError extends Error {}
const need = (condition: unknown, message: string) => { if (!condition) throw new RehearsalError(message); };
const argument = (name: string) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };

/** Invented, except that the batches are those of the checked-in source. */
const INVENTED: NextTermFacts = {
  name: "Rehearsal Term", academicYear: 2027, startDate: "2027-01-01", endDate: "2027-06-30",
  policy: { theoryCreditHours: "3", sessionalCreditHours: "2", extraLoadThresholdCredits: "15", extraClassRate: "200", theoryAttendanceMarks: "10", sessionalAttendanceMarks: "5" },
  batches: { "HSC-22B": "graduate", "DIPLOMA-16B": "graduate" }, newBatches: ["HSC-30B", "DIPLOMA-24B"],
};
/** The totals in the plan, for the invented facts. */
const EXPECTED: Record<number, Record<string, unknown>> = {
  3: { moved: 14, repeating: 0, held: 2, reservations: 12, reservationsLeftOut: 0 }, 4: { batches: 14 }, 5: { added: 2 }, 6: { graduated: 2 },
  7: { offerings: 156, batchesWithoutCourses: 0 },
  8: { groups: 145, withOutsideStudents: 42, leftForYou: ["BAN-1201", "EEE-1202", "MTH-1101", "MTH-2201", "MTH-2201", "SS-2101", "SS-2101"] },
  9: { earlierClasses: 183, copied: 147, clashesToDecide: 9 }, 10: { placed: 26, notPlaced: ["BUS-3101: 2"] }, 12: { batches: 16, classes: 173, blockers: 0 },
};

/** Names, sizes and times of the files in .data. Nothing is opened. */
function describeLive(): string {
  const root = path.join(REPO_ROOT, ".data");
  if (!existsSync(root)) return "";
  return readdirSync(root, { recursive: true }).map(String).sort().map((name) => { const { size, mtimeMs } = statSync(path.join(root, name)); return `${name}|${size}|${mtimeMs}`; }).join("\n");
}
function pinned(directory: string, extra: Record<string, string>): NodeJS.ProcessEnv {
  need(!overlapsDefaultPglite(directory), "Refused: that is the live database.");
  return { ...process.env, DATABASE_URL: "", VERCEL: "", PGLITE_DATA_DIR: directory, BETTER_AUTH_SECRET: "", BETTER_AUTH_URL: "", npm_lifecycle_event: "", ...extra } as NodeJS.ProcessEnv;
}
function run(script: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ status: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(REPO_ROOT, "node_modules/tsx/dist/cli.mjs"), path.join(REPO_ROOT, script), ...args], { cwd: REPO_ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; });
    child.once("error", reject);
    child.once("close", (status) => resolve({ status, output }));
  });
}

/** What no output may hold: the text about people, as in rehearse-move.ts. Shorter values would match ordinary words. */
async function privateValues(directory: string): Promise<string[]> {
  const database = new PGlite(directory);
  try {
    const { rows: columns } = await database.query<{ t: string; c: string }>(
      "select table_name as t, column_name as c from information_schema.columns where table_schema = 'public' and data_type = 'text' and table_name = any($1) and column_name ~ $2",
      [["teachers", "class_representatives", "department_contacts", "students", "portal_users", "auth_user", "auth_account", "auth_session"], "(full_name|^name$|display_name|phone|email|student_code|password$|token$|account_id)"]);
    const values = new Set<string>();
    for (const { t, c } of columns) for (const { v } of (await database.query<{ v: string }>(`select distinct "${c}" as v from "${t}" where length("${c}") >= 5`)).rows) values.add(v);
    return [...values];
  } finally { await database.close(); }
}

async function rehearse(directory: string, facts: NextTermFacts, fault: string | undefined): Promise<void> {
  const values = await privateValues(directory);
  need(values.length, "The copy holds no names to look for, so the output cannot be checked.");
  const { status, output } = await run("scripts/safety/children/next-term-steps.ts", [JSON.stringify({ facts, skipBatches: fault === "skip-batches" })], pinned(directory, { SAFE01_CHILD: "1", NODE_ENV: "test" }));
  const printed = fault === "show-name" ? output + values[0] : output;
  need(!values.some((value) => printed.includes(value)), "The output holds a stored name, number or address, so it is not shown.");
  const steps = printed.split(/\r?\n/).filter((line) => line.startsWith("{")).map((line) => JSON.parse(line) as { step: number; name: string } & Record<string, unknown>);
  for (const { step, name, ...totals } of steps) console.log(`${String(step).padStart(2)}  ${name}${Object.keys(totals).length ? `  ${JSON.stringify(totals)}` : ""}`);
  need(status === 0, printed.split(/\r?\n/).find((line) => line.startsWith("Stopped at: ")) ?? "The steps ended with an error that is not shown.");
  if (process.argv.includes("--synthetic")) for (const { step, name, ...totals } of steps) if (EXPECTED[step]) assert.deepEqual(totals, EXPECTED[step], `${name}: other totals than in the plan`);
  console.log(`No stored name, number or address in the output (${values.length} looked for)`);
}

async function main() {
  const synthetic = process.argv.includes("--synthetic"), fault = argument("--fault"), started = Date.now();
  need(synthetic !== !!argument("--backup"), 'Name the backup with --backup "<folder>", or use --synthetic.');
  need(!process.argv.includes("--fault") || synthetic && ["skip-batches", "show-name"].includes(fault ?? ""), "--fault needs --synthetic and one of: skip-batches, show-name.");
  let facts = INVENTED;
  if (!synthetic) {
    need(argument("--facts") && existsSync(argument("--facts")!), 'Name the file with the facts of the fact sheet: --facts "<facts.json>".');
    const read = readFacts(readFileSync(argument("--facts")!, "utf8"));
    if ("problems" in read) throw new RehearsalError(`The facts are not complete:\n- ${read.problems.join("\n- ")}`);
    facts = read.facts;
  }
  const live = describeLive();
  for (const old of leftoverCopies()) console.error(`Note: a private copy from an earlier run is still here. If nothing else is running, delete it: ${old}`);
  let failure: unknown, left: string | null = null;
  try {
    if (synthetic) {
      const scratch = createOwnedRun("term01 rehearsal");
      try {
        const prepared = await run("src/db/prepare.ts", [], pinned(scratch.dataDir, { NODE_ENV: "development" }));
        need(prepared.status === 0, "The invented database could not be prepared.");
        await rehearse(scratch.dataDir, facts, fault);
      } finally { removeOwnedRun(scratch); }
    } else {
      const folder = resolveBackup(argument("--backup"));
      need(!isWithin(folder, REPO_ROOT), "The backup must be outside the repository.");
      const copy = copyVerifiedBackup(folder);
      console.log(`Backup: ${path.basename(folder)}, all ${copy.files} files as listed`);
      try { await rehearse(copy.directory, facts, undefined); } finally { if (!copy.remove()) left = copy.directory; }
    }
  } catch (error) { failure = error; }
  const untouched = describeLive() === live;
  console.log(left ? `NOT REMOVED, it is private, delete it: ${left}` : "Removed: the working copy");
  console.log(untouched ? "Files in .data: the same names, sizes and times as before" : "Files in .data CHANGED during the rehearsal");
  if (failure) throw failure;
  need(!left && untouched, "The rehearsal did not pass; see above.");
  console.log(`Rehearsal passed in ${Math.round((Date.now() - started) / 1000)} s`);
}
main().then(() => process.exit(0), (error) => {
  const known = error instanceof RehearsalError || error instanceof BackupRefusedError || (error as Error)?.name === "AssertionError";
  console.error(`Stopped: ${known ? (error as Error).message.replace(/^Stopped at: /, "") : withoutValues(error).message}`);
  process.exit(1);
});
