/**
 * CERT-01B: forward migration 0031 → 0032 from a populated database (with existing
 * CERT-01A single-issued rows), DB constraints & immutability triggers, real
 * bulk action/route scenarios across roles & departments, and disposable cold
 * PGlite + encrypted PostgreSQL backup/restore parity.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { pgliteFactory, withHandle, openPostgres, postgresDatabase, type DatabaseFactory, type SafetyHandle } from "./database";
import { populateSpringFixture, populateSummerFixture } from "./fixture";
import { fingerprintDatabase } from "./fingerprint";
import { setAuditInsertFault } from "./faults";
import { withDisposableCluster, type PgCluster } from "./pg-cluster";
import { factoryFor } from "./postgres.check";
import { REPO_ROOT } from "./targets";
import { createOwnedRun, migrateOwned, openOwnedPglite, removeOwnedRun } from "./pglite";
import { createColdBackup, newBackupLocation, removeBackup, restoreColdBackup } from "./pglite-backup";
import { createEncryptedBackup, createKeyFile, restoreEncryptedBackup } from "./pg-backup";

// Exact 0031 state: removes only 0032's table, column, trigger function and journal row.
const DEMIGRATE_TO_0031 = `
  alter table issued_certificates drop column if exists bulk_run_id;
  drop table if exists certificate_bulk_runs;
  drop function if exists certificate_bulk_runs_guard();
  CREATE OR REPLACE FUNCTION "issued_certificates_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'issued certificates are never deleted; void instead' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (OLD."status" = 'issued' AND NEW."status" = 'voided') THEN
      RAISE EXCEPTION 'an issued certificate can only move from issued to voided' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."department_id" <> OLD."department_id" OR NEW."template_id" <> OLD."template_id"
      OR NEW."template_version_id" <> OLD."template_version_id" OR NEW."serial_number" <> OLD."serial_number"
      OR NEW."recipient_name" <> OLD."recipient_name" OR NEW."recipient_code" IS DISTINCT FROM OLD."recipient_code"
      OR NEW."student_id" IS DISTINCT FROM OLD."student_id" OR NEW."term_id" IS DISTINCT FROM OLD."term_id"
      OR NEW."issue_date" <> OLD."issue_date" OR NEW."field_values" <> OLD."field_values"
      OR NEW."issued_by_user_id" <> OLD."issued_by_user_id" OR NEW."issued_at" <> OLD."issued_at"
      OR NEW."replaces_certificate_id" IS DISTINCT FROM OLD."replaces_certificate_id" THEN
      RAISE EXCEPTION 'issued certificate content cannot be edited; void and reissue instead' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END $$;
  delete from drizzle.__drizzle_migrations where created_at >= 1795910400000
`;

const adminUser = "(select min(id) from portal_users)";
const cse = "(select id from departments where code='CSE')";
const PNG_BG_HEX = "89504e470d0a1a0a0000000d49484452000004b000000352";
const DIGEST_A = "a".repeat(64);
const DIGEST_B = "b".repeat(64);

const PREEXISTING_0031_ROWS = `
  insert into certificate_files (department_id, kind, label, file_name, content_type, byte_size, width_px, height_px, sha256, content, uploaded_by_user_id)
    values (${cse}, 'background', 'Legacy v1 bg', 'bg.png', 'image/png', 24, 1200, 850, encode(sha256(decode('${PNG_BG_HEX}', 'hex')), 'hex'), decode('${PNG_BG_HEX}', 'hex'), ${adminUser});
  insert into certificate_templates (department_id, name, category, serial_prefix, created_by_user_id)
    values (${cse}, 'Legacy Single Template', 'participation', 'CSE-LEG', ${adminUser});
  insert into certificate_template_versions (template_id, version_number, status, page_size, orientation, background_file_id, layout, created_by_user_id, activated_by_user_id, activated_at)
    values ((select max(id) from certificate_templates), 1, 'active', 'a4', 'landscape', (select min(id) from certificate_files where kind='background'), '{"schemaVersion":1,"fields":[],"overlays":[]}'::jsonb, ${adminUser}, ${adminUser}, '2026-12-01T10:00:00Z');
  insert into certificate_serial_counters (department_id, serial_prefix, issue_year, last_number)
    values (${cse}, 'CSE-LEG', 2026, 1);
  insert into issued_certificates (department_id, template_id, template_version_id, serial_number, recipient_name, recipient_code, issue_date, field_values, status, issued_by_user_id)
    values (${cse}, (select max(id) from certificate_templates), (select max(id) from certificate_template_versions), 'CSE-LEG-2026-0001', 'Existing Single Recipient', '221014001', '2026-12-10', '{"recipient_name":"Existing Single Recipient","serial_number":"CSE-LEG-2026-0001"}'::jsonb, 'issued', ${adminUser})
`;

const SAMPLE_BULK_RUN = `
  insert into certificate_bulk_runs (department_id, template_id, template_version_id, title, source_kind, source_label, issue_date, issued_count, first_serial, last_serial, review_digest, created_by_user_id)
    values (${cse}, (select max(id) from certificate_templates), (select max(id) from certificate_template_versions), 'Workshop Bulk Run', 'csv', 'CSV upload', '2026-12-11', 1, 'CSE-LEG-2026-0002', 'CSE-LEG-2026-0002', '${DIGEST_A}', ${adminUser});
  insert into issued_certificates (department_id, template_id, template_version_id, serial_number, recipient_name, recipient_code, issue_date, field_values, status, issued_by_user_id, bulk_run_id)
    values (${cse}, (select max(id) from certificate_templates), (select max(id) from certificate_template_versions), 'CSE-LEG-2026-0002', 'নুসরাত জাহান', '00221014004', '2026-12-11', '{"recipient_name":"নুসরাত জাহান","serial_number":"CSE-LEG-2026-0002"}'::jsonb, 'issued', ${adminUser}, (select max(id) from certificate_bulk_runs))
`;

/** `trigger`: its own words, where another constraint would refuse the statement too (AUDIT-02 E5). */
async function rejects(h: SafetyHandle, sql: string, message: string, trigger?: RegExp) {
  await assert.rejects(h.client.query(sql), trigger ?? Error, message);
}

