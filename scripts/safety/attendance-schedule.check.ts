/** ATT-03B: forward migration 0024 from a populated database, schedule scenarios and disposable recovery/reapply. */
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

const DEMIGRATE = `alter table attendance_sessions drop constraint attendance_sessions_basis_ck, drop constraint attendance_sessions_unscheduled_reason_ck,
  drop column schedule_basis, drop column unscheduled_kind, drop column unscheduled_reason; delete from drizzle.__drizzle_migrations where created_at >= 1795219200000`;
const ORIGINAL = "select id, term_id, teaching_group_id, teacher_id, meeting_id, class_date::text, phase, start_minutes, end_minutes, notes, created_at, status, revision from attendance_sessions order by id";
const BASIS_ROWS = `update attendance_sessions set schedule_basis='unscheduled', meeting_id=null, unscheduled_kind='makeup', unscheduled_reason='Synthetic makeup' where id=(select min(id) from attendance_sessions);`;

async function exercise(factory: DatabaseFactory) {
  const lines: string[] = [], database = await factory("att03b schedule");
  try {
    await withHandle(database, async h => {
      // Populated 0023 database (both fixture terms, attendance with a routine meeting link, publications, calendar) → 0024.
      await database.migrate(h); const summer = await populateSummerFixture(h.db); await populateSpringFixture(h.db, summer);
      await h.exec(DEMIGRATE);
      const before = await fingerprintDatabase(h.client), originalRows = (await h.client.query(ORIGINAL)).rows;
      await database.migrate(h); const after = await fingerprintDatabase(h.client);
      for (const [name, value] of Object.entries(before.tables)) if (!["drizzle.__drizzle_migrations", "public.attendance_sessions"].includes(name)) assert.deepEqual(after.tables[name], value, name);
      assert.deepEqual((await h.client.query(ORIGINAL)).rows, originalRows, "existing session columns are unchanged");
      const rows = (await h.client.query<{ schedule_basis: string; unscheduled_kind: string | null; unscheduled_reason: string | null; meeting_id: number | null }>("select schedule_basis, unscheduled_kind, unscheduled_reason, meeting_id from attendance_sessions")).rows;
      assert.ok(rows.length > 0 && rows.some(row => row.meeting_id != null), "fixture includes a session with a pre-existing meeting link");
      for (const row of rows) assert.deepEqual([row.schedule_basis, row.unscheduled_kind, row.unscheduled_reason], ["unrecorded", null, null], "existing sessions become not recorded");
      await database.migrate(h); assert.deepEqual(await fingerprintDatabase(h.client), after, "repeat migration is identical");
      const id = (await h.client.query<{ id: number }>("select min(id) as id from attendance_sessions")).rows[0].id;
      for (const [label, statement] of [
        ["unknown basis", `update attendance_sessions set schedule_basis='other' where id=${id}`],
        ["routine without class", `update attendance_sessions set schedule_basis='routine', meeting_id=null where id=${id}`],
        ["unscheduled without reason", `update attendance_sessions set schedule_basis='unscheduled', meeting_id=null, unscheduled_kind='extra' where id=${id}`],
        ["unscheduled with class", `update attendance_sessions set schedule_basis='unscheduled', unscheduled_kind='extra', unscheduled_reason='Valid reason', meeting_id=(select min(id) from meetings) where id=${id}`],
        ["unknown kind", `update attendance_sessions set schedule_basis='unscheduled', meeting_id=null, unscheduled_kind='holiday', unscheduled_reason='Valid reason' where id=${id}`],
        ["short reason", `update attendance_sessions set schedule_basis='unscheduled', meeting_id=null, unscheduled_kind='extra', unscheduled_reason='no' where id=${id}`],
        ["untrimmed reason", `update attendance_sessions set schedule_basis='unscheduled', meeting_id=null, unscheduled_kind='extra', unscheduled_reason=' padded reason ' where id=${id}`],
        ["routine with reason", `update attendance_sessions set schedule_basis='routine', meeting_id=(select min(id) from meetings), unscheduled_kind='extra', unscheduled_reason='Valid reason' where id=${id}`],
        ["not recorded with reason", `update attendance_sessions set unscheduled_reason='Valid reason' where id=${id}`],
      ]) await assert.rejects(h.client.query(statement), Error, label);
      lines.push("Populated 0023→0024 adds the schedule basis without touching any other table or existing session value (including a pre-existing meeting link); every session becomes not recorded; repeat migration is identical; basis, kind and reason constraints are enforced.");
    });
  } finally { await database.dispose(); }
  const scenarios = await factory("att03b scenarios");
  try {
    await withHandle(scenarios, async h => { await scenarios.migrate(h); await populateSummerFixture(h.db); await setAuditInsertFault(h, false); });
    const child = await scenarios.runChild(path.join(REPO_ROOT, "scripts/safety/children/attendance-schedule-scenarios.ts"), [], {
      BETTER_AUTH_SECRET: "synthetic-att-03b-preview-test-secret-only",
    });
    assert.equal(child.status, 0, child.stderr.slice(-9000) || child.stdout.slice(-6000));
    lines.push(...(child.report as { lines: string[] }).lines);
  } finally { await scenarios.dispose(); }
  return lines;
}

