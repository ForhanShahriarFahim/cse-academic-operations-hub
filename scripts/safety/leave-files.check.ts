/** LEAVE-01B: forward migration 0029 from a populated database, attachment scenarios through the real actions and route, and disposable recovery/reapply with attachment bytes. */
import assert from "node:assert/strict";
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

// The exact 0028 state: 0029's table removed.
const DEMIGRATE = "drop table leave_attachments; delete from drizzle.__drizzle_migrations where created_at >= 1795651200000";
const recorder = "(select min(id) from portal_users)";
const cse = "(select id from departments where code='CSE')";
// A 0028 leave type and approved request, then (after 0029) two attachments with known bytes and one removed file.
const LEAVE = `insert into leave_types (department_id, name) values (${cse}, 'Medical leave');
  insert into leave_requests (teacher_id, department_id, leave_type_id, first_date, last_date, days, reason, recorded_by_user_id, status, decided_by_user_id, decided_at)
    values ((select min(id) from teachers), ${cse}, (select max(id) from leave_types), '2026-06-20', '2026-06-21', 2.0, 'Synthetic reason', ${recorder}, 'approved', ${recorder}, '2026-06-01T00:00:00Z')`;
const FILES = `insert into leave_attachments (request_id, file_name, content_type, byte_size, sha256, content, uploaded_by_user_id)
    select max(id), 'letter.pdf', 'application/pdf', 9, encode(sha256(decode('255044462d312e370a', 'hex')), 'hex'), decode('255044462d312e370a', 'hex'), ${recorder} from leave_requests;
  insert into leave_attachments (request_id, file_name, content_type, byte_size, sha256, content, uploaded_by_user_id)
    select max(id), 'scan.png', 'image/png', 10, encode(sha256(decode('89504e470d0a1a0a0001', 'hex')), 'hex'), decode('89504e470d0a1a0a0001', 'hex'), ${recorder} from leave_requests;
  insert into leave_attachments (request_id, file_name, content_type, byte_size, sha256, content, uploaded_by_user_id, removed_by_user_id, removed_at)
    select max(id), 'old.jpg', 'image/jpeg', 4, '${"b".repeat(64)}', ''::bytea, ${recorder}, ${recorder}, '2026-06-02T00:00:00Z' from leave_requests`;
const CHECKSUMS = "select file_name, octet_length(content)::int as n, removed_at is null and encode(sha256(content), 'hex') = sha256 as intact from leave_attachments order by id";
const EXPECTED = [{ file_name: "letter.pdf", n: 9, intact: true }, { file_name: "scan.png", n: 10, intact: true }, { file_name: "old.jpg", n: 0, intact: false }];

async function exercise(factory: DatabaseFactory) {
  const lines: string[] = [], database = await factory("leave01b migration");
  try {
    await withHandle(database, async h => {
      await database.migrate(h); const summer = await populateSummerFixture(h.db); await populateSpringFixture(h.db, summer);
      await h.exec(DEMIGRATE); await h.exec(LEAVE);
      const before = await fingerprintDatabase(h.client);
      await database.migrate(h); const after = await fingerprintDatabase(h.client);
      for (const [name, value] of Object.entries(before.tables)) if (name !== "drizzle.__drizzle_migrations") assert.deepEqual(after.tables[name], value, name);
      assert.deepEqual((await h.client.query("select count(*)::int as n from leave_attachments")).rows, [{ n: 0 }], "nothing added");
      await database.migrate(h); assert.deepEqual(await fingerprintDatabase(h.client), after, "repeat migration is identical");
      await h.exec(FILES);
      assert.deepEqual((await h.client.query(CHECKSUMS)).rows, EXPECTED);
      lines.push("Populated 0028→0029 adds an empty attachment table without touching any other table or existing value (including leave requests); repeat migration is identical; stored bytes match their SHA-256 and a removed file keeps its name with no content.");
    });
  } finally { await database.dispose(); }
  const scenarios = await factory("leave01b scenarios");
  try {
    await withHandle(scenarios, async h => { await scenarios.migrate(h); await populateSummerFixture(h.db); await setAuditInsertFault(h, false); });
    const child = await scenarios.runChild(path.join(REPO_ROOT, "scripts/safety/children/leave-attachment-scenarios.ts"), [], {
      BETTER_AUTH_SECRET: "synthetic-leave-01b-preview-test-secret-only",
    });
    assert.equal(child.status, 0, child.stderr.slice(-9000) || child.stdout.slice(-6000));
    lines.push(...(child.report as { lines: string[] }).lines);
  } finally { await scenarios.dispose(); }
  return lines;
}

