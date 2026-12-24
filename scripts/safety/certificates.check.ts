/**
 * CERT-01A: forward migration 0031 from a populated database, DB constraints &
 * immutability triggers, real action/route scenarios across roles & departments,
 * and disposable cold PGlite + encrypted PostgreSQL backup/restore with binary checksum parity.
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

// Exact 0030 state: 0031 and 0032's tables and guard functions removed.
const DEMIGRATE = `
  drop table certificate_reprints;
  drop table issued_certificates;
  drop table if exists certificate_bulk_runs;
  drop table certificate_serial_counters;
  drop table certificate_template_versions;
  drop table certificate_templates;
  drop table certificate_files;
  drop function if exists certificate_bulk_runs_guard();
  drop function if exists certificate_reprints_guard();
  drop function if exists issued_certificates_guard();
  drop function if exists certificate_template_versions_guard();
  drop function if exists certificate_files_guard();
  delete from drizzle.__drizzle_migrations where created_at >= 1795824000000
`;

const adminUser = "(select min(id) from portal_users)";
const cse = "(select id from departments where code='CSE')";
// Valid 24-byte minimal PNG header (IHDR 1200x850) hex
const PNG_BG_HEX = "89504e470d0a1a0a0000000d49484452000004b000000352";
const PNG_SIG_HEX = "89504e470d0a1a0a0000000d494844520000019000000064";

const SAMPLE_ROWS = `
  insert into certificate_files (department_id, kind, label, file_name, content_type, byte_size, width_px, height_px, sha256, content, uploaded_by_user_id)
    values (${cse}, 'background', 'Workshop v1 bg', 'bg.png', 'image/png', 24, 1200, 850, encode(sha256(decode('${PNG_BG_HEX}', 'hex')), 'hex'), decode('${PNG_BG_HEX}', 'hex'), ${adminUser});
  insert into certificate_files (department_id, kind, label, file_name, content_type, byte_size, width_px, height_px, sha256, content, uploaded_by_user_id)
    values (${cse}, 'signature', 'Head of CSE Signature', 'sig.png', 'image/png', 24, 400, 100, encode(sha256(decode('${PNG_SIG_HEX}', 'hex')), 'hex'), decode('${PNG_SIG_HEX}', 'hex'), ${adminUser});
  insert into certificate_templates (department_id, name, category, serial_prefix, created_by_user_id)
    values (${cse}, 'Workshop Participation', 'participation', 'CSE-WKS', ${adminUser});
  insert into certificate_template_versions (template_id, version_number, status, page_size, orientation, background_file_id, layout, created_by_user_id, activated_by_user_id, activated_at)
    values ((select max(id) from certificate_templates), 1, 'active', 'a4', 'landscape', (select min(id) from certificate_files where kind='background'), '{"schemaVersion":1,"fields":[],"overlays":[]}'::jsonb, ${adminUser}, ${adminUser}, '2026-12-01T10:00:00Z');
  insert into certificate_serial_counters (department_id, serial_prefix, issue_year, last_number)
    values (${cse}, 'CSE-WKS', 2026, 1);
  insert into issued_certificates (department_id, template_id, template_version_id, serial_number, recipient_name, recipient_code, issue_date, field_values, status, issued_by_user_id)
    values (${cse}, (select max(id) from certificate_templates), (select max(id) from certificate_template_versions), 'CSE-WKS-2026-0001', 'নুসরাত জাহান', '00221014004', '2026-12-10', '{"recipient_name":"নুসরাত জাহান","serial_number":"CSE-WKS-2026-0001"}'::jsonb, 'issued', ${adminUser});
  insert into certificate_reprints (certificate_id, reprinted_by_user_id, note)
    values ((select max(id) from issued_certificates), ${adminUser}, 'Office archive copy')
`;

const CHECKSUMS = "select file_name, octet_length(content)::int as n, encode(sha256(content), 'hex') = sha256 as intact from certificate_files order by id";
const EXPECTED_CHECKSUMS = [
  { file_name: "bg.png", n: 24, intact: true },
  { file_name: "sig.png", n: 24, intact: true },
];

/** `trigger`: its own words, where another constraint would refuse the statement too (AUDIT-02 E5). */
async function rejects(h: SafetyHandle, sql: string, message: string, trigger?: RegExp) {
  await assert.rejects(h.client.query(sql), trigger ?? Error, message);
}

