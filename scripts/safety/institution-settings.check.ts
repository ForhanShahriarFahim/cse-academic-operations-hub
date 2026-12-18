/**
 * SET-01C (#14) safety group: populated 0036 -> 0037 upgrade & SQL idempotency,
 * DB constraints, Institution Profile & logo lifecycle/serving, schemaVersion 6
 * frozen institutionHeader immutability, CERT-01 logo import, Decision Register
 * governance, audit-fault rollback, and real PostgreSQL two-connection races.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pgliteFactory, withHandle, type DatabaseFactory, type SafetyDatabase } from "./database";
import { MIGRATIONS_FOLDER, createOwnedRun, removeOwnedRun } from "./pglite";
import { withDisposableCluster } from "./pg-cluster";
import { factoryFor } from "./postgres.check";
import { REPO_ROOT } from "./targets";

const SCENARIOS = path.join(REPO_ROOT, "scripts", "safety", "children", "institution-settings-scenarios.ts");
const ORIGIN = "http://set01c.safe01.invalid";
const LAST_BEFORE_SET01C = 36; // 0036_public-contact-projection

const envInputs = (extra: Record<string, string> = {}) => ({
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  BETTER_AUTH_URL: ORIGIN,
  ...extra,
});

async function using<T>(database: SafetyDatabase, work: () => Promise<T>): Promise<T> {
  try { return await work(); } finally { await database.dispose(); }
}

/** AC-02: populated 0036 -> 0037 upgrade, SQL re-application idempotency, and DB constraints. */
async function checkUpgrade0037(factory: DatabaseFactory, lines: string[]) {
  const database = await factory("set01c upgrade 0037");
  const scratch = createOwnedRun("set01c migrations to 0036");
  await using(database, async () => {
    try {
      const folder = path.join(scratch.root, "drizzle-0036");
      mkdirSync(path.join(folder, "meta"), { recursive: true });
      const journal = JSON.parse(readFileSync(path.join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8")) as {
        entries: Array<{ idx: number; tag: string }>;
      };
      journal.entries = journal.entries.filter((entry) => entry.idx <= LAST_BEFORE_SET01C);
      for (const entry of journal.entries) {
        copyFileSync(path.join(MIGRATIONS_FOLDER, `${entry.tag}.sql`), path.join(folder, `${entry.tag}.sql`));
      }
      writeFileSync(path.join(folder, "meta", "_journal.json"), JSON.stringify(journal, null, 2));

      await withHandle(database, async (handle) => {
        await database.migrateFrom(handle, folder);
        const { client } = handle;
        await client.query(`insert into departments (code, name) values ('CSE', 'Computer Science & Engineering')`);
        await client.query(`insert into academic_terms (name, academic_year, start_date, end_date, status) values ('Summer 2026', 2026, '2026-05-01', '2026-10-31', 'active')`);

        await database.migrateFrom(handle, MIGRATIONS_FOLDER);
        // Direct SQL re-application idempotency check
        const sql0037 = readFileSync(path.join(MIGRATIONS_FOLDER, "0037_institution-profile-and-decisions.sql"), "utf8");
        for (const stmt of sql0037.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean)) {
          await client.query(stmt);
        }

        const prof = (await client.query<{ id: number; university_name: string; acronym_confirmed: boolean; revision: number }>(
          `select id, university_name, acronym_confirmed, revision from institution_profile`,
        )).rows;
        assert.equal(prof.length, 1);
        assert.equal(prof[0].id, 1);
        assert.equal(prof[0].university_name, "Pundra University of Science & Technology");
        assert.equal(prof[0].acronym_confirmed, false);
        assert.equal(prof[0].revision, 1);

        const decs = (await client.query<{ code: string; category: string; status: string }>(
          `select code, category, status from institutional_decisions order by sort_order`,
        )).rows;
        assert.equal(decs.length, 21, "exact 21 baseline decisions seeded");
        assert.equal(decs.filter((d) => d.category === "blocking").length, 12);
        assert.equal(decs.filter((d) => d.category === "operational").length, 9);
        assert.ok(decs.every((d) => d.status === "open"), "zero baseline decisions fabricated as decided");

        // DB constraint checks
        await assert.rejects(
          client.query(`insert into institution_profile (id, university_name, department_name, department_short_name, programme_name, portal_title) values (2, 'A2', 'B2', 'C2', 'D2', 'E2')`),
          /institution_profile_singleton_chk/,
        );
        await assert.rejects(
          client.query(`insert into institution_logo_assets (file_name, content_type, byte_size, width_px, height_px, sha256, content) values ('bad.svg', 'image/svg+xml', 100, 64, 64, repeat('a', 64), '\\x01'::bytea)`),
          /institution_logo_assets_type_chk/,
        );
        await assert.rejects(
          client.query(`insert into institution_logo_assets (file_name, content_type, byte_size, width_px, height_px, sha256, content) values ('big.png', 'image/png', 600000, 64, 64, repeat('b', 64), '\\x01'::bytea)`),
          /institution_logo_assets_size_chk/,
        );
        await assert.rejects(
          client.query(`update institutional_decisions set status = 'decided', owner_name = 'Head', evidence = 'Memo', decision_text = '   ' where code = 'DEC-01'`),
          /institutional_decisions_decided_complete_chk/,
        );
      });
      lines.push("Upgrade 0036 → 0037: singleton profile + 21 open baseline decisions seeded, SQL reapplication idempotent, and DB constraints enforced");
    } finally {
      removeOwnedRun(scratch);
    }
  });
}

async function checkScenarios(factory: DatabaseFactory, lines: string[], isPostgres: boolean) {
  const database = await factory("set01c scenarios");
  await using(database, async () => {
    await withHandle(database, (handle) => database.migrate(handle));
    const result = await database.runChild(SCENARIOS, [], envInputs({ SET01C_PG_RACE: isPostgres ? "1" : "0" }));
    assert.equal(result.status, 0, result.stderr.slice(-16000) || result.stdout.slice(-2000));
    const report = result.report as { lines: string[] };
    lines.push(...report.lines);
  });
}

export async function checkInstitutionSettings(factory: DatabaseFactory = pgliteFactory, isPostgres = false): Promise<string[]> {
  const lines: string[] = [];
  await checkUpgrade0037(factory, lines);
  await checkScenarios(factory, lines, isPostgres);
  return lines;
}

export async function checkInstitutionSettingsPostgres(pgBin?: string): Promise<string[]> {
  return withDisposableCluster(pgBin, (cluster) => checkInstitutionSettings(factoryFor(cluster), true));
}