async function populated(h: Pick<SafetyHandle, "exec" | "db">) { await populateSummerFixture(h.db as never); await h.exec(LEAVE); await h.exec(FILES); }

async function pgliteRecovery(lines: string[]) {
  const source = createOwnedRun("leave01b backup"), restored = createOwnedRun("leave01b restore"), backup = newBackupLocation("leave01b");
  try {
    const h = await openOwnedPglite(source); try { await migrateOwned(h); await populated({ db: h.db as never, exec: q => h.client.exec(q).then(() => undefined) }); } finally { await h.close(); }
    const manifest = await createColdBackup(source, backup); assert.deepEqual((await restoreColdBackup(backup, restored)).fingerprint, manifest.fingerprint);
    const r = await openOwnedPglite(restored);
    try { await migrateOwned(r); assert.deepEqual((await r.client.query(CHECKSUMS)).rows, EXPECTED, "restored bytes match their checksums"); } finally { await r.close(); }
    const again = await openOwnedPglite(restored); try { assert.deepEqual(await fingerprintDatabase(again.client as never), manifest.fingerprint, "reapplying migrations to the restore changes nothing"); } finally { await again.close(); }
    lines.push("Cold PGlite backup/separate restore of a database with attachments has an identical full fingerprint, the restored bytes match their SHA-256, and reapplying migrations changes nothing.");
  } finally { removeOwnedRun(source); removeOwnedRun(restored); removeBackup(backup); }
}
async function postgresRecovery(cluster: PgCluster, lines: string[]) {
  const source = await cluster.createDatabase("safe01_leavefiles_backup"), restored = await cluster.createDatabase("safe01_leavefiles_restore"), backup = newBackupLocation("leave01b PG"),
    key = path.join(cluster.run.root, "leave01b.key"); createKeyFile(key);
  try {
    const h = openPostgres(source); try { await postgresDatabase(source, async () => {}).migrate(h); await populated(h); } finally { await h.close(); }
    const manifest = await createEncryptedBackup(cluster, source, backup, key); assert.deepEqual((await restoreEncryptedBackup(cluster, backup, key, restored, source)).fingerprint, manifest.fingerprint);
    const r = openPostgres(restored);
    try {
      await postgresDatabase(restored, async () => {}).migrate(r); assert.deepEqual(await fingerprintDatabase(r.client), manifest.fingerprint, "reapply");
      assert.deepEqual((await r.client.query(CHECKSUMS)).rows, EXPECTED, "restored bytes match their checksums");
    } finally { await r.close(); }
    lines.push("Encrypted PostgreSQL backup/separate restore of a database with attachments has an identical full fingerprint, the restored bytes match their SHA-256, and reapplying migrations changes nothing.");
  } finally { await cluster.dropDatabase(source); await cluster.dropDatabase(restored); removeBackup(backup); }
}

export async function checkLeaveFiles() { const lines = await exercise(pgliteFactory); await pgliteRecovery(lines); return lines; }
export async function checkLeaveFilesPostgres(bin: string | undefined) {
  return withDisposableCluster(bin, async cluster => { const lines = [`Disposable PostgreSQL ${cluster.version}`, ...await exercise(factoryFor(cluster))]; await postgresRecovery(cluster, lines); return lines; });
}
