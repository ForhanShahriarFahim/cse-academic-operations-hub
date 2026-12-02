/** LEAVE-01A: forward migration 0028 from a populated database, the leave constraints, permission/privacy/lifecycle scenarios and disposable recovery/reapply. */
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

// The exact 0027 state: 0028's column and tables (and 0029's attachments, which depend on them) removed.
const DEMIGRATE = `drop table if exists leave_attachments; alter table class_changes drop column leave_request_id; drop table leave_requests; drop table leave_allowances; drop table leave_types;
  delete from drizzle.__drizzle_migrations where created_at >= 1795564800000`;
const ORIGINAL = "select id, term_id, kind, class_date::text, meeting_id, status, note from class_changes order by id";
const recorder = "(select min(id) from portal_users)";
const term = "(select min(id) from academic_terms where status='active')";
const group = `(select min(id) from teaching_groups where term_id=${term})`;
const cse = "(select id from departments where code='CSE')";
// A class change (0027), then a leave type, an allowance, an approved request and a class change linked to it, written directly (class changes are append-only).
const CHANGE = `insert into class_changes (term_id, teaching_group_id, meeting_id, start_minutes, end_minutes, kind, class_date, note, recorded_by_user_id)
    values (${term}, ${group}, null, 840, 915, 'makeup', '2026-06-21', 'Synthetic make-up', ${recorder});
  insert into class_change_rooms (change_id, room_id) values ((select max(id) from class_changes), (select min(id) from rooms));
  insert into class_change_teachers (change_id, teacher_id) values ((select max(id) from class_changes), (select min(id) from teachers))`;
const LEAVE = `insert into leave_types (department_id, name, half_days) values (${cse}, 'Casual leave', true);
  insert into leave_allowances (leave_type_id, year, days, set_by_user_id) values ((select max(id) from leave_types), 2026, 10.0, ${recorder});
  insert into leave_requests (teacher_id, department_id, leave_type_id, first_date, last_date, days, reason, recorded_by_user_id, status, decided_by_user_id, decided_at)
    values ((select min(id) from teachers), ${cse}, (select max(id) from leave_types), '2026-06-20', '2026-06-21', 2.0, 'Synthetic reason', ${recorder}, 'approved', ${recorder}, '2026-06-01T00:00:00Z');
  insert into class_changes (term_id, teaching_group_id, meeting_id, start_minutes, end_minutes, kind, class_date, note, recorded_by_user_id, leave_request_id)
    values (${term}, ${group}, null, 900, 960, 'makeup', '2026-06-22', 'Synthetic linked change', ${recorder}, (select max(id) from leave_requests));
  insert into class_change_rooms (change_id, room_id) values ((select max(id) from class_changes), (select min(id) from rooms));
  insert into class_change_teachers (change_id, teacher_id) values ((select max(id) from class_changes), (select max(id) from teachers where status='active'))`;

async function exercise(factory: DatabaseFactory) {
  const lines: string[] = [], database = await factory("leave01a migration");
  try {
    await withHandle(database, async h => {
      // Populated 0027 database (both fixture terms, a class change) → 0028.
      await database.migrate(h); const summer = await populateSummerFixture(h.db); await populateSpringFixture(h.db, summer);
      await h.exec(DEMIGRATE); await h.exec(CHANGE);
      const before = await fingerprintDatabase(h.client), originalRows = (await h.client.query(ORIGINAL)).rows;
      await database.migrate(h); const after = await fingerprintDatabase(h.client);
      for (const [name, value] of Object.entries(before.tables)) if (!["drizzle.__drizzle_migrations", "public.class_changes"].includes(name)) assert.deepEqual(after.tables[name], value, name);
      assert.deepEqual((await h.client.query(ORIGINAL)).rows, originalRows, "existing class-change values are unchanged");
      assert.deepEqual((await h.client.query("select (select count(*)::int from leave_types) as t, (select count(*)::int from leave_requests) as r, (select count(*)::int from class_changes where leave_request_id is not null) as l")).rows[0],
        { t: 0, r: 0, l: 0 }, "nothing preloaded or linked");
      await database.migrate(h); assert.deepEqual(await fingerprintDatabase(h.client), after, "repeat migration is identical");
      await h.exec(LEAVE);
      await assert.rejects(h.client.query(`insert into leave_types (department_id, name) values (${cse}, 'CASUAL LEAVE')`), Error, "type names are unique per department, any case");
      await assert.rejects(h.client.query("insert into leave_allowances (leave_type_id, year, days) select leave_type_id, year, 4.0 from leave_allowances"), Error, "one allowance per type and year");
      await assert.rejects(h.client.query("delete from leave_requests"), Error, "a linked request cannot be deleted");
      lines.push("Populated 0027→0028 adds empty leave tables and an empty class-change link without touching any other table or existing value; repeat migration is identical; type names are unique per department in any case, one allowance per type and year, and a request linked from a class change cannot be deleted.");
    });
  } finally { await database.dispose(); }
  const scenarios = await factory("leave01a scenarios");
  try {
    await withHandle(scenarios, async h => { await scenarios.migrate(h); await populateSummerFixture(h.db); await setAuditInsertFault(h, false); });
    const child = await scenarios.runChild(path.join(REPO_ROOT, "scripts/safety/children/leave-scenarios.ts"), [], {
      BETTER_AUTH_SECRET: "synthetic-leave-01a-preview-test-secret-only",
    });
    assert.equal(child.status, 0, child.stderr.slice(-9000) || child.stdout.slice(-6000));
    lines.push(...(child.report as { lines: string[] }).lines);
  } finally { await scenarios.dispose(); }
  return lines;
}