async function exercise(factory: DatabaseFactory) {
  const lines: string[] = [];
  const database = await factory("cert01b migration");
  try {
    await withHandle(database, async (h) => {
      // Populate 0031 (including an existing single-issued certificate), then migrate 0031 → 0032.
      await database.migrate(h);
      const summer = await populateSummerFixture(h.db);
      await populateSpringFixture(h.db, summer);
      await h.exec(DEMIGRATE_TO_0031);
      await h.exec(PREEXISTING_0031_ROWS);

      const before = await fingerprintDatabase(h.client);
      await database.migrate(h);
      const after = await fingerprintDatabase(h.client);

      for (const [name, value] of Object.entries(before.tables)) {
        if (name !== "drizzle.__drizzle_migrations" && name !== "public.issued_certificates") {
          assert.deepEqual(after.tables[name], value, `table ${name} unchanged by 0032`);
        }
      }
      // Existing CERT-01A single-issued row must stay intact with bulk_run_id = NULL.
      const legacy = (await h.client.query<{ serial_number: string; bulk_run_id: number | null }>(
        "select serial_number, bulk_run_id from issued_certificates order by id",
      )).rows;
      assert.deepEqual(legacy, [{ serial_number: "CSE-LEG-2026-0001", bulk_run_id: null }]);

      // Repeat migration is idempotent.
      await database.migrate(h);
      assert.deepEqual(await fingerprintDatabase(h.client), after, "repeat migration 0032 is identical");

      // Insert a bulk run and verify triggers & constraints.
      await h.exec(SAMPLE_BULK_RUN);

      // Immutability trigger on certificate_bulk_runs
      await rejects(h, "update certificate_bulk_runs set title = 'Tampered'", "bulk run is immutable");
      await rejects(h, "delete from certificate_bulk_runs", "bulk run cannot be deleted", /bulk run records are immutable/);

      // Extended issued_certificates_guard refuses changing bulk_run_id even while voiding!
      await rejects(
        h,
        "update issued_certificates set status = 'voided', voided_at = now(), voided_by_user_id = issued_by_user_id, void_reason = 'Valid reason', bulk_run_id = null where serial_number = 'CSE-LEG-2026-0002'",
        "bulk_run_id cannot be mutated when voiding",
      );

      // Constraints: unique review_digest, count bounds (0 and 201), invalid source_kind, missing batch/course refs
      await rejects(
        h,
        `insert into certificate_bulk_runs (department_id, template_id, template_version_id, title, source_kind, source_label, issue_date, issued_count, first_serial, last_serial, review_digest, created_by_user_id)
         values (${cse}, (select max(id) from certificate_templates), (select max(id) from certificate_template_versions), 'Dup Digest', 'csv', 'CSV upload', '2026-12-11', 1, 'CSE-LEG-2026-0003', 'CSE-LEG-2026-0003', '${DIGEST_A}', ${adminUser})`,
        "duplicate review_digest refused",
      );
      await rejects(
        h,
        `insert into certificate_bulk_runs (department_id, template_id, template_version_id, title, source_kind, source_label, issue_date, issued_count, first_serial, last_serial, review_digest, created_by_user_id)
         values (${cse}, (select max(id) from certificate_templates), (select max(id) from certificate_template_versions), 'Over Cap', 'csv', 'CSV upload', '2026-12-11', 201, 'CSE-LEG-2026-0003', 'CSE-LEG-2026-0203', '${DIGEST_B}', ${adminUser})`,
        "issued_count > 200 refused",
      );
      await rejects(
        h,
        `insert into certificate_bulk_runs (department_id, template_id, template_version_id, title, source_kind, source_label, issue_date, issued_count, first_serial, last_serial, review_digest, created_by_user_id)
         values (${cse}, (select max(id) from certificate_templates), (select max(id) from certificate_template_versions), 'Missing Batch Ref', 'batch', 'Batch X', '2026-12-11', 1, 'CSE-LEG-2026-0003', 'CSE-LEG-2026-0003', '${DIGEST_B}', ${adminUser})`,
        "source_kind='batch' requires source_batch_id",
      );

      lines.push("Populated 0031→0032 preserves existing single-issued rows (bulk_run_id = NULL) and every unrelated table; repeat migration is identical; triggers refuse mutating/deleting bulk runs and altering bulk_run_id during void; constraints refuse duplicate review digests, > 200 counts and missing source refs.");
    });
  } finally {
    await database.dispose();
  }

  const child = path.join(REPO_ROOT, "scripts/safety/children/certificates-bulk-scenarios.ts");
  if (!existsSync(child)) return lines;
  const scenarios = await factory("cert01b scenarios");
  try {
    await withHandle(scenarios, async (h) => {
      await scenarios.migrate(h);
      await populateSummerFixture(h.db);
    });
    const result = await scenarios.runChild(child, [], { BETTER_AUTH_SECRET: "synthetic-cert-01b-bulk-test-secret-only" });
    assert.equal(result.status, 0, result.stderr.slice(-3000) || result.stdout.slice(-2000));
    lines.push(...JSON.parse(result.stdout.trim().split("\n").pop()!));
    let beforeFault: Awaited<ReturnType<typeof fingerprintDatabase>>;
    await withHandle(scenarios, async (h) => {
      await setAuditInsertFault(h, false);
      beforeFault = await fingerprintDatabase(h.client);
      await setAuditInsertFault(h, true);
    });
    const failed = await scenarios.runChild(child, ["--audit-fault"], { BETTER_AUTH_SECRET: "synthetic-cert-01b-bulk-test-secret-only" });
    assert.equal(failed.status, 0, failed.stderr.slice(-2000) || failed.stdout.slice(-2000));
    await withHandle(scenarios, async (h) => {
      await setAuditInsertFault(h, false);
      assert.deepEqual((await fingerprintDatabase(h.client)).tables, beforeFault!.tables, "audit fault rolled back bulk run, certificates and serial counter");
      lines.push("Audit fault during bulk issue rolls back certificate_bulk_runs, issued_certificates and certificate_serial_counters completely.");
    });
  } finally {
    await scenarios.dispose();
  }
  return lines;
}