async function exercise(factory: DatabaseFactory) {
  const lines: string[] = [];
  const database = await factory("cert01a migration");
  try {
    await withHandle(database, async (h) => {
      // Populated 0030 database (both fixture terms) → 0031.
      await database.migrate(h);
      const summer = await populateSummerFixture(h.db);
      await populateSpringFixture(h.db, summer);
      await h.exec(DEMIGRATE);
      const before = await fingerprintDatabase(h.client);
      await database.migrate(h);
      const after = await fingerprintDatabase(h.client);
      for (const [name, value] of Object.entries(before.tables)) {
        if (name !== "drizzle.__drizzle_migrations") assert.deepEqual(after.tables[name], value, name);
      }
      assert.deepEqual(
        (await h.client.query("select (select count(*)::int from certificate_templates) as t, (select count(*)::int from issued_certificates) as c")).rows[0],
        { t: 0, c: 0 },
        "nothing preloaded",
      );
      await database.migrate(h);
      assert.deepEqual(await fingerprintDatabase(h.client), after, "repeat migration is identical");

      // Insert sample rows and verify checksums + immutability triggers + constraints
      await h.exec(SAMPLE_ROWS);
      assert.deepEqual((await h.client.query(CHECKSUMS)).rows, EXPECTED_CHECKSUMS);

      // Binary immutability trigger on certificate_files
      await rejects(h, "update certificate_files set content = decode(repeat('00', byte_size), 'hex') where id = (select min(id) from certificate_files)", "file bytes are immutable", /binary content and metadata are immutable/);
      // Frozen version trigger on certificate_template_versions
      await rejects(h, "update certificate_template_versions set layout = '{\"schemaVersion\":1,\"fields\":[{\"id\":\"x\"}],\"overlays\":[]}'::jsonb where status = 'active'", "active version layout is immutable");
      await rejects(h, "delete from certificate_template_versions where status = 'active'", "active version cannot be deleted", /only draft certificate template versions can be deleted/);
      // Second active version refused by partial unique index
      await rejects(
        h,
        `insert into certificate_template_versions (template_id, version_number, status, page_size, orientation, background_file_id, layout, created_by_user_id, activated_by_user_id, activated_at)
         values ((select max(id) from certificate_templates), 2, 'active', 'a4', 'landscape', (select min(id) from certificate_files where kind='background'), '{"schemaVersion":1,"fields":[],"overlays":[]}'::jsonb, ${adminUser}, ${adminUser}, now())`,
        "at most one active version per template",
      );
      // Issued certificate immutability trigger
      await rejects(h, "update issued_certificates set recipient_name = 'Tampered Name'", "issued certificate cannot be edited");
      await rejects(h, "delete from issued_certificates", "issued certificate cannot be deleted", /never deleted; void instead/);
      await rejects(h, "update issued_certificates set status = 'voided', voided_at = now(), voided_by_user_id = issued_by_user_id", "voiding requires a reason");
      // Append-only reprint trigger
      await rejects(h, "update certificate_reprints set note = 'Altered'", "reprint history is append-only");
      await rejects(h, "delete from certificate_reprints", "reprint history cannot be deleted");
      // Check constraints: bad prefix, oversized signature
      await rejects(h, `insert into certificate_templates (department_id, name, category, serial_prefix, created_by_user_id) values (${cse}, 'Bad Prefix', 'other', '-BAD', ${adminUser})`, "bad prefix refused");
      await rejects(h, `insert into certificate_files (department_id, kind, label, file_name, content_type, byte_size, width_px, height_px, sha256, content, uploaded_by_user_id) values (${cse}, 'signature', 'Too wide', 'w.png', 'image/png', 24, 2001, 100, encode(sha256(decode('${PNG_SIG_HEX}', 'hex')), 'hex'), decode('${PNG_SIG_HEX}', 'hex'), ${adminUser})`, "oversized signature pixel dims refused");

      lines.push("Populated 0030→0031 adds empty certificate tables without changing any existing table; repeat migration is identical; immutability triggers refuse mutating file bytes, editing/deleting active versions, editing/deleting issued certificates and modifying/deleting reprints; constraints refuse duplicate active versions, voiding without reason, bad serial prefixes and oversized signatures.");
    });
  } finally {
    await database.dispose();
  }

  const child = path.join(REPO_ROOT, "scripts/safety/children/certificates-scenarios.ts");
  if (!existsSync(child)) return lines;
  const scenarios = await factory("cert01a scenarios");
  try {
    await withHandle(scenarios, async (h) => {
      await scenarios.migrate(h);
      await populateSummerFixture(h.db);
      await setAuditInsertFault(h, false);
    });
    const result = await scenarios.runChild(child, [], { BETTER_AUTH_SECRET: "synthetic-cert-01a-preview-test-secret-only" });
    assert.equal(result.status, 0, result.stderr.slice(-9000) || result.stdout.slice(-6000));
    lines.push(...(result.report as { lines: string[] }).lines);
  } finally {
    await scenarios.dispose();
  }
  return lines;
}