async function populated(h: Pick<SafetyHandle, "exec" | "db">) { await populateSummerFixture(h.db as never); await h.exec(CHANGE); await h.exec(LEAVE); }

async function pgliteRecovery(lines: string[]) {
  const source = createOwnedRun("leave01a backup"), restored = createOwnedRun("leave01a restore"), backup = newBackupLocation("leave01a");
  try {
    const h = await openOwnedPglite(source); try { await migrateOwned(h); await populated({ db: h.db as never, exec: q => h.client.exec(q).then(() => undefined) }); } finally { await h.close(); }
    const manifest = await createColdBackup(source, backup); assert.deepEqual((await restoreColdBackup(backup, restored)).fingerprint, manifest.fingerprint);
    const r = await openOwnedPglite(restored); try { await migrateOwned(r); } finally { await r.close(); }
    const again = await openOwnedPglite(restored); try { assert.deepEqual(await fingerprintDatabase(again.client as never), manifest.fingerprint, "reapplying migrations to the restore changes nothing"); } finally { await again.close(); }
    lines.push("Cold PGlite backup/separate restore of a database with a leave type, an approved request and a linked class change has an identical full fingerprint, and reapplying migrations to the restore changes nothing.");
  } finally { removeOwnedRun(source); removeOwnedRun(restored); removeBackup(backup); }
}
async function postgresRecovery(cluster: PgCluster, lines: string[]) {
  const source = await cluster.createDatabase("safe01_leave_backup"), restored = await cluster.createDatabase("safe01_leave_restore"), backup = newBackupLocation("leave01a PG"),
    key = path.join(cluster.run.root, "leave01a.key"); createKeyFile(key);
  try {
    const h = openPostgres(source); try { await postgresDatabase(source, async () => {}).migrate(h); await populated(h); } finally { await h.close(); }
    const manifest = await createEncryptedBackup(cluster, source, backup, key); assert.deepEqual((await restoreEncryptedBackup(cluster, backup, key, restored, source)).fingerprint, manifest.fingerprint);
    const r = openPostgres(restored); try { await postgresDatabase(restored, async () => {}).migrate(r); assert.deepEqual(await fingerprintDatabase(r.client), manifest.fingerprint, "reapply"); } finally { await r.close(); }
    lines.push("Encrypted PostgreSQL backup/separate restore of a database with a leave type, an approved request and a linked class change has an identical full fingerprint, and reapplying migrations to the restore changes nothing.");
  } finally { await cluster.dropDatabase(source); await cluster.dropDatabase(restored); removeBackup(backup); }
}

export async function checkLeave() { const lines = await exercise(pgliteFactory); await pgliteRecovery(lines); return lines; }
export async function checkLeavePostgres(bin: string | undefined) {
  return withDisposableCluster(bin, async cluster => { const lines = [`Disposable PostgreSQL ${cluster.version}`, ...await exercise(factoryFor(cluster))]; await postgresRecovery(cluster, lines); return lines; });
}