async function populated(h: Pick<SafetyHandle, "exec" | "db">) { await populateSummerFixture(h.db as never); await h.exec(BASIS_ROWS); }

async function pgliteRecovery(lines: string[]) {
  const source = createOwnedRun("att03b backup"), restored = createOwnedRun("att03b restore"), backup = newBackupLocation("att03b schedule");
  try {
    const h = await openOwnedPglite(source); try { await migrateOwned(h); await populated({ db: h.db as never, exec: q => h.client.exec(q).then(() => undefined) }); } finally { await h.close(); }
    const manifest = await createColdBackup(source, backup); assert.deepEqual((await restoreColdBackup(backup, restored)).fingerprint, manifest.fingerprint);
    const r = await openOwnedPglite(restored); try { await migrateOwned(r); } finally { await r.close(); }
    const again = await openOwnedPglite(restored); try { assert.deepEqual(await fingerprintDatabase(again.client as never), manifest.fingerprint, "reapplying migrations to the restore changes nothing"); } finally { await again.close(); }
    lines.push("Cold PGlite backup/separate restore of a database with an unscheduled session has an identical full fingerprint, and reapplying migrations to the restore changes nothing.");
  } finally { removeOwnedRun(source); removeOwnedRun(restored); removeBackup(backup); }
}
async function postgresRecovery(cluster: PgCluster, lines: string[]) {
  const source = await cluster.createDatabase("safe01_att03b_backup"), restored = await cluster.createDatabase("safe01_att03b_restore"), backup = newBackupLocation("att03b PG"), key = path.join(cluster.run.root, "att03b.key"); createKeyFile(key);
  try {
    const h = openPostgres(source); try { await postgresDatabase(source, async () => {}).migrate(h); await populated(h); } finally { await h.close(); }
    const manifest = await createEncryptedBackup(cluster, source, backup, key); assert.deepEqual((await restoreEncryptedBackup(cluster, backup, key, restored, source)).fingerprint, manifest.fingerprint);
    const r = openPostgres(restored); try { await postgresDatabase(restored, async () => {}).migrate(r); assert.deepEqual(await fingerprintDatabase(r.client), manifest.fingerprint, "reapply"); } finally { await r.close(); }
    lines.push("Encrypted PostgreSQL backup/separate restore of a database with an unscheduled session has an identical full fingerprint, and reapplying migrations to the restore changes nothing.");
  } finally { await cluster.dropDatabase(source); await cluster.dropDatabase(restored); removeBackup(backup); }
}

export async function checkAttendanceSchedule() { const lines = await exercise(pgliteFactory); await pgliteRecovery(lines); return lines; }
export async function checkAttendanceSchedulePostgres(bin: string | undefined) {
  return withDisposableCluster(bin, async cluster => { const lines = [`Disposable PostgreSQL ${cluster.version}`, ...await exercise(factoryFor(cluster))]; await postgresRecovery(cluster, lines); return lines; });
}