async function populated(h: Pick<SafetyHandle, "exec" | "db">) {
  await populateSummerFixture(h.db as never);
  await h.exec(SAMPLE_ROWS);
}

async function pgliteRecovery(lines: string[]) {
  const source = createOwnedRun("cert01a backup"), restored = createOwnedRun("cert01a restore"), backup = newBackupLocation("cert01a");
  try {
    const h = await openOwnedPglite(source);
    try { await migrateOwned(h); await populated({ db: h.db as never, exec: (q) => h.client.exec(q).then(() => undefined) }); } finally { await h.close(); }
    const manifest = await createColdBackup(source, backup);
    assert.deepEqual((await restoreColdBackup(backup, restored)).fingerprint, manifest.fingerprint);
    const r = await openOwnedPglite(restored);
    try {
      await migrateOwned(r);
      assert.deepEqual((await r.client.query(CHECKSUMS)).rows, EXPECTED_CHECKSUMS, "restored certificate file bytes match SHA-256");
    } finally { await r.close(); }
    const again = await openOwnedPglite(restored);
    try { assert.deepEqual(await fingerprintDatabase(again.client as never), manifest.fingerprint, "reapply changes nothing"); } finally { await again.close(); }
    lines.push("Cold PGlite backup/separate restore of a database with certificate backgrounds, signatures, issued Bangla certificate and reprint log has an identical full fingerprint and exact SHA-256 binary checksums.");
  } finally { removeOwnedRun(source); removeOwnedRun(restored); removeBackup(backup); }
}

async function postgresRecovery(cluster: PgCluster, lines: string[]) {
  const source = await cluster.createDatabase("safe01_certs_backup"), restored = await cluster.createDatabase("safe01_certs_restore"), backup = newBackupLocation("cert01a PG"),
    key = path.join(cluster.run.root, "cert01a.key");
  createKeyFile(key);
  try {
    const h = openPostgres(source);
    try { await postgresDatabase(source, async () => {}).migrate(h); await populated(h); } finally { await h.close(); }
    const manifest = await createEncryptedBackup(cluster, source, backup, key);
    assert.deepEqual((await restoreEncryptedBackup(cluster, backup, key, restored, source)).fingerprint, manifest.fingerprint);
    const r = openPostgres(restored);
    try {
      await postgresDatabase(restored, async () => {}).migrate(r);
      assert.deepEqual(await fingerprintDatabase(r.client), manifest.fingerprint, "reapply");
      assert.deepEqual((await r.client.query(CHECKSUMS)).rows, EXPECTED_CHECKSUMS, "restored certificate file bytes match SHA-256");
    } finally { await r.close(); }
    lines.push("Encrypted PostgreSQL backup/separate restore of a database with certificate backgrounds, signatures, issued Bangla certificate and reprint log has an identical full fingerprint and exact SHA-256 binary checksums.");
  } finally { await cluster.dropDatabase(source); await cluster.dropDatabase(restored); removeBackup(backup); }
}

export async function checkCertificates() {
  const lines = await exercise(pgliteFactory);
  await pgliteRecovery(lines);
  return lines;
}

export async function checkCertificatesPostgres(bin: string | undefined) {
  return withDisposableCluster(bin, async (cluster) => {
    const lines = [`Disposable PostgreSQL ${cluster.version}`, ...(await exercise(factoryFor(cluster)))];
    await postgresRecovery(cluster, lines);
    return lines;
  });
}
