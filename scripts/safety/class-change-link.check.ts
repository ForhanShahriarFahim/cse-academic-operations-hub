/** RUT-05B: forward migration 0027 from a populated database, the extra-load link constraints, claim/withdraw/search scenarios and disposable recovery/reapply. */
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

// The exact 0026 state: 0027's index and column removed.
const DEMIGRATE = `drop index extra_load_classes_change_teacher_uq; alter table extra_load_classes drop column class_change_id;
  delete from drizzle.__drizzle_migrations where created_at >= 1795478400000`;
const ORIGINAL = "select id, term_id, teacher_id, teaching_group_id, class_date::text, start_minutes, end_minutes, course_code_snapshot, course_title_snapshot, batch_label_snapshot, notes from extra_load_classes order by id";
const recorder = "(select min(id) from portal_users)";
const term = "(select min(id) from academic_terms where status='active')";
const group = `(select min(id) from teaching_groups where term_id=${term})`;
// A stand-alone make-up and one extra-load record linked to it, written directly, for recovery fingerprints.
const LINKED_ROWS = `insert into class_changes (term_id, teaching_group_id, meeting_id, start_minutes, end_minutes, kind, class_date, note, recorded_by_user_id)
    values (${term}, ${group}, null, 840, 915, 'makeup', '2026-06-21', 'Synthetic make-up', ${recorder});
  insert into class_change_rooms (change_id, room_id) values ((select max(id) from class_changes), (select min(id) from rooms));
  insert into class_change_teachers (change_id, teacher_id) values ((select max(id) from class_changes), (select min(id) from teachers));
  insert into extra_load_classes (term_id, teacher_id, teaching_group_id, class_date, start_minutes, end_minutes, course_code_snapshot, course_title_snapshot, batch_label_snapshot, class_change_id)
    values (${term}, (select min(id) from teachers), ${group}, '2026-06-21', 840, 915, 'SYN', 'Synthetic course', 'Synthetic batch', (select max(id) from class_changes));`;

async function exercise(factory: DatabaseFactory) {
  const lines: string[] = [], database = await factory("rut05b migration");
  try {
    await withHandle(database, async h => {
      // Populated 0026 database (both fixture terms, extra-load records, class changes) → 0027.
      await database.migrate(h); const summer = await populateSummerFixture(h.db); await populateSpringFixture(h.db, summer);
      await h.exec(DEMIGRATE);
      await h.exec(LINKED_ROWS.split(";").slice(0, 3).join(";"));
      const before = await fingerprintDatabase(h.client), originalRows = (await h.client.query(ORIGINAL)).rows;
      assert.ok(originalRows.length > 0, "the fixture has extra-load records");
      await database.migrate(h); const after = await fingerprintDatabase(h.client);
      for (const [name, value] of Object.entries(before.tables)) if (!["drizzle.__drizzle_migrations", "public.extra_load_classes"].includes(name)) assert.deepEqual(after.tables[name], value, name);
      assert.deepEqual((await h.client.query(ORIGINAL)).rows, originalRows, "existing extra-load values are unchanged");
      assert.deepEqual((await h.client.query("select count(*)::int as n from extra_load_classes where class_change_id is not null")).rows[0], { n: 0 }, "the migration links nothing");
      await database.migrate(h); assert.deepEqual(await fingerprintDatabase(h.client), after, "repeat migration is identical");
      await h.exec(LINKED_ROWS.split(";").slice(3).join(";"));
      const copy = (link: string) => `insert into extra_load_classes (term_id, teacher_id, teaching_group_id, class_date, start_minutes, end_minutes, course_code_snapshot, course_title_snapshot, batch_label_snapshot, class_change_id)
        select term_id, teacher_id, teaching_group_id, class_date, start_minutes, end_minutes, course_code_snapshot, course_title_snapshot, batch_label_snapshot, ${link} from extra_load_classes where class_change_id is not null`;
      await assert.rejects(h.client.query(copy("class_change_id")), Error, "one record per change and teacher");
      await assert.rejects(h.client.query(copy("999999")), Error, "unknown change link");
      await h.exec(copy("null")); await h.exec(copy("null"));
      await assert.rejects(h.client.query("delete from class_changes where id=(select max(id) from class_changes)"), Error, "a linked change cannot be deleted");
      lines.push("Populated 0026→0027 adds an empty class-change link to extra-load records without touching any other table or existing value; repeat migration is identical; one record per change and teacher, a known change and no-delete are enforced; any number of unlinked records is still allowed.");
    });
  } finally { await database.dispose(); }
  const scenarios = await factory("rut05b scenarios");
  try {
    await withHandle(scenarios, async h => { await scenarios.migrate(h); await populateSummerFixture(h.db); await setAuditInsertFault(h, false); });
    const child = await scenarios.runChild(path.join(REPO_ROOT, "scripts/safety/children/class-change-link-scenarios.ts"), [], {
      BETTER_AUTH_SECRET: "synthetic-rut-05b-preview-test-secret-only",
    });
    assert.equal(child.status, 0, child.stderr.slice(-9000) || child.stdout.slice(-6000));
    lines.push(...(child.report as { lines: string[] }).lines);
  } finally { await scenarios.dispose(); }
  return lines;
}