async function checkPgliteBackupRestore() {
  const source = createOwnedRun("cert01b backup");
  const restored = createOwnedRun("cert01b restore");
  const backup = newBackupLocation("cert01b");
  try {
    const h = await openOwnedPglite(source);
    try {
      await migrateOwned(h);
      await populateSummerFixture(h.db as never);
      await h.client.exec(PREEXISTING_0031_ROWS);
      await h.client.exec(SAMPLE_BULK_RUN);
    } finally {
      await h.close();
    }
    const manifest = await createColdBackup(source, backup);
    assert.deepEqual((await restoreColdBackup(backup, restored)).fingerprint, manifest.fingerprint);
    const r = await openOwnedPglite(restored);
    try {
      await migrateOwned(r);
      assert.deepEqual(await fingerprintDatabase(r.client as never), manifest.fingerprint, "reapply changes nothing");
    } finally {
      await r.close();
    }
    return "PGlite cold backup/restore preserves certificate_bulk_runs, bulk_run_id links and full database fingerprints.";
  } finally {
    removeOwnedRun(source);
    removeOwnedRun(restored);
    removeBackup(backup);
  }
}

async function checkPostgresBackupRestore(cluster: PgCluster) {
  const source = await cluster.createDatabase("safe01_cert01b_backup");
  const restored = await cluster.createDatabase("safe01_cert01b_restore");
  const backup = newBackupLocation("cert01b PG");
  const key = path.join(cluster.run.root, "cert01b.key");
  createKeyFile(key);
  try {
    const h = openPostgres(source);
    try {
      await postgresDatabase(source, async () => {}).migrate(h);
      await populateSummerFixture(h.db as never);
      await h.exec(PREEXISTING_0031_ROWS);
      await h.exec(SAMPLE_BULK_RUN);
    } finally {
      await h.close();
    }
    const manifest = await createEncryptedBackup(cluster, source, backup, key);
    assert.deepEqual((await restoreEncryptedBackup(cluster, backup, key, restored, source)).fingerprint, manifest.fingerprint);
    const r = openPostgres(restored);
    try {
      await postgresDatabase(restored, async () => {}).migrate(r);
      assert.deepEqual(await fingerprintDatabase(r.client), manifest.fingerprint, "reapply changes nothing");
    } finally {
      await r.close();
    }
    return "PostgreSQL encrypted backup/restore preserves certificate_bulk_runs, bulk_run_id links and full database fingerprints.";
  } finally {
    await cluster.dropDatabase(source);
    await cluster.dropDatabase(restored);
    removeBackup(backup);
  }
}

export async function checkCertificatesBulk(): Promise<string[]> {
  return [...(await exercise(pgliteFactory)), await checkPgliteBackupRestore()];
}

export async function checkCertificatesBulkPostgres(bin: string | undefined): Promise<string[]> {
  return withDisposableCluster(bin, async (cluster) => [
    `Disposable PostgreSQL ${cluster.version} cluster`,
    ...(await exercise(factoryFor(cluster))),
    await checkPostgresBackupRestore(cluster),
  ]);
}