async function populated(h: Pick<SafetyHandle, "exec" | "db">) { await populateSummerFixture(h.db as never); await h.exec(LINKED_ROWS); }

async function pgliteRecovery(lines: string[]) {
  const source = createOwnedRun("rut05b backup"), restored = createOwnedRun("rut05b restore"), backup = newBackupLocation("rut05b links");
  try {
    const h = await openOwnedPglite(source); try { await migrateOwned(h); await populated({ db: h.db as never, exec: q => h.client.exec(q).then(() => undefined) }); } finally { await h.close(); }
    const manifest = await createColdBackup(source, backup); assert.deepEqual((await restoreColdBackup(backup, restored)).fingerprint, manifest.fingerprint);
    const r = await openOwnedPglite(restored); try { await migrateOwned(r); } finally { await r.close(); }
    const again = await openOwnedPglite(restored); try { assert.deepEqual(await fingerprintDatabase(again.client as never), manifest.fingerprint, "reapplying migrations to the restore changes nothing"); } finally { await again.close(); }
    lines.push("Cold PGlite backup/separate restore of a database with a make-up recorded as extra load has an identical full fingerprint, and reapplying migrations to the restore changes nothing.");
  } finally { removeOwnedRun(source); removeOwnedRun(restored); removeBackup(backup); }
}
async function postgresRecovery(cluster: PgCluster, lines: string[]) {
  const source = await cluster.createDatabase("safe01_rut05b_backup"), restored = await cluster.createDatabase("safe01_rut05b_restore"), backup = newBackupLocation("rut05b PG"), key = path.join(cluster.run.root, "rut05b.key"); createKeyFile(key);
  try {
    const h = openPostgres(source); try { await postgresDatabase(source, async () => {}).migrate(h); await populated(h); } finally { await h.close(); }
    const manifest = await createEncryptedBackup(cluster, source, backup, key); assert.deepEqual((await restoreEncryptedBackup(cluster, backup, key, restored, source)).fingerprint, manifest.fingerprint);
    const r = openPostgres(restored); try { await postgresDatabase(restored, async () => {}).migrate(r); assert.deepEqual(await fingerprintDatabase(r.client), manifest.fingerprint, "reapply"); } finally { await r.close(); }
    lines.push("Encrypted PostgreSQL backup/separate restore of a database with a make-up recorded as extra load has an identical full fingerprint, and reapplying migrations to the restore changes nothing.");
  } finally { await cluster.dropDatabase(source); await cluster.dropDatabase(restored); removeBackup(backup); }
}

export async function checkClassChangeLinks() { const lines = await exercise(pgliteFactory); await pgliteRecovery(lines); return lines; }
export async function checkClassChangeLinksPostgres(bin: string | undefined) {
  return withDisposableCluster(bin, async cluster => { const lines = [`Disposable PostgreSQL ${cluster.version}`, ...await exercise(factoryFor(cluster))]; await postgresRecovery(cluster, lines); return lines; });
}
